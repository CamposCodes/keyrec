import { fork } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, onTestFinished } from 'vitest'
import { parseChunks, type ParsedChunks } from '../../../../src/main/capture/chunks.testkit'
import {
  readManifest,
  TRACK_IDS,
  type Manifest,
  type TrackId,
} from '../../../../src/main/capture/manifest'

// Helpers of the CAP-03 integration tests: run the writer in a child process that the test can kill,
// and check what a session folder holds afterwards.

// ---------------------------------------------------------------------------------------------
// What the child is told, and what it says back
// ---------------------------------------------------------------------------------------------

/** Where the child ends itself with SIGKILL, so that a test can crash the writer at an exact point. */
export interface CrashPoint {
  /**
   * `torn-chunk`: chunk `nth` of the video track is half written. `torn-manifest`: the `nth`
   * manifest (0 is the first one, written at open) is half written to its temp file.
   * `before-rename`: the temp file of manifest `nth` is complete, and is not yet renamed.
   * `after-flush`: right after the `nth` flush of the video file, before the manifest records it.
   */
  readonly at: 'torn-chunk' | 'torn-manifest' | 'before-rename' | 'after-flush'
  readonly nth: number
}

export interface ChildConfig {
  readonly dir: string
  readonly seed: number
  /** Chunks per track to write before closing. 0: go on until killed. */
  readonly chunks: number
  /** Range of the payload of a chunk, in bytes. */
  readonly minBytes: number
  readonly maxBytes: number
  /** Milliseconds between one pair of chunks and the next. */
  readonly pauseMs: number
  readonly syncIntervalMs: number
  /** Pauses to put in the manifest: each is about 100 bytes, which makes writing it take a while. */
  readonly pauses: number
  readonly crash?: CrashPoint
}

export type ChildMessage =
  | { readonly type: 'open' }
  | { readonly type: 'written'; readonly track: TrackId; readonly index: number }
  | { readonly type: 'failed'; readonly track: TrackId; readonly index: number }
  | { readonly type: 'closed' }
  | { readonly type: 'error'; readonly message: string }

export const DEFAULT_CHILD: Omit<ChildConfig, 'dir'> = {
  seed: 1,
  chunks: 0,
  minBytes: 500,
  maxBytes: 10_000,
  pauseMs: 5,
  syncIntervalMs: 15,
  pauses: 0,
}

// ---------------------------------------------------------------------------------------------
// Running the child
// ---------------------------------------------------------------------------------------------

const CHILD_SCRIPT = join(import.meta.dirname, 'writer-child.ts')
const HOOK_URL = pathToFileURL(join(import.meta.dirname, 'register-ts.mjs')).href

export interface ChildExit {
  readonly code: number | null
  readonly signal: NodeJS.Signals | null
}

export interface ChildRun {
  readonly messages: readonly ChildMessage[]
  /** What the child printed to stderr, for the message of a failed test. */
  stderr(): string
  /** Resolves when `condition` holds for the messages so far. Rejects if the child exits first or time runs out. */
  waitFor(
    condition: (messages: readonly ChildMessage[]) => boolean,
    what: string,
    timeoutMs?: number,
  ): Promise<void>
  /** Waits for the child to exit by itself (for a child that crashes on purpose). Rejects if it does not within `timeoutMs`. */
  waitForExit(timeoutMs?: number): Promise<ChildExit>
  /** Sends SIGKILL, as the OS does to a process that crashes, and waits for the exit. */
  kill(): Promise<ChildExit>
  readonly exited: Promise<ChildExit>
}

/** Starts the writer in a child process. The child is killed when the test ends, whatever happens. */
export function runChild(config: ChildConfig): ChildRun {
  const child = fork(CHILD_SCRIPT, [], {
    // The hook lets Node follow the app's extensionless imports. See register-ts.mjs.
    execArgv: ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--import', HOOK_URL],
    env: { ...process.env, KEYREC_CHILD: JSON.stringify(config) },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  })
  const messages: ChildMessage[] = []
  let stderr = ''
  child.on('message', (message: ChildMessage) => {
    messages.push(message)
  })
  child.stderr?.setEncoding('utf8')
  child.stderr?.on('data', (text: string) => {
    stderr = (stderr + text).slice(-4_000)
  })

  let exit: ChildExit | undefined
  const exited = new Promise<ChildExit>((resolve) => {
    child.once('exit', (code, signal) => {
      exit = { code, signal }
      resolve(exit)
    })
  })
  onTestFinished(async () => {
    if (exit === undefined) child.kill('SIGKILL')
    await exited
  })

  return {
    messages,
    stderr: () => stderr,
    exited,
    async waitFor(condition, what, timeoutMs = 45_000) {
      const deadline = Date.now() + timeoutMs
      while (!condition(messages)) {
        if (exit !== undefined) {
          throw new Error(
            `The child exited (code ${String(exit.code)}, signal ${String(exit.signal)}) before ${what}.\n${stderr}`,
          )
        }
        if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.\n${stderr}`)
        await new Promise<void>((resolve) => setTimeout(resolve, 3))
      }
    },
    async waitForExit(timeoutMs = 45_000) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new Error(`The child had not exited after ${String(timeoutMs)} ms: it did not reach its crash point.
${stderr}`),
          )
        }, timeoutMs)
      })
      try {
        return await Promise.race([exited, timeout])
      } finally {
        clearTimeout(timer)
      }
    },
    async kill() {
      if (exit === undefined) child.kill('SIGKILL')
      return exited
    },
  }
}

/** The number of chunks of each track that the child said it had written. */
export function acknowledged(messages: readonly ChildMessage[]): Record<TrackId, number> {
  const counts: Record<TrackId, number> = { video: 0, audio: 0 }
  for (const message of messages) {
    if (message.type === 'written')
      counts[message.track] = Math.max(counts[message.track], message.index + 1)
  }
  return counts
}

// ---------------------------------------------------------------------------------------------
// Looking at what is left
// ---------------------------------------------------------------------------------------------

export interface SessionReport {
  readonly manifest: Manifest
  /** The track files as read back, with what `parseChunks` found in them. */
  readonly tracks: Readonly<
    Partial<Record<TrackId, { readonly size: number; readonly parsed: ParsedChunks }>>
  >
  /** Names in the folder. */
  readonly files: readonly string[]
}

/**
 * Checks that a session folder is in a state that recovery can start from, whatever happened to the
 * writer, and returns what it found. It fails the test if
 *  - the manifest is missing or not valid;
 *  - a track file holds anything but chunk 0, 1, 2 ... in order, with only the last one possibly cut
 *    short (`parseChunks` throws);
 *  - the manifest claims more than the file holds, in bytes or in whole chunks;
 *  - a chunk that the child said it had written (`written`, when given) is not in its file.
 */
export async function inspectSession(
  dir: string,
  written: Partial<Record<TrackId, number>> = {},
): Promise<SessionReport> {
  const result = await readManifest(dir)
  if (!result.ok) {
    throw new Error(`The manifest did not survive: ${result.problem}: ${result.message}`)
  }
  const manifest = result.manifest

  const tracks: { -readonly [Id in TrackId]?: { size: number; parsed: ParsedChunks } } = {}
  let claimed = 0
  for (const id of TRACK_IDS) {
    const entry = manifest.tracks[id]
    if (entry === undefined) continue
    const bytes = new Uint8Array(await readFile(join(dir, entry.file)))
    const parsed = parseChunks(bytes, id)
    expect(entry.bytes, `${id}: bytes claimed by the manifest`).toBeLessThanOrEqual(
      bytes.byteLength,
    )
    expect(entry.chunks, `${id}: chunks claimed by the manifest`).toBeLessThanOrEqual(
      parsed.complete,
    )
    expect(parsed.complete, `${id}: chunks the child had written`).toBeGreaterThanOrEqual(
      written[id] ?? 0,
    )
    claimed += entry.bytes
    tracks[id] = { size: bytes.byteLength, parsed }
  }
  expect(manifest.bytes, 'bytes claimed in all').toBe(claimed)
  return { manifest, tracks, files: (await readdir(dir)).sort() }
}
