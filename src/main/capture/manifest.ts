import * as nodeFs from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { errorCodeSchema } from '../../shared/errors'

// The session manifest (CAP-03, docs/plan/02-capture.md section 5): the small JSON file that sits next
// to the `.part` files of one recording and says what they hold. Crash recovery (CAP-12) starts from
// it, so it must be valid at every instant, including right after a kill.
//
// How a write is made safe (`writeManifest`):
//   1. The new text goes to `manifest.json.tmp`, is flushed (`fsync`) and closed.
//   2. The temp file is renamed over `manifest.json`. A rename replaces the old file in one step, so
//      a reader, or a restart after a crash, sees the whole old manifest or the whole new one.
//   3. The folder is flushed (not on Windows, where a folder cannot be opened), so the rename itself
//      survives a power cut.
// A crash between 1 and 2 leaves a stray `manifest.json.tmp`. It is never read and the next write
// overwrites it. On Windows a rename can fail for a moment (EPERM, EACCES, EBUSY) because a virus
// scanner or an indexer holds the file open, so it is retried a few times.
//
// What the file claims. `tracks.<id>.bytes` and `chunks` count only what a `fdatasync` has made
// durable (the ChunkWriter flushes the data before it writes the manifest), so the file is a lower
// bound: the `.part` file may hold more, never less. Recovery remuxes whatever the `.part` file
// holds and uses the manifest for the story around it (when, what, which pauses).
//
// Times are wall-clock milliseconds since the epoch. `pauses[].mediaOffset` is how many
// milliseconds of media had been recorded when the pause began.
//
// This file stays free of Electron imports and of syntax that Node's type stripping rejects (no
// enums, no parameter properties), so the crash tests can run it in a child process.

export const MANIFEST_FILE = 'manifest.json'
export const MANIFEST_TMP_FILE = 'manifest.json.tmp'
export const MANIFEST_VERSION = 1

/** A manifest is a few KiB. A file over this size is not one, and is not read. */
export const MANIFEST_MAX_BYTES = 4 * 1024 * 1024

// ---------------------------------------------------------------------------------------------
// Tracks and states
// ---------------------------------------------------------------------------------------------

/**
 * The two MediaRecorder streams of a recording: `video` is the screen with the mixed audio, `audio`
 * is the audio-only sidecar that transcription reads (docs/plan/02 section 5).
 */
export const TRACK_IDS = ['video', 'audio'] as const

export type TrackId = (typeof TRACK_IDS)[number]

export function isTrackId(value: unknown): value is TrackId {
  return typeof value === 'string' && (TRACK_IDS as readonly string[]).includes(value)
}

/** The file each track is appended to, inside the session folder. */
export const TRACK_FILES: Readonly<Record<TrackId, string>> = {
  video: 'video.part.webm',
  audio: 'audio.part.webm',
}

/**
 * Where a session is in its life. The ChunkWriter moves between `recording` and `paused` on request
 * and ends in the state given to `close()`; the later states belong to the callers.
 *
 *   recording, paused   capture is running
 *   stopping            stop was requested, the last chunks are still arriving
 *   finalizing          the chunks are closed, ffmpeg is making `video.webm` and the WAV
 *   finalized           the finished files exist
 *   recovered           a recovery remux of the `.part` files finished
 *   error_disk          a write failed (disk full or I/O error); the `.part` files are kept
 *   error               any other failure; the `.part` files are kept
 */
export const SESSION_STATES = [
  'recording',
  'paused',
  'stopping',
  'finalizing',
  'finalized',
  'recovered',
  'error_disk',
  'error',
] as const

export type SessionState = (typeof SESSION_STATES)[number]

/**
 * The states in which the `.part` files are the only copy of the recording, so that a startup scan
 * should offer recovery (docs/plan/02 section 5 lists the first three; `finalizing` has the same
 * problem when the app dies during the remux).
 */
export const UNFINISHED_STATES = [
  'recording',
  'paused',
  'stopping',
  'finalizing',
  'error_disk',
  'error',
] as const satisfies readonly SessionState[]

export function isUnfinishedState(state: SessionState): boolean {
  return (UNFINISHED_STATES as readonly SessionState[]).includes(state)
}

// ---------------------------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------------------------

/** Milliseconds since the epoch, in the range a `Date` can hold. */
const epochMs = z.int().min(0).max(8_640_000_000_000_000)
const count = z.int().min(0)

/** A bare file name. No separator can get through, so a tampered manifest cannot leave its folder. */
const plainFileName = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/, 'must be a plain file name without a folder')

export const sourcesSchema = z.strictObject({
  /** What the video track shows. `null` for an audio-only recording. */
  video: z
    .strictObject({
      kind: z.enum(['screen', 'window', 'region']),
      /** What the person saw in the picker. Content: the library may show it, the log never does. */
      label: z.string().max(200).optional(),
      /** Size of the recorded frame in physical pixels. */
      width: z.int().positive().max(65_535).optional(),
      height: z.int().positive().max(65_535).optional(),
      frameRate: z.number().positive().max(240).optional(),
    })
    .nullable(),
  mic: z.boolean(),
  systemAudio: z.boolean(),
})

export type Sources = z.infer<typeof sourcesSchema>

export const trackSchema = z.strictObject({
  file: plainFileName,
  /** The MediaRecorder mime type, which names the codecs, for example `video/webm;codecs=vp9,opus`. */
  mimeType: z.string().min(1).max(200),
  /** Bytes of this track that are durable on disk. */
  bytes: count,
  /** Chunks that are durable on disk. */
  chunks: count,
})

export type TrackEntry = z.infer<typeof trackSchema>

export const pauseSchema = z.strictObject({
  /** Wall clock when the pause began. */
  wallStart: epochMs,
  /** Wall clock when it ended. `null` while the pause is still open. */
  wallEnd: epochMs.nullable(),
  /** Milliseconds of media recorded before the pause. */
  mediaOffset: count,
})

export type Pause = z.infer<typeof pauseSchema>

export const markerSchema = z.strictObject({
  /** Milliseconds of media before the marker: the time in the video, pauses left out. */
  atMs: count,
  /** Wall clock when it was added. */
  wallAt: epochMs,
})

export type Marker = z.infer<typeof markerSchema>

export const manifestErrorSchema = z.strictObject({
  code: errorCodeSchema,
  at: epochMs,
})

export type ManifestError = z.infer<typeof manifestErrorSchema>

export const manifestSchema = z.strictObject({
  schemaVersion: z.literal(MANIFEST_VERSION),
  /** Name of the session folder (`<ISO timestamp>-<short id>`). */
  sessionId: z.string().min(1).max(255),
  state: z.enum(SESSION_STATES),
  /** Wall clock when recording began. */
  startedAt: epochMs,
  /** When this version of the file was written. */
  updatedAt: epochMs,
  /** Wall clock of the newest chunk that is durable on disk, `null` before the first one. */
  lastChunkAt: epochMs.nullable(),
  /** Durable bytes of all tracks together. */
  bytes: count,
  sources: sourcesSchema,
  tracks: z
    .strictObject({ video: trackSchema.optional(), audio: trackSchema.optional() })
    .refine((tracks) => tracks.video !== undefined || tracks.audio !== undefined, {
      error: 'must hold at least one track',
    }),
  pauses: z.array(pauseSchema).max(20_000),
  /**
   * The markers of the ⋯ menu (`recording.addMarker`), in the order they were added. Absent in a
   * manifest of a session that has none, and in the manifests written before markers existed.
   */
  markers: z.array(markerSchema).max(10_000).optional(),
  /** Why the session is in `error_disk` or `error`, otherwise `null`. */
  error: manifestErrorSchema.nullable(),
})

export type Manifest = z.infer<typeof manifestSchema>

/**
 * The files of a session folder that KEYREC writes: the `.part` tracks and the manifest of the
 * capture, and what finishing or recovering makes of them (the video, `.webm` or `.mkv`, and the
 * 16 kHz WAV; service.ts and recovery.ts). What a discard moves to the trash.
 */
export function sessionFiles(dir: string): string[] {
  return [
    ...Object.values(TRACK_FILES),
    MANIFEST_FILE,
    MANIFEST_TMP_FILE,
    'video.webm',
    'video.mkv',
    'video.mp4',
    'audio-16k.wav',
  ].map((name) => join(dir, name))
}

/** What a caller may change in a live manifest. Everything else is the ChunkWriter's own. */
export interface ManifestPatch {
  readonly state?: SessionState
  readonly sources?: Sources
  /** Replaces the whole pause list. */
  readonly pauses?: readonly Pause[]
  /** Replaces the whole marker list. */
  readonly markers?: readonly Marker[]
  /** `null` clears the error. */
  readonly error?: ManifestError | null
}

const PATCHABLE = [
  'state',
  'sources',
  'pauses',
  'markers',
  'error',
] as const satisfies readonly (keyof Manifest & keyof ManifestPatch)[]

/**
 * A copy of `manifest` with `patch` applied and `updatedAt` set, validated as a whole. Throws a
 * ZodError (a caller bug) if the result is not a valid manifest. A key that is `undefined` in the
 * patch is left alone. The result shares nothing with the arguments.
 */
export function patchManifest(
  manifest: Manifest,
  patch: ManifestPatch,
  updatedAt: number = Date.now(),
): Manifest {
  const next: Record<string, unknown> = { ...manifest, updatedAt }
  for (const key of PATCHABLE) {
    const value = patch[key]
    if (value !== undefined) next[key] = value
  }
  return manifestSchema.parse(next)
}

export interface NewManifest {
  readonly sessionId: string
  /** Wall clock when recording begins. */
  readonly startedAt: number
  readonly sources: Sources
  /** The tracks that will be written, each with its MediaRecorder mime type. */
  readonly tracks: Readonly<Partial<Record<TrackId, { readonly mimeType: string }>>>
}

/** The manifest of a session that has just begun: `recording`, no bytes, no pauses. */
export function createManifest(input: NewManifest): Manifest {
  const tracks: Manifest['tracks'] = {}
  for (const id of TRACK_IDS) {
    const track = input.tracks[id]
    if (track !== undefined) {
      tracks[id] = { file: TRACK_FILES[id], mimeType: track.mimeType, bytes: 0, chunks: 0 }
    }
  }
  return manifestSchema.parse({
    schemaVersion: MANIFEST_VERSION,
    sessionId: input.sessionId,
    state: 'recording',
    startedAt: input.startedAt,
    updatedAt: input.startedAt,
    lastChunkAt: null,
    bytes: 0,
    sources: input.sources,
    tracks,
    pauses: [],
    error: null,
  })
}

// ---------------------------------------------------------------------------------------------
// File system access
// ---------------------------------------------------------------------------------------------

/**
 * The part of a `FileHandle` that is used here. The real handle fits it, and a test passes a
 * wrapper that injects faults (src/main/capture/faulty-fs.testkit.ts). Always pass `null` as the
 * position: a file opened for appending ignores it, and a new file is written from the start.
 */
export interface WritableFile {
  write(
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: null,
  ): Promise<{ bytesWritten: number }>
  datasync(): Promise<void>
  sync(): Promise<void>
  close(): Promise<void>
}

/** The part of `node:fs/promises` that manifests use. The default is the real module. */
export interface ManifestFs {
  mkdir(path: string, options: { recursive: true; mode: number }): Promise<unknown>
  open(path: string, flags: string, mode?: number): Promise<WritableFile>
  rename(from: string, to: string): Promise<void>
  rm(path: string, options: { force: true }): Promise<void>
  readFile(path: string, encoding: 'utf8'): Promise<string>
  stat(path: string): Promise<{ size: number }>
}

export interface ManifestIoOptions {
  readonly fs?: ManifestFs
  /** Default `process.platform`. Windows gets retries and skips the folder flush. */
  readonly platform?: NodeJS.Platform
  /** Waits between retries. Default `setTimeout`. */
  readonly sleep?: (ms: number) => Promise<void>
}

/** The `code` of a system error (`ENOSPC`), or `undefined`. */
export function errnoOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  return typeof error.code === 'string' ? error.code : undefined
}

/**
 * Writes all of `bytes`, repeating after a short write. A write that takes no bytes at all would
 * loop forever, so it is reported as a full disk instead.
 */
export async function writeFully(file: WritableFile, bytes: Uint8Array): Promise<void> {
  let offset = 0
  while (offset < bytes.byteLength) {
    const { bytesWritten } = await file.write(bytes, offset, bytes.byteLength - offset, null)
    if (bytesWritten <= 0) {
      throw Object.assign(new Error('ENOSPC: the file system accepted no bytes, write'), {
        code: 'ENOSPC',
        syscall: 'write',
      })
    }
    offset += bytesWritten
  }
}

/**
 * Flushes a folder so that the files created or renamed in it survive a power cut. It is a
 * best-effort step: Windows cannot open a folder, and some file systems refuse, and neither is a
 * reason to fail a recording.
 */
export async function syncDirectory(dir: string, options: ManifestIoOptions = {}): Promise<void> {
  if ((options.platform ?? process.platform) === 'win32') return
  const fs = options.fs ?? nodeFs
  let handle: WritableFile | undefined
  try {
    handle = await fs.open(dir, 'r')
    await handle.sync()
  } catch {
    // Not supported here. Nothing to do.
  }
  if (handle !== undefined) {
    try {
      await handle.close()
    } catch {
      // Nothing was written through this handle, so there is nothing to lose.
    }
  }
}

/** Errors that a Windows file operation raises while another program has the file open for a moment. */
const TRANSIENT_ON_WINDOWS: ReadonlySet<string> = new Set(['EPERM', 'EACCES', 'EBUSY'])

/** Waits between attempts: about one second in all. */
const RETRY_DELAYS_MS = [10, 20, 40, 80, 160, 200, 200, 200] as const

async function retryOnWindows<T>(
  operation: () => Promise<T>,
  options: ManifestIoOptions,
): Promise<T> {
  const windows = (options.platform ?? process.platform) === 'win32'
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)))
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await operation()
    } catch (error) {
      const delay = RETRY_DELAYS_MS[attempt]
      if (!windows || delay === undefined || !TRANSIENT_ON_WINDOWS.has(errnoOf(error) ?? '')) {
        throw error
      }
      await sleep(delay)
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------

export type ManifestProblem =
  'missing' | 'unreadable' | 'too-large' | 'invalid-json' | 'unsupported-version' | 'invalid'

export type ManifestReadResult =
  | { readonly ok: true; readonly manifest: Manifest }
  | {
      readonly ok: false
      readonly problem: ManifestProblem
      /** One line for the log. It holds no file content. */
      readonly message: string
      /** The error behind the problem, when there is one. */
      readonly cause?: unknown
    }

function problem(
  kind: ManifestProblem,
  message: string,
  cause?: unknown,
): Extract<ManifestReadResult, { ok: false }> {
  return cause === undefined
    ? { ok: false, problem: kind, message }
    : { ok: false, problem: kind, message, cause }
}

function describeIssues(error: z.ZodError): string {
  const shown = error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.join('.') || '(manifest)'}: ${issue.message}`)
  const more = error.issues.length - shown.length
  return `The manifest is not valid: ${shown.join('; ')}${more > 0 ? ` (and ${String(more)} more)` : ''}`
}

/**
 * Reads and validates `<dir>/manifest.json`. It never throws: a manifest that is missing or broken
 * is a normal finding of a startup scan, so it comes back as a result with the reason. A stray
 * `manifest.json.tmp` is ignored.
 */
export async function readManifest(
  dir: string,
  options: ManifestIoOptions = {},
): Promise<ManifestReadResult> {
  const fs = options.fs ?? nodeFs
  const path = join(dir, MANIFEST_FILE)
  let text: string
  try {
    const { size } = await fs.stat(path)
    if (size > MANIFEST_MAX_BYTES) return problem('too-large', 'The manifest file is too large')
    text = await fs.readFile(path, 'utf8')
  } catch (cause) {
    const code = errnoOf(cause)
    return code === 'ENOENT' || code === 'ENOTDIR'
      ? problem('missing', 'There is no manifest in the session folder', cause)
      : problem('unreadable', 'The manifest could not be read', cause)
  }
  // The file may have grown between the size check and the read.
  if (text.length > MANIFEST_MAX_BYTES)
    return problem('too-large', 'The manifest file is too large')

  let json: unknown
  try {
    // A byte order mark is what some editors add when a person fixes a file by hand.
    json = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
  } catch (cause) {
    return problem('invalid-json', 'The manifest is not valid JSON', cause)
  }

  if (
    typeof json === 'object' &&
    json !== null &&
    'schemaVersion' in json &&
    typeof json.schemaVersion === 'number' &&
    json.schemaVersion !== MANIFEST_VERSION
  ) {
    return problem(
      'unsupported-version',
      `The manifest has schema version ${String(json.schemaVersion)}, this build reads ${String(MANIFEST_VERSION)}`,
    )
  }
  const parsed = manifestSchema.safeParse(json)
  return parsed.success
    ? { ok: true, manifest: parsed.data }
    : problem('invalid', describeIssues(parsed.error), parsed.error)
}

// ---------------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------------

/**
 * Writes `<dir>/manifest.json` atomically (see the top of this file). Rejects with the system error
 * when a step fails; `manifest.json` then still holds the previous version and the temp file is
 * removed. Throws a ZodError, before touching the disk, for a manifest that is not valid.
 *
 * Calls for one folder must not overlap: they share the temp file name. The ChunkWriter queues them.
 */
export async function writeManifest(
  dir: string,
  manifest: Manifest,
  options: ManifestIoOptions = {},
): Promise<void> {
  const fs = options.fs ?? nodeFs
  // The text is made here, in one go, so that a manifest that changes while the write is under way
  // cannot end up half in the file.
  const bytes = Buffer.from(`${JSON.stringify(manifestSchema.parse(manifest), null, 2)}\n`, 'utf8')
  const temp = join(dir, MANIFEST_TMP_FILE)

  let handle: WritableFile | undefined
  try {
    handle = await retryOnWindows(() => fs.open(temp, 'w', 0o600), options)
    await writeFully(handle, bytes)
    await handle.sync()
    const finished = handle
    handle = undefined
    await finished.close()
    await retryOnWindows(() => fs.rename(temp, join(dir, MANIFEST_FILE)), options)
  } catch (error) {
    if (handle !== undefined) {
      try {
        await handle.close()
      } catch {
        // The original error is the one to report.
      }
    }
    try {
      await fs.rm(temp, { force: true })
    } catch {
      // A stray temp file is harmless, see the top of this file.
    }
    throw error
  }
  await syncDirectory(dir, options)
}
