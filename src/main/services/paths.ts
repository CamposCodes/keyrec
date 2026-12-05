import { app, shell } from 'electron'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import type { PlatformPath } from 'node:path'
import { z } from 'zod'
import { KeyrecError, isKeyrecError } from '../../shared/errors'
import { createLogger, type Logger } from '../log'
import {
  AtomicFiles,
  errnoOf,
  nodeFileOps,
  type DirEntry,
  type FileOps,
  type WritableFile,
} from './paths-fs'
import {
  MAX_PATH_LENGTH,
  finalPathOf,
  isInside,
  isOpenableFile,
  isSamePath,
  monthFolderName,
  pathApi,
  pathProblem,
  recordingFolderName,
} from './paths-names'
import { getSettingsService } from './settings'

// PathsService (STO-03): where KEYREC keeps what it records, and the only code that lets a file leave
// or enter that place. It answers three questions for the rest of main, and makes safe file names.
//
// ## Where do recordings go?
//
//   const paths = getPathsService()
//   const { dir } = await paths.createRecordingFolder()       // <output>/2026-11/KEYREC_2026-11-28_14-03-22/
//   paths.outputDir()                                          // the setting, or `<Videos>/KEYREC`
//   await paths.ensureOutputDir()                              // it is there and can be written (CAP-09's preflight)
//   await paths.checkOutputFolder(picked)                      // a folder that a person picked (UI-10)
//
// The default output folder is `<Videos>/KEYREC`: `app.getPath('videos')` is the Videos folder of
// Windows, `~/Movies` on macOS and the XDG one on Linux. `storage.outputDir` of the settings replaces it,
// and only main writes that setting. A folder that is a drive or share root, the home folder or a folder
// that holds it is refused as an output folder: the output folder is a "library folder" (below), and
// those would make the whole disk one. The recording folder layout is that of docs/plan/04 section 4.3.
//
// ## Which files may the library touch?
//
// A path that the library holds is only opened, shown or moved to the trash when it is a file inside
// one of the library folders: the output folder, and every folder that was the output folder when a
// recording was made in it (`ensureOutputDir` remembers them in `<userData>/library-roots.json`, so that
// changing the output folder does not strand the old recordings; changing it moves no files).
//
//   await paths.openFile(recording.filePath)                  // the system's player; true when it accepted
//   await paths.revealFile(recording.filePath)                // selected in the file manager
//   await paths.trashFiles(library.listRecordingFiles(id))    // the OS trash, never a delete; resolves to a count
//
// Each of them resolves the path first (`resolveLibraryFile`): it has to be absolute and free of `..`
// segments, `\\?\` and data streams, and its real path, with every link resolved, has to be inside a
// library folder. A link in a library folder that leads out of it is therefore refused, and so is `..`.
// `openFile` also only opens the types of file that KEYREC writes (never a program or a script, which
// `shell.openPath` would run). The `shell` functions are read from Electron when a call is made, so that
// TEST-02's `shell` seam, which replaces them, sees every call.
//
// The renderer never gives a path to any of this: the `library.open`, `library.reveal` and
// `library.trash` channels (src/main/ipc/handlers/library.ts) take a recording id.
//
// ## How is a file written so that a crash cannot tear it?
//
//   await paths.writeFileAtomic(target, text)                  // transcript.json, an export: all or nothing
//   const partial = partialPathFor(output)                     // a producer such as ffmpeg writes here ...
//   await paths.finalizePartial(partial)                       // ... and the file gets its real name, in one step
//   const leftovers = await paths.listPartialFiles()           // for the recovery prompt (STO-04)
//
// The mechanism, and what each failure means, is in ./paths-fs.ts. `writeFileAtomic` takes any absolute
// path: an export goes where the person chose in the save dialog, which is not a library folder.
//
// ## Names
//
// `sanitizeFileName` (./paths-names.ts, re-exported here) turns any text into a name that is safe on all
// three systems. Use it for every name that is made from a title or from input.
//
// ## Errors
//
// Every failure is a `KeyrecError`, and none of its messages holds a path (they cross the IPC boundary):
//   STO_E_PATH_INVALID         the path was rejected: `details.reason` says why (see `PathReason`)
//   STO_E_PATH_OUTSIDE_ROOT    a real path that is not inside a library folder
//   STO_E_FILE_MISSING         the file is not there
//   STO_E_OUTPUT_NOT_WRITABLE  the output folder is missing or cannot be written (`details.reason`)
//   STO_E_FINALIZE             a write or a move into place failed (`details.errno` is the system's code)
//   STO_E_TRASH_FAILED         the system could not move a file to the trash
//
// Tests build a service of their own with `createPathsService({ ... })` and `setPathsService` it, or
// pass fake `files` and `shell`: see ./paths.testkit.ts.

export {
  DEFAULT_NAME_BYTES,
  PARTIAL_SUFFIX,
  finalPathOf,
  isPartialPath,
  isReservedDeviceName,
  isSafeFileName,
  monthFolderName,
  partialPathFor,
  recordingFolderName,
  sanitizeFileName,
} from './paths-names'
export type { SanitizeOptions } from './paths-names'
export type { FileOps } from './paths-fs'

/** The name of the output folder inside the Videos folder. */
export const OUTPUT_FOLDER_NAME = 'KEYREC'

/** The file in the user data folder that remembers the former output folders. */
export const ROOTS_FILE = 'library-roots.json'

const ROOTS_FILE_VERSION = 1
/** The most former output folders that are remembered. The oldest are forgotten first. */
const MAX_REMEMBERED_ROOTS = 16
/** A name for a new recording folder is tried this many times (`-2`, `-3`, ...). */
const MAX_NAME_ATTEMPTS = 100
/**
 * How deep `listPartialFiles` looks below a library folder: the folder itself, a month, and a
 * recording. That is where KEYREC writes files.
 */
const PARTIAL_SCAN_DEPTH = 2

/** The part of Electron's `shell` that PathsService uses. */
export interface ShellActions {
  /** Resolves with a message when the system could not open the file, and with `''` when it did. */
  openPath(path: string): Promise<string>
  showItemInFolder(fullPath: string): void
  trashItem(path: string): Promise<void>
}

/** Why `STO_E_PATH_INVALID` was raised: a `PathProblem` of ./paths-names.ts, or one of these. */
export type PathReason =
  | NonNullable<ReturnType<typeof pathProblem>>
  | 'too-broad'
  | 'not-a-file'
  | 'not-openable'
  | 'unresolvable'
  | 'partial-name'
  | 'not-partial'
  | 'other-folder'

export interface RecordingFolder {
  /** The new folder, which exists and is empty. */
  readonly dir: string
  /** Its name: `KEYREC_2026-11-28_14-03-22`, with `-2`, `-3` and so on when the second is taken. */
  readonly name: string
  /** The output folder it is in. */
  readonly root: string
}

/** A file that was being written when KEYREC stopped. */
export interface PartialFile {
  /** The `.partial` file. */
  readonly path: string
  /** The name it would have had. */
  readonly finalPath: string
  readonly bytes: number
  /** When it was last written, in milliseconds since the epoch. */
  readonly modifiedAt: number
}

export interface PathsServiceOptions {
  /** Default: `process.platform`. */
  readonly platform?: NodeJS.Platform
  /** The file system. Default: Node's. */
  readonly files?: FileOps
  /** The system's actions. Default: Electron's `shell`, looked up at every call. */
  readonly shell?: ShellActions
  /** `storage.outputDir` of the settings, `null` for the default. Default: the settings service. */
  readonly outputDirSetting?: () => string | null
  /** The Videos folder. Default: `app.getPath('videos')`, and `~/Videos` where Electron has none. */
  readonly videosDir?: () => string
  readonly homeDir?: () => string
  /** Where `library-roots.json` is kept. Default: `app.getPath('userData')`. */
  readonly userDataDir?: () => string
  /** The clock. Default: the real one. */
  readonly now?: () => Date
  /** The wait between two attempts to move a file on Windows. Default: `setTimeout`. */
  readonly sleep?: (ms: number) => Promise<void>
  /** Default: the `paths` logger. */
  readonly logger?: Logger
}

// What `library-roots.json` holds. Anything else in it is ignored.
const rootsFileSchema = z.strictObject({
  version: z.literal(ROOTS_FILE_VERSION),
  roots: z.array(z.string().max(MAX_PATH_LENGTH)).max(MAX_REMEMBERED_ROOTS),
})

function invalidPath(reason: PathReason, cause?: unknown): KeyrecError {
  return new KeyrecError('STO_E_PATH_INVALID', `The path was rejected (${reason})`, {
    ...(cause === undefined ? {} : { cause }),
    details: { reason },
  })
}

type FolderReason = 'missing' | 'not-a-folder' | 'not-writable' | 'unusable' | 'no-free-name'

function folderReason(error: unknown): FolderReason {
  switch (errnoOf(error)) {
    case 'ENOENT':
      return 'missing'
    case 'ENOTDIR':
    case 'EEXIST':
      return 'not-a-folder'
    case 'EACCES':
    case 'EPERM':
    case 'EROFS':
      return 'not-writable'
    default:
      return 'unusable'
  }
}

function folderFailure(reason: FolderReason, cause?: unknown): KeyrecError {
  return new KeyrecError('STO_E_OUTPUT_NOT_WRITABLE', undefined, {
    ...(cause === undefined ? {} : { cause }),
    details: { reason, errno: errnoOf(cause) },
  })
}

function isCode(error: unknown, code: string): boolean {
  return isKeyrecError(error) && error.code === code
}

export class PathsService {
  private readonly platform: NodeJS.Platform
  private readonly api: PlatformPath
  private readonly files: FileOps
  private readonly shellOf: () => ShellActions
  private readonly outputDirSetting: () => string | null
  private readonly videosDirOf: () => string
  private readonly homeDirOf: () => string
  private readonly userDataDirOf: () => string
  private readonly now: () => Date
  private readonly log: Logger
  private readonly atomic: AtomicFiles
  /** The former output folders, loaded once. The array is updated in place, so every caller shares it. */
  private remembered: Promise<string[]> | undefined
  private readonly warned = new Set<string>()

  constructor(options: PathsServiceOptions = {}) {
    this.platform = options.platform ?? process.platform
    this.api = pathApi(this.platform)
    this.files = options.files ?? nodeFileOps
    const injected = options.shell
    // Electron's functions are read at each call and never kept, see the note at the top.
    this.shellOf = injected === undefined ? () => shell : () => injected
    this.outputDirSetting =
      options.outputDirSetting ?? (() => getSettingsService().get().storage.outputDir)
    this.homeDirOf = options.homeDir ?? homedir
    this.videosDirOf =
      options.videosDir ??
      (() => {
        try {
          return app.getPath('videos')
        } catch {
          // Electron throws when the system has no such folder.
          return this.api.join(this.homeDirOf(), 'Videos')
        }
      })
    this.userDataDirOf = options.userDataDir ?? (() => app.getPath('userData'))
    this.now = options.now ?? (() => new Date())
    this.log = options.logger ?? createLogger('paths')
    this.atomic = new AtomicFiles({
      files: this.files,
      platform: this.platform,
      sleep:
        options.sleep ??
        ((ms) =>
          new Promise<void>((resolve) => {
            setTimeout(resolve, ms)
          })),
      logger: this.log,
    })
  }

  // ---- The output folder -------------------------------------------------------------------

  /** `<Videos>/KEYREC`. */
  defaultOutputDir(): string {
    return this.api.join(this.videosDirOf(), OUTPUT_FOLDER_NAME)
  }

  /**
   * The folder that recordings go to now: `storage.outputDir`, or the default. Throws
   * `STO_E_PATH_INVALID` when the setting is not a folder that can be used (a settings file that came
   * from another system, say). It does not look at the disk: `ensureOutputDir` does.
   */
  outputDir(): string {
    return this.usableFolder(this.outputDirSetting() ?? this.defaultOutputDir())
  }

  /**
   * Makes sure the output folder is there and can be written, creating it when it is not, and
   * returns it. It tests the folder by making and removing a small file, because the attributes and
   * the permissions that the system reports do not say whether a write will work. The folder is
   * remembered as a library folder. Throws `STO_E_OUTPUT_NOT_WRITABLE` (`details.reason`: `missing`,
   * `not-a-folder`, `not-writable` or `unusable`) when it cannot be used.
   */
  async ensureOutputDir(): Promise<string> {
    const dir = this.outputDir()
    await this.assertWritable(dir, true)
    await this.remember(dir)
    return dir
  }

  /**
   * Checks a folder that a person picked to be the output folder, which has to exist (the picker
   * made it). Returns it, as a normalized absolute path. It changes nothing: the caller writes the
   * setting. Throws `STO_E_PATH_INVALID` for a path that must not be used, and
   * `STO_E_OUTPUT_NOT_WRITABLE` for one that cannot be written.
   */
  async checkOutputFolder(folder: string): Promise<string> {
    const dir = this.usableFolder(folder)
    await this.assertWritable(dir, false)
    return dir
  }

  /**
   * Makes the folder of a new recording, `<output>/<yyyy-MM>/KEYREC_<date>_<time>/`, in local time,
   * and returns it. The name gets `-2`, `-3` and so on when two recordings start in the same second.
   * The folder is new and empty.
   */
  async createRecordingFolder(startedAt: Date = this.now()): Promise<RecordingFolder> {
    const root = await this.ensureOutputDir()
    const month = this.api.join(root, monthFolderName(startedAt))
    const base = recordingFolderName(startedAt)
    try {
      await this.files.makeFolders(month)
      for (let attempt = 1; attempt <= MAX_NAME_ATTEMPTS; attempt += 1) {
        const name = attempt === 1 ? base : `${base}-${String(attempt)}`
        const dir = this.api.join(month, name)
        try {
          await this.files.makeFolder(dir)
          return { dir, name, root }
        } catch (error) {
          // The name is taken: try the next one.
          if (errnoOf(error) !== 'EEXIST') throw error
        }
      }
    } catch (error) {
      throw folderFailure(folderReason(error), error)
    }
    throw folderFailure('no-free-name')
  }

  // ---- The library folders -----------------------------------------------------------------

  /**
   * The library folders: the output folder, and the former ones that recordings were made in. As
   * written, not resolved. A setting that cannot be used is left out and logged once, so that a bad
   * setting does not stop the library from reaching its old recordings.
   */
  async roots(): Promise<readonly string[]> {
    const found: string[] = []
    const add = (dir: string): void => {
      if (!found.some((known) => isSamePath(known, dir, this.platform))) found.push(dir)
    }
    try {
      add(this.outputDir())
    } catch (error) {
      this.warnOnce(
        'The output folder of the settings cannot be used, so it is not a library folder',
        error,
      )
    }
    for (const dir of await this.rememberedRoots()) add(dir)
    return found
  }

  /**
   * The real path of a file that the library holds: with every link resolved, and checked to be a
   * file inside a library folder. This is the one gate that `openFile`, `revealFile` and `trashFiles`
   * pass, and what they hand to the system, so that what was checked is what is used.
   * Throws `STO_E_PATH_INVALID` (not usable as a path, or not a file), `STO_E_FILE_MISSING` and
   * `STO_E_PATH_OUTSIDE_ROOT`.
   */
  async resolveLibraryFile(path: string): Promise<string> {
    const problem = pathProblem(path, this.platform)
    if (problem !== undefined) throw invalidPath(problem)

    let real: string
    try {
      real = await this.files.realpath(path)
    } catch (error) {
      throw this.unresolvable(error)
    }
    const folders = await this.realRoots()
    if (!folders.some((root) => isInside(root, real, this.platform))) {
      this.log.warn('A file outside the library folders was refused', {
        code: 'STO_E_PATH_OUTSIDE_ROOT',
        folder: this.api.dirname(real),
      })
      throw new KeyrecError('STO_E_PATH_OUTSIDE_ROOT')
    }
    try {
      if (!(await this.files.stat(real)).isFile()) throw invalidPath('not-a-file')
    } catch (error) {
      if (isKeyrecError(error)) throw error
      throw this.unresolvable(error)
    }
    return real
  }

  /**
   * Opens a library file in the program that the system uses for its type. Resolves with whether the
   * system accepted it (`false`: it said it could not, and the log has what it said). Only the types
   * of file that KEYREC writes are opened: `STO_E_PATH_INVALID` (`not-openable`) for any other.
   * Otherwise as `resolveLibraryFile`.
   */
  async openFile(path: string): Promise<boolean> {
    const real = await this.resolveLibraryFile(path)
    if (!isOpenableFile(real, this.platform)) {
      this.log.warn('A library file of a type that is not opened was refused', {
        code: 'STO_E_PATH_INVALID',
        extension: this.api.extname(real).toLowerCase(),
      })
      throw invalidPath('not-openable')
    }
    let message: string
    try {
      message = await this.shellOf().openPath(real)
    } catch (error) {
      message = error instanceof Error ? error.message : 'The system refused to open the file'
    }
    if (message === '') return true
    this.log.warn('The system could not open a library file', { reason: message })
    return false
  }

  /**
   * Opens the output folder in the file manager, creating it first as `ensureOutputDir` does. The
   * folder is the configured one, never a path from a page. Resolves with whether the system opened it
   * (`false`: it said it could not, and the log has what it said).
   */
  async openOutputDir(): Promise<boolean> {
    const dir = await this.ensureOutputDir()
    let message: string
    try {
      message = await this.shellOf().openPath(dir)
    } catch (error) {
      message = error instanceof Error ? error.message : 'The system refused to open the folder'
    }
    if (message === '') return true
    this.log.warn('The system could not open the output folder', { reason: message })
    return false
  }

  /** Shows a library file in the file manager, selected where the system can. As `resolveLibraryFile`. */
  async revealFile(path: string): Promise<void> {
    this.shellOf().showItemInFolder(await this.resolveLibraryFile(path))
  }

  /**
   * Moves library files to the OS trash, which is a move and never a delete: a person can put them
   * back. Resolves with how many it moved. Every path is checked first, and nothing is moved unless all
   * pass, so that one path outside the library folders stops the lot. A file that is not there is not
   * an error (it was moved, so a second attempt after a failure picks up where the first stopped), and
   * a path that two names lead to is moved once. Throws `STO_E_TRASH_FAILED` when the system cannot.
   */
  async trashFiles(paths: readonly string[]): Promise<number> {
    const files = new Set<string>()
    for (const path of paths) {
      try {
        files.add(await this.resolveLibraryFile(path))
      } catch (error) {
        if (!isCode(error, 'STO_E_FILE_MISSING')) throw error
      }
    }
    let moved = 0
    for (const file of files) {
      try {
        await this.shellOf().trashItem(file)
        moved += 1
      } catch (error) {
        // Gone by now: someone else moved it, which is what was asked for.
        if (await this.isGone(file)) continue
        this.log.warn('The system could not move a library file to the trash', {
          code: 'STO_E_TRASH_FAILED',
          err: error,
        })
        throw new KeyrecError('STO_E_TRASH_FAILED', undefined, { cause: error })
      }
    }
    return moved
  }

  // ---- Files that are written ---------------------------------------------------------------

  /**
   * Writes `data` to `target` as a whole or not at all (see ./paths-fs.ts). The folder of `target`
   * has to exist. A string is written as UTF-8 without a byte order mark.
   */
  writeFileAtomic(target: string, data: string | Uint8Array): Promise<void> {
    return this.atomic.write(target, data)
  }

  /**
   * Gives a finished `.partial` file its real name, in one step. `target` is the path without the
   * suffix unless it is given. Resolves with the final path. The `.partial` stays when it fails.
   */
  finalizePartial(partial: string, target?: string): Promise<string> {
    return this.atomic.finalize(partial, target)
  }

  /**
   * The `.partial` files in the library folders: what was being written when KEYREC stopped, newest
   * first. It looks where KEYREC writes (a library folder, its months and its recordings), and does not
   * follow links. It cannot tell a leftover from a file that is being written right now, so ask at
   * startup, before anything writes, when every one of them is a leftover.
   */
  async listPartialFiles(): Promise<PartialFile[]> {
    const found: PartialFile[] = []
    for (const root of await this.roots()) await this.collectPartials(root, 0, found)
    return found.sort((a, b) => b.modifiedAt - a.modifiedAt || a.path.localeCompare(b.path))
  }

  // ---- Inside ------------------------------------------------------------------------------

  /** `folder` as a normalized absolute path, when it can be an output folder. */
  private usableFolder(folder: string): string {
    const problem = pathProblem(folder, this.platform)
    if (problem !== undefined) throw invalidPath(problem)
    const dir = this.api.resolve(folder)
    if (this.isTooBroad(dir)) throw invalidPath('too-broad')
    return dir
  }

  /** A drive, a share, `/`, the home folder or a folder that holds it: not a place to keep recordings. */
  private isTooBroad(dir: string): boolean {
    if (isSamePath(dir, this.api.parse(dir).root, this.platform)) return true
    let home: string
    try {
      home = this.homeDirOf()
    } catch {
      return false
    }
    return (
      home !== '' && (isSamePath(dir, home, this.platform) || isInside(dir, home, this.platform))
    )
  }

  private async assertWritable(dir: string, create: boolean): Promise<void> {
    try {
      if (create) await this.files.makeFolders(dir)
      if (!(await this.files.stat(dir)).isDirectory()) throw folderFailure('not-a-folder')
      const probe = this.api.join(dir, `.keyrec-write-test-${randomBytes(4).toString('hex')}`)
      const file: WritableFile = await this.files.open(probe, 'wx')
      try {
        await file.close()
      } finally {
        await this.removeQuietly(probe)
      }
    } catch (error) {
      if (isKeyrecError(error)) throw error
      throw folderFailure(folderReason(error), error)
    }
  }

  private async removeQuietly(path: string): Promise<void> {
    try {
      await this.files.remove(path)
    } catch (error) {
      this.log.warn('A temporary file could not be removed', { err: error })
    }
  }

  private async isGone(path: string): Promise<boolean> {
    try {
      await this.files.stat(path)
      return false
    } catch (error) {
      return errnoOf(error) === 'ENOENT'
    }
  }

  /** What the real path of a library file's own path says when it cannot be had. */
  private unresolvable(error: unknown): KeyrecError {
    const errno = errnoOf(error)
    if (errno === 'ENOENT' || errno === 'ENOTDIR') {
      return new KeyrecError('STO_E_FILE_MISSING', undefined, { cause: error })
    }
    return invalidPath('unresolvable', error)
  }

  /** The library folders that exist, with their links resolved. A folder that is not there holds no file. */
  private async realRoots(): Promise<string[]> {
    const real: string[] = []
    for (const root of await this.roots()) {
      try {
        real.push(await this.files.realpath(root))
      } catch {
        // Not there (a drive that is not plugged in): nothing in it can be asked for.
      }
    }
    return real
  }

  private async collectPartials(dir: string, depth: number, found: PartialFile[]): Promise<void> {
    let entries: DirEntry[]
    try {
      entries = await this.files.readFolder(dir)
    } catch {
      return // not there, or not readable: it holds nothing to offer
    }
    for (const entry of entries) {
      const path = this.api.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (depth < PARTIAL_SCAN_DEPTH) await this.collectPartials(path, depth + 1, found)
        continue
      }
      const finalPath = entry.isFile() ? finalPathOf(path, this.platform) : undefined
      if (finalPath === undefined) continue
      try {
        const facts = await this.files.stat(path)
        found.push({ path, finalPath, bytes: facts.size, modifiedAt: facts.mtimeMs })
      } catch {
        // Finished or removed while we looked.
      }
    }
  }

  // ---- The former output folders -----------------------------------------------------------

  private rootsFile(): string {
    return this.api.join(this.userDataDirOf(), ROOTS_FILE)
  }

  private rememberedRoots(): Promise<string[]> {
    this.remembered ??= this.loadRemembered()
    return this.remembered
  }

  /** The file's list, without the entries that could not be a library folder. Never throws. */
  private async loadRemembered(): Promise<string[]> {
    let text: string
    try {
      text = await this.files.readText(this.rootsFile())
    } catch (error) {
      if (errnoOf(error) !== 'ENOENT')
        this.warnOnce('The list of library folders could not be read', error)
      return []
    }
    let parsed: ReturnType<typeof rootsFileSchema.safeParse>
    try {
      parsed = rootsFileSchema.safeParse(JSON.parse(text))
    } catch (error) {
      this.warnOnce('The list of library folders is not JSON and was ignored', error)
      return []
    }
    if (!parsed.success) {
      this.warnOnce('The list of library folders is not valid and was ignored', parsed.error)
      return []
    }
    return parsed.data.roots.filter((root) => {
      try {
        this.usableFolder(root)
        return true
      } catch {
        return false
      }
    })
  }

  /** Adds `dir` to the folders that are remembered, and saves them. Failing to save is logged, not raised. */
  private async remember(dir: string): Promise<void> {
    const known = await this.rememberedRoots()
    if (known.some((entry) => isSamePath(entry, dir, this.platform))) return
    known.unshift(dir)
    known.length = Math.min(known.length, MAX_REMEMBERED_ROOTS)
    const content = `${JSON.stringify({ version: ROOTS_FILE_VERSION, roots: known }, null, 2)}\n`
    try {
      // The user data folder exists by now (the settings are written there), but it costs one call to be sure.
      await this.files.makeFolders(this.userDataDirOf())
      await this.atomic.write(this.rootsFile(), content)
    } catch (error) {
      this.warnOnce('The list of library folders could not be saved', error)
    }
  }

  /** A problem that would repeat on every call is logged the first time only. */
  private warnOnce(message: string, error: unknown): void {
    if (this.warned.has(message)) return
    this.warned.add(message)
    this.log.warn(message, { err: error })
  }
}

// ---------------------------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------------------------

/** A service of its own, for tests and for code that must not share the app's one. */
export function createPathsService(options: PathsServiceOptions = {}): PathsService {
  return new PathsService(options)
}

let instance: PathsService | undefined

/**
 * The app's service, created on first use. It reads `storage.outputDir` from the settings service
 * when it needs it, so it can be asked at any time after the settings module has started.
 */
export function getPathsService(): PathsService {
  instance ??= createPathsService()
  return instance
}

/** Makes `service` the one that `getPathsService` finds, or `undefined` for a new one on the next call. */
export function setPathsService(service: PathsService | undefined): void {
  instance = service
}
