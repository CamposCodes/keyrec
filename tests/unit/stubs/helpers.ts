import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

// Helpers for the tests of the stub binaries (TEST-04). They start a stub the way the TEST-02
// `binaries` seam starts it for the app: `process.execPath` with the script as its first argument and
// ELECTRON_RUN_AS_NODE in the environment, so that the same stub runs under Node here and under
// Electron in an E2E run.

export const FIXTURES = join(import.meta.dirname, '..', '..', 'fixtures')
export const MEDIA = join(FIXTURES, 'media')

export type StubTool = 'whisper-cli' | 'ffmpeg' | 'ffprobe'

export const STUB_SCRIPTS: Readonly<Record<StubTool, string>> = {
  'whisper-cli': join(FIXTURES, 'bin', 'whisper-cli-stub.mjs'),
  ffmpeg: join(FIXTURES, 'bin', 'ffmpeg-stub.mjs'),
  ffprobe: join(FIXTURES, 'bin', 'ffprobe-stub.mjs'),
}

export interface StubOptions {
  /** STUB_MODE. */
  readonly mode?: string
  /** More environment variables for the stub (STUB_SLOW_MS, STUB_FIXTURE, ...). */
  readonly env?: Readonly<Record<string, string>>
  /** STUB_CALLS_FILE. */
  readonly callsFile?: string
  readonly cwd?: string
}

/** What a seam hands to the code that spawns a binary: the shape of `setWhisperBinaryOverride`. */
export interface StubLaunch {
  readonly command: string
  readonly args: string[]
  readonly env: Record<string, string>
}

/** The environment of a stub: this process's, minus the stub variables it may have, plus `options`. */
function stubEnv(options: StubOptions): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && !name.startsWith('STUB_')) env[name] = value
  }
  env.ELECTRON_RUN_AS_NODE = '1'
  if (options.mode !== undefined) env.STUB_MODE = options.mode
  if (options.callsFile !== undefined) env.STUB_CALLS_FILE = options.callsFile
  return { ...env, ...options.env }
}

export function stubLaunch(tool: StubTool, options: StubOptions = {}): StubLaunch {
  return { command: process.execPath, args: [STUB_SCRIPTS[tool]], env: stubEnv(options) }
}

export interface StubExit {
  readonly code: number | null
  readonly signal: NodeJS.Signals | null
}

export interface RunningStub {
  readonly child: ChildProcess
  readonly pid: number
  /** Everything written to stdout so far. */
  stdout(): string
  /** Everything written to stderr so far. */
  stderr(): string
  /** Resolves with the text of the first match in stderr, or rejects after `timeoutMs`. */
  waitForStderr(pattern: RegExp, timeoutMs?: number): Promise<string>
  /** Resolves when the process has ended and its output is complete. */
  exit(): Promise<StubExit>
  /** Writes to the stdin of the stub. */
  write(text: string): void
  /** Closes the stdin of the stub. */
  end(): void
}

export function startStub(
  tool: StubTool,
  args: readonly string[],
  options: StubOptions = {},
): RunningStub {
  const launch = stubLaunch(tool, options)
  const child = spawn(launch.command, [...launch.args, ...args], {
    env: launch.env,
    cwd: options.cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })
  let out = ''
  let err = ''
  const watchers = new Set<() => void>()
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    out += chunk
  })
  child.stderr.on('data', (chunk: string) => {
    err += chunk
    for (const watcher of [...watchers]) watcher()
  })
  child.stdin.on('error', () => undefined)

  const ended = new Promise<StubExit>((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code, signal) => {
      resolve({ code, signal })
    })
  })

  return {
    child,
    pid: child.pid ?? -1,
    stdout: () => out,
    stderr: () => err,
    waitForStderr(pattern, timeoutMs = 15_000) {
      return new Promise((resolve, reject) => {
        const check = (): boolean => {
          const found = pattern.exec(err)
          if (found === null) return false
          watchers.delete(check)
          clearTimeout(timer)
          resolve(found[0])
          return true
        }
        const timer = setTimeout(() => {
          watchers.delete(check)
          reject(new Error(`no ${String(pattern)} on stderr after ${timeoutMs} ms:\n${err}`))
        }, timeoutMs)
        if (!check()) watchers.add(check)
      })
    },
    exit: () => ended,
    write(text) {
      child.stdin.write(text)
    },
    end() {
      child.stdin.end()
    },
  }
}

export interface StubResult extends StubExit {
  readonly stdout: string
  readonly stderr: string
}

/** Runs a stub to its end and returns its exit status and everything it printed. */
export async function runStub(
  tool: StubTool,
  args: readonly string[],
  options: StubOptions = {},
): Promise<StubResult> {
  const running = startStub(tool, args, options)
  running.end()
  const status = await running.exit()
  return { ...status, stdout: running.stdout(), stderr: running.stderr() }
}

/** Text with the line endings of Windows and of the others made the same. */
export function lf(text: string): string {
  return text.replaceAll('\r\n', '\n')
}

export interface StubCall {
  readonly tool: string
  readonly pid: number
  readonly mode: string
  readonly argv: string[]
  readonly cwd: string
  readonly env?: Record<string, string>
  readonly job?: string | null
}

/** The lines of a STUB_CALLS_FILE, in the order the runs started. */
export async function readCalls(file: string): Promise<StubCall[]> {
  if (!existsSync(file)) return []
  const text = await readFile(file, 'utf8')
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as StubCall)
}

/** Whether a process with this id exists. */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export async function waitUntil(condition: () => boolean, timeoutMs = 10_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (condition()) return true
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return condition()
}

/** A canonical mono 16-bit WAV of silence, `seconds` long, as bytes. */
export function silentWav(seconds: number, sampleRate = 16_000): Buffer {
  const dataBytes = Math.round(seconds * sampleRate) * 2
  const wav = Buffer.alloc(44 + dataBytes)
  wav.write('RIFF', 0, 'latin1')
  wav.writeUInt32LE(36 + dataBytes, 4)
  wav.write('WAVEfmt ', 8, 'latin1')
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(sampleRate, 24)
  wav.writeUInt32LE(sampleRate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36, 'latin1')
  wav.writeUInt32LE(dataBytes, 40)
  return wav
}
