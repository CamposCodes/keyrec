import * as nodeFs from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'
import { describeErrorCode, KeyrecError } from '../../shared/errors'
import { createLogger, type Logger } from '../log'
import {
  createManifest,
  errnoOf,
  isTrackId,
  MANIFEST_FILE,
  MANIFEST_TMP_FILE,
  patchManifest,
  syncDirectory,
  TRACK_FILES,
  TRACK_IDS,
  writeFully,
  writeManifest,
  type Manifest,
  type ManifestFs,
  type ManifestIoOptions,
  type ManifestPatch,
  type SessionState,
  type Sources,
  type TrackId,
  type WritableFile,
} from './manifest'

// The ChunkWriter (CAP-03, docs/plan/02-capture.md section 5): the main-process end of the capture
// pipeline. The capture renderer sends every MediaRecorder chunk over IPC, and this class puts the
// bytes on disk so that a crash loses almost nothing. One writer owns one session folder:
//
//   <dir>/manifest.json     what the files hold (src/main/capture/manifest.ts)
//   <dir>/video.part.webm   the `video` track, chunks appended in the order they arrived
//   <dir>/audio.part.webm   the `audio` track
//
// Use (CAP-09 owns the lifecycle, CAP-06 feeds the chunks):
//
//   const writer = await ChunkWriter.open({ dir, sources, tracks: { video: { mimeType }, audio: { mimeType } } })
//   writer.onError(() => { /* stop the recorders, then */ void writer.close() })
//   writer.onBackpressure((event) => { /* 'critical': pause the recorders; 'ok': they may resume */ })
//   ipcMain.on('capture:chunk', (_event, track, bytes) => void writer.write(track, bytes))
//   await writer.update({ state: 'paused', pauses })    // on pause, resume and stop
//   await writer.close({ state: 'finalizing' })         // after the last chunk
//
// Always call `close()`, also after an error: it is what releases the files. A file handle that is
// dropped without being closed is closed by the garbage collector, with a warning in Node 24 and as
// an error from Node 26. Recovery (CAP-12) then needs only `readManifest(dir)` and the part files.
//
// Guarantees
//  - Order. Each track has one queue, so its chunks reach the file in the order `write()` was
//    called, even when the calls are not awaited. Call `write()` synchronously in the IPC handler:
//    an `await` before it can reorder two messages.
//  - No part file without a manifest. The manifest is written first, before any part file exists.
//  - Durability. Every `syncIntervalMs` (5 s) the writer `fdatasync`s each track that has new data
//    and only then rewrites the manifest, so the manifest never claims bytes that are not on disk
//    (`tracks.<id>.bytes` is a lower bound). `update()`, `flush()` and `close()` do the same at
//    once: call `update()` on pause, resume and stop. A killed process loses nothing that the OS
//    had accepted, and a power cut loses at most the last interval. (`fdatasync` on macOS does not
//    ask the drive to empty its own cache. That only matters for a power cut.)
//  - Atomic manifest. A kill at any instant leaves a valid manifest, because it is replaced by a
//    rename. Recovery (CAP-12) only needs `readManifest`.
//  - A failure is final and loud. A write or a sync that fails (disk full, I/O error) stops the
//    writer for good: the failing chunk and every queued or later one reject with the same
//    `KeyrecError('CAP_E_DISK')`, `onError` listeners are called once, and the files stay as they
//    were. The caller stops the recorders and calls `close()`, which flushes what is on disk and
//    records `error_disk` in the manifest if the disk still allows it.
//  - Memory is bounded by the caller. The chunks of a slow disk wait in memory. At 64 MiB
//    `onBackpressure` says `warn`, at 256 MiB it says `critical` (code CAP_E_DISK_SLOW) and the
//    capture should pause itself. Nothing is dropped. The level falls back, with some slack, when
//    the queue drains, and the listener hears `ok`, so the capture may resume.
//
// Ownership. The writer keeps a reference to each chunk until it is written: do not modify a chunk
// after passing it. Chunks from IPC are fresh buffers, so this costs nothing.
//
// Testing. `fs` is the seam for fault injection: src/main/capture/faulty-fs.testkit.ts wraps the
// real module and fails or delays chosen calls. One chunk is one `write` call on the file (more only
// after a short write), so a test can count chunks by counting calls.
//
// This file stays free of Electron imports and of syntax that Node's type stripping rejects (no
// enums, no parameter properties), so the crash tests can run it in a child process.

export const DEFAULT_SYNC_INTERVAL_MS = 5_000
export const DEFAULT_WARN_QUEUED_BYTES = 64 * 1024 * 1024
export const DEFAULT_CRITICAL_QUEUED_BYTES = 256 * 1024 * 1024

/** Recordings are private: the files are for the owner, as the log is. */
const FILE_MODE = 0o600
const DIR_MODE = 0o700

/** The part of `node:fs/promises` that the writer uses. The default is the real module. */
export interface ChunkWriterFs extends ManifestFs {
  rmdir(path: string): Promise<void>
}

export interface ChunkWriterOptions {
  /** Absolute path of the session folder. It is created if it is missing. */
  readonly dir: string
  readonly sources: Sources
  /** The tracks to write, each with its MediaRecorder mime type. */
  readonly tracks: Readonly<Partial<Record<TrackId, { readonly mimeType: string }>>>
  /** Wall clock (ms since the epoch) when recording began. Default: now. */
  readonly startedAt?: number
  /** How often data is flushed and the manifest rewritten. Default 5 s. */
  readonly syncIntervalMs?: number
  /** Queued bytes above which `onBackpressure` says `warn`. Default 64 MiB. */
  readonly warnQueuedBytes?: number
  /** Queued bytes above which `onBackpressure` says `critical`. Default 256 MiB. */
  readonly criticalQueuedBytes?: number
  /** Default: the real file system. */
  readonly fs?: ChunkWriterFs
  /** Default: `createLogger('capture.chunk-writer')`. */
  readonly log?: Logger
  /** Wall clock in ms. Default `Date.now`. */
  readonly now?: () => number
  /** Default `process.platform`. */
  readonly platform?: NodeJS.Platform
  /** Waits between retries of a rename on Windows. Default `setTimeout`. */
  readonly sleep?: (ms: number) => Promise<void>
}

export type PressureLevel = 'ok' | 'warn' | 'critical'

export interface BackpressureEvent {
  /**
   * `warn`: chunks are queuing up. `critical`: the disk cannot keep up, pause the capture. `ok`: the
   * queue has drained, the capture may resume.
   */
  readonly level: PressureLevel
  readonly queuedBytes: number
  /** Set with `critical`, for the message the person sees. */
  readonly code?: 'CAP_E_DISK_SLOW'
}

export interface TrackStats {
  /** Bytes written to the file (the OS has them), whole chunks only. */
  readonly appendedBytes: number
  readonly appendedChunks: number
  /** Bytes covered by the last `fdatasync`, which is what the manifest says. */
  readonly durableBytes: number
}

export interface ChunkWriterStats {
  /** Bytes of chunks that were passed in and are not yet written. */
  readonly queuedBytes: number
  readonly appendedBytes: number
  readonly durableBytes: number
  readonly tracks: Readonly<Partial<Record<TrackId, TrackStats>>>
  /** Wall clock of the newest chunk written (not necessarily durable yet). */
  readonly lastChunkAt: number | null
  readonly pressure: PressureLevel
}

export interface CloseOptions {
  /** The state to leave in the manifest. Default: the state it has. After a failure it is `error_disk`. */
  readonly state?: SessionState
}

export interface ChunkWriterSummary {
  /** The manifest as the writer left it. */
  readonly manifest: Manifest
  /** The failure that finished the writer, if there was one. */
  readonly error: KeyrecError | undefined
  /** False when the final manifest could not be written. The file on disk is then the previous, still valid one. */
  readonly manifestWritten: boolean
}

type Phase = 'open' | 'closing' | 'closed'

interface TrackState {
  readonly id: TrackId
  readonly mimeType: string
  readonly file: WritableFile
  /** The end of this track's queue. It never rejects. */
  tail: Promise<void>
  appendedBytes: number
  appendedChunks: number
  lastAppendAt: number | null
  durableBytes: number
  durableChunks: number
  durableAt: number | null
  /** The file system refused `fdatasync` as unsupported: keep writing without it. */
  syncUnavailable: boolean
}

/** Errors that mean the disk is full or broken, as opposed to a file that is momentarily locked. */
const DISK_ERRNOS: ReadonlySet<string> = new Set(['ENOSPC', 'EDQUOT', 'EIO', 'EFBIG'])

/** Errors of a file system that has no `fdatasync`, such as some network or FUSE mounts. */
const SYNC_UNSUPPORTED_ERRNOS: ReadonlySet<string> = new Set([
  'EINVAL',
  'ENOTSUP',
  'EOPNOTSUPP',
  'ENOSYS',
])

function isDiskErrno(error: unknown): boolean {
  return DISK_ERRNOS.has(errnoOf(error) ?? '')
}

function isSyncUnsupported(error: unknown): boolean {
  return SYNC_UNSUPPORTED_ERRNOS.has(errnoOf(error) ?? '')
}

/** `CAP_E_DISK` for a failed file operation. The details hold no path, so they are safe to log. */
function diskError(
  cause: unknown,
  operation: string,
  details: Readonly<Record<string, unknown>> = {},
): KeyrecError {
  const errno = errnoOf(cause)
  return new KeyrecError(
    'CAP_E_DISK',
    `${describeErrorCode('CAP_E_DISK')} [${operation}, ${errno ?? 'no errno'}]`,
    { cause, details: { operation, errno, ...details } },
  )
}

function ignore(): void {
  // Deliberately empty: the error was reported another way (see `fail`), or does not matter.
}

/** A promise that is already rejected and already handled, so that an ignored result is not an unhandled rejection. */
function rejected(error: unknown): Promise<never> {
  const promise = Promise.reject(error instanceof Error ? error : new Error(String(error)))
  promise.catch(ignore)
  return promise
}

/** For an error message about a track name that is wrong. It must not throw, whatever it is given (a Symbol would). */
function describeTrack(track: unknown): string {
  return typeof track === 'string' ? JSON.stringify(track.slice(0, 40)) : `(${typeof track})`
}

function toBytes(chunk: unknown): Uint8Array | undefined {
  // `isView` and the `ArrayBuffer` check also accept a value from another JavaScript realm.
  if (ArrayBuffer.isView(chunk)) {
    return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
  }
  if (chunk instanceof ArrayBuffer) return new Uint8Array(chunk)
  return undefined
}

const PRESSURE_RANK: Readonly<Record<PressureLevel, number>> = { ok: 0, warn: 1, critical: 2 }

/**
 * Up is immediate. Down needs the queue to fall to half of the mark it crossed, so that a queue that
 * hovers around a mark does not flip the capture between paused and running.
 */
function nextPressure(
  current: PressureLevel,
  queued: number,
  warn: number,
  critical: number,
): PressureLevel {
  const up: PressureLevel = queued > critical ? 'critical' : queued > warn ? 'warn' : 'ok'
  if (PRESSURE_RANK[up] > PRESSURE_RANK[current]) return up
  const down: PressureLevel =
    queued <= warn / 2 ? 'ok' : queued <= critical / 2 ? 'warn' : 'critical'
  return PRESSURE_RANK[down] < PRESSURE_RANK[current] ? down : current
}

export class ChunkWriter {
  /**
   * Creates the session folder if needed, writes the first manifest, then opens a new file for each
   * track. It refuses a folder that already holds a manifest or a part file, so two recordings can
   * never share a file. Rejects with `CAP_E_DISK` if anything fails, after removing what it made.
   * Throws a TypeError for options that are wrong (a bug of the caller).
   */
  static async open(options: ChunkWriterOptions): Promise<ChunkWriter> {
    const writer = new ChunkWriter(options)
    await writer.start()
    return writer
  }

  readonly dir: string
  readonly sessionId: string

  private readonly fs: ChunkWriterFs
  private readonly io: ManifestIoOptions
  private readonly log: Logger
  private readonly now: () => number
  private readonly syncIntervalMs: number
  private readonly warnBytes: number
  private readonly criticalBytes: number
  private readonly trackMimeTypes: ReadonlyMap<TrackId, string>
  private readonly tracks = new Map<TrackId, TrackState>()
  private readonly errorListeners = new Set<(error: KeyrecError) => void>()
  private readonly pressureListeners = new Set<(event: BackpressureEvent) => void>()
  /** Paths this writer made, removed again if `open` fails. */
  private readonly created: string[] = []

  private manifest: Manifest
  /** The manifest holds something that is not on disk yet. */
  private manifestDirty = false
  private manifestFailures = 0
  private manifestTail: Promise<void> = Promise.resolve()
  private checkpointTail: Promise<void> = Promise.resolve()
  private tickRunning = false
  private timer: ReturnType<typeof setInterval> | undefined
  private phase: Phase = 'open'
  private failure: KeyrecError | undefined
  private queuedBytes = 0
  private pressure: PressureLevel = 'ok'
  private closing: Promise<ChunkWriterSummary> | undefined
  private createdDir = false

  private constructor(options: ChunkWriterOptions) {
    if (!isAbsolute(options.dir)) {
      throw new TypeError('ChunkWriter needs an absolute session folder')
    }
    this.syncIntervalMs = options.syncIntervalMs ?? DEFAULT_SYNC_INTERVAL_MS
    this.warnBytes = options.warnQueuedBytes ?? DEFAULT_WARN_QUEUED_BYTES
    this.criticalBytes = options.criticalQueuedBytes ?? DEFAULT_CRITICAL_QUEUED_BYTES
    if (!(this.syncIntervalMs > 0) || !Number.isFinite(this.syncIntervalMs)) {
      throw new TypeError('syncIntervalMs must be a positive number')
    }
    if (!(this.warnBytes > 0) || !(this.criticalBytes >= this.warnBytes)) {
      throw new TypeError('The queue marks must satisfy 0 < warnQueuedBytes <= criticalQueuedBytes')
    }
    for (const key of Object.keys(options.tracks)) {
      if (!isTrackId(key)) throw new TypeError(`Unknown track ${describeTrack(key)}`)
    }
    const mimeTypes = new Map<TrackId, string>()
    for (const id of TRACK_IDS) {
      const track = options.tracks[id]
      if (track !== undefined) mimeTypes.set(id, track.mimeType)
    }
    if (mimeTypes.size === 0) throw new TypeError('ChunkWriter needs at least one track')

    this.dir = options.dir
    this.sessionId = basename(options.dir)
    this.fs = options.fs ?? nodeFs
    this.io = { fs: this.fs, platform: options.platform, sleep: options.sleep }
    this.now = options.now ?? Date.now
    this.log = options.log ?? createLogger('capture.chunk-writer')
    this.trackMimeTypes = mimeTypes
    this.manifest = createManifest({
      sessionId: this.sessionId,
      startedAt: options.startedAt ?? this.now(),
      sources: options.sources,
      tracks: options.tracks,
    })
  }

  // -------------------------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------------------------

  /**
   * Queues a chunk for `track`. The returned promise settles when the chunk is written to the file
   * (in the OS, not yet flushed to the drive) or when it could not be. It is safe to ignore it:
   * a failure is also reported to `onError` listeners, and an ignored rejection is not an unhandled
   * one. It never throws. An empty chunk is ignored.
   */
  write(track: TrackId, chunk: Uint8Array | ArrayBuffer): Promise<void> {
    const state = isTrackId(track) ? this.tracks.get(track) : undefined
    if (state === undefined) {
      return rejected(new TypeError(`This writer has no ${describeTrack(track)} track`))
    }
    const data = toBytes(chunk)
    if (data === undefined) {
      return rejected(new TypeError('A chunk must be a Uint8Array or an ArrayBuffer'))
    }
    if (this.failure !== undefined) return rejected(this.failure)
    if (this.phase !== 'open') return rejected(new Error('The ChunkWriter is closed'))
    const size = data.byteLength
    if (size === 0) return Promise.resolve()

    this.queuedBytes += size
    this.updatePressure()
    const result = this.enqueue(state, () => this.append(state, data)).finally(() => {
      this.queuedBytes -= size
      this.updatePressure()
    })
    result.catch(ignore)
    return result
  }

  /**
   * Applies `patch` to the manifest, then makes everything written so far durable and records it:
   * a durability point. Call it on pause, resume and stop. Rejects with a ZodError, changing
   * nothing, if the patch does not make a valid manifest; rejects with the failure if the writer
   * failed; rejects with `CAP_E_DISK` if the manifest could not be written (the writer goes on).
   */
  update(patch: ManifestPatch): Promise<void> {
    if (this.failure !== undefined) return rejected(this.failure)
    if (this.phase !== 'open') return rejected(new Error('The ChunkWriter is closed'))
    try {
      this.manifest = patchManifest(this.manifest, patch, this.now())
    } catch (error) {
      return rejected(error)
    }
    this.manifestDirty = true
    return this.checkpoint(false)
  }

  /** Waits until everything written so far is durable and in the manifest. */
  flush(): Promise<void> {
    if (this.failure !== undefined) return rejected(this.failure)
    if (this.phase !== 'open') return rejected(new Error('The ChunkWriter is closed'))
    return this.checkpoint(false)
  }

  /**
   * Writes the chunks that are still queued, makes them durable, records the final state in the
   * manifest and closes the files. It does not reject: a failure comes back in the summary. It can
   * be called again and returns the same result. A chunk passed after `close()` rejects.
   */
  close(options: CloseOptions = {}): Promise<ChunkWriterSummary> {
    this.closing ??= this.finish(options)
    return this.closing
  }

  /** Calls `listener` once, when the writer fails. Returns the function that unsubscribes. */
  onError(listener: (error: KeyrecError) => void): () => void {
    this.errorListeners.add(listener)
    return () => {
      this.errorListeners.delete(listener)
    }
  }

  /** Calls `listener` when the queue of chunks that wait for the disk crosses a level. Returns the function that unsubscribes. */
  onBackpressure(listener: (event: BackpressureEvent) => void): () => void {
    this.pressureListeners.add(listener)
    return () => {
      this.pressureListeners.delete(listener)
    }
  }

  /** The failure that finished the writer, or `undefined`. */
  get error(): KeyrecError | undefined {
    return this.failure
  }

  /** A copy of the manifest as the writer holds it: what the next checkpoint will write. */
  snapshot(): Manifest {
    return structuredClone(this.manifest)
  }

  stats(): ChunkWriterStats {
    const tracks: Partial<Record<TrackId, TrackStats>> = {}
    let appendedBytes = 0
    let durableBytes = 0
    let lastChunkAt: number | null = null
    for (const track of this.tracks.values()) {
      tracks[track.id] = {
        appendedBytes: track.appendedBytes,
        appendedChunks: track.appendedChunks,
        durableBytes: track.durableBytes,
      }
      appendedBytes += track.appendedBytes
      durableBytes += track.durableBytes
      if (track.lastAppendAt !== null) {
        lastChunkAt =
          lastChunkAt === null ? track.lastAppendAt : Math.max(lastChunkAt, track.lastAppendAt)
      }
    }
    return {
      queuedBytes: this.queuedBytes,
      appendedBytes,
      durableBytes,
      tracks,
      lastChunkAt,
      pressure: this.pressure,
    }
  }

  // -------------------------------------------------------------------------------------------
  // Opening
  // -------------------------------------------------------------------------------------------

  private async start(): Promise<void> {
    try {
      const first = await this.fs.mkdir(this.dir, { recursive: true, mode: DIR_MODE })
      this.createdDir = first !== undefined
      await this.assertNoManifest()
      // The manifest comes first: a part file never exists without one.
      this.created.push(join(this.dir, MANIFEST_FILE), join(this.dir, MANIFEST_TMP_FILE))
      await writeManifest(this.dir, this.manifest, this.io)
      for (const [id, mimeType] of this.trackMimeTypes) {
        const path = join(this.dir, TRACK_FILES[id])
        // 'ax': append-only, and fail if the file exists, so that nothing is ever mixed into old data.
        const file = await this.fs.open(path, 'ax', FILE_MODE)
        this.created.push(path)
        this.tracks.set(id, {
          id,
          mimeType,
          file,
          tail: Promise.resolve(),
          appendedBytes: 0,
          appendedChunks: 0,
          lastAppendAt: null,
          durableBytes: 0,
          durableChunks: 0,
          durableAt: null,
          syncUnavailable: false,
        })
      }
      await syncDirectory(this.dir, this.io)
    } catch (cause) {
      await this.abandon()
      throw diskError(cause, 'open')
    }

    this.log.info('recording session opened', {
      session: this.sessionId,
      tracks: [...this.tracks.keys()],
    })
    const timer = setInterval(() => {
      void this.tick()
    }, this.syncIntervalMs)
    // The writer must not keep the process alive. The capture service closes it.
    timer.unref()
    this.timer = timer
  }

  private async assertNoManifest(): Promise<void> {
    try {
      await this.fs.stat(join(this.dir, MANIFEST_FILE))
    } catch (cause) {
      if (errnoOf(cause) === 'ENOENT') return
      throw cause
    }
    throw Object.assign(new Error('EEXIST: the session folder already has a manifest'), {
      code: 'EEXIST',
    })
  }

  /** Undoes a failed `open`: closes the files and removes what this writer made. */
  private async abandon(): Promise<void> {
    for (const track of this.tracks.values()) await this.closeFile(track)
    for (const path of this.created.reverse()) {
      try {
        await this.fs.rm(path, { force: true })
      } catch {
        // Whatever stays is an empty, recoverable session at worst.
      }
    }
    if (this.createdDir) {
      try {
        await this.fs.rmdir(this.dir)
      } catch {
        // It is not empty, so it is not ours to remove.
      }
    }
  }

  // -------------------------------------------------------------------------------------------
  // Writing
  // -------------------------------------------------------------------------------------------

  /** Runs `operation` after everything already queued on `track`. */
  private enqueue<T>(track: TrackState, operation: () => Promise<T>): Promise<T> {
    const run = track.tail.then(operation)
    track.tail = run.then(ignore, ignore)
    return run
  }

  private async append(track: TrackState, data: Uint8Array): Promise<void> {
    // After a failure the disk gets no more work from the queue.
    if (this.failure !== undefined) throw this.failure
    try {
      await writeFully(track.file, data)
    } catch (cause) {
      throw this.fail(diskError(cause, 'write', { track: track.id, chunk: track.appendedChunks }))
    }
    track.appendedBytes += data.byteLength
    track.appendedChunks += 1
    track.lastAppendAt = this.now()
  }

  /**
   * Records the first failure and tells the listeners. Returns the failure to throw: the first one,
   * also when a later operation fails too.
   */
  private fail(error: KeyrecError): KeyrecError {
    if (this.failure !== undefined) return this.failure
    this.failure = error
    this.log.error('writing the recording failed', {
      code: error.code,
      err: error,
      session: this.sessionId,
      ...error.details,
    })
    for (const listener of [...this.errorListeners]) {
      try {
        listener(error)
      } catch (listenerError) {
        this.log.warn('an error listener threw', { err: listenerError, session: this.sessionId })
      }
    }
    return error
  }

  private updatePressure(): void {
    if (this.failure !== undefined) return
    const level = nextPressure(this.pressure, this.queuedBytes, this.warnBytes, this.criticalBytes)
    if (level === this.pressure) return
    this.pressure = level
    const event: BackpressureEvent =
      level === 'critical'
        ? { level, queuedBytes: this.queuedBytes, code: 'CAP_E_DISK_SLOW' }
        : { level, queuedBytes: this.queuedBytes }
    const fields = { session: this.sessionId, level, queuedBytes: this.queuedBytes }
    if (level === 'ok') this.log.info('the write queue has drained', fields)
    else if (level === 'warn') this.log.warn('chunks are queuing up for the disk', fields)
    else this.log.warn('the disk cannot keep up', { ...fields, code: 'CAP_E_DISK_SLOW' })
    for (const listener of [...this.pressureListeners]) {
      try {
        listener(event)
      } catch (listenerError) {
        this.log.warn('a backpressure listener threw', {
          err: listenerError,
          session: this.sessionId,
        })
      }
    }
  }

  // -------------------------------------------------------------------------------------------
  // Durability: flush the data, then record it
  // -------------------------------------------------------------------------------------------

  private async tick(): Promise<void> {
    if (this.phase !== 'open' || this.failure !== undefined || this.tickRunning) return
    this.tickRunning = true
    try {
      await this.checkpoint(false)
    } catch (error) {
      // A failure of the files was reported by `fail`. A manifest that could not be written was
      // logged when it happened, and is tried again on the next tick.
      if (error !== this.failure) {
        this.log.debug('a checkpoint did not complete', { err: error, session: this.sessionId })
      }
    } finally {
      this.tickRunning = false
    }
  }

  /** One checkpoint at a time, in order. */
  private checkpoint(salvage: boolean): Promise<void> {
    const run = this.checkpointTail.then(() => this.runCheckpoint(salvage))
    this.checkpointTail = run.then(ignore, ignore)
    return run
  }

  /**
   * `fdatasync` every track that has new data, after the writes queued before it, then record the
   * result in the manifest. `salvage` does the same after a failure, as far as the disk allows, and
   * never throws.
   */
  private async runCheckpoint(salvage: boolean): Promise<void> {
    if (this.failure !== undefined && !salvage) throw this.failure
    await Promise.all(
      [...this.tracks.values()].map((track) =>
        this.enqueue(track, async () => {
          try {
            await this.syncTrack(track, salvage)
          } catch (error) {
            if (!salvage) throw error
            this.log.warn('flushing after the failure did not work', {
              err: error,
              session: this.sessionId,
              track: track.id,
            })
          }
        }),
      ),
    )
    this.applyDurable()
    if (!this.manifestDirty) return
    try {
      await this.persist()
    } catch (error) {
      if (!salvage) throw error
    }
  }

  private async syncTrack(track: TrackState, salvage: boolean): Promise<void> {
    if (this.failure !== undefined && !salvage) throw this.failure
    if (track.appendedBytes === track.durableBytes) return
    if (!track.syncUnavailable) {
      try {
        await track.file.datasync()
      } catch (cause) {
        if (!isSyncUnsupported(cause)) {
          throw this.fail(diskError(cause, 'datasync', { track: track.id }))
        }
        track.syncUnavailable = true
        this.log.warn('the file system cannot flush files, chunks are written without it', {
          err: cause,
          session: this.sessionId,
          track: track.id,
        })
      }
    }
    // Writes of this track are serialized with this call, so nothing was appended while the flush
    // ran: what was flushed is exactly what was appended.
    track.durableBytes = track.appendedBytes
    track.durableChunks = track.appendedChunks
    track.durableAt = track.lastAppendAt
  }

  /**
   * Puts the durable counts of the tracks into the manifest. A track's count only changes after
   * its flush has finished, so the manifest never claims more than the disk holds. A chunk is never
   * empty, so the byte total changes whenever any count does.
   */
  private applyDurable(): void {
    const tracks: Manifest['tracks'] = {}
    let bytes = 0
    let lastChunkAt: number | null = null
    for (const track of this.tracks.values()) {
      tracks[track.id] = {
        file: TRACK_FILES[track.id],
        mimeType: track.mimeType,
        bytes: track.durableBytes,
        chunks: track.durableChunks,
      }
      bytes += track.durableBytes
      if (track.durableAt !== null) {
        lastChunkAt =
          lastChunkAt === null ? track.durableAt : Math.max(lastChunkAt, track.durableAt)
      }
    }
    if (bytes === this.manifest.bytes) return
    this.manifest = { ...this.manifest, bytes, lastChunkAt, tracks }
    this.manifestDirty = true
  }

  /** Manifest writes go through one queue: they share a temp file. */
  private persist(): Promise<void> {
    const run = this.manifestTail.then(() => this.writeManifestNow())
    this.manifestTail = run.then(ignore, ignore)
    return run
  }

  private async writeManifestNow(): Promise<void> {
    // Cleared before the write: a change that lands meanwhile sets it again and is written next.
    this.manifestDirty = false
    this.manifest.updatedAt = this.now()
    try {
      await writeManifest(this.dir, this.manifest, this.io)
    } catch (cause) {
      this.manifestDirty = true
      throw this.manifestFailure(cause)
    }
    if (this.manifestFailures > 0) {
      this.log.info('the manifest is being written again', { session: this.sessionId })
      this.manifestFailures = 0
    }
  }

  /**
   * A manifest that cannot be written because the disk is full or broken ends the recording like any
   * other write. Any other failure (a file that stays locked) leaves the previous manifest, which is
   * valid, so the recording goes on and the write is tried again at the next checkpoint.
   */
  private manifestFailure(cause: unknown): KeyrecError {
    const error = diskError(cause, 'manifest')
    if (isDiskErrno(cause)) return this.fail(error)
    this.manifestFailures += 1
    const fields = { code: error.code, err: cause, session: this.sessionId }
    if (this.manifestFailures === 1 || this.manifestFailures % 12 === 0) {
      this.log.warn('the manifest could not be written, trying again later', fields)
    } else {
      this.log.debug('the manifest could not be written, trying again later', fields)
    }
    return error
  }

  // -------------------------------------------------------------------------------------------
  // Closing
  // -------------------------------------------------------------------------------------------

  private async finish(options: CloseOptions): Promise<ChunkWriterSummary> {
    this.phase = 'closing'
    clearInterval(this.timer)
    this.timer = undefined
    try {
      // Every chunk that was queued reaches its file first.
      await Promise.all([...this.tracks.values()].map((track) => track.tail))
      this.applyFinalState(options)
      // In `salvage` mode a checkpoint does what the disk allows and does not throw.
      await this.checkpoint(true)
    } finally {
      for (const track of this.tracks.values()) await this.closeFile(track)
      this.phase = 'closed'
    }

    this.log.info('recording session closed', {
      session: this.sessionId,
      state: this.manifest.state,
      bytes: this.manifest.bytes,
      failed: this.failure !== undefined,
    })
    return {
      manifest: structuredClone(this.manifest),
      error: this.failure,
      manifestWritten: !this.manifestDirty,
    }
  }

  /** The state the manifest ends in: the one asked for, or `error_disk` after a failure (the only kind there is). */
  private applyFinalState(options: CloseOptions): void {
    const failure = this.failure
    let patch: ManifestPatch | undefined
    if (failure !== undefined) {
      patch = {
        state: 'error_disk',
        error: { code: failure.code, at: this.now() },
      }
    } else if (options.state !== undefined) {
      patch = { state: options.state }
    }
    if (patch === undefined) return
    try {
      this.manifest = patchManifest(this.manifest, patch, this.now())
      this.manifestDirty = true
    } catch (error) {
      // `options.state` is typed, so this is a caller that went around the types.
      this.log.warn('the final state was not applied', { err: error, session: this.sessionId })
    }
  }

  private async closeFile(track: TrackState): Promise<void> {
    try {
      await track.file.close()
    } catch (error) {
      this.log.warn('closing a recording file failed', {
        err: error,
        session: this.sessionId,
        track: track.id,
      })
    }
  }
}
