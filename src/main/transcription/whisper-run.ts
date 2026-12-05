import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { readFile, rm } from 'node:fs/promises'
import { KeyrecError } from '../../shared/errors'
import { LineSplitter, parseStderrLine, parseStdoutLine } from './progress-parser'
import { parseWhisperJson, type WhisperJson } from './normalize'

// One run of whisper-cli (TRX-09, docs/plan/03-transcription.md section 3): start it without a
// shell, read its progress, wait for it, read the `-oj` file. Cancelling kills the whole process
// tree (`taskkill /T /F` on Windows, the process group elsewhere), so that nothing keeps running
// after the 3 s of section 3.3.
//
// Success is exit code 0 AND a JSON file that parses: whisper-cli ends an unknown argument or an
// unknown language with exit code 0 and no file. The transcript text is never logged nor put in
// an error: only the exit code and the stderr lines, which carry no speech.
//
// No Electron import here: the transcriber utility process runs this file, and tests run it in Node.

export interface WhisperCommand {
  readonly command: string
  readonly args: readonly string[]
  readonly cwd: string
  readonly env: Readonly<Record<string, string>>
}

export interface WhisperRunEvents {
  /** A whole percent from `--print-progress`. */
  onProgress?(pct: number): void
  /** The model is loaded and decoding has begun. */
  onProcessing?(): void
  /** The text of the segment decoded last. */
  onSegment?(text: string): void
  /** The language whisper detected for `-l auto`. */
  onLanguage?(language: string, probability: number): void
}

export interface WhisperRunOptions extends WhisperRunEvents {
  readonly whisper: WhisperCommand
  /** The `-of` base: the file read is `<outputBase>.json`. */
  readonly outputBase: string
  readonly signal?: AbortSignal
  /** Time between the polite stop and the hard kill on POSIX. Default 1 000 ms. */
  readonly killGraceMs?: number
  /** Default: `process.platform`. */
  readonly platform?: NodeJS.Platform
  /** Default: Node's `spawn`, without a shell. */
  readonly spawn?: SpawnProcess
}

export interface WhisperRunResult {
  readonly json: WhisperJson
  readonly detectedLanguage?: string
  readonly detectedLanguageProb?: number
  readonly elapsedMs: number
}

/** The exit codes whisper-cli itself uses for bad input; anything else is a crash. */
const ORDINARY_EXIT_CODES = new Set([0, 1, 2, 3, 11])

export function cancelledError(reason?: unknown): Error {
  const error = new Error('The transcription was cancelled', { cause: reason })
  error.name = 'AbortError'
  return error
}

export function isCancelled(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

/** How a process is started: Node's `spawn`, or a test's stand-in. */
export type SpawnProcess = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => ChildProcess

/**
 * Node's `spawn` with the options this file passes, and never a shell: the security policy
 * (tests/unit/security/policy.ts, CHILD_PROCESS_ALLOWLIST) wants `shell: false` written out.
 */
const defaultSpawn: SpawnProcess = (command, args, options) =>
  nodeSpawn(command, [...args], {
    cwd: options.cwd,
    env: options.env,
    shell: false,
    windowsHide: options.windowsHide,
    detached: options.detached,
    stdio: options.stdio,
  })

/** Kills `child` and every process it started, and resolves once `child` has exited. */
export async function killTree(
  child: ChildProcess,
  options: { platform?: NodeJS.Platform; graceMs?: number; spawn?: SpawnProcess } = {},
): Promise<void> {
  const platform = options.platform ?? process.platform
  const pid = child.pid
  if (pid === undefined || child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise<void>((resolve) => {
    child.once('exit', () => {
      resolve()
    })
  })
  if (platform === 'win32') {
    await new Promise<void>((resolve) => {
      const killer = (options.spawn ?? defaultSpawn)(
        'taskkill',
        ['/pid', String(pid), '/T', '/F'],
        {
          shell: false,
          windowsHide: true,
          stdio: 'ignore',
        },
      )
      killer.once('error', () => {
        child.kill()
        resolve()
      })
      killer.once('exit', () => {
        resolve()
      })
    })
  } else {
    const signalGroup = (signal: NodeJS.Signals): void => {
      try {
        process.kill(-pid, signal)
      } catch {
        try {
          child.kill(signal)
        } catch {
          // Already gone.
        }
      }
    }
    signalGroup('SIGTERM')
    const timer = setTimeout(() => {
      signalGroup('SIGKILL')
    }, options.graceMs ?? 1_000)
    await exited
    clearTimeout(timer)
    return
  }
  // taskkill may fail on a process that is ending by itself; give it a last push.
  const fallback = setTimeout(() => {
    try {
      child.kill('SIGKILL')
    } catch {
      // Already gone.
    }
  }, options.graceMs ?? 1_000)
  await exited
  clearTimeout(fallback)
}

export async function runWhisper(options: WhisperRunOptions): Promise<WhisperRunResult> {
  const { whisper, outputBase, signal } = options
  const platform = options.platform ?? process.platform
  const jsonPath = `${outputBase}.json`
  if (signal?.aborted) throw cancelledError(signal.reason)
  await rm(jsonPath, { force: true })
  const started = Date.now()

  let child: ChildProcess
  try {
    child = (options.spawn ?? defaultSpawn)(whisper.command, [...whisper.args], {
      cwd: whisper.cwd,
      env: { ...whisper.env },
      shell: false,
      windowsHide: true,
      detached: platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } catch (cause) {
    throw new KeyrecError('TRX_E_BINARY_MISSING', 'whisper-cli could not be started', { cause })
  }

  let detectedLanguage: string | undefined
  let detectedLanguageProb: number | undefined
  const stderrTail: string[] = []
  const stderrLines = new LineSplitter((line) => {
    const clean = line.replace(/\r$/, '')
    if (clean !== '') {
      stderrTail.push(clean.slice(0, 300))
      if (stderrTail.length > 20) stderrTail.shift()
    }
    const event = parseStderrLine(clean)
    if (event?.type === 'progress') options.onProgress?.(event.pct)
    else if (event?.type === 'processing') options.onProcessing?.()
    else if (event?.type === 'language') {
      detectedLanguage = event.language
      detectedLanguageProb = event.probability
      options.onLanguage?.(event.language, event.probability)
    }
  })
  const stdoutLines = new LineSplitter((line) => {
    const event = parseStdoutLine(line)
    if (event?.type === 'segment') options.onSegment?.(event.text)
  })
  child.stderr?.setEncoding('utf8')
  child.stdout?.setEncoding('utf8')
  child.stderr?.on('data', (chunk: string) => {
    stderrLines.push(chunk)
  })
  child.stdout?.on('data', (chunk: string) => {
    stdoutLines.push(chunk)
  })

  let killing: Promise<void> | undefined
  const onAbort = (): void => {
    killing ??= killTree(child, {
      platform,
      graceMs: options.killGraceMs,
      ...(options.spawn === undefined ? {} : { spawn: options.spawn }),
    })
  }
  signal?.addEventListener('abort', onAbort, { once: true })

  try {
    const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
      (resolve, reject) => {
        child.once('error', (error: NodeJS.ErrnoException) => {
          reject(
            new KeyrecError(
              error.code === 'ENOENT' || error.code === 'EACCES'
                ? 'TRX_E_BINARY_MISSING'
                : 'TRX_E_WHISPER_FAILED',
              'whisper-cli could not be started',
              { cause: error },
            ),
          )
        })
        child.once('close', (code, exitSignal) => {
          resolve({ code, signal: exitSignal })
        })
      },
    )
    stderrLines.end()
    stdoutLines.end()
    if (killing) await killing
    if (signal?.aborted) throw cancelledError(signal.reason)
    const crashed =
      exit.signal !== null || (exit.code !== null && !ORDINARY_EXIT_CODES.has(exit.code))
    if (exit.code !== 0) {
      throw new KeyrecError(
        'TRX_E_WHISPER_FAILED',
        `whisper-cli exited with ${exit.signal ?? `code ${String(exit.code)}`}`,
        { details: { exitCode: exit.code, signal: exit.signal, crashed, stderr: stderrTail } },
      )
    }
    let text: string
    try {
      text = await readFile(jsonPath, 'utf8')
    } catch {
      throw new KeyrecError(
        'TRX_E_WHISPER_FAILED',
        'whisper-cli exited with code 0 without writing its JSON file',
        { details: { exitCode: 0, signal: null, crashed: false, stderr: stderrTail } },
      )
    }
    const json = parseWhisperJson(text)
    return {
      json,
      ...(detectedLanguage === undefined ? {} : { detectedLanguage }),
      ...(detectedLanguageProb === undefined ? {} : { detectedLanguageProb }),
      elapsedMs: Date.now() - started,
    }
  } finally {
    signal?.removeEventListener('abort', onAbort)
    await rm(jsonPath, { force: true }).catch(() => undefined)
  }
}
