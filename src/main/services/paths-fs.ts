import {
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  type FileHandle,
} from 'node:fs/promises'
import { KeyrecError, isKeyrecError } from '../../shared/errors'
import type { Logger } from '../log'
import {
  PARTIAL_SUFFIX,
  comparablePath,
  isPartialPath,
  isSamePath,
  partialPathFor,
  pathApi,
  pathProblem,
} from './paths-names'

// The file system under PathsService (STO-03), and the one place in the app that writes a file the
// way that survives a crash: the data goes to `<name>.partial`, is flushed to the disk, and only then
// does the file get its real name, in one step. A reader of `<name>`, and a restart after a crash or a
// power cut, sees the whole old file or the whole new one and never a torn one.
//
//   await atomic.write(target, text)               write it all and put it in place (transcript.json, an export)
//   await atomic.finalize(partial)                 put a file that someone else has written in place (an ffmpeg output)
//
// ## The steps of `write`
//   1. a `.partial` left by an earlier crash is removed, and a new one is created (`wx`: it must not
//      exist, and a planted link is never followed);
//   2. the data is written and flushed (`fsync`), and the file is closed;
//   3. the `.partial` is renamed over the target. A rename replaces the target in one step, on all three
//      systems. On Windows it can fail for a moment (EPERM, EACCES, EBUSY) because a virus scanner or the
//      indexer has the new file open, so it is repeated a few times;
//   4. the folder is flushed, where the system allows it, so that the rename survives a power cut.
// A failure in any step removes the `.partial` (it is ours) and leaves the target as it was.
//
// `finalize` is steps 2's flush, 3 and 4 for a file that someone else wrote. It never removes the
// `.partial` when it fails: that file is the only copy of what the producer made, and what to do with
// it (try again, offer it for recovery) is for the caller to decide.
//
// Writes to the same target in this process are queued, one after the other, because they share the
// name of the `.partial`. (KEYREC is one instance per user, so no other process writes these files.)
//
// What goes wrong is a `KeyrecError`: `STO_E_FINALIZE` for a write or a move that failed (the system
// error is the `cause`, and its code is `details.errno`, for example `ENOSPC` for a full disk),
// `STO_E_PATH_INVALID` for a path that must not be used, `STO_E_FILE_MISSING` for a `.partial` that is not
// there. No message holds a path.

/** The part of a file handle that is used. A real `FileHandle` fits it. */
export interface WritableFile {
  writeFile(data: string | Uint8Array): Promise<void>
  sync(): Promise<void>
  close(): Promise<void>
}

/** What is known of a file or a folder: the part of `fs.Stats` that is used. */
export interface FileFacts {
  readonly size: number
  readonly mtimeMs: number
  isFile(): boolean
  isDirectory(): boolean
}

/** One entry of a folder: the part of `fs.Dirent` that is used. A link is neither a file nor a folder. */
export interface DirEntry {
  readonly name: string
  isFile(): boolean
  isDirectory(): boolean
}

/** What PathsService needs of the file system. The default is `nodeFileOps`; a test passes its own. */
export interface FileOps {
  /** Creates a folder and the folders above it. A folder that is there is not an error. */
  makeFolders(path: string): Promise<void>
  /** Creates one folder. Throws `EEXIST` when the name is taken, which is how a free name is found. */
  makeFolder(path: string): Promise<void>
  /** `wx` creates a new file and fails with `EEXIST` when there is one; `r+` opens an existing file for writing. */
  open(path: string, flags: 'wx' | 'r+'): Promise<WritableFile>
  /** Gives a file a new name, replacing a file that has it. */
  rename(from: string, to: string): Promise<void>
  /** Removes a file. A file that is not there is not an error. */
  remove(path: string): Promise<void>
  /** What a path is, following links. */
  stat(path: string): Promise<FileFacts>
  /** The path with every link resolved, and the case that the disk has. */
  realpath(path: string): Promise<string>
  readFolder(path: string): Promise<DirEntry[]>
  readText(path: string): Promise<string>
  /** Best effort: flushes a folder so that a rename in it survives a power cut. Never throws. */
  syncFolder(path: string): Promise<void>
}

async function syncFolderOf(path: string): Promise<void> {
  // Windows cannot open a folder, and some file systems refuse: neither is worth failing a write.
  if (process.platform === 'win32') return
  let handle: FileHandle | undefined
  try {
    handle = await open(path, 'r')
    await handle.sync()
  } catch {
    // Not supported here. Nothing was written through this handle, so nothing is lost.
  }
  await handle?.close().catch(() => undefined)
}

export const nodeFileOps: FileOps = {
  makeFolders: async (path) => {
    await mkdir(path, { recursive: true })
  },
  makeFolder: async (path) => {
    await mkdir(path)
  },
  open: (path, flags) => open(path, flags),
  rename: (from, to) => rename(from, to),
  remove: (path) => rm(path, { force: true, maxRetries: 5, retryDelay: 100 }),
  stat: (path) => stat(path),
  realpath: (path) => realpath(path),
  readFolder: (path) => readdir(path, { withFileTypes: true }),
  readText: (path) => readFile(path, 'utf8'),
  syncFolder: syncFolderOf,
}

/** The `code` of a system error (`ENOSPC`), or `undefined`. */
export function errnoOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  return typeof error.code === 'string' ? error.code : undefined
}

/** Errors that a Windows file operation raises while another program has the file open for a moment. */
const TRANSIENT_ON_WINDOWS: ReadonlySet<string> = new Set(['EPERM', 'EACCES', 'EBUSY'])

/** Waits between attempts: about one second in all. */
const RETRY_DELAYS_MS: readonly number[] = [10, 20, 40, 80, 160, 200, 200, 200]

export interface AtomicFilesOptions {
  readonly files: FileOps
  readonly platform: NodeJS.Platform
  /** The wait between two attempts. */
  readonly sleep: (ms: number) => Promise<void>
  readonly logger: Logger
}

function noop(): void {
  // Deliberately empty: the tail of a queue only has to settle.
}

export class AtomicFiles {
  private readonly files: FileOps
  private readonly platform: NodeJS.Platform
  private readonly sleep: (ms: number) => Promise<void>
  private readonly log: Logger
  private readonly queues = new Map<string, Promise<void>>()

  constructor(options: AtomicFilesOptions) {
    this.files = options.files
    this.platform = options.platform
    this.sleep = options.sleep
    this.log = options.logger
  }

  /**
   * Writes `data` (a string is UTF-8, with no byte order mark) to `target` as a whole or not at all.
   * The folder of `target` has to exist. A `target` that is a folder, or is in use for good, makes it
   * fail with `STO_E_FINALIZE`, and the old file is untouched.
   */
  async write(target: string, data: string | Uint8Array): Promise<void> {
    const partial = this.partialOf(target)
    await this.queued(target, async () => {
      let file: WritableFile | undefined
      try {
        await this.files.remove(partial)
        file = await this.retried(() => this.files.open(partial, 'wx'))
        await file.writeFile(data)
        await file.sync()
        const written = file
        file = undefined
        await written.close()
        await this.moveIntoPlace(partial, target)
      } catch (error) {
        if (file !== undefined) await this.closeQuietly(file)
        await this.discard(partial)
        throw this.failure(error, 'write')
      }
    })
  }

  /**
   * Puts a finished `.partial` file under its real name, replacing a file that has it. `target` is the
   * `.partial` path without the suffix unless it is given, and has to be in the same folder: only
   * there is a rename one step. Returns the path of the file. When it fails the `.partial` stays.
   */
  async finalize(partial: string, target?: string): Promise<string> {
    const to = this.finalTargetOf(partial, target)
    await this.queued(to, async () => {
      try {
        const facts = await this.files.stat(partial)
        if (!facts.isFile()) {
          throw new KeyrecError('STO_E_PATH_INVALID', 'The path was rejected (not-a-file)', {
            details: { reason: 'not-a-file' },
          })
        }
        await this.flush(partial)
        await this.moveIntoPlace(partial, to)
      } catch (error) {
        throw this.failure(error, 'finalize')
      }
    })
    return to
  }

  // ---- inside --------------------------------------------------------------------------------

  /** The `.partial` path of `target`, after the checks that make `target` fit to be written. */
  private partialOf(target: string): string {
    this.assertUsable(target)
    if (isPartialPath(target, this.platform)) {
      throw new KeyrecError('STO_E_PATH_INVALID', 'The path is the name of a file in progress', {
        details: { reason: 'partial-name' },
      })
    }
    return partialPathFor(target)
  }

  private finalTargetOf(partial: string, target: string | undefined): string {
    this.assertUsable(partial)
    if (!isPartialPath(partial, this.platform)) {
      throw new KeyrecError(
        'STO_E_PATH_INVALID',
        'The path is not the name of a file in progress',
        {
          details: { reason: 'not-partial' },
        },
      )
    }
    const to = target ?? partial.slice(0, partial.length - PARTIAL_SUFFIX.length)
    this.assertUsable(to)
    if (isPartialPath(to, this.platform)) {
      throw new KeyrecError('STO_E_PATH_INVALID', 'The path is the name of a file in progress', {
        details: { reason: 'partial-name' },
      })
    }
    const api = pathApi(this.platform)
    if (!isSamePath(api.dirname(partial), api.dirname(to), this.platform)) {
      throw new KeyrecError(
        'STO_E_PATH_INVALID',
        'A file is finished in the folder it was written in',
        {
          details: { reason: 'other-folder' },
        },
      )
    }
    return to
  }

  private assertUsable(path: string): void {
    const problem = pathProblem(path, this.platform)
    if (problem !== undefined) {
      throw new KeyrecError('STO_E_PATH_INVALID', `The path was rejected (${problem})`, {
        details: { reason: problem },
      })
    }
  }

  /** Runs `work` after the work that is queued for the same path, whether that succeeded or not. */
  private queued<T>(path: string, work: () => Promise<T>): Promise<T> {
    const key = comparablePath(path, this.platform)
    const run = (this.queues.get(key) ?? Promise.resolve()).then(work)
    const tail = run.then(noop, noop)
    this.queues.set(key, tail)
    void tail.then(() => {
      if (this.queues.get(key) === tail) this.queues.delete(key)
    })
    return run
  }

  /** Flushes a file that someone else wrote. A system that refuses it is not a reason to fail: the rename is what matters. */
  private async flush(path: string): Promise<void> {
    let file: WritableFile | undefined
    try {
      file = await this.files.open(path, 'r+')
      await file.sync()
    } catch (error) {
      this.log.warn('A file could not be flushed before it was put in place', { err: error })
    }
    if (file !== undefined) await this.closeQuietly(file)
  }

  private async moveIntoPlace(from: string, to: string): Promise<void> {
    await this.retried(() => this.files.rename(from, to))
    await this.files.syncFolder(pathApi(this.platform).dirname(to))
  }

  /** Repeats a step that Windows refuses for a moment. Elsewhere these errors are real, and fail at once. */
  private async retried<T>(operation: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await operation()
      } catch (error) {
        const delay = RETRY_DELAYS_MS[attempt]
        if (
          this.platform !== 'win32' ||
          delay === undefined ||
          !TRANSIENT_ON_WINDOWS.has(errnoOf(error) ?? '')
        ) {
          throw error
        }
        await this.sleep(delay)
      }
    }
  }

  private async closeQuietly(file: WritableFile): Promise<void> {
    try {
      await file.close()
    } catch {
      // The error that made us close is the one to report.
    }
  }

  private async discard(path: string): Promise<void> {
    try {
      await this.files.remove(path)
    } catch (error) {
      this.log.warn('A file in progress could not be removed after a failure', { err: error })
    }
  }

  private failure(error: unknown, step: 'write' | 'finalize'): Error {
    if (isKeyrecError(error)) return error
    const errno = errnoOf(error)
    const missing = errno === 'ENOENT' && step === 'finalize'
    const failure = missing
      ? new KeyrecError('STO_E_FILE_MISSING', 'The file in progress is not there', { cause: error })
      : new KeyrecError(
          'STO_E_FINALIZE',
          step === 'write'
            ? 'A file could not be written and put in place'
            : 'A finished file could not be put in place',
          { cause: error, details: { step, errno } },
        )
    this.log.warn('A file could not be put in place', { code: failure.code, err: error, step })
    return failure
  }
}
