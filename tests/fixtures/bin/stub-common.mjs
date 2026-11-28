// Shared by the stub binaries in this folder (TEST-04, docs/plan/05-test-strategy.md section 5.3):
// whisper-cli-stub.mjs, ffmpeg-stub.mjs and ffprobe-stub.mjs. Plain ESM, Node >= 24, no packages,
// so that `process.execPath` can run them: Node in a unit test, Electron with ELECTRON_RUN_AS_NODE=1
// in the app of an E2E run. Nothing here is ever imported by the app.
//
// The environment of a stub (set by whoever starts it; the TEST-02 `binaries` seam does it for the
// app, `stubLaunch` in tests/unit/stubs/helpers.ts does it for the unit tests):
//
//   STUB_MODE              what the stub does (the modes of each stub are in its own header).
//                          `name` or `name:arg:arg`, such as `ok`, `slow`, `fail:remux`. Default `ok`.
//   STUB_CALLS_FILE        a file that gets one JSON line per run: { tool, pid, mode, argv, cwd, ... }.
//                          That is how a test reads the arguments the app passed, and the process id
//                          to look for afterwards. Nothing is recorded when it is unset.
//   STUB_SLOW_MS           how long the `slow` mode takes (default 5000).
//   STUB_MAX_LIFETIME_MS   a stub that is still alive after this long ends itself with exit code 124
//                          (default 60000), so that a test that forgot to kill a `hang` does not leak
//                          a process. A STUB_SLOW_MS above it needs a larger value. In `hang` mode the
//                          stub also ends, with 125, when the process that started it is gone.
//
// Real binaries write their text with the line endings of the platform's C runtime: CRLF on
// Windows. The stubs do the same (`toEol`), because a parser that forgets `\r` must fail in the
// Windows leg of the CI, not in a user's hands. Where a real binary writes LF whatever the platform
// (ffmpeg's `-progress` blocks), the stub passes `raw: true` to keep it.

import {
  appendFileSync,
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/** tests/fixtures */
export const FIXTURES_DIR = resolve(import.meta.dirname, '..')
export const MEDIA_DIR = join(FIXTURES_DIR, 'media')
export const WHISPER_DIR = join(FIXTURES_DIR, 'whisper')
export const FFMPEG_DIR = join(FIXTURES_DIR, 'ffmpeg')

export const EOL = process.platform === 'win32' ? '\r\n' : '\n'

/** Text written with `\n` line breaks, in the line endings of this platform. */
export function toEol(text) {
  return EOL === '\n' ? text : text.replaceAll('\n', EOL)
}

/**
 * `fail:remux:hw` is { name: 'fail', args: ['remux', 'hw'], raw: 'fail:remux:hw' }. Without
 * STUB_MODE the mode is `ok`.
 *
 * @param {string | undefined} [value]
 */
export function parseMode(value = process.env.STUB_MODE) {
  const raw = value === undefined || value === '' ? 'ok' : value
  const [name = 'ok', ...args] = raw.split(':')
  return { name, args, raw }
}

/**
 * A positive whole number from the environment, or `fallback`.
 *
 * @param {string} name
 * @param {number} fallback
 */
export function numberFromEnv(name, fallback) {
  const value = Number(process.env[name])
  return Number.isFinite(value) && value > 0 ? value : fallback
}

/**
 * Appends one line to STUB_CALLS_FILE. Whatever `extra` holds is added to the record.
 *
 * @param {string} tool
 * @param {{ raw: string }} mode
 * @param {Record<string, unknown>} [extra]
 */
export function recordCall(tool, mode, extra = {}) {
  const file = process.env.STUB_CALLS_FILE
  if (file === undefined || file === '') return
  const record = {
    tool,
    pid: process.pid,
    mode: mode.raw,
    argv: process.argv.slice(2),
    cwd: process.cwd(),
    ...extra,
  }
  try {
    mkdirSync(dirname(file), { recursive: true })
    // One write of one line: concurrent stubs append whole lines in the order they ran.
    appendFileSync(file, `${JSON.stringify(record)}\n`)
  } catch (error) {
    process.stderr.write(`stub: cannot record the call in ${file}: ${String(error)}\n`)
  }
}

/** The variables of `names` that are set in this process, for a call record. */
export function pickEnv(names) {
  return Object.fromEntries(
    names
      .filter((name) => process.env[name] !== undefined)
      .map((name) => [name, process.env[name]]),
  )
}

// ---------------------------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------------------------

/**
 * Writes text and resolves once it has been handed to the operating system, so that a process.exit
 * right after cannot lose it. A reader that went away is not an error.
 *
 * @param {NodeJS.WriteStream} stream
 * @param {string} text
 * @param {{ raw?: boolean }} [options] `raw`: keep `\n` as it is
 */
function write(stream, text, { raw = false } = {}) {
  return new Promise((done) => {
    if (text === '') {
      done()
      return
    }
    stream.write(raw ? text : toEol(text), () => {
      done()
    })
  })
}

export const stdout = (text, options) => write(process.stdout, text, options)
export const stderr = (text, options) => write(process.stderr, text, options)

/** A parent that closes its end of the pipe (it killed us, or it has seen enough) must not crash us. */
export function ignoreBrokenPipes() {
  for (const stream of [process.stdout, process.stderr]) {
    stream.on('error', () => undefined)
  }
}

/** Ends the process. Every write has been awaited by then, so nothing is lost. */
export function exitWith(code) {
  process.exit(code)
}

/** @param {number} ms */
export function sleep(ms) {
  return new Promise((done) => setTimeout(done, ms))
}

// ---------------------------------------------------------------------------------------------
// ffmpeg and ffprobe: what `-version` says
// ---------------------------------------------------------------------------------------------

/** `-version` of the pinned build, captured (tests/fixtures/ffmpeg/version.txt), for ffmpeg or ffprobe. */
export function versionText(tool) {
  const text = readFileSync(join(FFMPEG_DIR, 'version.txt'), 'utf8')
  if (tool !== 'ffprobe') return text
  return text.replace('ffmpeg version', 'ffprobe version').replace('2000-', '2007-')
}

/** The banner at the top of a log: the lines of `-version` before its first blank one, the ones after the first indented. */
export function versionBanner(tool) {
  const lines = versionText(tool).split('\n')
  const head = lines.slice(0, lines.indexOf(''))
  const indented = head.map((line, index) => (index === 0 ? line : `  ${line}`))
  return `${indented.join('\n')}\n`
}

// ---------------------------------------------------------------------------------------------
// A stub must never outlive its test
// ---------------------------------------------------------------------------------------------

/** Whether the process that started this one still exists. */
function parentAlive(parent) {
  // On POSIX a child whose parent died is adopted by init (or a subreaper): ppid changes.
  if (process.ppid !== parent) return false
  try {
    process.kill(parent, 0)
    return true
  } catch (error) {
    // EPERM: it exists, it is just not ours to signal.
    return error?.code === 'EPERM'
  }
}

/**
 * Ends the process (exit code 124) after STUB_MAX_LIFETIME_MS, and, with `watchParent`, when the
 * process that started it has gone (125). Whoever started it is the process that is its parent at this
 * call, so it has to run early. The timer does not keep the process alive by itself.
 *
 * @param {{ watchParent?: boolean }} [options]
 */
export function guardLifetime({ watchParent = false } = {}) {
  const limit = numberFromEnv('STUB_MAX_LIFETIME_MS', 60_000)
  const started = Date.now()
  const parent = process.ppid
  const timer = setInterval(() => {
    if (Date.now() - started >= limit) {
      process.stderr.write(`stub: still running after ${String(limit)} ms, ending itself\n`)
      process.exit(124)
    }
    if (watchParent && !parentAlive(parent)) process.exit(125)
  }, 200)
  timer.unref()
}

// ---------------------------------------------------------------------------------------------
// WAV files
// ---------------------------------------------------------------------------------------------

/**
 * What the header of a RIFF/WAVE file says, or undefined when `file` is not one. `dataBytes` is
 * what the file really holds when the header promises more (a stream that was cut short).
 *
 * @param {string} file
 * @returns {{ channels: number, sampleRate: number, bitsPerSample: number, dataBytes: number, frames: number, seconds: number } | undefined}
 */
export function readWavInfo(file) {
  let descriptor
  try {
    descriptor = openSync(file, 'r')
    const size = statSync(file).size
    const head = Buffer.alloc(Math.min(size, 4096))
    readSync(descriptor, head, 0, head.length, 0)
    if (head.toString('latin1', 0, 4) !== 'RIFF' || head.toString('latin1', 8, 12) !== 'WAVE') {
      return undefined
    }
    let format
    for (let at = 12; at + 8 <= head.length;) {
      const id = head.toString('latin1', at, at + 4)
      const chunkSize = head.readUInt32LE(at + 4)
      if (id === 'fmt ' && at + 24 <= head.length) {
        format = {
          channels: head.readUInt16LE(at + 10),
          sampleRate: head.readUInt32LE(at + 12),
          bitsPerSample: head.readUInt16LE(at + 22),
        }
      } else if (id === 'data' && format !== undefined) {
        const dataBytes = Math.min(chunkSize, size - (at + 8))
        const blockAlign = (format.channels * format.bitsPerSample) / 8
        const frames = blockAlign > 0 ? Math.floor(dataBytes / blockAlign) : 0
        return {
          ...format,
          dataBytes,
          frames,
          seconds: format.sampleRate > 0 ? frames / format.sampleRate : 0,
        }
      }
      at += 8 + chunkSize + (chunkSize % 2)
    }
    return undefined
  } catch {
    return undefined
  } finally {
    if (descriptor !== undefined) closeSync(descriptor)
  }
}
