#!/usr/bin/env node
// fetch-ffmpeg: installs the pinned LGPL ffmpeg and ffprobe into resources/bin/<platform>-<arch>/ (CAP-02).
//
// `resources/ffmpeg/VERSION.json` is the pin: for every target it names the archive (URL, byte size,
// SHA-256) and, inside it, the files that ship (byte size and SHA-256 of each). The packaged app finds
// them under resources/bin/<platform>-<arch>/ (electron-builder.yml, extraResources) and
// src/main/ffmpeg/locate.ts opens them from there. This script trusts that file and nothing else:
//
//   1. The archive is downloaded, or read from --source, and its size and SHA-256 are checked before
//      any byte of it is read as an archive. A mismatch stops with exit code 1 and installs nothing.
//   2. Only the files the pin lists are taken out of it. The names inside the archive only SELECT what
//      to extract, never where it goes: every destination comes from the pin. The archive must hold
//      plain files and directories under one root and nothing else (no links, devices, absolute or
//      `..` names, duplicates, encryption, ZIP64), or it is refused whole. Nothing is executed.
//   3. Every extracted file is checked against its own size and SHA-256 from the pin.
//   4. The licence guard (the "no --enable-gpl" criterion of CAP-02): the pin must say LGPL (no
//      --enable-gpl, no --enable-nonfree), and each extracted binary must not contain those flags at
//      all, must carry exactly the configure line and the version that the pin documents.
//   5. The files are staged next to the destination and renamed into place, so a failed run leaves
//      the old install untouched.
//
// Archives. BtbN's builds (now FFmpeg-Builds/FFmpeg-Builds on GitHub) are .zip for Windows, which is
// read here without any tool, and .tar.xz for Linux, which needs the `xz` program (xz-utils; it is on
// every Linux runner and in Git for Windows). The decompressed stream is parsed by this file's own tar
// reader. .tar.gz is supported too, for archives that we build ourselves (see macOS).
//
// macOS. Nobody publishes an LGPL ffmpeg for macOS (evermeet, Homebrew and ffmpeg-static ship GPL
// builds), so darwin-x64 and darwin-arm64 have `strategy: "build-from-source"` in the pin and no
// archive: this script exits with code 2 for them, or only warns with --allow-missing. The path is
// documented in the pin (`platforms.darwin-*.buildFromSource`): a CI job on a macOS runner builds the
// release tarball of `pin.baseTarball` (SHA-256 and GPG checked) with `--disable-gpl --disable-nonfree`
// and the configure line recorded there, packs bin/ffmpeg and bin/ffprobe plus LICENSE.txt into
// <top>/..., publishes the .tar.gz as an asset of a KEYREC release, and a maintainer then fills the
// archive fields of the pin (strategy "ci-built"), after which this script installs it like the others.
//
// Durability. The daily BtbN releases are pruned (its util/prunetags.sh keeps the 14 newest tags and the
// newest tag of each of the last 24 months), so a pin on a daily tag stops downloading after about two
// weeks. `pin.mirrors` lists extra base URLs that are tried after the primary one, with the same asset
// file names; an archive from any of them is accepted only if it has the pinned SHA-256, so a mirror
// needs no trust. `--download-only <dir>` writes the verified archives to a folder, which is how a
// maintainer fills a mirror (docs in the pin: `durability`).
//
// Usage: node scripts/fetch-ffmpeg.mjs [--target <platform-arch>]... [--all] [--force] [--check]
//          [--smoke] [--download-only <dir>] [--allow-missing] [--pin <file>] [--source <dir|https-url>]
//          [--out <dir>] [--licenses <dir>]
// Exit codes: 0 ok, 1 download or verification failure, 2 usage or configuration error.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants, createReadStream, existsSync } from 'node:fs'
import {
  access,
  chmod,
  copyFile,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  stat,
} from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { crc32, createGunzip, createInflateRaw } from 'node:zlib'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const DEFAULT_PIN_FILE = path.join(ROOT, 'resources', 'ffmpeg', 'VERSION.json')
export const DEFAULT_OUT_DIR = path.join(ROOT, 'resources', 'bin')
export const DEFAULT_LICENSES_DIR = path.join(ROOT, 'licenses', 'ffmpeg')
export const TARGET_KEYS = [
  'win32-x64',
  'win32-arm64',
  'darwin-arm64',
  'darwin-x64',
  'linux-x64',
  'linux-arm64',
]

// The real archives hold 48 and 73 entries, inflate to about 430 to 450 MB, and the biggest file in
// them is 146 MB. These limits are what a hostile or broken archive is stopped at.
const MAX_ENTRIES = 10_000
const MAX_DECOMPRESSED_BYTES = 2 * 1024 ** 3
const MAX_BINARY_BYTES = 1024 ** 3
const MAX_LICENSE_BYTES = 1024 * 1024
const MAX_CENTRAL_DIRECTORY_BYTES = 16 * 1024 * 1024
const CHUNK_BYTES = 1024 * 1024
const WRITE_BLOCK_BYTES = 4 * 1024 * 1024
const DOWNLOAD_TIMEOUT_MS = 20 * 60_000
const SMOKE_TIMEOUT_MS = 30_000

const SHA256_RE = /^[0-9a-f]{64}$/
const COMMIT_RE = /^[0-9a-f]{40}$/
const ARCHIVE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]*\.(zip|tar\.xz|tar\.gz)$/
const FILE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/
const STRATEGIES = ['prebuilt', 'ci-built', 'build-from-source']
/** What a file manager leaves behind and what no loader reads. */
const HARMLESS_FILES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini'])

export class FetchError extends Error {
  /**
   * @param {string} message
   * @param {number} [exitCode] 1 for a download or verification failure, 2 for bad usage or pin.
   * @param {{ retryable?: boolean }} [options] A network failure may be tried again, a wrong hash not.
   */
  constructor(message, exitCode = 1, options = {}) {
    super(message)
    this.name = 'FetchError'
    this.exitCode = exitCode
    this.retryable = options.retryable === true
  }
}

// ---------------------------------------------------------------------------------------------
// Hashing and small helpers
// ---------------------------------------------------------------------------------------------

export async function sha256File(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

export function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requireString(value, what, re) {
  if (typeof value !== 'string' || value === '' || (re && !re.test(value))) {
    throw new FetchError(`pin file: invalid ${what}`, 2)
  }
  return value
}

function requireCount(value, what) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new FetchError(`pin file: invalid ${what}`, 2)
  }
  return value
}

/** Rejects absolute paths, drive letters, backslashes and any empty, `.` or `..` segment. */
export function assertSafeRelativePath(name, what = 'path') {
  const bad =
    typeof name !== 'string' ||
    name === '' ||
    name.includes('\0') ||
    name.includes('\\') ||
    name.startsWith('/') ||
    /^[A-Za-z]:/.test(name) ||
    name.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')
  if (bad) throw new FetchError(`unsafe ${what}: ${JSON.stringify(name)}`)
  return name
}

function hostKey() {
  return `${process.platform}-${process.arch}`
}

function exeSuffix(key) {
  return key.startsWith('win32') ? '.exe' : ''
}

function padding(size) {
  return (512 - (size % 512)) % 512
}

async function readJsonFile(file, what, exitCode = 2) {
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') throw new FetchError(`${what} not found: ${file}`, exitCode)
    throw error
  }
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new FetchError(`${what} is not valid JSON (${file}): ${error.message}`, exitCode)
  }
}

async function writeAll(handle, chunk) {
  let offset = 0
  while (offset < chunk.length) {
    const { bytesWritten } = await handle.write(chunk, offset, chunk.length - offset)
    offset += bytesWritten
  }
}

/**
 * Collects the small chunks that streams hand out and writes them to `handle` in blocks of
 * WRITE_BLOCK_BYTES. A write costs about as much whatever its size when a virus scanner watches the
 * folder (20 ms each on the Windows machine this was written on: 80 MB took 115 s in pieces of 16 KiB
 * and 3 s in pieces of 1 MiB), and zlib and the network deliver 16 to 64 KiB at a time.
 */
function blockWriter(handle) {
  let pending = []
  let pendingBytes = 0
  const flush = async () => {
    if (pendingBytes === 0) return
    const block = pending.length === 1 ? pending[0] : Buffer.concat(pending, pendingBytes)
    pending = []
    pendingBytes = 0
    await writeAll(handle, block)
  }
  return {
    async write(chunk) {
      pending.push(chunk)
      pendingBytes += chunk.length
      if (pendingBytes >= WRITE_BLOCK_BYTES) await flush()
    },
    flush,
  }
}

async function removeTree(target) {
  await rm(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

/** A freshly written executable can be held for a moment by a virus scanner on Windows. */
async function renameWithRetry(from, to, attempts = 6) {
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      const transient =
        error?.code === 'EPERM' || error?.code === 'EBUSY' || error?.code === 'EACCES'
      if (!transient || attempt >= attempts) throw error
      await new Promise((resolve) => setTimeout(resolve, 200 * attempt))
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The pin (resources/ffmpeg/VERSION.json)
// ---------------------------------------------------------------------------------------------

/**
 * Validates the pin file and returns what this script uses of it. Throws FetchError(exit 2) on any
 * deviation, so a hand-edited or truncated pin cannot weaken the checks below. A pin that is not LGPL
 * (`enableGpl` or `enableNonfree` true, or either flag in the configure line) is refused here.
 */
export function parsePin(json) {
  if (!isObject(json)) throw new FetchError('pin file: not an object', 2)
  if (json.schemaVersion !== 1) throw new FetchError('pin file: unsupported schemaVersion', 2)
  const pin = isObject(json.pin) ? json.pin : {}
  const mirrors = pin.mirrors === undefined ? [] : pin.mirrors
  if (
    !Array.isArray(mirrors) ||
    mirrors.some((base) => typeof base !== 'string' || !/^https:\/\/[^\s]+\/$/.test(base))
  ) {
    throw new FetchError('pin file: pin.mirrors must be a list of https URLs that end with "/"', 2)
  }
  const licenseFiles = []
  if (json.licenseFiles !== undefined) {
    if (!Array.isArray(json.licenseFiles)) throw new FetchError('pin file: invalid licenseFiles', 2)
    const seen = new Set()
    for (const [index, file] of json.licenseFiles.entries()) {
      if (!isObject(file)) throw new FetchError(`pin file: invalid licenseFiles[${index}]`, 2)
      const name = requireString(file.path, `licenseFiles[${index}].path`, FILE_NAME_RE)
      if (seen.has(name)) throw new FetchError(`pin file: duplicate licenseFiles ${name}`, 2)
      seen.add(name)
      licenseFiles.push({
        path: name,
        bytes: requireCount(file.bytes, `licenseFiles[${index}].bytes`),
        sha256: requireString(file.sha256, `licenseFiles[${index}].sha256`, SHA256_RE),
      })
    }
  }
  if (!isObject(json.platforms)) throw new FetchError('pin file: no platforms', 2)
  const platforms = {}
  for (const [key, raw] of Object.entries(json.platforms)) {
    if (!TARGET_KEYS.includes(key)) throw new FetchError(`pin file: unknown target ${key}`, 2)
    platforms[key] = parsePlatform(key, raw)
  }
  return {
    schemaVersion: 1,
    provider: requireString(pin.provider, 'pin.provider'),
    release: requireString(pin.release, 'pin.release', /^[\w.-]+$/),
    ffmpegVersion: requireString(pin.ffmpegVersion, 'pin.ffmpegVersion', /^\d+\.\d+(\.\d+)?$/),
    describe: requireString(pin.describe, 'pin.describe'),
    buildExtraVersion: requireString(pin.buildExtraVersion, 'pin.buildExtraVersion', /^\w+$/),
    sourceCommit: requireString(pin.sourceCommit, 'pin.sourceCommit', COMMIT_RE),
    mirrors,
    licenseFiles,
    platforms,
  }
}

function parsePlatform(key, raw) {
  if (!isObject(raw)) throw new FetchError(`pin file: invalid platforms.${key}`, 2)
  const strategy = raw.strategy
  if (!STRATEGIES.includes(strategy)) {
    throw new FetchError(
      `pin file: platforms.${key}.strategy must be one of ${STRATEGIES.join(', ')}`,
      2,
    )
  }
  if (strategy === 'build-from-source') {
    return { key, available: false, strategy, note: typeof raw.note === 'string' ? raw.note : '' }
  }
  const asset = requireString(raw.asset, `${key}.asset`, ARCHIVE_NAME_RE)
  const url = requireString(raw.url, `${key}.url`, /^https:\/\/[^\s]+$/)
  if (new URL(url).pathname.split('/').at(-1) !== asset) {
    throw new FetchError(`pin file: ${key}.url does not end with the asset name ${asset}`, 2)
  }
  const layout = isObject(raw.archiveLayout) ? raw.archiveLayout : {}
  const topDirectory = requireString(layout.topDirectory, `${key}.archiveLayout.topDirectory`)
  assertSafeRelativePath(topDirectory, `${key}.archiveLayout.topDirectory`)
  if (topDirectory.includes('/')) {
    throw new FetchError(`pin file: ${key}.archiveLayout.topDirectory must be one folder name`, 2)
  }
  const license = requireString(layout.license, `${key}.archiveLayout.license`)
  assertSafeRelativePath(license, `${key}.archiveLayout.license`)
  const listed = Array.isArray(layout.binaries) ? layout.binaries : null

  if (!isObject(raw.binaries)) throw new FetchError(`pin file: ${key}.binaries is missing`, 2)
  const exe = exeSuffix(key)
  const binaries = Object.entries(raw.binaries)
    .map(([name, info]) => {
      requireString(name, `${key}.binaries name`, FILE_NAME_RE)
      if (!isObject(info)) throw new FetchError(`pin file: invalid ${key}.binaries.${name}`, 2)
      if (listed !== null && !listed.includes(`bin/${name}`)) {
        throw new FetchError(
          `pin file: ${key}.binaries.${name} is not in archiveLayout.binaries`,
          2,
        )
      }
      return {
        name,
        bytes: requireCount(info.bytes, `${key}.binaries.${name}.bytes`),
        sha256: requireString(info.sha256, `${key}.binaries.${name}.sha256`, SHA256_RE),
      }
    })
    .sort((a, b) => (a.name < b.name ? -1 : 1))
  for (const required of [`ffmpeg${exe}`, `ffprobe${exe}`]) {
    if (!binaries.some((binary) => binary.name === required)) {
      throw new FetchError(`pin file: ${key}.binaries has no ${required}`, 2)
    }
  }

  const configure = isObject(raw.configure) ? raw.configure : {}
  const line = requireString(configure.line, `${key}.configure.line`)
  // The licence guard starts here: a pin that documents a GPL or nonfree build cannot be installed.
  if (configure.enableGpl !== false || configure.enableNonfree !== false) {
    throw new FetchError(
      `pin file: ${key}.configure must say enableGpl and enableNonfree are false`,
      2,
    )
  }
  if (/(^|\s)--enable-(gpl|nonfree)(=|\s|$)/.test(line)) {
    throw new FetchError(
      `pin file: the ${key} configure line has --enable-gpl or --enable-nonfree`,
      2,
    )
  }
  if (typeof configure.enableVersion3 !== 'boolean') {
    throw new FetchError(`pin file: invalid ${key}.configure.enableVersion3`, 2)
  }
  if (configure.enableVersion3 !== /(^|\s)--enable-version3(\s|$)/.test(line)) {
    throw new FetchError(`pin file: ${key}.configure.enableVersion3 disagrees with the line`, 2)
  }
  const licenseSha256 = layout.licenseSha256
  return {
    key,
    available: true,
    strategy,
    asset,
    url,
    bytes: requireCount(raw.bytes, `${key}.bytes`),
    sha256: requireString(raw.sha256, `${key}.sha256`, SHA256_RE),
    format: archiveFormat(asset),
    topDirectory,
    license: {
      path: license,
      sha256:
        licenseSha256 === undefined
          ? undefined
          : requireString(licenseSha256, `${key}.archiveLayout.licenseSha256`, SHA256_RE),
    },
    binaries,
    configureLine: line,
    enableVersion3: configure.enableVersion3,
    embeddedVersion: requireString(raw.embeddedVersion, `${key}.embeddedVersion`),
  }
}

export function archiveFormat(asset) {
  if (asset.endsWith('.zip')) return 'zip'
  if (asset.endsWith('.tar.xz')) return 'tar.xz'
  if (asset.endsWith('.tar.gz')) return 'tar.gz'
  throw new FetchError(`unsupported archive type: ${asset}`, 2)
}

/** The message for a target that the pin has no archive for (macOS today). */
export function missingBuildMessage(key, platform) {
  const reason =
    platform === undefined
      ? 'the pin does not list it'
      : `it is "${platform.strategy}" in the pin, with no archive recorded${platform.note ? `: ${platform.note}` : ''}`
  return (
    `no LGPL ffmpeg build is recorded for ${key} (${reason}).\n` +
    'There is no prebuilt LGPL ffmpeg for macOS: build it from the official source tarball in CI and ' +
    'record the archive in the pin (see platforms.darwin-*.buildFromSource in resources/ffmpeg/VERSION.json). ' +
    'Pass --allow-missing to continue without it.'
  )
}

// ---------------------------------------------------------------------------------------------
// ZIP reader (Windows archives): central directory, stored and deflated entries, CRC-32 checked
// ---------------------------------------------------------------------------------------------

const ZIP_LOCAL_SIGNATURE = 0x04034b50
const ZIP_CENTRAL_SIGNATURE = 0x02014b50
const ZIP_END_SIGNATURE = 0x06054b50
const S_IFMT = 0o170000

async function readExactly(handle, buffer, position) {
  let offset = 0
  while (offset < buffer.length) {
    const { bytesRead } = await handle.read(
      buffer,
      offset,
      buffer.length - offset,
      position + offset,
    )
    if (bytesRead === 0) throw new FetchError('corrupt zip (truncated)')
    offset += bytesRead
  }
}

/**
 * Reads the central directory of the zip behind `handle` (a FileHandle) and returns one record per
 * entry: { name, kind: 'file'|'directory'|'other', method, crc, compressedSize, size, localOffset,
 * encrypted }. ZIP64 and multi-disk archives are refused.
 */
export async function readZipEntries(handle, fileSize) {
  const tailLength = Math.min(fileSize, 22 + 0xffff)
  if (tailLength < 22) throw new FetchError('corrupt zip (too short)')
  const tail = Buffer.alloc(tailLength)
  await readExactly(handle, tail, fileSize - tailLength)
  let end = -1
  for (let index = tail.length - 22; index >= 0; index--) {
    if (
      tail.readUInt32LE(index) === ZIP_END_SIGNATURE &&
      index + 22 + tail.readUInt16LE(index + 20) === tail.length
    ) {
      end = index
      break
    }
  }
  if (end === -1) throw new FetchError('corrupt zip (no end of central directory)')
  const disk = tail.readUInt16LE(end + 4)
  const directoryDisk = tail.readUInt16LE(end + 6)
  const entriesOnDisk = tail.readUInt16LE(end + 8)
  const total = tail.readUInt16LE(end + 10)
  const directorySize = tail.readUInt32LE(end + 12)
  const directoryOffset = tail.readUInt32LE(end + 16)
  if (total === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    throw new FetchError('unsupported zip (ZIP64)')
  }
  if (disk !== 0 || directoryDisk !== 0 || entriesOnDisk !== total) {
    throw new FetchError('unsupported zip (several disks)')
  }
  if (directorySize > MAX_CENTRAL_DIRECTORY_BYTES || directoryOffset + directorySize > fileSize) {
    throw new FetchError('corrupt zip (central directory out of range)')
  }
  const directory = Buffer.alloc(directorySize)
  await readExactly(handle, directory, directoryOffset)

  const entries = []
  let offset = 0
  for (let index = 0; index < total; index++) {
    if (
      offset + 46 > directory.length ||
      directory.readUInt32LE(offset) !== ZIP_CENTRAL_SIGNATURE
    ) {
      throw new FetchError('corrupt zip (bad central directory entry)')
    }
    const madeBy = directory.readUInt16LE(offset + 4)
    const flags = directory.readUInt16LE(offset + 8)
    const nameLength = directory.readUInt16LE(offset + 28)
    const extraLength = directory.readUInt16LE(offset + 30)
    const commentLength = directory.readUInt16LE(offset + 32)
    const externalAttributes = directory.readUInt32LE(offset + 38)
    const nameEnd = offset + 46 + nameLength
    if (nameEnd + extraLength + commentLength > directory.length) {
      throw new FetchError('corrupt zip (bad central directory entry)')
    }
    const nameBytes = Buffer.from(directory.subarray(offset + 46, nameEnd))
    const name = nameBytes.toString(flags & 0x800 ? 'utf8' : 'latin1')
    // "Made by" has the host system in its high byte; 3 is Unix, which keeps the file mode in the
    // high half of the external attributes. A DOS-made entry carries no mode, so it is a plain file.
    const mode = madeBy >> 8 === 3 ? (externalAttributes >>> 16) & 0xffff : 0
    const type = mode & S_IFMT
    let kind = 'file'
    if (name.endsWith('/')) kind = 'directory'
    else if (type !== 0 && type !== 0o100000) kind = 'other'
    entries.push({
      name,
      nameBytes,
      kind,
      method: directory.readUInt16LE(offset + 10),
      crc: directory.readUInt32LE(offset + 16),
      compressedSize: directory.readUInt32LE(offset + 20),
      size: directory.readUInt32LE(offset + 24),
      localOffset: directory.readUInt32LE(offset + 42),
      encrypted: (flags & 1) !== 0,
    })
    offset = nameEnd + extraLength + commentLength
  }
  return entries
}

/** Throws unless every entry is a plain file or folder, safely named, under `top`, and unique. */
function checkZipLayout(entries, top, maxEntries) {
  if (entries.length > maxEntries)
    throw new FetchError(`archive has more than ${maxEntries} entries`)
  let declared = 0
  const seen = new Set()
  for (const entry of entries) {
    const name = entry.name.endsWith('/') ? entry.name.slice(0, -1) : entry.name
    assertSafeRelativePath(name, 'archive entry')
    if (name !== top && !name.startsWith(`${top}/`)) {
      throw new FetchError(`archive entry outside ${top}/: ${JSON.stringify(entry.name)}`)
    }
    if (seen.has(name)) throw new FetchError(`archive has a duplicate entry: ${name}`)
    seen.add(name)
    if (entry.kind === 'other') {
      throw new FetchError(`archive entry ${name} is a link or special file, which is refused`)
    }
    if (entry.encrypted) throw new FetchError(`archive entry ${name} is encrypted`)
    declared += entry.size
  }
  if (declared > MAX_DECOMPRESSED_BYTES) {
    throw new FetchError(`archive inflates to more than ${MAX_DECOMPRESSED_BYTES} bytes`)
  }
}

/** The size limit and sink of one request: a file at `dest`, or memory for a small one. */
function requestLimit(request) {
  return request.size ?? request.maxBytes ?? MAX_BINARY_BYTES
}

async function openSink(request) {
  if (request.dest !== undefined) {
    const handle = await open(request.dest, 'wx')
    const writer = blockWriter(handle)
    return {
      write: (chunk) => writer.write(chunk),
      close: async () => {
        try {
          await writer.flush()
        } finally {
          await handle.close()
        }
      },
      data: () => undefined,
    }
  }
  const parts = []
  return {
    write: (chunk) => {
      parts.push(Buffer.from(chunk))
      return Promise.resolve()
    },
    close: () => Promise.resolve(),
    data: () => Buffer.concat(parts),
  }
}

async function extractZipEntry(archivePath, handle, fileSize, entry, request) {
  const limit = requestLimit(request)
  if (request.size !== undefined && entry.size !== request.size) {
    throw new FetchError(
      `archive entry ${entry.name} is ${entry.size} bytes, the pin says ${request.size}`,
    )
  }
  if (entry.size > limit)
    throw new FetchError(`archive entry ${entry.name} is larger than ${limit} bytes`)
  if (entry.method !== 0 && entry.method !== 8) {
    throw new FetchError(
      `archive entry ${entry.name} uses unsupported compression method ${entry.method}`,
    )
  }
  if (entry.method === 0 && entry.compressedSize !== entry.size) {
    throw new FetchError(`corrupt zip entry ${entry.name} (stored sizes differ)`)
  }
  const header = Buffer.alloc(30)
  await readExactly(handle, header, entry.localOffset)
  if (header.readUInt32LE(0) !== ZIP_LOCAL_SIGNATURE) {
    throw new FetchError(`corrupt zip entry ${entry.name} (bad local header)`)
  }
  const nameLength = header.readUInt16LE(26)
  const extraLength = header.readUInt16LE(28)
  const localName = Buffer.alloc(nameLength)
  await readExactly(handle, localName, entry.localOffset + 30)
  if (!localName.equals(entry.nameBytes)) {
    throw new FetchError(`corrupt zip entry ${entry.name} (local header names another file)`)
  }
  const dataStart = entry.localOffset + 30 + nameLength + extraLength
  if (dataStart + entry.compressedSize > fileSize) {
    throw new FetchError(`corrupt zip entry ${entry.name} (data out of range)`)
  }

  const state = { bytes: 0, hash: createHash('sha256'), crc: 0 }
  const sink = await openSink(request)
  try {
    const source =
      entry.compressedSize === 0
        ? (async function* () {})()
        : createReadStream(archivePath, {
            start: dataStart,
            end: dataStart + entry.compressedSize - 1,
            highWaterMark: CHUNK_BYTES,
          })
    const stages = entry.method === 8 ? [createInflateRaw({ chunkSize: CHUNK_BYTES })] : []
    const meter = async function* (chunks) {
      for await (const chunk of chunks) {
        state.bytes += chunk.length
        // Never write more than the directory declared: that is what stops an inflate bomb.
        if (state.bytes > entry.size) {
          throw new FetchError(
            `zip entry ${entry.name} inflates to more than its declared ${entry.size} bytes`,
          )
        }
        state.hash.update(chunk)
        state.crc = crc32(chunk, state.crc)
        yield chunk
      }
    }
    const consume = async (chunks) => {
      for await (const chunk of chunks) await sink.write(chunk)
    }
    await pipeline(source, ...stages, meter, consume)
  } catch (error) {
    if (error instanceof FetchError) throw error
    throw new FetchError(`cannot read zip entry ${entry.name}: ${error.message}`)
  } finally {
    await sink.close()
  }
  if (state.bytes !== entry.size) {
    throw new FetchError(
      `zip entry ${entry.name} has ${state.bytes} bytes, the directory says ${entry.size}`,
    )
  }
  if (state.crc >>> 0 !== entry.crc)
    throw new FetchError(`zip entry ${entry.name} fails its CRC-32`)
  return {
    path: request.path,
    bytes: state.bytes,
    sha256: state.hash.digest('hex'),
    data: sink.data(),
  }
}

/**
 * Takes the requested files out of the zip at `archivePath` (all of it already verified by hash).
 * `requests`: [{ path, dest?, size?, maxBytes? }] with `path` relative to the top folder. A request with
 * `dest` is written to that new file, one without comes back in `data`. Returns a Map path -> result.
 */
export async function extractZip(archivePath, { top, requests, maxEntries = MAX_ENTRIES }) {
  const handle = await open(archivePath, 'r')
  try {
    const { size } = await handle.stat()
    const entries = await readZipEntries(handle, size)
    checkZipLayout(entries, top, maxEntries)
    const results = new Map()
    for (const request of requests) {
      const name = `${top}/${request.path}`
      const entry = entries.find((candidate) => candidate.name === name)
      if (entry === undefined) throw new FetchError(`archive has no ${name}`)
      if (entry.kind !== 'file') throw new FetchError(`archive entry ${name} is not a regular file`)
      results.set(request.path, await extractZipEntry(archivePath, handle, size, entry, request))
    }
    return results
  } finally {
    await handle.close()
  }
}

// ---------------------------------------------------------------------------------------------
// tar reader (Linux archives): a stream parser that takes out only the requested files
// ---------------------------------------------------------------------------------------------

/** Pulls bytes out of an async iterable of Buffers, a few at a time, counting what went through. */
class ByteReader {
  #iterator
  #buffer = Buffer.alloc(0)
  #ended = false
  #consumed = 0
  #limit

  constructor(source, limit) {
    this.#iterator = source[Symbol.asyncIterator]()
    this.#limit = limit
  }

  async #more() {
    if (this.#ended) return false
    const { value, done } = await this.#iterator.next()
    if (done) {
      this.#ended = true
      return false
    }
    this.#consumed += value.length
    if (this.#consumed > this.#limit) {
      throw new FetchError(`archive inflates to more than ${this.#limit} bytes`)
    }
    this.#buffer = this.#buffer.length === 0 ? value : Buffer.concat([this.#buffer, value])
    return true
  }

  /** Exactly `length` bytes. */
  async read(length) {
    while (this.#buffer.length < length) {
      if (!(await this.#more())) throw new FetchError('corrupt tar (truncated)')
    }
    const out = this.#buffer.subarray(0, length)
    this.#buffer = this.#buffer.subarray(length)
    return out
  }

  /** Between 1 and `max` bytes, or null at the end of the stream. */
  async readUpTo(max) {
    if (this.#buffer.length === 0 && !(await this.#more())) return null
    const take = Math.min(max, this.#buffer.length)
    const out = this.#buffer.subarray(0, take)
    this.#buffer = this.#buffer.subarray(take)
    return out
  }

  async skip(length) {
    let left = length
    while (left > 0) {
      const chunk = await this.readUpTo(left)
      if (chunk === null) throw new FetchError('corrupt tar (truncated)')
      left -= chunk.length
    }
  }

  /** Reads to the end, so that the process that writes the stream can finish with exit code 0. */
  async drain() {
    while ((await this.readUpTo(CHUNK_BYTES)) !== null) {
      // Discarded on purpose.
    }
  }

  async close() {
    await this.#iterator.return?.()
  }
}

function tarString(header, start, length) {
  const slice = header.subarray(start, start + length)
  const end = slice.indexOf(0)
  return slice.toString('utf8', 0, end === -1 ? slice.length : end)
}

function tarOctal(header, start, length, what) {
  if ((header[start] & 0x80) !== 0)
    throw new FetchError(`unsupported tar header (${what} is base-256)`)
  const text = tarString(header, start, length).trim()
  if (!/^[0-7]+$/.test(text)) throw new FetchError(`corrupt tar header (${what})`)
  return Number.parseInt(text, 8)
}

/** The records of a PAX extended header ("<length> <key>=<value>\n") as a Map. */
function parsePax(data) {
  const records = new Map()
  let offset = 0
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset)
    const length =
      space === -1 ? Number.NaN : Number.parseInt(data.toString('latin1', offset, space), 10)
    if (
      !Number.isSafeInteger(length) ||
      length < space - offset + 2 ||
      offset + length > data.length
    ) {
      throw new FetchError('corrupt tar (bad PAX header)')
    }
    const record = data.toString('utf8', space + 1, offset + length - 1)
    const equals = record.indexOf('=')
    if (equals === -1) throw new FetchError('corrupt tar (bad PAX record)')
    records.set(record.slice(0, equals), record.slice(equals + 1))
    offset += length
  }
  return records
}

const TAR_CHECKSUM_FIELD = [148, 156]

function checkTarHeader(header) {
  let sum = 0
  for (let index = 0; index < 512; index++) {
    sum += index >= TAR_CHECKSUM_FIELD[0] && index < TAR_CHECKSUM_FIELD[1] ? 0x20 : header[index]
  }
  if (sum !== tarOctal(header, 148, 8, 'checksum'))
    throw new FetchError('corrupt tar header (checksum)')
  const magic = header.toString('latin1', 257, 265)
  // POSIX ustar has a name prefix at 345; GNU tar's "ustar  " has other fields there, so it is not read.
  if (magic !== 'ustar\x0000' && magic !== 'ustar  \x00') {
    throw new FetchError('corrupt tar header (not a ustar or GNU tar archive)')
  }
  return magic === 'ustar\x0000'
}

/**
 * Parses the tar stream `source` (an async iterable of Buffers) and takes out the requested files,
 * which are named `${root}/${request.path}`. Every entry must be a plain file or folder under `root`,
 * with a safe and unique name (GNU long names and PAX paths are understood); anything else refuses the
 * archive. `requests` as for extractZip. Returns a Map path -> { path, bytes, sha256, data }.
 */
export async function extractTar(
  source,
  { root, requests, maxDecompressedBytes = MAX_DECOMPRESSED_BYTES, maxEntries = MAX_ENTRIES },
) {
  const reader = new ByteReader(source, maxDecompressedBytes)
  const wanted = new Map(requests.map((request) => [`${root}/${request.path}`, request]))
  const results = new Map()
  const seen = new Set()
  let longName
  let pax
  let entryCount = 0
  try {
    for (;;) {
      const header = await reader.read(512)
      if (header.every((byte) => byte === 0)) break
      const hasPrefix = checkTarHeader(header)
      const type = String.fromCharCode(header[156] === 0 ? 0x30 : header[156])
      let size = tarOctal(header, 124, 12, 'size')

      // Headers that describe the entry after them.
      if (type === 'L' || type === 'x' || type === 'g') {
        if (size > 64 * 1024) throw new FetchError('corrupt tar (oversized extended header)')
        const data = await reader.read(size)
        await reader.skip(padding(size))
        if (type === 'L') longName = tarString(data, 0, data.length)
        else if (type === 'x') pax = parsePax(data)
        continue
      }
      if (type === 'K')
        throw new FetchError('archive has a long link name, so it has links: refused')

      let name = tarString(header, 0, 100)
      if (hasPrefix) {
        const prefix = tarString(header, 345, 155)
        if (prefix !== '') name = `${prefix}/${name}`
      }
      if (longName !== undefined) name = longName
      if (pax?.has('path')) name = pax.get('path')
      if (pax?.has('size')) {
        size = Number(pax.get('size'))
        if (!Number.isSafeInteger(size) || size < 0)
          throw new FetchError('corrupt tar (bad PAX size)')
      }
      longName = undefined
      pax = undefined

      if (++entryCount > maxEntries)
        throw new FetchError(`archive has more than ${maxEntries} entries`)
      const clean = name.endsWith('/') ? name.slice(0, -1) : name
      assertSafeRelativePath(clean, 'archive entry')
      if (clean !== root && !clean.startsWith(`${root}/`)) {
        throw new FetchError(`archive entry outside ${root}/: ${JSON.stringify(name)}`)
      }
      if (seen.has(clean)) throw new FetchError(`archive has a duplicate entry: ${clean}`)
      seen.add(clean)
      if (type === '5') {
        await reader.skip(size + padding(size))
        continue
      }
      if (type !== '0') {
        throw new FetchError(
          `archive entry ${clean} has unsupported type ${JSON.stringify(type)} (only files and folders)`,
        )
      }
      if (clean === root) throw new FetchError(`archive entry ${clean} must be a directory`)

      const request = wanted.get(clean)
      if (request === undefined) {
        await reader.skip(size + padding(size))
        continue
      }
      if (request.size !== undefined && size !== request.size) {
        throw new FetchError(
          `archive entry ${clean} is ${size} bytes, the pin says ${request.size}`,
        )
      }
      if (size > requestLimit(request)) {
        throw new FetchError(`archive entry ${clean} is larger than ${requestLimit(request)} bytes`)
      }
      const hash = createHash('sha256')
      const sink = await openSink(request)
      try {
        for (let left = size; left > 0;) {
          const chunk = await reader.readUpTo(Math.min(left, CHUNK_BYTES))
          if (chunk === null) throw new FetchError('corrupt tar (truncated)')
          hash.update(chunk)
          await sink.write(chunk)
          left -= chunk.length
        }
      } finally {
        await sink.close()
      }
      await reader.skip(padding(size))
      results.set(request.path, {
        path: request.path,
        bytes: size,
        sha256: hash.digest('hex'),
        data: sink.data(),
      })
    }
    // The stream goes on with zero padding. Reading it out lets `xz` end with exit code 0.
    await reader.drain()
  } finally {
    await reader.close()
  }
  for (const request of requests) {
    if (!results.has(request.path)) throw new FetchError(`archive has no ${root}/${request.path}`)
  }
  return results
}

/** The tar stream inside a .tar.xz. It needs the `xz` program, and fails unless that exits with 0. */
async function* xzChunks(archivePath) {
  let spawnError
  const child = spawn('xz', ['-dc', '--', archivePath], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    env: { ...process.env, XZ_OPT: '', XZ_DEFAULTS: '' },
  })
  let stderr = ''
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (text) => {
    if (stderr.length < 2000) stderr += text
  })
  const exited = new Promise((resolve) => {
    child.once('error', (error) => {
      spawnError = error
      resolve({ code: null, signal: null })
    })
    child.once('close', (code, signal) => resolve({ code, signal }))
  })
  try {
    for await (const chunk of child.stdout) yield chunk
    const { code, signal } = await exited
    if (spawnError?.code === 'ENOENT') throw new FetchError(missingXzMessage())
    if (code !== 0) {
      throw new FetchError(
        `xz could not decompress ${path.basename(archivePath)} (${code === null ? signal : `exit code ${code}`})` +
          (stderr.trim() ? `: ${stderr.trim()}` : ''),
      )
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill()
  }
}

function missingXzMessage() {
  return (
    'the xz program was not found on PATH. The Linux archives are .tar.xz: install xz-utils ' +
    '(apt install xz-utils, dnf install xz, brew install xz), or fetch the Linux targets on a machine that has it.'
  )
}

async function* gzipChunks(archivePath) {
  const input = createReadStream(archivePath, { highWaterMark: CHUNK_BYTES })
  const gunzip = createGunzip()
  input.on('error', (error) => gunzip.destroy(error))
  input.pipe(gunzip)
  try {
    for await (const chunk of gunzip) yield chunk
  } catch (error) {
    if (error instanceof FetchError) throw error
    throw new FetchError(`cannot decompress ${path.basename(archivePath)}: ${error.message}`)
  } finally {
    input.destroy()
    gunzip.destroy()
  }
}

/** Dispatches on the archive format. `archivePath` has been verified against the pin already. */
export function extractArchive(archivePath, format, { top, requests }) {
  if (format === 'zip') return extractZip(archivePath, { top, requests })
  if (format === 'tar.xz') return extractTar(xzChunks(archivePath), { root: top, requests })
  if (format === 'tar.gz') return extractTar(gzipChunks(archivePath), { root: top, requests })
  throw new FetchError(`unsupported archive format ${format}`, 2)
}

// ---------------------------------------------------------------------------------------------
// The licence guard
// ---------------------------------------------------------------------------------------------

const GPL_FLAG = Buffer.from('--enable-gpl')
const NONFREE_FLAG = Buffer.from('--enable-nonfree')

/**
 * Reads a binary as bytes (nothing is run) and reports what it carries: whether the --enable-gpl or
 * --enable-nonfree flag occurs anywhere, and whether the configure line and the version string that the
 * pin documents are in it. The scan goes through the file in blocks that overlap by the longest needle.
 */
export async function inspectBinary(file, { configureLine, embeddedVersion }) {
  const needles = [
    { id: 'gpl', bytes: GPL_FLAG },
    { id: 'nonfree', bytes: NONFREE_FLAG },
    { id: 'configure', bytes: Buffer.from(configureLine, 'latin1') },
    { id: 'version', bytes: Buffer.from(embeddedVersion, 'latin1') },
  ]
  const overlap = Math.max(...needles.map((needle) => needle.bytes.length)) - 1
  const found = new Set()
  let carry = Buffer.alloc(0)
  for await (const chunk of createReadStream(file, { highWaterMark: 8 * CHUNK_BYTES })) {
    const block = carry.length === 0 ? chunk : Buffer.concat([carry, chunk])
    for (const needle of needles) {
      if (!found.has(needle.id) && block.includes(needle.bytes)) found.add(needle.id)
    }
    carry = block.subarray(Math.max(0, block.length - overlap))
  }
  return {
    hasGplFlag: found.has('gpl'),
    hasNonfreeFlag: found.has('nonfree'),
    hasConfigureLine: found.has('configure'),
    hasVersion: found.has('version'),
  }
}

/** Throws FetchError unless the inspected binary is the LGPL build that the pin describes. */
export function assertLgplBinary(name, report) {
  const problems = []
  if (report.hasGplFlag) problems.push('it carries --enable-gpl')
  if (report.hasNonfreeFlag) problems.push('it carries --enable-nonfree')
  if (!report.hasConfigureLine)
    problems.push('it does not carry the configure line that the pin documents')
  if (!report.hasVersion)
    problems.push('it does not carry the version string that the pin documents')
  if (problems.length > 0) {
    throw new FetchError(
      `${name} is not the LGPL build that the pin describes: ${problems.join('; ')}.`,
    )
  }
}

// ---------------------------------------------------------------------------------------------
// Download
// ---------------------------------------------------------------------------------------------

/** Throws unless the size and SHA-256 are what the pin says. */
export function verifyDigest(label, actual, expected) {
  if (actual.bytes !== expected.bytes || actual.sha256 !== expected.sha256) {
    throw new FetchError(
      `${label}: SHA-256 mismatch (size ${actual.bytes}, sha256 ${actual.sha256}; expected size ` +
        `${expected.bytes}, sha256 ${expected.sha256}). Nothing was installed.`,
    )
  }
}

async function downloadOnce(url, dest, expected, { fetchImpl, log }) {
  let response
  try {
    response = await fetchImpl(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      headers: { 'user-agent': 'keyrec-fetch-ffmpeg' },
    })
  } catch (error) {
    throw new FetchError(`download failed for ${url}: ${error?.cause?.code ?? error.message}`, 1, {
      retryable: true,
    })
  }
  if (!response.ok) {
    throw new FetchError(`download failed: HTTP ${response.status} for ${url}`, 1, {
      retryable: response.status >= 500 || response.status === 429,
    })
  }
  if (response.url && !/^https:/i.test(response.url)) {
    throw new FetchError(`refusing a redirect to ${response.url}: only https is accepted`)
  }
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > expected.bytes) {
    throw new FetchError(`download is larger than expected (${declared} > ${expected.bytes})`)
  }
  if (!response.body) throw new FetchError(`empty response for ${url}`, 1, { retryable: true })
  const hash = createHash('sha256')
  const handle = await open(dest, 'w')
  const writer = blockWriter(handle)
  let received = 0
  let reported = 0
  try {
    for await (const chunk of response.body) {
      received += chunk.length
      if (received > expected.bytes) {
        throw new FetchError(`download is larger than expected (> ${expected.bytes} bytes)`)
      }
      hash.update(chunk)
      await writer.write(chunk)
      const percent = Math.floor((received / expected.bytes) * 4) * 25
      if (percent > reported && percent < 100) {
        reported = percent
        log(`  ${percent}% of ${(expected.bytes / 1048576).toFixed(0)} MiB`)
      }
    }
    await writer.flush()
  } catch (error) {
    if (error instanceof FetchError) throw error
    throw new FetchError(`download interrupted for ${url}: ${error.message}`, 1, {
      retryable: true,
    })
  } finally {
    await handle.close()
  }
  return { bytes: received, sha256: hash.digest('hex') }
}

/**
 * Downloads `url` to `dest`, retrying network failures, and checks the size and SHA-256 before it
 * returns. On a mismatch `dest` is deleted and the error is not retried. `fetchImpl` is for tests.
 */
export async function downloadVerified(
  url,
  dest,
  expected,
  { fetchImpl = globalThis.fetch, log = console.log, retries = 3, retryDelayMs = 2000 } = {},
) {
  if (!/^https:\/\//i.test(url))
    throw new FetchError(`refusing to download ${url}: only https is accepted`, 2)
  log(`  downloading ${url}`)
  let actual
  for (let attempt = 1; ; attempt++) {
    try {
      actual = await downloadOnce(url, dest, expected, { fetchImpl, log })
      break
    } catch (error) {
      await rm(dest, { force: true })
      if (!(error instanceof FetchError) || !error.retryable || attempt >= retries) throw error
      log(`  attempt ${attempt} failed (${error.message}); retrying`)
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt))
    }
  }
  try {
    verifyDigest(url, actual, expected)
  } catch (error) {
    await rm(dest, { force: true })
    throw error
  }
}

/**
 * Makes the archive of `platform` available as a verified file and returns { path, temporary }.
 * `source`: undefined (the pin's URL, then its mirrors), a folder that holds the archives, or an https
 * URL prefix. A downloaded archive goes to `workDir`; one read from a folder is used where it is.
 */
export async function loadArchive({
  pin,
  platform,
  source,
  workDir,
  fetchImpl,
  log = console.log,
}) {
  const expected = { bytes: platform.bytes, sha256: platform.sha256 }
  if (source !== undefined && !/^https:\/\//i.test(source)) {
    const file = path.resolve(source, platform.asset)
    let info
    try {
      info = await stat(file)
    } catch (error) {
      if (error?.code === 'ENOENT') throw new FetchError(`archive not found: ${file}`)
      throw error
    }
    verifyDigest(platform.asset, { bytes: info.size, sha256: await sha256File(file) }, expected)
    return { path: file, temporary: false }
  }
  const urls =
    source === undefined
      ? [platform.url, ...pin.mirrors.map((base) => new URL(platform.asset, base).href)]
      : [new URL(platform.asset, source.replace(/\/*$/, '/')).href]
  await mkdir(workDir, { recursive: true })
  const dest = path.join(workDir, platform.asset)
  const failures = []
  for (const url of urls) {
    try {
      await downloadVerified(url, `${dest}.part`, expected, { fetchImpl, log })
      await rename(`${dest}.part`, dest)
      return { path: dest, temporary: true }
    } catch (error) {
      if (!(error instanceof FetchError)) throw error
      failures.push(error)
      if (urls.length > 1) log(`  ${error.message}`)
    }
  }
  const [first] = failures
  if (failures.length === 1) throw first
  throw new FetchError(
    `${first.message} (and ${failures.length - 1} more source${failures.length > 2 ? 's' : ''} failed)`,
    first.exitCode,
  )
}

// ---------------------------------------------------------------------------------------------
// Installation
// ---------------------------------------------------------------------------------------------

async function listFolder(dir) {
  return (await readdir(dir, { withFileTypes: true })).filter(
    (entry) => !HARMLESS_FILES.has(entry.name),
  )
}

/**
 * Whether `outDir/<key>` holds exactly the pinned binaries, byte for byte (and executable, on a
 * machine that has an execute bit). Returns { ok, problems }.
 */
export async function checkInstalled(platform, outDir) {
  const dir = path.join(outDir, platform.key)
  if (!existsSync(dir)) return { ok: false, problems: [`${dir} does not exist`] }
  const problems = []
  const present = await listFolder(dir)
  const expectedNames = new Set(platform.binaries.map((binary) => binary.name))
  for (const entry of present) {
    if (!expectedNames.has(entry.name)) problems.push(`unexpected ${entry.name}`)
  }
  for (const binary of platform.binaries) {
    const file = path.join(dir, binary.name)
    let info
    try {
      info = await stat(file)
    } catch {
      problems.push(`missing ${binary.name}`)
      continue
    }
    if (!info.isFile()) {
      problems.push(`${binary.name} is not a regular file`)
    } else if (info.size !== binary.bytes || (await sha256File(file)) !== binary.sha256) {
      problems.push(`${binary.name} differs from the pin`)
    } else if (process.platform !== 'win32' && !platform.key.startsWith('win32')) {
      try {
        await access(file, constants.X_OK)
      } catch {
        problems.push(`${binary.name} is not executable`)
      }
    }
  }
  return { ok: problems.length === 0, problems }
}

/** The licence texts in `licensesDir` against the pin's `licenseFiles`. Returns a list of problems. */
export async function checkLicenseFiles(pin, licensesDir) {
  const problems = []
  for (const file of pin.licenseFiles) {
    const location = path.join(licensesDir, file.path)
    let info
    try {
      info = await stat(location)
    } catch {
      problems.push(`${location} is missing`)
      continue
    }
    if (
      !info.isFile() ||
      info.size !== file.bytes ||
      (await sha256File(location)) !== file.sha256
    ) {
      problems.push(`${location} is not the licence text that the pin lists`)
    }
  }
  return problems
}

/**
 * Verifies, extracts and installs one target. Returns 'installed' or 'up-to-date'. Nothing is
 * written to `outDir/<key>` unless every check has passed.
 */
export async function installTarget({
  pin,
  key,
  outDir,
  source,
  force = false,
  fetchImpl = globalThis.fetch,
  log = console.log,
}) {
  const platform = pin.platforms[key]
  if (platform === undefined || !platform.available) {
    throw new FetchError(missingBuildMessage(key, platform), 2)
  }
  if (!force && (await checkInstalled(platform, outDir)).ok) return 'up-to-date'

  const tmpRoot = path.join(outDir, '.fetch-tmp')
  const work = path.join(tmpRoot, String(process.pid))
  const staging = path.join(work, key)
  await removeTree(work)
  await mkdir(staging, { recursive: true })
  try {
    const archive = await loadArchive({ pin, platform, source, workDir: work, fetchImpl, log })
    const requests = [
      ...platform.binaries.map((binary) => ({
        path: `bin/${binary.name}`,
        dest: path.join(staging, binary.name),
        size: binary.bytes,
      })),
      { path: platform.license.path, maxBytes: MAX_LICENSE_BYTES },
    ]
    const results = await extractArchive(archive.path, platform.format, {
      top: platform.topDirectory,
      requests,
    })
    for (const binary of platform.binaries) {
      const result = results.get(`bin/${binary.name}`)
      verifyDigest(`${platform.asset}: ${binary.name}`, result, binary)
    }
    const licenseText = results.get(platform.license.path)
    if (platform.license.sha256 !== undefined && licenseText.sha256 !== platform.license.sha256) {
      throw new FetchError(
        `${platform.asset}: ${platform.license.path} is not the licence text that the pin lists ` +
          `(sha256 ${licenseText.sha256}, expected ${platform.license.sha256}).`,
      )
    }
    for (const binary of platform.binaries) {
      assertLgplBinary(
        `${platform.asset}: ${binary.name}`,
        await inspectBinary(path.join(staging, binary.name), platform),
      )
      if (!platform.key.startsWith('win32') && process.platform !== 'win32') {
        await chmod(path.join(staging, binary.name), 0o755)
      }
    }
    // The old install is moved aside first and put back if the new one cannot take its place (on
    // Windows a program that is running cannot be renamed), so a failed run changes nothing.
    const destination = path.join(outDir, key)
    const previous = `${destination}.old-${process.pid}`
    await removeTree(previous)
    const hadPrevious = existsSync(destination)
    if (hadPrevious) await renameWithRetry(destination, previous)
    try {
      await renameWithRetry(staging, destination)
    } catch (error) {
      if (hadPrevious) await renameWithRetry(previous, destination).catch(() => {})
      throw error
    }
    await removeTree(previous).catch(() => {})
  } finally {
    await removeTree(work)
    // Only succeeds when no other staging folder is left in it.
    await rmdir(tmpRoot).catch(() => {})
  }
  return 'installed'
}

/** Verifies the archive of `key` and keeps it in `destDir` (for a mirror). Returns the file's path. */
export async function downloadArchive({
  pin,
  key,
  destDir,
  source,
  fetchImpl = globalThis.fetch,
  log = console.log,
}) {
  const platform = pin.platforms[key]
  if (platform === undefined || !platform.available) {
    throw new FetchError(missingBuildMessage(key, platform), 2)
  }
  const work = path.join(destDir, '.fetch-tmp', String(process.pid))
  await removeTree(work)
  try {
    const archive = await loadArchive({ pin, platform, source, workDir: work, fetchImpl, log })
    await mkdir(destDir, { recursive: true })
    const target = path.join(destDir, platform.asset)
    if (path.resolve(archive.path) !== path.resolve(target)) {
      if (archive.temporary) await renameWithRetry(archive.path, target)
      else await copyFile(archive.path, target)
    }
    return target
  } finally {
    await removeTree(work)
    await rmdir(path.join(destDir, '.fetch-tmp')).catch(() => {})
  }
}

// ---------------------------------------------------------------------------------------------
// -version smoke test
// ---------------------------------------------------------------------------------------------

function runVersion(command, cwd) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(command, ['-version'], {
        cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        shell: false,
      })
    } catch (error) {
      // Windows throws at once, instead of emitting 'error', for a file that is not an executable.
      resolve({ stdout: '', stderr: '', code: null, error: error.message })
      return
    }
    let stdout = ''
    let stderr = ''
    let settled = false
    const settle = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ stdout, stderr, ...result })
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      settle({ code: null, error: `no answer within ${SMOKE_TIMEOUT_MS / 1000} s` })
    }, SMOKE_TIMEOUT_MS)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (text) => {
      if (stdout.length < 256 * 1024) stdout += text
    })
    child.stderr.on('data', (text) => {
      if (stderr.length < 4096) stderr += text
    })
    child.on('error', (error) => settle({ code: null, error: error.message }))
    child.on('close', (code, signal) =>
      settle({ code, error: signal ? `killed by ${signal}` : undefined }),
    )
  })
}

/** Reads the output of `ffmpeg -version` or `ffprobe -version`. */
export function parseVersionOutput(text) {
  const lines = text.split(/\r?\n/)
  const head = /^(ffmpeg|ffprobe) version (\S+)/.exec(lines[0] ?? '')
  const configuration = lines.find((line) => line.startsWith('configuration:'))
  return {
    tool: head?.[1],
    version: head?.[2],
    configuration:
      configuration === undefined ? undefined : configuration.slice('configuration:'.length).trim(),
  }
}

/**
 * Runs each pinned binary of `key` in `dir` with -version and checks what it prints against the pin:
 * exit code 0, the pinned version, the pinned configure line, no --enable-gpl and no --enable-nonfree.
 * It runs the files that are there, so it also works on a package that was signed after the install.
 * Only a binary of this machine's own platform can run. `run` is for tests.
 *
 * `packaged`: `dir` is the resources/bin/<key> of a built app, which ships ffmpeg only (the app never
 * runs ffprobe, CHANGE-REQUESTS "From CAP-07"). ffprobe is then not run, and finding it is a problem.
 */
export async function smokeTest(platform, dir, { run = runVersion, packaged = false } = {}) {
  const problems = []
  const reports = []
  for (const binary of platform.binaries) {
    if (!/^(ffmpeg|ffprobe)(\.exe)?$/.test(binary.name)) continue
    if (packaged && binary.name.startsWith('ffprobe')) {
      if (existsSync(path.join(dir, binary.name))) {
        problems.push(`${binary.name}: the package must not carry it (the app never runs ffprobe)`)
      } else {
        reports.push(`${binary.name}: left out of the package, as it should be`)
      }
      continue
    }
    const result = await run(path.join(dir, binary.name), dir)
    const label = binary.name
    if (result.error !== undefined || result.code !== 0) {
      problems.push(`${label}: -version failed (${result.error ?? `exit code ${result.code}`})`)
      continue
    }
    const info = parseVersionOutput(result.stdout)
    const tool = label.replace(/\.exe$/, '')
    if (info.tool !== tool)
      problems.push(`${label}: prints "${info.tool ?? '?'}" instead of ${tool}`)
    if (info.version !== platform.embeddedVersion) {
      problems.push(
        `${label}: version ${info.version ?? '?'}, the pin says ${platform.embeddedVersion}`,
      )
    }
    if (info.configuration !== platform.configureLine) {
      problems.push(`${label}: its configure line differs from the pin`)
    }
    if (/--enable-(gpl|nonfree)\b/.test(info.configuration ?? '')) {
      problems.push(`${label}: its configure line has --enable-gpl or --enable-nonfree`)
    }
    reports.push(
      `${label}: ${info.version} (${info.configuration?.includes('--enable-version3') ? 'LGPL v3 or later' : 'LGPL'})`,
    )
  }
  return { ok: problems.length === 0, problems, reports }
}

// ---------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------

const HELP = `Usage: node scripts/fetch-ffmpeg.mjs [options]

Installs the pinned LGPL ffmpeg and ffprobe into resources/bin/<platform>-<arch>/ after verifying the
SHA-256 of the archive and of every file in it against resources/ffmpeg/VERSION.json.

Options:
  --target <key>         platform-arch to install (repeatable). Default: this machine.
                         Keys: ${TARGET_KEYS.join(', ')}
  --all                  every target that the pin has a build for
  --check                only verify what is installed against the pin; download nothing
  --smoke                run each installed binary with -version and check the output against the pin
                         (this machine's own platform only; --out can point at a packaged app's
                         resources/bin to check the package)
  --package              with --smoke: --out is a packaged app, which ships ffmpeg only; ffprobe must
                         be absent there
  --force                reinstall even if the installed files already match
  --download-only <dir>  verify the archive and keep it in <dir>; install nothing (to fill a mirror)
  --allow-missing        a target with no build in the pin (macOS) is a warning, not an error
  --pin <file>           the pin to trust (default: resources/ffmpeg/VERSION.json)
  --source <where>       a folder holding the archives, or an https URL prefix. Default: the URL in
                         the pin, then its mirrors. Behind a proxy that Node does not use, download
                         the archives yourself (their URLs are in the pin) and give the folder here.
  --out <dir>            install root (default: resources/bin)
  --licenses <dir>       folder with the licence texts that the pin lists (default: licenses/ffmpeg)
  -h, --help             show this text
`

/**
 * The CLI. Returns the exit code, or throws FetchError (whose exitCode is 1 for a failed download or
 * check and 2 for bad usage). `io.log` and `io.warn` are for tests.
 */
export async function main(argv, io = {}) {
  const log = io.log ?? console.log
  const warn = io.warn ?? console.warn
  const { values } = parseArgs({
    args: argv,
    allowPositionals: false,
    options: {
      target: { type: 'string', multiple: true },
      all: { type: 'boolean', default: false },
      check: { type: 'boolean', default: false },
      smoke: { type: 'boolean', default: false },
      package: { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      'download-only': { type: 'string' },
      'allow-missing': { type: 'boolean', default: false },
      pin: { type: 'string', default: DEFAULT_PIN_FILE },
      source: { type: 'string' },
      out: { type: 'string', default: DEFAULT_OUT_DIR },
      licenses: { type: 'string', default: DEFAULT_LICENSES_DIR },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })
  if (values.help) {
    log(HELP)
    return 0
  }
  const modes = [values.check, values.smoke, values['download-only'] !== undefined].filter(Boolean)
  if (modes.length > 1) {
    throw new FetchError('use only one of --check, --smoke and --download-only', 2)
  }
  const pin = parsePin(await readJsonFile(values.pin, 'pin file'))
  const out = path.resolve(values.out)

  let keys
  if (values.all) {
    keys = TARGET_KEYS.filter((key) => pin.platforms[key]?.available === true)
  } else {
    keys = values.target ?? [hostKey()]
    for (const key of keys) {
      if (!TARGET_KEYS.includes(key)) {
        throw new FetchError(`unknown target ${key} (known: ${TARGET_KEYS.join(', ')})`, 2)
      }
    }
  }
  if (values.smoke && keys.some((key) => key !== hostKey())) {
    throw new FetchError(
      `--smoke runs the binaries, so it only works for this machine's own target (${hostKey()})`,
      2,
    )
  }

  // Shipping the binaries without the licence texts breaks the LGPL, so a checkout that lacks them stops here.
  if (values['download-only'] === undefined && !values.smoke) {
    const problems = await checkLicenseFiles(pin, path.resolve(values.licenses))
    if (problems.length > 0) {
      throw new FetchError(`licence files do not match the pin: ${problems.join('; ')}`)
    }
  }

  let failures = 0
  for (const key of keys) {
    const platform = pin.platforms[key]
    if (platform === undefined || !platform.available) {
      if (values['allow-missing']) {
        warn(`${key}: skipped, ${missingBuildMessage(key, platform).split('\n')[0]}`)
        continue
      }
      throw new FetchError(missingBuildMessage(key, platform), 2)
    }
    if (values.check) {
      const { ok, problems } = await checkInstalled(platform, out)
      log(
        `${key}: ${ok ? 'up to date' : `NOT installed or modified (${problems.slice(0, 3).join('; ')})`}`,
      )
      if (!ok) failures++
      continue
    }
    if (values.smoke) {
      const result = await smokeTest(platform, path.join(out, key), { packaged: values.package })
      for (const line of result.reports) log(`${key}: ${line}`)
      for (const problem of result.problems) warn(`${key}: ${problem}`)
      if (!result.ok) failures++
      continue
    }
    log(`${key}: ffmpeg ${pin.ffmpegVersion} (${pin.describe}), ${platform.asset}`)
    if (values['download-only'] !== undefined) {
      const kept = await downloadArchive({
        pin,
        key,
        destDir: path.resolve(values['download-only']),
        source: values.source,
        log,
      })
      log(`${key}: archive verified and kept as ${kept}`)
      continue
    }
    const status = await installTarget({
      pin,
      key,
      outDir: out,
      source: values.source,
      force: values.force,
      log,
    })
    log(`${key}: ${status} in ${path.join(out, key)}`)
  }
  return failures > 0 ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code
    },
    (error) => {
      if (error instanceof FetchError) {
        console.error(`fetch-ffmpeg: ${error.message}`)
        process.exitCode = error.exitCode
      } else if (error?.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
        console.error(`fetch-ffmpeg: ${error.message}\n\n${HELP}`)
        process.exitCode = 2
      } else {
        console.error(error)
        process.exitCode = 1
      }
    },
  )
}
