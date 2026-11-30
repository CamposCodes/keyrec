import { app } from 'electron'
import { createHash, type Hash } from 'node:crypto'
import fs from 'node:fs'
import { basename, join } from 'node:path'
import { z } from 'zod'
import { KeyrecError } from '../../shared/errors'
import { createLogger, type Logger } from '../log'
import { getSettingsService } from '../services/settings'
import type { DownloadableFile } from './manifest'

// The model store (TRX-05): what is on disk for each model file, and the file operations that the
// downloader (./downloader.ts) builds on. It knows nothing about the network.
//
// ## Layout (docs/plan/03-transcription.md section 4)
//
// One folder holds every file, the whisper models and the VAD file alike. It is the
// `transcription.modelsDir` setting, or `<userData>/models` when that is `null` (`resolveModelsDir`).
// For a file called `ggml-base.bin`:
//
//   ggml-base.bin             the model. It only ever appears by a rename of the .part file, after
//                             the size and the SHA-256 were checked, so a file with this name and the
//                             right size is a verified one.
//   ggml-base.bin.part        a download in progress: the bytes received so far, from offset 0
//   ggml-base.bin.part.json   what the .part file is a part of, and how much of it can be trusted:
//                             { version, sha256, total, bytes, etag } (see `PartMeta`)
//   ggml-base.bin.part.json.tmp   the sidecar while it is being replaced (never read)
//
// ## Why a sidecar, and what `bytes` means
//
// A killed process leaves a .part file whose length is whatever the OS accepted, and after a power cut
// that length can include blocks that never reached the disk. The downloader flushes the data first
// (`fdatasync`) and only then rewrites the sidecar, so `bytes` is a length that is on the disk for
// certain. `inspect` reports `min(size of the .part file, bytes)`, and the downloader cuts the file to
// that before it goes on. `etag` is the validator the server gave for the content, so that a resume can
// tell that the object changed. `sha256` and `total` say which pinned file the partial belongs to: a
// manifest that moves to other content leaves the old partial unusable, and it is discarded.
//
// A .part file without a readable sidecar for this file is of no use (nothing says what it holds), so
// `inspect` reports `absent` and the downloader starts over. That is rare, a kill between the creation
// of the file and the first sidecar, which happens before the first byte.
//
// ## What "installed" means
//
// `inspect` says `installed` for a file with the final name and the exact size of the manifest, and
// does not read it. Only the downloader writes that name, and only after the hash matched. A file put
// there by hand, or damaged since, is not noticed until `verify`, which hashes it. Call `verify` where
// a bad model would do harm (docs/plan/03 section 1: whisper.cpp parses the file in C++): TRX-10 before
// a job starts, for instance, since it takes a few seconds for the largest model.
//
// ## Testing
//
// `fs` is the seam: a test passes a wrapper of `nodeFs` that fails chosen calls (a full disk, a failed
// rename). The default object reads `fs.promises.statfs` at the time of each call, so the `statfs:`
// fault of the test seams (src/main/testing/seams/faults.ts), which replaces that function, reaches it.
//
// This file avoids syntax that Node's type stripping rejects (no enums, no parameter properties), so
// that the crash test of the downloader can run the real code in a child process it kills.

/** The folder under `userData` that holds the models when no folder is set. */
export const MODELS_DIR_NAME = 'models'
export const PART_SUFFIX = '.part'
export const META_SUFFIX = '.part.json'
const META_TMP_SUFFIX = '.tmp'

/** The folder the settings leave unset: `<userData>/models`. */
export function defaultModelsDir(): string {
  return join(app.getPath('userData'), MODELS_DIR_NAME)
}

/**
 * The models folder now: the `transcription.modelsDir` setting, else `<userData>/models`. It reads the
 * setting each time, so a change of folder is seen by the next operation (a download that already
 * started keeps the folder it began in). Needs the settings service, which starts in the `ready` phase
 * of src/main/modules/settings.ts.
 */
export function resolveModelsDir(): string {
  return getSettingsService().get().transcription.modelsDir ?? defaultModelsDir()
}

// ---------------------------------------------------------------------------------------------
// File system seam
// ---------------------------------------------------------------------------------------------

export interface FileStat {
  readonly size: number
  isFile(): boolean
}

/** The part of a `FileHandle` that the store uses. */
export interface RawHandle {
  write(
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number,
  ): Promise<{ readonly bytesWritten: number }>
  read(
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number,
  ): Promise<{ readonly bytesRead: number }>
  truncate(length: number): Promise<void>
  datasync(): Promise<void>
  close(): Promise<void>
}

/** The part of `node:fs` that the store uses. `nodeFs` is the real one. */
export interface ModelsFs {
  /** Creates the folder and the ones above it. */
  mkdir(path: string): Promise<void>
  /** Throws an error with `code` ENOENT when there is nothing at `path`. */
  stat(path: string): Promise<FileStat>
  /** `w+` creates or empties the file, `r+` needs it to exist. Both read and write. */
  open(path: string, flags: 'r' | 'r+' | 'w+'): Promise<RawHandle>
  /** Replaces what is at `to`, if anything. */
  rename(from: string, to: string): Promise<void>
  /** Does nothing when there is no file. */
  rm(path: string): Promise<void>
  readFile(path: string): Promise<string>
  writeFile(path: string, data: string): Promise<void>
  statfs(path: string): Promise<{
    readonly bavail: number | bigint
    readonly bsize: number | bigint
  }>
}

// Every call goes through `fs.promises` at the time it is made, never through a function taken out of
// it once: the `statfs` fault of the test seams replaces `fs.promises.statfs`, and a copy made at
// load time would not see that.
export const nodeFs: ModelsFs = {
  async mkdir(path) {
    await fs.promises.mkdir(path, { recursive: true })
  },
  stat: (path) => fs.promises.stat(path),
  open: (path, flags) => fs.promises.open(path, flags),
  rename: (from, to) => fs.promises.rename(from, to),
  rm: (path) => fs.promises.rm(path, { force: true }),
  readFile: (path) => fs.promises.readFile(path, 'utf8'),
  writeFile: (path, data) => fs.promises.writeFile(path, data, { encoding: 'utf8', mode: 0o600 }),
  statfs: (path) => fs.promises.statfs(path),
}

/** The `code` of an error from the file system (`ENOSPC`), if it has one. */
export function errnoOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  return typeof error.code === 'string' ? error.code : undefined
}

// ---------------------------------------------------------------------------------------------
// The partial file
// ---------------------------------------------------------------------------------------------

/** A file opened for the download: positional reads and writes, and the flush that makes a checkpoint. */
export interface PartFile {
  /** Writes all of `data` at `position`. Throws if the file system takes less than that. */
  writeAt(data: Uint8Array, position: number): Promise<void>
  /** Reads into `buffer` from `position` and returns how many bytes it got (0 at the end of the file). */
  readInto(buffer: Uint8Array, position: number): Promise<number>
  truncate(length: number): Promise<void>
  /** Waits until what was written is on the disk. */
  datasync(): Promise<void>
  close(): Promise<void>
}

function wrapHandle(raw: RawHandle): PartFile {
  return {
    async writeAt(data, position) {
      let done = 0
      while (done < data.byteLength) {
        const { bytesWritten } = await raw.write(
          data,
          done,
          data.byteLength - done,
          position + done,
        )
        if (bytesWritten <= 0) {
          // A write that takes nothing would loop for ever. It is how a full disk shows itself on
          // some systems.
          throw Object.assign(new Error('The file system accepted no bytes'), { code: 'ENOSPC' })
        }
        done += bytesWritten
      }
    },
    async readInto(buffer, position) {
      const { bytesRead } = await raw.read(buffer, 0, buffer.byteLength, position)
      return bytesRead
    },
    truncate: (length) => raw.truncate(length),
    datasync: () => raw.datasync(),
    close: () => raw.close(),
  }
}

/** How much `feedHash` reads at a time. */
const HASH_READ_BYTES = 1024 * 1024

/**
 * Feeds the first `length` bytes of `file` to `hash`, a megabyte at a time (the event loop keeps
 * turning in between). Returns false when the file ends sooner, or when `signal` aborted, and then
 * `hash` holds a prefix only.
 */
export async function feedHash(
  file: Pick<PartFile, 'readInto'>,
  length: number,
  hash: Hash,
  signal?: AbortSignal,
): Promise<boolean> {
  const buffer = new Uint8Array(Math.min(HASH_READ_BYTES, Math.max(length, 1)))
  let position = 0
  while (position < length) {
    if (signal?.aborted === true) return false
    const want = Math.min(buffer.byteLength, length - position)
    const got = await file.readInto(buffer.subarray(0, want), position)
    if (got <= 0) return false
    hash.update(buffer.subarray(0, got))
    position += got
  }
  return true
}

// ---------------------------------------------------------------------------------------------
// The sidecar
// ---------------------------------------------------------------------------------------------

const partMetaSchema = z
  .strictObject({
    version: z.literal(1),
    /** The SHA-256 the finished file must have: which pinned file this is a part of. */
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    /** The size of the finished file. */
    total: z.int().positive(),
    /** The length of the .part file that is known to be on the disk. */
    bytes: z.int().nonnegative(),
    /** The strong validator the server gave (`"abc"`), or null when it gave none that can be used. */
    etag: z.string().min(1).max(512).nullable(),
  })
  .refine((meta) => meta.bytes <= meta.total, {
    error: 'bytes must not exceed total',
    path: ['bytes'],
  })

export type PartMeta = z.infer<typeof partMetaSchema>

// ---------------------------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------------------------

/** Where the files of one model file are, resolved once so that a change of folder cannot split a download. */
export interface ModelLocation {
  readonly dir: string
  /** The file name, `ggml-base.bin`. */
  readonly file: string
  /** The finished file. */
  readonly path: string
  readonly partPath: string
  readonly metaPath: string
  readonly metaTmpPath: string
}

/**
 * What the disk holds for a file. `partial` has at least one byte (a partial file without any is
 * `absent`), and `bytes` is the part of it that can be trusted (see the top of this file). `etag` is
 * what the server said about the content the bytes came from.
 */
export type StoredFile =
  | { readonly kind: 'absent' }
  | { readonly kind: 'installed' }
  | { readonly kind: 'partial'; readonly bytes: number; readonly etag: string | null }

export interface ModelStore {
  /** The models folder now. */
  dir(): string
  /**
   * Where the files of `file` are in the models folder of this moment. Throws `STO_E_PATH_INVALID`
   * for a name that is not a plain file name, so that nothing can be written outside the folder.
   */
  locate(file: Pick<DownloadableFile, 'file'>): ModelLocation
  /** Creates the models folder if it is missing. */
  prepare(where: ModelLocation): Promise<void>
  /** What the disk holds for `file`. Reads the sidecar of a partial file, never the content. */
  inspect(file: DownloadableFile, where?: ModelLocation): Promise<StoredFile>
  /** Bytes that can be written to the folder of `where` (what is free to this user). */
  freeBytes(where: ModelLocation): Promise<number>
  /** Opens the .part file: `create` empties it, `resume` needs it to exist. */
  openPart(where: ModelLocation, mode: 'create' | 'resume'): Promise<PartFile>
  /** Replaces the sidecar, atomically. Flush the .part file first (see the top of this file). */
  saveMeta(
    where: ModelLocation,
    file: DownloadableFile,
    state: { readonly bytes: number; readonly etag: string | null },
  ): Promise<void>
  /** Deletes the .part file and its sidecar. */
  discardPartial(where: ModelLocation): Promise<void>
  /** Deletes a file with the final name that is not what the manifest says (a wrong size). */
  removeStaleFinal(where: ModelLocation, file: DownloadableFile): Promise<void>
  /** Renames the finished .part file to the final name and deletes the sidecar. */
  finalize(where: ModelLocation): Promise<void>
  /** Deletes everything of this file: the model, the partial file and the sidecar. */
  remove(where: ModelLocation): Promise<void>
  /** Hashes the installed file. False when it is missing, has another size or another SHA-256. */
  verify(where: ModelLocation, file: DownloadableFile): Promise<boolean>
}

export interface ModelStoreOptions {
  /** The models folder, asked for at each operation. Default: `resolveModelsDir`. */
  readonly dir?: () => string
  /** Default: `nodeFs`. */
  readonly fs?: ModelsFs
  /** Default: `createLogger('models.store')`. */
  readonly log?: Logger
  /** Default `process.platform`. */
  readonly platform?: NodeJS.Platform
  /** Waits between retries of a rename on Windows. Default `setTimeout`. */
  readonly sleep?: (ms: number) => Promise<void>
}

/** A plain file name has no separator, no `.` or `..`, and no NUL. */
function isPlainFileName(name: string): boolean {
  return (
    name !== '' &&
    name !== '.' &&
    name !== '..' &&
    !/[\\/\0]/.test(name) &&
    basename(name) === name &&
    !/^[A-Za-z]:/.test(name)
  )
}

// A rename onto a file that an antivirus scanner or an indexer has open fails on Windows for a moment.
const RETRYABLE_RENAME_ERRNOS: ReadonlySet<string> = new Set(['EPERM', 'EBUSY', 'EACCES'])
const RENAME_RETRIES = 6

function isMissing(error: unknown): boolean {
  return errnoOf(error) === 'ENOENT'
}

export function createModelStore(options: ModelStoreOptions = {}): ModelStore {
  const files = options.fs ?? nodeFs
  const log = options.log ?? createLogger('models.store')
  const platform = options.platform ?? process.platform
  const sleep =
    options.sleep ??
    ((ms: number): Promise<void> =>
      new Promise((resolve) => {
        setTimeout(resolve, ms)
      }))
  const folder = options.dir ?? resolveModelsDir

  async function statOrNull(path: string): Promise<FileStat | null> {
    try {
      return await files.stat(path)
    } catch (error) {
      if (isMissing(error)) return null
      throw error
    }
  }

  async function renameReplacing(from: string, to: string): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await files.rename(from, to)
        return
      } catch (error) {
        const retry =
          platform === 'win32' &&
          attempt < RENAME_RETRIES &&
          RETRYABLE_RENAME_ERRNOS.has(errnoOf(error) ?? '')
        if (!retry) throw error
        await sleep(25 * 2 ** attempt)
      }
    }
  }

  /** The sidecar of a file, or null when there is none or it cannot be used. */
  async function readMeta(where: ModelLocation): Promise<PartMeta | null> {
    let text: string
    try {
      text = await files.readFile(where.metaPath)
    } catch (error) {
      if (isMissing(error)) return null
      throw error
    }
    try {
      const parsed = partMetaSchema.safeParse(JSON.parse(text))
      if (parsed.success) return parsed.data
    } catch {
      // Not JSON: the same as a sidecar with the wrong shape.
    }
    log.warn('A model download sidecar is not readable, so its partial file will be discarded', {
      file: where.file,
    })
    return null
  }

  function locate(file: Pick<DownloadableFile, 'file'>): ModelLocation {
    if (!isPlainFileName(file.file)) {
      throw new KeyrecError('STO_E_PATH_INVALID', 'A model file name must be a plain file name', {
        details: { reason: 'not-a-plain-file-name' },
      })
    }
    const dir = folder()
    const path = join(dir, file.file)
    return {
      dir,
      file: file.file,
      path,
      partPath: `${path}${PART_SUFFIX}`,
      metaPath: `${path}${META_SUFFIX}`,
      metaTmpPath: `${path}${META_SUFFIX}${META_TMP_SUFFIX}`,
    }
  }

  return {
    dir: folder,
    locate,

    async prepare(where) {
      await files.mkdir(where.dir)
    },

    async inspect(file, where = locate(file)) {
      const final = await statOrNull(where.path)
      if (final?.isFile() === true && final.size === file.bytes) return { kind: 'installed' }

      const part = await statOrNull(where.partPath)
      if (part?.isFile() !== true) return { kind: 'absent' }
      const meta = await readMeta(where)
      if (meta?.sha256 !== file.sha256 || meta.total !== file.bytes) return { kind: 'absent' }
      const bytes = Math.min(part.size, meta.bytes)
      return bytes > 0 ? { kind: 'partial', bytes, etag: meta.etag } : { kind: 'absent' }
    },

    async freeBytes(where) {
      const stats = await files.statfs(where.dir)
      const free = Number(stats.bavail) * Number(stats.bsize)
      if (!Number.isFinite(free) || free < 0) {
        throw new Error('The file system did not say how much space is free')
      }
      return free
    },

    async openPart(where, mode) {
      return wrapHandle(await files.open(where.partPath, mode === 'create' ? 'w+' : 'r+'))
    },

    async saveMeta(where, file, state) {
      const meta: PartMeta = {
        version: 1,
        sha256: file.sha256,
        total: file.bytes,
        bytes: state.bytes,
        etag: state.etag,
      }
      await files.writeFile(where.metaTmpPath, JSON.stringify(meta))
      await renameReplacing(where.metaTmpPath, where.metaPath)
    },

    async discardPartial(where) {
      await files.rm(where.partPath)
      await files.rm(where.metaPath)
      await files.rm(where.metaTmpPath)
    },

    async removeStaleFinal(where, file) {
      const final = await statOrNull(where.path)
      if (final === null) return
      if (final.isFile() && final.size === file.bytes) return
      log.warn('A model file has the wrong size, so it was deleted', {
        file: where.file,
        bytes: final.size,
        expected: file.bytes,
      })
      await files.rm(where.path)
    },

    async finalize(where) {
      await renameReplacing(where.partPath, where.path)
      // The model is in place. A sidecar that stays behind is harmless (`inspect` looks at the model
      // first), so a failure to delete it must not turn a finished download into an error.
      try {
        await files.rm(where.metaPath)
        await files.rm(where.metaTmpPath)
      } catch (error) {
        log.warn('The sidecar of a finished model download could not be deleted', {
          file: where.file,
          err: error,
        })
      }
    },

    async remove(where) {
      await files.rm(where.path)
      await files.rm(where.partPath)
      await files.rm(where.metaPath)
      await files.rm(where.metaTmpPath)
    },

    async verify(where, file) {
      const stat = await statOrNull(where.path)
      if (stat?.isFile() !== true || stat.size !== file.bytes) return false
      const raw = await files.open(where.path, 'r')
      const source = wrapHandle(raw)
      try {
        const hash = createHash('sha256')
        const whole = await feedHash(source, file.bytes, hash)
        return whole && hash.digest('hex') === file.sha256
      } finally {
        await source.close()
      }
    },
  }
}
