import { posix, win32, type PlatformPath } from 'node:path'

// The pure half of PathsService (STO-03, ./paths.ts): what a safe file name is, what a usable path is,
// where one folder sits inside another, and the names KEYREC gives to the things it writes. Nothing
// here touches the disk or Electron, and every function that depends on the operating system takes
// the platform as an argument, so that the rules of Windows are tested on all three CI machines.
//
// ## Names
//
// `sanitizeFileName` makes a name that is legal on Windows, macOS and Linux at once, whatever the
// machine it runs on. The strictest system sets the rules, because a recording folder is copied to
// an NTFS or exFAT drive, a cloud folder or another computer, and a name that only Linux accepts is
// a trap there. It never throws and never returns an empty name, a name with a path separator in it,
// `.`, `..`, a name that ends in a dot or a space, or a Windows device name such as `NUL`.
//
// ## Paths
//
// `pathProblem` is the first gate of every path that PathsService is handed: it says what is wrong
// with a path without touching the disk, or `undefined` when nothing is. The real check against the
// folders that KEYREC manages is made by PathsService on real paths (it resolves symbolic links
// first), because a lexical test alone is fooled by a link inside a folder.

/** The longest path that is accepted. The settings and the library use the same limit. */
export const MAX_PATH_LENGTH = 4_096

/**
 * The longest name `sanitizeFileName` makes, in UTF-8 bytes. File systems allow 255 (ext4 counts
 * bytes, NTFS and APFS count characters), and the room that is left is for `.partial`, a `-2` and the
 * like.
 */
export const DEFAULT_NAME_BYTES = 200

/** What a file is called while it is being written (see `partialPathFor`). */
export const PARTIAL_SUFFIX = '.partial'

export function pathApi(platform: NodeJS.Platform): PlatformPath {
  return platform === 'win32' ? win32 : posix
}

/** Windows and macOS file systems ignore case by default, Linux ones do not. */
export function isCaseInsensitive(platform: NodeJS.Platform): boolean {
  return platform === 'win32' || platform === 'darwin'
}

// ---------------------------------------------------------------------------------------------
// File names
// ---------------------------------------------------------------------------------------------

// The names Windows keeps for devices: they cannot be a file, with any extension, in any folder. The
// superscript digits are reserved too (Microsoft's naming rules list COM¹ to LPT³), and so are
// `CONIN$` and `CONOUT$`. Compared without regard to case, on the part before the first dot.
const DEVICE_NAME = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9\u{b9}\u{b2}\u{b3}])$/iu

/**
 * Whether Windows would take `segment` for a device (`NUL`, `com1.txt`, `Aux.`): the part before the
 * first dot, without trailing spaces, is one of the reserved names. A name that only starts with one
 * (`CONSOLE`, `COM10`) is fine.
 */
export function isReservedDeviceName(segment: string): boolean {
  const stem = segment.split('.')[0] ?? ''
  return DEVICE_NAME.test(stem.trimEnd())
}

// `<>:"/\|?*` are refused by Windows in a name; the first two sets are also what separates folders.
const NOT_IN_A_NAME = /[<>:"/\\|?*]/g
// Control characters, format characters (zero-width spaces, the marks that turn text right to left:
// a name that reads `photo-gpj.exe` once reversed) and unpaired surrogates. They are cut out.
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Cs}]/gu
const WHITESPACE = /\s+/gu
const DOTS_AND_SPACES_AT_THE_START = /^[. ]+/u
const DOTS_AND_SPACES_AT_THE_END = /[. ]+$/u

export interface SanitizeOptions {
  /** The longest result, in UTF-8 bytes. Default: `DEFAULT_NAME_BYTES`. A longer name is cut, keeping a short extension. */
  readonly maxBytes?: number
  /** What an empty result is replaced with. It must be a safe name itself. Default: `recording`. */
  readonly fallback?: string
}

function trimDotsAndSpaces(text: string): string {
  return text.replace(DOTS_AND_SPACES_AT_THE_START, '').replace(DOTS_AND_SPACES_AT_THE_END, '')
}

/** The first `maxBytes` bytes of `text`, cut between characters. */
function cutToBytes(text: string, maxBytes: number): string {
  let bytes = 0
  let end = 0
  for (const character of text) {
    const size = Buffer.byteLength(character)
    if (bytes + size > maxBytes) break
    bytes += size
    end += character.length
  }
  return text.slice(0, end)
}

/** `cutToBytes` that keeps a short extension (`.webm`) at the end, so that a cut name still opens in the right program. */
function cutKeepingExtension(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text) <= maxBytes) return text
  const dot = text.lastIndexOf('.')
  const extension = dot > 0 ? text.slice(dot) : ''
  if (/^\.[A-Za-z0-9]{1,15}$/.test(extension) && Buffer.byteLength(extension) < maxBytes) {
    return cutToBytes(text.slice(0, dot), maxBytes - Buffer.byteLength(extension)) + extension
  }
  return cutToBytes(text, maxBytes)
}

/**
 * A name that is safe on every system, made from any text (a title, a user's input, a date). What it
 * does, in order: composes accents (NFC, the form every system compares equal), turns every run of
 * white space into one space, removes control and invisible characters, replaces `<>:"/\|?*` with
 * `_`, trims dots and spaces from both ends (a leading dot hides the file on Linux and macOS, a
 * trailing one is dropped by Windows), cuts it to `maxBytes` and puts `_` in front of a Windows device
 * name. Nothing in the result can leave its folder: there is no separator, and `..` is never a name.
 * It keeps letters of every script and the usual punctuation, so `Reunião – São Paulo` stays as it is.
 *
 * Applying it twice gives the same name as applying it once.
 */
export function sanitizeFileName(name: string, options: SanitizeOptions = {}): string {
  const maxBytes = options.maxBytes ?? DEFAULT_NAME_BYTES
  const fallback = options.fallback ?? 'recording'

  let text = name
    .normalize('NFC')
    .replace(WHITESPACE, ' ')
    .replace(INVISIBLE, '')
    // A letter and its accent that an invisible character kept apart are one now.
    .normalize('NFC')
    .replace(NOT_IN_A_NAME, '_')
    .replace(WHITESPACE, ' ')
  text = trimDotsAndSpaces(cutKeepingExtension(trimDotsAndSpaces(text), maxBytes))
  if (isReservedDeviceName(text)) {
    text = trimDotsAndSpaces(cutKeepingExtension(`_${text}`, maxBytes))
  }
  return text === '' ? fallback : text
}

/** Whether `name` is already a name that `sanitizeFileName` would leave as it is (up to 255 bytes). */
export function isSafeFileName(name: string): boolean {
  return name !== '' && sanitizeFileName(name, { maxBytes: 255, fallback: '' }) === name
}

// ---------------------------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------------------------

/**
 * What is wrong with a path:
 *  - `empty`             not a string, or no text
 *  - `too-long`          longer than `MAX_PATH_LENGTH`
 *  - `nul`               has a NUL character, which ends a path in the system call that uses it
 *  - `not-absolute`      relative, or on Windows without a drive or a share (`\dir`, `C:dir`)
 *  - `dot-segment`       has a `..` segment: the path would leave the folder it seems to be in
 *  - `device-namespace`  Windows `\\?\` and `\\.\` paths, which skip the checks of Windows itself
 *  - `stream`            Windows `file.txt:stream`, a hidden data stream of a file
 *  - `reserved-name`     a Windows device name (`NUL`, `COM1`) as a name in the path
 *  - `invalid-character` a character that Windows refuses in a name
 */
export type PathProblem =
  | 'empty'
  | 'too-long'
  | 'nul'
  | 'not-absolute'
  | 'dot-segment'
  | 'device-namespace'
  | 'stream'
  | 'reserved-name'
  | 'invalid-character'

function windowsProblem(candidate: string): PathProblem | undefined {
  if (/^[\\/]{2}[?.][\\/]/.test(candidate)) return 'device-namespace'
  const drive = /^[A-Za-z]:[\\/]/.test(candidate)
  const share = /^[\\/]{2}[^\\/]/.test(candidate)
  if (!drive && !share) return 'not-absolute'
  const rest = drive ? candidate.slice(2) : candidate
  if (rest.includes(':')) return 'stream'
  const segments = candidate.split(/[\\/]+/)
  if (segments.includes('..')) return 'dot-segment'
  if (segments.some(isReservedDeviceName)) return 'reserved-name'
  if (/[<>"|?*]/.test(rest)) return 'invalid-character'
  return undefined
}

/**
 * What is wrong with `candidate` as an absolute path for this platform, or `undefined` when it can be
 * used. Lexical only: nothing here says whether the path exists, or where a link in it leads.
 */
export function pathProblem(
  candidate: unknown,
  platform: NodeJS.Platform = process.platform,
): PathProblem | undefined {
  if (typeof candidate !== 'string' || candidate === '') return 'empty'
  if (candidate.length > MAX_PATH_LENGTH) return 'too-long'
  if (candidate.includes('\0')) return 'nul'
  if (platform === 'win32') return windowsProblem(candidate)
  if (!candidate.startsWith('/')) return 'not-absolute'
  return candidate.split('/').includes('..') ? 'dot-segment' : undefined
}

/** The path in one form, for comparing and for the keys of maps: resolved, and without case where the system has none. */
export function comparablePath(candidate: string, platform: NodeJS.Platform): string {
  const resolved = pathApi(platform).resolve(candidate)
  return isCaseInsensitive(platform) ? resolved.toLowerCase() : resolved
}

/** Whether two paths name the same place, as far as their text says. */
export function isSamePath(a: string, b: string, platform: NodeJS.Platform): boolean {
  return comparablePath(a, platform) === comparablePath(b, platform)
}

/**
 * Whether `candidate` is somewhere inside `root`, at any depth. The root itself is not inside it, and
 * a sibling whose name starts like the root's (`/a/bc` next to `/a/b`) is not either. Both paths are
 * resolved first, so `.` and `..` segments are applied, and the comparison ignores case where the
 * system does.
 */
export function isInside(root: string, candidate: string, platform: NodeJS.Platform): boolean {
  const api = pathApi(platform)
  const relative = api.relative(comparablePath(root, platform), comparablePath(candidate, platform))
  if (relative === '' || api.isAbsolute(relative)) return false
  return relative !== '..' && !relative.startsWith(`..${api.sep}`)
}

// ---------------------------------------------------------------------------------------------
// What KEYREC calls the things it writes
// ---------------------------------------------------------------------------------------------

function twoDigits(value: number): string {
  return String(value).padStart(2, '0')
}

function checkedDate(at: Date): Date {
  if (Number.isNaN(at.getTime())) throw new RangeError('The date of a recording is not valid')
  return at
}

/** `2026-11`: the folder that groups the recordings of a month. Local time, like what the person sees. */
export function monthFolderName(at: Date): string {
  const date = checkedDate(at)
  return `${String(date.getFullYear()).padStart(4, '0')}-${twoDigits(date.getMonth() + 1)}`
}

/** `KEYREC_2026-11-28_14-03-22`: the folder of one recording (docs/plan/04 section 4.3). Local time. */
export function recordingFolderName(at: Date): string {
  const date = checkedDate(at)
  const day = `${monthFolderName(date)}-${twoDigits(date.getDate())}`
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(twoDigits).join('-')
  return `KEYREC_${day}_${time}`
}

/**
 * Where a file is written before it is finished: the final name and `.partial`. The file only gets
 * its real name, in one step, when it is complete, so a crash leaves a `.partial` that is plainly
 * unfinished and never a half file that looks like a recording. A program that picks the format of
 * its output from the extension (ffmpeg) has to be told the format, because `.partial` hides it.
 */
export function partialPathFor(finalPath: string): string {
  return `${finalPath}${PARTIAL_SUFFIX}`
}

/** Whether the last part of `candidate` is the name of a file that is being written. */
export function isPartialPath(
  candidate: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const name = pathApi(platform).basename(candidate)
  return name.length > PARTIAL_SUFFIX.length && name.endsWith(PARTIAL_SUFFIX)
}

/** The final path of a `.partial` path, or `undefined` when `candidate` is not one. */
export function finalPathOf(
  candidate: string,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  return isPartialPath(candidate, platform)
    ? candidate.slice(0, candidate.length - PARTIAL_SUFFIX.length)
    : undefined
}

// The types of file that KEYREC writes and a person may want to open from the library: the
// recordings (video and audio, and the imported videos: MOV and M4V too), the transcripts and the
// thumbnail. `shell.openPath` runs whatever the
// system associates with a file, so a script or a program is never one of them, even in the folder
// that KEYREC manages.
const OPENABLE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.webm',
  '.mp4',
  '.mkv',
  '.mov',
  '.m4v',
  '.m4a',
  '.mp3',
  '.ogg',
  '.opus',
  '.wav',
  '.flac',
  '.txt',
  '.srt',
  '.vtt',
  '.md',
  '.json',
  '.jpg',
  '.jpeg',
  '.png',
])

/** Whether the file is of a type that KEYREC writes and `openFile` may hand to the system. */
export function isOpenableFile(
  candidate: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return OPENABLE_EXTENSIONS.has(pathApi(platform).extname(candidate).toLowerCase())
}
