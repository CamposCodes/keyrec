import { net } from 'electron'
import { createHash } from 'node:crypto'
import { describeErrorCode, KeyrecError, type ErrorCode } from '../../shared/errors'
import type { ModelInfo, ModelProgress, ModelSpace } from '../../shared/transcription/types'
import { createLogger, type Logger } from '../log'
import { getManifest, type DownloadableFile, type ModelEntry, type ModelManifest } from './manifest'
import {
  createModelStore,
  errnoOf,
  feedHash,
  type ModelLocation,
  type ModelStore,
  type StoredFile,
} from './store'

// The model downloader (TRX-05, docs/plan/03-transcription.md section 4): fetches the whisper models
// and the Silero VAD file of the manifest (./manifest.ts) into the models folder (./store.ts), and
// never lets a file in unless its SHA-256 is the pinned one.
//
//   const downloads = createModelDownloader()          // TRX-10 does this in its module's `ready` hook
//   setModelDownloader(downloads)
//
//   const stop = downloads.onChanged((info) => send('models.changed', info))     // a row of the manager
//   downloads.onProgress((progress) => send('models.progress', progress))        // at most 4 per second
//   await downloads.download('base')       // models.download: queued (or resumed), returns at once
//   await downloads.cancel('base')         // models.cancel: the partial file stays, so the next call resumes
//   await downloads.delete('base')         // models.delete: the model, the partial file, everything
//   await downloads.list()                 // models.list: the five states of `modelInfoSchema`
//   const vad = await downloads.ensure(manifest.vad)   // a file that is not a listed model: the VAD file
//
// ## One download
//
// `downloadFile` is the engine. For one file it:
//
//  1. checks the disk: the missing bytes plus 10 % must be free (`TRX_E_MODEL_DISK` otherwise, before
//     any request);
//  2. looks at what is there (`store.inspect`). An installed file ends it. A partial file is resumed:
//     it is cut to the length that its sidecar vouches for, and its bytes go through the hash again;
//  3. requests the file with `Accept-Encoding: identity`, and when resuming with `Range: bytes=N-`
//     and `If-Range: <etag>`, never sending cookies and never using the HTTP cache;
//  4. checks the answer against the manifest before it takes a byte (`judgeResponse`): the sizes, the
//     range, and the ETag;
//  5. writes the body at its offset while hashing it, and checkpoints (flush, then sidecar) every
//     second or 32 MiB, so that a kill loses at most that much;
//  6. at the last byte compares the SHA-256. A mismatch deletes the partial file and its sidecar and
//     fails with `TRX_E_MODEL_CHECKSUM`; a match renames the file to its final name.
//
// What the server does decides how a resume goes:
//
//   206 with the same ETag            the body is appended
//   206 with another ETag             the object changed, so the partial file is dropped and the file is
//                                     requested again from zero ("ETag change restarts")
//   200 for a request with a Range    the server ignored the range or the If-Range, so the body is the
//                                     whole file and starts over (the partial file is emptied)
//   416                               the partial file does not fit the object: starts over
//
// Hugging Face (checked against the live service, 2026-11): `resolve/<commit>/<file>` answers 302 with
// `X-Linked-ETag: "<sha256>"` and `X-Linked-Size` (the same numbers the manifest pins) and a
// `Location` that is a signed CDN URL valid for an hour. The CDN answers the ranged request with 206
// and an `ETag` that is NOT the SHA-256 (a Xet hash), and it IGNORES `If-Range`: a stale validator
// still gets a 206. So the ETag of the answer is compared here, and `If-Range` is only for servers
// that do honour it. Each resume asks `resolve/` again, which gets a fresh signed URL. `net.fetch`
// follows the redirect inside Chromium, so the 302 and its `X-Linked-ETag` are not visible. The
// SHA-256 gate at the end is what makes the download safe, the headers only save time and bandwidth.
//
// ## The network
//
// `net.fetch` (Chromium's network stack): it uses the operating system's trust store and proxy
// settings, which `NODE_EXTRA_CA_CERTS` would not give a packaged app (the fuses ignore it), and it
// goes through the `https` protocol handler of the network test seam, which is what lets an E2E run
// download from a local server (src/main/testing/seams/network.ts). Do not pass `redirect: 'manual'`:
// Electron cancels such a request ("Redirect was cancelled"), and do not set
// `bypassCustomProtocolHandlers`, which would let a request past the seam. A test of the engine passes
// `fetch` (any function that answers like `fetch`): Node's own works against a local server.
//
// The URL of a file must be https, or http on this machine (the fixture server of the tests). The
// manifest only holds the canonical Hugging Face URLs (./manifest.ts), so the strict rule lives there,
// and the engine takes a typed `DownloadableFile`, which is how a test points it at a local server.
//
// ## Errors
//
// All are `KeyrecError`s: `TRX_E_MODEL_DISK` (not enough space before the start, or the disk filled
// up while writing), `TRX_E_MODEL_CHECKSUM` (the SHA-256 or the size is not the pinned one: nothing of
// the file is kept) and `TRX_E_MODEL_DOWNLOAD` (anything else: a status, a lost connection, a file
// system error; the partial file is kept, and the next `download` resumes it). Messages hold no path
// and no URL, so they may reach a page.
//
// Cancelling is not an error. The engine returns `{ kind: 'cancelled' }` and the row goes back to
// `resumable`, or to `not-downloaded` when nothing was received.
//
// ## The manager
//
// `createModelDownloader` keeps one download running at a time and the others in a queue, the state
// of every row (`downloading` also means "waiting its turn"; `failed` is kept in memory until the next
// attempt), and tells listeners about it with the payloads of the `models.*` events of
// src/shared/ipc/trx.ts. `ensure` is outside the queue, because a transcription job that needs the
// 885 KB VAD file must not wait behind a 3 GB model. Two runs never write the same file at once.
//
// This file avoids syntax that Node's type stripping rejects (no enums, no parameter properties), so
// that the crash test can run it in a child process that it kills.

// ---------------------------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------------------------

/** `models.progress` is at most four events a second (03 section 5). */
export const PROGRESS_INTERVAL_MS = 250
/** How often the partial file is flushed and its sidecar rewritten: the most a kill can lose. */
export const CHECKPOINT_INTERVAL_MS = 1_000
export const CHECKPOINT_BYTES = 32 * 1024 * 1024
/** Free space needed on top of the bytes still to come (03 section 4: "the model size plus 10 %"). */
export const DISK_MARGIN = 0.1

// ---------------------------------------------------------------------------------------------
// The network seam of the engine
// ---------------------------------------------------------------------------------------------

export interface ModelFetchInit {
  readonly headers: Readonly<Record<string, string>>
  readonly signal: AbortSignal
  /** Never the HTTP cache: a model is gigabytes, and the cache is no place for it. */
  readonly cache: 'no-store'
  /** Never cookies, in either direction. */
  readonly credentials: 'omit'
}

/** What the engine needs from `fetch`. It follows redirects, as `fetch` does by default. */
export type ModelFetch = (url: string, init: ModelFetchInit) => Promise<Response>

/** The real thing: Chromium's network stack, through Electron's `net.fetch`. */
export const electronFetch: ModelFetch = (url, init) => net.fetch(url, init)

export interface DownloadProgress {
  /** Bytes of the file that are on disk. A resume starts above zero. */
  readonly bytes: number
  readonly total: number
  /** Bytes a second, smoothed. */
  readonly bps: number
}

export interface DownloadOptions {
  /** Cancels the download: the engine saves the partial file and returns `cancelled`. */
  readonly signal?: AbortSignal
  /** At most one call per `progressIntervalMs`, the first one at once. */
  readonly onProgress?: (progress: DownloadProgress) => void
}

export type DownloadOutcome =
  | {
      readonly kind: 'installed'
      readonly path: string
      /** Where the body that finished the file began (0 when it came whole; the file's size if no request was needed). */
      readonly resumedFrom: number
      /** Bytes fetched in this call. */
      readonly downloadedBytes: number
    }
  | { readonly kind: 'cancelled'; readonly bytes: number }

export interface EngineDeps {
  readonly store: ModelStore
  readonly fetch: ModelFetch
  readonly log: Logger
  /** Milliseconds on a clock that does not go back. */
  readonly now: () => number
  readonly progressIntervalMs: number
  readonly checkpointMs: number
  readonly checkpointBytes: number
}

// ---------------------------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------------------------

/**
 * A validator that says the bytes are the same: a strong ETag, as the server wrote it, quotes
 * included. A weak one (`W/"abc"`) promises only the same meaning, so it is no use for a range, and
 * neither is a missing or an absurd one.
 */
export function strongEtag(value: string | null): string | null {
  const text = value?.trim() ?? ''
  if (text === '' || text.length > 512 || text.startsWith('W/')) return null
  return text
}

export interface ContentRange {
  readonly start: number
  readonly end: number
  /** `null` when the server wrote `*`. */
  readonly total: number | null
}

/** `bytes 100-999/1000`, the Content-Range of a 206 answer. Anything else, a 416's form included, is `null`. */
export function parseContentRange(value: string | null): ContentRange | null {
  const match = /^bytes (\d{1,15})-(\d{1,15})\/(\d{1,15}|\*)$/.exec(value?.trim() ?? '')
  if (match === null) return null
  const start = Number(match[1])
  const end = Number(match[2])
  const total = match[3] === '*' ? null : Number(match[3])
  return end >= start ? { start, end, total } : null
}

function parseLength(value: string | null): number | null {
  return value !== null && /^\d{1,15}$/.test(value.trim()) ? Number(value.trim()) : null
}

/** `1.5 GB`, for a message. Decimal units, as disks are sold. */
function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(0)} MB`
  return `${Math.round(bytes / 1e3).toString()} KB`
}

/** `C:` for a folder on a Windows drive, null for any other path. */
export function driveOf(dir: string): string | null {
  const letter = /^([A-Za-z]):[\\/]/u.exec(dir)?.[1]
  return letter === undefined ? null : `${letter.toUpperCase()}:`
}

/** The free space that a download of `missingBytes` needs: the bytes themselves and 10 % more. */
export function requiredFreeBytes(missingBytes: number): number {
  return Math.ceil(Math.max(0, missingBytes) * (1 + DISK_MARGIN))
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '')
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '::1' ||
    /^127(?:\.\d{1,3}){3}$/.test(host)
  )
}

/** https only, and http only for this machine. */
function assertTransport(file: DownloadableFile): void {
  let url: URL
  try {
    url = new URL(file.url)
  } catch {
    throw new KeyrecError('TRX_E_MODEL_DOWNLOAD', `The URL of ${file.file} is not valid`)
  }
  if (url.protocol === 'https:') return
  if (url.protocol === 'http:' && isLoopbackHost(url.hostname)) return
  throw new KeyrecError('TRX_E_MODEL_DOWNLOAD', `${file.file} is not offered over https`)
}

type Verdict =
  /** The body holds the file from byte `start` to its end. `etag` is the validator to remember. */
  | { readonly kind: 'body'; readonly start: number; readonly etag: string | null }
  /** Not usable for a resume, but the file can be asked for again from zero. */
  | { readonly kind: 'restart'; readonly reason: string }
  | { readonly kind: 'fail'; readonly error: KeyrecError }

function wrongFile(file: DownloadableFile, what: string): KeyrecError {
  return new KeyrecError(
    'TRX_E_MODEL_CHECKSUM',
    `The server's ${file.file} is not the pinned one: ${what}`,
    { details: { pinnedBytes: file.bytes } },
  )
}

function badAnswer(file: DownloadableFile, what: string, status?: number): KeyrecError {
  return new KeyrecError('TRX_E_MODEL_DOWNLOAD', `${what} for ${file.file}`, {
    details: { status: status ?? null },
  })
}

/**
 * What an answer means for the request that was made (see the table at the top of this file). It looks
 * at the status and the headers only, and holds the manifest's size against what the server says.
 *
 * `ask.offset` is where the request began (0 means no `Range` was sent) and `ask.etag` the validator
 * that was held back for the resume.
 */
export function judgeResponse(
  response: { readonly status: number; readonly headers: Pick<Headers, 'get'> },
  ask: { readonly offset: number; readonly etag: string | null },
  file: DownloadableFile,
): Verdict {
  const { status, headers } = response
  const etag = strongEtag(headers.get('etag'))

  if (status === 200) {
    const length = parseLength(headers.get('content-length'))
    if (length !== null && length !== file.bytes) {
      return { kind: 'fail', error: wrongFile(file, `it has ${String(length)} bytes`) }
    }
    return { kind: 'body', start: 0, etag }
  }

  if (status === 206) {
    if (ask.offset === 0) {
      return {
        kind: 'fail',
        error: badAnswer(
          file,
          'The server answered a partial body to a request for all of it',
          status,
        ),
      }
    }
    const range = parseContentRange(headers.get('content-range'))
    if (range === null) {
      return {
        kind: 'fail',
        error: badAnswer(file, 'The server sent a partial body without a Content-Range', status),
      }
    }
    if (range.total !== null && range.total !== file.bytes) {
      return { kind: 'fail', error: wrongFile(file, `it has ${String(range.total)} bytes`) }
    }
    if (range.start !== ask.offset || range.end !== file.bytes - 1) {
      return { kind: 'restart', reason: 'the server answered another range than the one asked' }
    }
    // The CDN of Hugging Face ignores If-Range, so the validator is compared here.
    if (ask.etag !== null && etag !== null && ask.etag !== etag) {
      return { kind: 'restart', reason: 'the file changed on the server (another ETag)' }
    }
    return { kind: 'body', start: ask.offset, etag: etag ?? ask.etag }
  }

  if (status === 416 && ask.offset > 0) {
    return { kind: 'restart', reason: 'the server could not satisfy the range' }
  }
  return { kind: 'fail', error: badAnswer(file, `The server answered ${String(status)}`, status) }
}

export interface ProgressMeterOptions {
  readonly total: number
  readonly intervalMs: number
  readonly now: () => number
  readonly emit: (progress: DownloadProgress) => void
}

export interface ProgressMeter {
  /** Begins at `bytes` (0, or what a resume found), and reports it at once. */
  start(bytes: number): void
  /** Reports `bytes` unless one was reported less than `intervalMs` ago. */
  update(bytes: number): void
}

/**
 * Turns every chunk of a download into the progress events of the UI: at most one per interval, the
 * first at once, with a speed that is smoothed so that the number a person reads does not flicker.
 */
export function createProgressMeter(options: ProgressMeterOptions): ProgressMeter {
  let lastAt = Number.NEGATIVE_INFINITY
  let lastBytes = 0
  let speed = 0

  const report = (bytes: number, force: boolean): void => {
    const at = options.now()
    if (!force && at - lastAt < options.intervalMs) return
    const seconds = (at - lastAt) / 1000
    if (Number.isFinite(seconds) && seconds > 0) {
      const instant = Math.max(0, bytes - lastBytes) / seconds
      speed = speed === 0 ? instant : speed * 0.7 + instant * 0.3
    }
    lastAt = at
    lastBytes = bytes
    options.emit({ bytes, total: options.total, bps: Math.round(speed) })
  }

  return {
    start(bytes) {
      lastAt = Number.NEGATIVE_INFINITY
      lastBytes = bytes
      speed = 0
      report(bytes, true)
    },
    update(bytes) {
      report(bytes, false)
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------

const DISK_ERRNOS: ReadonlySet<string> = new Set(['ENOSPC', 'EDQUOT', 'EFBIG'])
/** A file system without `fdatasync` (some network and FUSE mounts): the writes go on without it. */
const SYNC_UNSUPPORTED_ERRNOS: ReadonlySet<string> = new Set([
  'EINVAL',
  'ENOTSUP',
  'EOPNOTSUPP',
  'ENOSYS',
])

/** A failure of the file system as a `KeyrecError`: a full disk is `TRX_E_MODEL_DISK`, the rest is a failed download. */
function fileSystemError(error: unknown, doing: string, file: DownloadableFile): KeyrecError {
  if (error instanceof KeyrecError) return error
  const errno = errnoOf(error)
  if (errno !== undefined && DISK_ERRNOS.has(errno)) {
    return new KeyrecError('TRX_E_MODEL_DISK', `The disk is full while ${doing} ${file.file}`, {
      cause: error,
      details: { errno },
    })
  }
  return new KeyrecError(
    'TRX_E_MODEL_DOWNLOAD',
    `The file system failed while ${doing} ${file.file}`,
    { cause: error, details: { errno: errno ?? null } },
  )
}

/** A request that did not get an answer, or a body that broke off. Chromium's `net::ERR_*` name is kept. */
function connectionError(error: unknown, file: DownloadableFile): KeyrecError {
  if (error instanceof KeyrecError) return error
  const text = error instanceof Error ? error.message : ''
  const reason = /^net::ERR_[A-Z0-9_]+$/.exec(text)?.[0]
  return new KeyrecError(
    'TRX_E_MODEL_DOWNLOAD',
    `The connection to the server failed${reason === undefined ? '' : ` (${reason})`} while fetching ${file.file}`,
    { cause: error, details: { net: reason ?? null } },
  )
}

function ignore(): void {
  // Deliberately empty: nothing is left to do about a failure of the cleanup itself.
}

// ---------------------------------------------------------------------------------------------
// The engine
// ---------------------------------------------------------------------------------------------

/**
 * Makes sure there is room for the rest of `file`. A file system that cannot say how much is free
 * (it happens on some mounts) does not stop the download: a full disk is met on the first write.
 */
async function ensureDiskSpace(
  deps: Pick<EngineDeps, 'store' | 'log'>,
  where: ModelLocation,
  file: DownloadableFile,
  haveBytes: number,
): Promise<void> {
  const required = requiredFreeBytes(file.bytes - haveBytes)
  let free: number
  try {
    free = await deps.store.freeBytes(where)
  } catch (error) {
    deps.log.warn('The free disk space could not be read, so it was not checked', {
      file: file.file,
      err: error,
    })
    return
  }
  if (free < required) {
    throw new KeyrecError(
      'TRX_E_MODEL_DISK',
      `There is not enough free disk space for ${file.file}: ${formatBytes(free)} free, ${formatBytes(required)} needed`,
      { details: { freeBytes: free, requiredBytes: required } },
    )
  }
}

/** Downloads one file into the models folder, resuming a partial one. See the top of this file. */
export async function downloadFile(
  file: DownloadableFile,
  deps: EngineDeps,
  options: DownloadOptions = {},
): Promise<DownloadOutcome> {
  const { store, log, now } = deps
  const signal = options.signal ?? new AbortController().signal
  // A function, not `signal.aborted` itself: the signal changes while the code awaits, and the
  // compiler would otherwise take the answer of the first check for the answer of the next.
  const aborted = (): boolean => signal.aborted
  assertTransport(file)

  const where = store.locate(file)
  try {
    await store.prepare(where)
  } catch (error) {
    throw fileSystemError(error, 'creating the folder of', file)
  }

  const stored = await store.inspect(file, where).catch((error: unknown) => {
    throw fileSystemError(error, 'reading', file)
  })
  if (stored.kind === 'installed') {
    return { kind: 'installed', path: where.path, resumedFrom: file.bytes, downloadedBytes: 0 }
  }
  if (signal.aborted)
    return { kind: 'cancelled', bytes: stored.kind === 'partial' ? stored.bytes : 0 }

  try {
    await store.removeStaleFinal(where, file)
  } catch (error) {
    throw fileSystemError(error, 'replacing', file)
  }
  const resume = stored.kind === 'partial' ? { bytes: stored.bytes, etag: stored.etag } : undefined
  await ensureDiskSpace(deps, where, file, resume?.bytes ?? 0)

  // From here on `offset` is where the body begins and `received` how much of the file is on disk.
  let offset = resume?.bytes ?? 0
  let received = offset
  let etag = resume?.etag ?? null
  let hash = createHash('sha256')
  const startedAt = now()

  const part = await store
    .openPart(where, offset > 0 ? 'resume' : 'create')
    .catch((error: unknown) => {
      throw fileSystemError(error, 'opening', file)
    })
  let isOpen = true
  let syncWorks = true
  // Nothing between the open above and the `try` below can throw, so that the handle is always closed.
  let lastCheckpoint = { at: 0, bytes: offset }
  const meter = createProgressMeter({
    total: file.bytes,
    intervalMs: deps.progressIntervalMs,
    now,
    emit: (progress) => options.onProgress?.(progress),
  })

  const flush = async (): Promise<void> => {
    if (!syncWorks) return
    try {
      await part.datasync()
    } catch (error) {
      if (!SYNC_UNSUPPORTED_ERRNOS.has(errnoOf(error) ?? '')) throw error
      syncWorks = false
    }
  }

  /** The partial file up to `received` is on the disk, and the sidecar says so. */
  const checkpoint = async (): Promise<void> => {
    if (isOpen) await flush()
    await store.saveMeta(where, file, { bytes: received, etag })
    lastCheckpoint = { at: now(), bytes: received }
  }

  const checkpointDue = (): boolean =>
    received - lastCheckpoint.bytes >= deps.checkpointBytes ||
    now() - lastCheckpoint.at >= deps.checkpointMs

  const closePart = async (): Promise<void> => {
    if (!isOpen) return
    isOpen = false
    await part.close()
  }

  /**
   * A failed or cancelled run keeps what it has, so that the next one resumes as late as it can. A
   * run that got nothing leaves nothing behind.
   */
  const keepWhatIsThere = async (): Promise<void> => {
    if (received <= 0) {
      await closePart().catch(ignore)
      await store.discardPartial(where).catch(ignore)
      return
    }
    try {
      await checkpoint()
    } catch (error) {
      log.warn('The partial model file could not be checkpointed', { file: file.file, err: error })
    }
  }

  const startOver = async (): Promise<void> => {
    offset = 0
    received = 0
    etag = null
    hash = createHash('sha256')
    await part.truncate(0)
  }

  const cancelled = async (): Promise<DownloadOutcome> => {
    await keepWhatIsThere()
    return { kind: 'cancelled', bytes: received }
  }

  try {
    lastCheckpoint = { at: now(), bytes: offset }
    log.info('Model download started', { file: file.file, bytes: file.bytes, resumeFrom: offset })

    // What is on disk already: hashed again, and then cut to the length that is known to be there
    // (what follows it is bytes that the OS took but the sidecar never vouched for). The hash comes
    // first because cutting a file that is shorter would pad it with zeros.
    if (offset > 0) {
      try {
        const whole = await feedHash(part, offset, hash, signal)
        if (aborted()) return await cancelled()
        if (whole) {
          await part.truncate(offset)
        } else {
          log.warn('The partial model file is shorter than its sidecar says, so it starts over', {
            file: file.file,
          })
          await startOver()
        }
      } catch (error) {
        throw fileSystemError(error, 'checking the partial file of', file)
      }
    }

    // A partial file that is already the whole file (the process died after the last byte) needs no
    // request, only the check below.
    if (offset < file.bytes) {
      let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
      while (reader === undefined) {
        const headers: Record<string, string> = { 'Accept-Encoding': 'identity' }
        if (offset > 0) {
          headers.Range = `bytes=${String(offset)}-`
          if (etag !== null) headers['If-Range'] = etag
        }
        let response: Response
        try {
          response = await deps.fetch(file.url, {
            headers,
            signal,
            cache: 'no-store',
            credentials: 'omit',
          })
        } catch (error) {
          if (aborted()) return await cancelled()
          throw connectionError(error, file)
        }

        const verdict = judgeResponse(response, { offset, etag }, file)
        if (verdict.kind === 'fail') {
          await response.body?.cancel().catch(ignore)
          if (verdict.error.code === 'TRX_E_MODEL_CHECKSUM') {
            await closePart().catch(ignore)
            await store.discardPartial(where).catch(ignore)
          }
          throw verdict.error
        }
        if (verdict.kind === 'restart') {
          await response.body?.cancel().catch(ignore)
          log.info('Model download starts again from the beginning', {
            file: file.file,
            reason: verdict.reason,
          })
          await startOver()
          continue
        }
        if (verdict.start === 0 && offset > 0) {
          // A 200 to a request for a range: the body is the whole file.
          log.info('Model download starts again from the beginning', {
            file: file.file,
            reason: 'the server ignored the range',
          })
          await startOver()
        }
        etag = verdict.etag
        if (response.body === null) {
          throw badAnswer(file, 'The server answered without a body', response.status)
        }
        reader = response.body.getReader()
      }

      const body = reader
      const dropBody = async (): Promise<void> => {
        await body.cancel().catch(ignore)
      }
      // The sidecar exists from the first byte on: it names the file and the validator.
      try {
        await store.saveMeta(where, file, { bytes: received, etag })
      } catch (error) {
        await dropBody()
        throw fileSystemError(error, 'recording', file)
      }
      lastCheckpoint = { at: now(), bytes: received }
      meter.start(received)

      for (;;) {
        let chunk: ReadableStreamReadResult<Uint8Array>
        try {
          chunk = await body.read()
        } catch (error) {
          if (aborted()) return await cancelled()
          throw connectionError(error, file)
        }
        if (chunk.done) break
        const data = chunk.value
        if (received + data.byteLength > file.bytes) {
          await dropBody()
          await closePart().catch(ignore)
          await store.discardPartial(where).catch(ignore)
          throw wrongFile(file, 'the server sent more bytes than the file has')
        }
        hash.update(data)
        try {
          await part.writeAt(data, received)
        } catch (error) {
          await dropBody()
          throw fileSystemError(error, 'writing', file)
        }
        received += data.byteLength
        meter.update(received)
        if (checkpointDue()) {
          try {
            await checkpoint()
          } catch (error) {
            await dropBody()
            throw fileSystemError(error, 'checkpointing', file)
          }
        }
        if (aborted()) {
          await dropBody()
          return await cancelled()
        }
      }

      if (received < file.bytes) {
        throw badAnswer(
          file,
          `The server closed the connection after ${String(received)} of ${String(file.bytes)} bytes`,
        )
      }
    }

    // Every byte is here. The file is trusted only if it is the pinned one.
    try {
      await flush()
      await closePart()
    } catch (error) {
      throw fileSystemError(error, 'closing', file)
    }
    const digest = hash.digest('hex')
    if (digest !== file.sha256) {
      await store.discardPartial(where).catch(ignore)
      log.error('A downloaded model does not match its SHA-256 and was deleted', {
        code: 'TRX_E_MODEL_CHECKSUM',
        file: file.file,
      })
      throw new KeyrecError(
        'TRX_E_MODEL_CHECKSUM',
        `${file.file} does not match its pinned SHA-256 and was deleted`,
      )
    }
    try {
      await store.finalize(where)
    } catch (error) {
      // The file is complete: the checkpoint of the catch below says so, and the next try only
      // hashes it and renames it.
      received = file.bytes
      throw fileSystemError(error, 'installing', file)
    }
    log.info('Model downloaded and verified', {
      file: file.file,
      bytes: file.bytes,
      resumedFrom: offset,
      ms: Math.round(now() - startedAt),
    })
    return {
      kind: 'installed',
      path: where.path,
      resumedFrom: offset,
      downloadedBytes: file.bytes - offset,
    }
  } catch (error) {
    // A failure keeps the partial file for the next try, except a wrong file, which is deleted above.
    const failure =
      error instanceof KeyrecError ? error : fileSystemError(error, 'downloading', file)
    if (failure.code !== 'TRX_E_MODEL_CHECKSUM') await keepWhatIsThere()
    throw failure
  } finally {
    await closePart().catch(ignore)
  }
}

// ---------------------------------------------------------------------------------------------
// The manager
// ---------------------------------------------------------------------------------------------

/** The files the manager knows: what `getManifest()` returns, or a typed object in a test. */
export type ModelCatalog = Pick<ModelManifest, 'models' | 'vad'>

export interface ModelDownloaderOptions {
  /** Default: the bundled manifest. */
  readonly manifest?: ModelCatalog
  /** Default: the store of the models folder (`createModelStore()`). */
  readonly store?: ModelStore
  /** Default: `electronFetch`. */
  readonly fetch?: ModelFetch
  /** Default: `createLogger('models.downloader')`. */
  readonly log?: Logger
  /** Milliseconds on a clock that does not go back. Default `performance.now`. */
  readonly now?: () => number
  readonly progressIntervalMs?: number
  readonly checkpointMs?: number
  readonly checkpointBytes?: number
}

export interface EnsureOptions {
  /** Cancels the wait and the download: `ensure` then rejects with `signal.reason`. */
  readonly signal?: AbortSignal
}

export interface ModelDownloader {
  /** Every model of the manifest, in its order, as the model manager shows it. */
  list(): Promise<ModelInfo[]>
  /** One row, or `undefined` for a name the manifest does not list. */
  get(name: string): Promise<ModelInfo | undefined>
  /**
   * `models.download`: queues the model, or resumes its partial file, and returns once it is queued
   * (the row is `downloading` then, and its end arrives as `onChanged`). Does nothing for an installed
   * model or one that is already queued. Throws `TRX_E_MODEL_DISK` when the disk is too small, and
   * `TRX_E_MODEL_MISSING` for a name the manifest does not list.
   */
  download(name: string): Promise<void>
  /**
   * `models.cancel`: stops the download of a model, or takes it out of the queue. Returns once it has
   * stopped. A partial file stays, so the row is `resumable`. Does nothing for a model that is not queued.
   */
  cancel(name: string): Promise<void>
  /** `models.delete`: cancels what runs, and deletes the model, its partial file and its sidecar. */
  delete(name: string): Promise<void>
  /**
   * `models.space`: the free space its download needs (what is still to come plus 10 %) and what the
   * models folder has, read before any request (the first-run model screen, DESIGN_SPEC 4.9).
   * Throws `TRX_E_MODEL_MISSING` for a name the manifest does not list.
   */
  space(name: string): Promise<ModelSpace>
  /** The path of an installed model (to give to whisper-cli), or `undefined`. It does not hash the file; see `store.verify`. */
  pathOf(name: string): Promise<string | undefined>
  /**
   * Makes sure `file` is installed, downloading it if it is not, and returns its path. For a file that
   * is not a listed model, the VAD file of a job. It does not wait in the queue and sends no
   * `onChanged` or `onProgress`. Throws the errors of `downloadFile`.
   */
  ensure(file: DownloadableFile, options?: EnsureOptions): Promise<string>
  /** Calls `listener` when a row changes (`models.changed`). Returns the function that stops it. */
  onChanged(listener: (info: ModelInfo) => void): () => void
  /** Calls `listener` while a model downloads, at most four times a second (`models.progress`). */
  onProgress(listener: (progress: ModelProgress) => void): () => void
  /** Stops everything, saves the partial files, and waits for it. Call it when the app quits. */
  dispose(): Promise<void>
}

type Phase = 'idle' | 'queued' | 'active'

interface Failure {
  readonly code: ErrorCode
  readonly message: string
}

interface Slot {
  readonly entry: ModelEntry
  phase: Phase
  /** What is on disk: the partial file's length, kept up to date while it downloads. */
  bytes: number
  error: Failure | null
  controller: AbortController | null
  /** Settles when the run that is going ends. */
  finished: Promise<void> | null
  /** Raised by `cancel` and `delete`, so that a `download` still reading the disk notices. */
  generation: number
}

function failureOf(error: unknown): Failure {
  if (error instanceof KeyrecError) return { code: error.code, message: error.message }
  return { code: 'TRX_E_MODEL_DOWNLOAD', message: describeErrorCode('TRX_E_MODEL_DOWNLOAD') }
}

function abortError(signal: AbortSignal | undefined): unknown {
  return signal?.reason ?? new DOMException('The download was cancelled', 'AbortError')
}

export function createModelDownloader(options: ModelDownloaderOptions = {}): ModelDownloader {
  const catalog = options.manifest ?? getManifest()
  const store = options.store ?? createModelStore()
  const log = options.log ?? createLogger('models.downloader')
  const engine: EngineDeps = {
    store,
    fetch: options.fetch ?? electronFetch,
    log,
    now: options.now ?? ((): number => performance.now()),
    progressIntervalMs: options.progressIntervalMs ?? PROGRESS_INTERVAL_MS,
    checkpointMs: options.checkpointMs ?? CHECKPOINT_INTERVAL_MS,
    checkpointBytes: options.checkpointBytes ?? CHECKPOINT_BYTES,
  }

  const slots = new Map<string, Slot>()
  for (const entry of catalog.models) {
    slots.set(entry.name, {
      entry,
      phase: 'idle',
      bytes: 0,
      error: null,
      controller: null,
      finished: null,
      generation: 0,
    })
  }
  const queue: Slot[] = []
  const changedListeners = new Set<(info: ModelInfo) => void>()
  const progressListeners = new Set<(progress: ModelProgress) => void>()
  const helpers = new Set<AbortController>()
  let running: Promise<void> | undefined
  let disposed = false

  function slotOf(name: string): Slot {
    const slot = slots.get(name)
    if (slot === undefined) {
      throw new KeyrecError('TRX_E_MODEL_MISSING', `There is no model called "${name}"`)
    }
    return slot
  }

  function notify<T>(listeners: ReadonlySet<(value: T) => void>, value: T): void {
    for (const listener of [...listeners]) {
      try {
        listener(value)
      } catch (error) {
        log.error('A model download listener failed', { err: error })
      }
    }
  }

  /** A row of the model manager. The caller says which of the five states it is in. */
  function rowOf(
    entry: ModelEntry,
    status: ModelInfo['status'],
    downloadedBytes: number,
    error: Failure | null = null,
  ): ModelInfo {
    return {
      name: entry.name,
      bytes: entry.bytes,
      multilingual: entry.multilingual,
      quant: entry.quant,
      status,
      downloadedBytes: Math.min(Math.max(0, downloadedBytes), entry.bytes),
      error,
    }
  }

  /** The row of a model that nothing is downloading: what the disk and the last failure say. */
  async function restingRow(slot: Slot): Promise<ModelInfo> {
    const { entry } = slot
    let stored: StoredFile
    try {
      stored = await store.inspect(entry)
    } catch (error) {
      log.warn('A model file could not be inspected', { file: entry.file, err: error })
      stored = { kind: 'absent' }
    }
    if (stored.kind === 'installed') {
      slot.error = null
      return rowOf(entry, 'installed', entry.bytes)
    }
    const partial = stored.kind === 'partial' ? stored.bytes : 0
    if (slot.error !== null) return rowOf(entry, 'failed', partial, slot.error)
    return partial > 0 ? rowOf(entry, 'resumable', partial) : rowOf(entry, 'not-downloaded', 0)
  }

  async function rowNow(slot: Slot): Promise<ModelInfo> {
    return slot.phase === 'idle' ? restingRow(slot) : rowOf(slot.entry, 'downloading', slot.bytes)
  }

  // Two runs never write one file: a model that is in the queue and one that `ensure` was asked for
  // are the same file when their names are.
  const busy = new Map<string, Promise<void>>()
  async function exclusive<T>(fileName: string, task: () => Promise<T>): Promise<T> {
    for (let current = busy.get(fileName); current !== undefined; current = busy.get(fileName)) {
      await current
    }
    const started = task()
    const settled = started.then(ignore, ignore)
    busy.set(fileName, settled)
    try {
      return await started
    } finally {
      if (busy.get(fileName) === settled) busy.delete(fileName)
    }
  }

  async function run(slot: Slot): Promise<void> {
    const { entry } = slot
    const controller = new AbortController()
    slot.phase = 'active'
    slot.controller = controller
    let finish: () => void = ignore
    slot.finished = new Promise<void>((resolve) => {
      finish = resolve
    })
    try {
      const outcome = await exclusive(entry.file, () =>
        downloadFile(entry, engine, {
          signal: controller.signal,
          onProgress: (progress) => {
            slot.bytes = progress.bytes
            notify(progressListeners, {
              name: entry.name,
              bytes: progress.bytes,
              total: progress.total,
              bps: progress.bps,
            })
          },
        }),
      )
      slot.error = null
      if (outcome.kind === 'installed') {
        slot.bytes = entry.bytes
        slot.phase = 'idle'
        notify(changedListeners, rowOf(entry, 'installed', entry.bytes))
      } else {
        slot.bytes = outcome.bytes
        // The row is read while the slot still counts as busy, and the slot is let go in the same
        // breath as the row is announced: a `download` made in between would be told about before
        // this row, which would then be stale.
        const row = await restingRow(slot)
        slot.phase = 'idle'
        notify(changedListeners, row)
      }
    } catch (error) {
      slot.error = failureOf(error)
      log.error('A model download failed', {
        code: slot.error.code,
        model: entry.name,
        err: error,
      })
      const row = await restingRow(slot)
      slot.phase = 'idle'
      notify(changedListeners, row)
    } finally {
      slot.phase = 'idle'
      slot.controller = null
      finish()
    }
  }

  function pump(): void {
    if (running !== undefined || disposed) return
    const next = queue.shift()
    if (next === undefined) return
    running = run(next)
      .catch((error: unknown) => {
        log.error('A model download ended in an unexpected way', { err: error })
      })
      .finally(() => {
        running = undefined
        pump()
      })
  }

  async function cancelSlot(slot: Slot): Promise<void> {
    slot.generation += 1
    if (slot.phase === 'queued') {
      const at = queue.indexOf(slot)
      if (at >= 0) queue.splice(at, 1)
      slot.phase = 'idle'
      notify(changedListeners, await restingRow(slot))
    } else if (slot.phase === 'active') {
      slot.controller?.abort()
      await slot.finished
    }
  }

  return {
    list: () => Promise.all(catalog.models.map(async (entry) => rowNow(slotOf(entry.name)))),

    async space(name) {
      const { entry } = slotOf(name)
      const where = store.locate(entry)
      const stored = await store.inspect(entry, where).catch(() => ({ kind: 'absent' as const }))
      const have =
        stored.kind === 'installed' ? entry.bytes : stored.kind === 'partial' ? stored.bytes : 0
      let freeBytes: number | null = null
      try {
        await store.prepare(where)
        freeBytes = await store.freeBytes(where)
      } catch (error) {
        log.warn('The free disk space could not be read', { model: name, err: error })
      }
      return {
        requiredBytes: requiredFreeBytes(entry.bytes - have),
        freeBytes,
        drive: driveOf(where.dir),
      }
    },

    async get(name) {
      const slot = slots.get(name)
      return slot === undefined ? undefined : rowNow(slot)
    },

    async download(name) {
      const slot = slotOf(name)
      if (disposed || slot.phase !== 'idle') return
      // Marked at once, so that a second call made while the disk is read does nothing.
      slot.phase = 'queued'
      const generation = slot.generation
      try {
        const stored = await store.inspect(slot.entry).catch((error: unknown) => {
          throw fileSystemError(error, 'reading', slot.entry)
        })
        if (stored.kind === 'installed') {
          slot.phase = 'idle'
          slot.error = null
          return
        }
        const have = stored.kind === 'partial' ? stored.bytes : 0
        await ensureDiskSpace(engine, store.locate(slot.entry), slot.entry, have)
        if (slot.generation !== generation) return
        slot.error = null
        slot.bytes = have
      } catch (error) {
        if (slot.phase === 'queued') slot.phase = 'idle'
        throw error
      }
      queue.push(slot)
      notify(changedListeners, rowOf(slot.entry, 'downloading', slot.bytes))
      pump()
    },

    async cancel(name) {
      const slot = slots.get(name)
      if (slot !== undefined) await cancelSlot(slot)
    },

    async delete(name) {
      const slot = slotOf(name)
      await cancelSlot(slot)
      slot.error = null
      slot.bytes = 0
      await exclusive(slot.entry.file, () => store.remove(store.locate(slot.entry)))
      notify(changedListeners, rowOf(slot.entry, 'not-downloaded', 0))
    },

    async pathOf(name) {
      const { entry } = slotOf(name)
      const where = store.locate(entry)
      return (await store.inspect(entry, where)).kind === 'installed' ? where.path : undefined
    },

    async ensure(file, ensureOptions = {}) {
      const { signal } = ensureOptions
      if (disposed) throw abortError(signal)
      const controller = new AbortController()
      helpers.add(controller)
      const onAbort = (): void => {
        controller.abort(abortError(signal))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      if (signal?.aborted === true) onAbort()
      try {
        const outcome = await exclusive(file.file, () =>
          downloadFile(file, engine, { signal: controller.signal }),
        )
        if (outcome.kind === 'cancelled') throw abortError(controller.signal)
        return outcome.path
      } finally {
        signal?.removeEventListener('abort', onAbort)
        helpers.delete(controller)
      }
    },

    onChanged(listener) {
      changedListeners.add(listener)
      return () => {
        changedListeners.delete(listener)
      }
    },

    onProgress(listener) {
      progressListeners.add(listener)
      return () => {
        progressListeners.delete(listener)
      }
    },

    async dispose() {
      disposed = true
      for (const slot of queue.splice(0)) slot.phase = 'idle'
      for (const slot of slots.values()) slot.controller?.abort()
      for (const controller of helpers) controller.abort()
      await running
      await Promise.all(busy.values())
    },
  }
}

// ---------------------------------------------------------------------------------------------
// The one downloader of the app
// ---------------------------------------------------------------------------------------------

let active: ModelDownloader | undefined

/**
 * Registers the downloader that the rest of main finds with `getModelDownloader`. The transcription
 * module (TRX-10) does this in its `ready` hook, and with `undefined` after `dispose()` on quit.
 */
export function setModelDownloader(downloader: ModelDownloader | undefined): void {
  active = downloader
}

/** The downloader. It throws before the transcription module has started it. Look it up when you need it. */
export function getModelDownloader(): ModelDownloader {
  if (active === undefined) {
    throw new Error(
      'The model downloader is not available: the transcription module starts it in its ready phase',
    )
  }
  return active
}
