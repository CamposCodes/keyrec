#!/usr/bin/env node
// fetch-whisper: installs the pinned whisper-cli binaries into resources/whisper/<platform>-<arch>/.
//
// The binaries are built from the pinned whisper.cpp commit by .github/workflows/whisper-build.yml
// (TRX-04); upstream publishes none. That workflow produces one tar.gz per target plus
// binaries.json, which a human commits to resources/whisper/binaries.json after a successful run.
// This script trusts only that committed file: every archive must match its SHA-256 and byte size
// before anything is extracted, and every extracted file must match the per-file SHA-256 list.
// Nothing is run, and the tar reader accepts only plain files and directories under one root.
//
// Usage: node scripts/fetch-whisper.mjs [--target <platform-arch>]... [--all] [--force] [--check]
//          [--manifest <file>] [--source <dir|https-url>] [--out <dir>] [--pin <file>]
// Exit codes: 0 ok, 1 download or verification failure, 2 usage or configuration error.
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import {
  chmod,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  stat,
  writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const DEFAULT_MANIFEST = path.join(ROOT, 'resources', 'whisper', 'binaries.json')
export const DEFAULT_PIN_FILE = path.join(ROOT, 'resources', 'whisper', 'VERSION.json')
export const DEFAULT_OUT_DIR = path.join(ROOT, 'resources', 'whisper')
export const TARGET_KEYS = [
  'win32-x64',
  'win32-arm64',
  'darwin-arm64',
  'darwin-x64',
  'linux-x64',
  'linux-arm64',
]

// Upper bound for one decompressed archive. The real ones are about 30 MB.
const MAX_UNPACKED_BYTES = 512 * 1024 * 1024
const SHA256_RE = /^[0-9a-f]{64}$/
const COMMIT_RE = /^[0-9a-f]{40}$/
const ARCHIVE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.tar\.gz$/
const FILE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/

export class FetchError extends Error {
  /** @param {string} message @param {number} [exitCode] */
  constructor(message, exitCode = 1) {
    super(message)
    this.name = 'FetchError'
    this.exitCode = exitCode
  }
}

// ---------------------------------------------------------------------------------------------
// Hashing

export async function sha256File(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

export function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

// ---------------------------------------------------------------------------------------------
// Manifest (binaries.json)

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requireString(value, what, re) {
  if (typeof value !== 'string' || (re && !re.test(value))) {
    throw new FetchError(`binaries.json: invalid ${what}`, 2)
  }
  return value
}

function requireCount(value, what) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new FetchError(`binaries.json: invalid ${what}`, 2)
  }
  return value
}

/** Rejects absolute paths, drive letters, backslashes and any `..` segment. */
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

/**
 * Validates binaries.json and returns it. Throws FetchError(exit 2) on any deviation, so a hand
 * edited or truncated manifest cannot weaken the checks below.
 */
export function parseManifest(json) {
  if (!isObject(json)) throw new FetchError('binaries.json: not an object', 2)
  if (json.schemaVersion !== 1 || json.component !== 'whisper-cli') {
    throw new FetchError('binaries.json: unsupported schemaVersion or component', 2)
  }
  const whisperCpp = isObject(json.whisperCpp) ? json.whisperCpp : {}
  requireString(whisperCpp.tag, 'whisperCpp.tag')
  requireString(whisperCpp.commit, 'whisperCpp.commit', COMMIT_RE)
  const release = isObject(json.release) ? json.release : {}
  requireString(release.repository, 'release.repository', /^[A-Za-z0-9-]+\/(?!\.{1,2}$)[\w.-]+$/)
  requireString(release.tag, 'release.tag', /^[\w.-]+$/)
  requireString(release.baseUrl, 'release.baseUrl', /^https:\/\/[^\s]+\/$/)
  if (!isObject(json.targets) || Object.keys(json.targets).length === 0) {
    throw new FetchError('binaries.json: no targets', 2)
  }
  const targets = {}
  for (const [key, raw] of Object.entries(json.targets)) {
    if (!TARGET_KEYS.includes(key)) throw new FetchError(`binaries.json: unknown target ${key}`, 2)
    if (!isObject(raw)) throw new FetchError(`binaries.json: invalid target ${key}`, 2)
    const entry = requireString(raw.entry, `${key}.entry`, FILE_NAME_RE)
    const files = Array.isArray(raw.files) ? raw.files : []
    const seen = new Set()
    const parsedFiles = files.map((file, index) => {
      if (!isObject(file)) throw new FetchError(`binaries.json: invalid ${key}.files[${index}]`, 2)
      const filePath = requireString(file.path, `${key}.files[${index}].path`)
      assertSafeRelativePath(filePath, `${key}.files[${index}].path`)
      if (seen.has(filePath)) throw new FetchError(`binaries.json: duplicate ${key}/${filePath}`, 2)
      seen.add(filePath)
      return {
        path: filePath,
        bytes: requireCount(file.bytes, `${key}.files[${index}].bytes`),
        sha256: requireString(file.sha256, `${key}.files[${index}].sha256`, SHA256_RE),
      }
    })
    if (!seen.has(entry)) throw new FetchError(`binaries.json: ${key}.entry is not in files`, 2)
    targets[key] = {
      archive: requireString(raw.archive, `${key}.archive`, ARCHIVE_NAME_RE),
      bytes: requireCount(raw.bytes, `${key}.bytes`),
      sha256: requireString(raw.sha256, `${key}.sha256`, SHA256_RE),
      entry,
      files: parsedFiles,
    }
  }
  return {
    schemaVersion: 1,
    component: 'whisper-cli',
    whisperCpp: { tag: whisperCpp.tag, commit: whisperCpp.commit },
    release: { repository: release.repository, tag: release.tag, baseUrl: release.baseUrl },
    targets,
  }
}

async function readJsonFile(file, what, exitCode = 2) {
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') {
      throw new FetchError(`${what} not found: ${file}`, exitCode)
    }
    throw error
  }
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new FetchError(`${what} is not valid JSON (${file}): ${error.message}`, exitCode)
  }
}

// ---------------------------------------------------------------------------------------------
// tar.gz reader (ustar, regular files and directories only)

function cString(header, start, length) {
  const slice = header.subarray(start, start + length)
  const end = slice.indexOf(0)
  return slice.toString('utf8', 0, end === -1 ? slice.length : end)
}

function readOctal(header, start, length) {
  const text = cString(header, start, length).trim()
  if (!/^[0-7]+$/.test(text)) throw new FetchError('corrupt tar header (bad number)')
  return Number.parseInt(text, 8)
}

/** Yields { name, type, size, mode, data } for each entry. Throws on anything unexpected. */
export function* parseTar(buffer) {
  let offset = 0
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512)
    if (header.every((byte) => byte === 0)) return
    if (cString(header, 257, 5) !== 'ustar') throw new FetchError('corrupt tar header (no ustar)')
    let sum = 0
    for (let index = 0; index < 512; index++) {
      sum += index >= 148 && index < 156 ? 0x20 : header[index]
    }
    if (sum !== readOctal(header, 148, 8)) throw new FetchError('corrupt tar header (checksum)')
    const name = cString(header, 0, 100)
    const prefix = cString(header, 345, 155)
    const type = String.fromCharCode(header[156] === 0 ? 0x30 : header[156])
    const size = readOctal(header, 124, 12)
    const mode = readOctal(header, 100, 8)
    offset += 512
    if (offset + size > buffer.length) throw new FetchError('corrupt tar (truncated entry)')
    const data = buffer.subarray(offset, offset + size)
    offset += Math.ceil(size / 512) * 512
    yield { name: prefix ? `${prefix}/${name}` : name, type, size, mode, data }
  }
  throw new FetchError('corrupt tar (no end marker)')
}

/**
 * Extracts a verified tar.gz buffer into destDir. Every entry must live under `${root}/`; only
 * regular files and directories are accepted (no links, devices or PAX extensions). Returns the
 * extracted files as [{ path, bytes, sha256 }] relative to the root, sorted by path.
 */
export async function extractTarGz(archive, destDir, root) {
  let tar
  try {
    tar = gunzipSync(archive, { maxOutputLength: MAX_UNPACKED_BYTES })
  } catch (error) {
    throw new FetchError(`cannot decompress archive: ${error.message}`)
  }
  await mkdir(destDir, { recursive: true })
  const extracted = []
  const seen = new Set()
  for (const entry of parseTar(tar)) {
    const name = entry.name.endsWith('/') ? entry.name.slice(0, -1) : entry.name
    assertSafeRelativePath(name, 'archive entry')
    if (name !== root && !name.startsWith(`${root}/`)) {
      throw new FetchError(`archive entry outside ${root}/: ${JSON.stringify(entry.name)}`)
    }
    if (seen.has(name)) throw new FetchError(`archive has a duplicate entry: ${name}`)
    seen.add(name)
    if (entry.type === '5') continue
    if (entry.type !== '0') {
      throw new FetchError(
        `archive entry ${name} has unsupported type ${JSON.stringify(entry.type)}`,
      )
    }
    if (name === root) throw new FetchError(`archive entry ${name} must be a directory`)
    const relative = name.slice(root.length + 1)
    const target = path.join(destDir, ...relative.split('/'))
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, entry.data, { flag: 'wx' })
    if (process.platform !== 'win32') await chmod(target, entry.mode & 0o111 ? 0o755 : 0o644)
    extracted.push({ path: relative, bytes: entry.size, sha256: sha256Buffer(entry.data) })
  }
  return extracted.sort((a, b) => (a.path < b.path ? -1 : 1))
}

// ---------------------------------------------------------------------------------------------
// Installation

/** Files an archive carries that the per-file list in binaries.json does not cover. */
const SELF_DESCRIBING_FILES = new Set(['MANIFEST.json'])

function compareFileLists(expected, actual, where) {
  const problems = []
  const actualByPath = new Map(actual.map((file) => [file.path, file]))
  for (const file of expected) {
    const found = actualByPath.get(file.path)
    if (!found) problems.push(`missing ${file.path}`)
    else if (found.sha256 !== file.sha256 || found.bytes !== file.bytes) {
      problems.push(`${file.path} differs from the manifest`)
    }
  }
  const expectedPaths = new Set(expected.map((file) => file.path))
  for (const file of actual) {
    if (!expectedPaths.has(file.path) && !SELF_DESCRIBING_FILES.has(file.path)) {
      problems.push(`unexpected file ${file.path}`)
    }
  }
  if (problems.length > 0) {
    throw new FetchError(`${where}: ${problems.slice(0, 5).join('; ')}`)
  }
}

async function hashDirectory(dir) {
  const found = []
  async function walk(current, prefix) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name
      const absolute = path.join(current, entry.name)
      if (entry.isDirectory()) await walk(absolute, relative)
      else if (entry.isFile()) {
        found.push({
          path: relative,
          bytes: (await stat(absolute)).size,
          sha256: await sha256File(absolute),
        })
      } else throw new FetchError(`${dir}: ${relative} is not a regular file`)
    }
  }
  await walk(dir, '')
  return found
}

/** True when destDir already holds exactly the files listed for this target. */
export async function isInstalled(manifest, key, outDir) {
  const dir = path.join(outDir, key)
  if (!existsSync(dir)) return false
  try {
    compareFileLists(manifest.targets[key].files, await hashDirectory(dir), `${dir}`)
    return true
  } catch (error) {
    if (error instanceof FetchError) return false
    throw error
  }
}

async function fetchBuffer(url, expectedBytes) {
  const response = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(10 * 60_000),
    headers: { 'user-agent': 'keyrec-fetch-whisper' },
  })
  if (!response.ok) throw new FetchError(`download failed: HTTP ${response.status} for ${url}`)
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > expectedBytes) {
    throw new FetchError(`download is larger than expected (${declared} > ${expectedBytes})`)
  }
  const chunks = []
  let received = 0
  for await (const chunk of response.body) {
    received += chunk.length
    if (received > expectedBytes) {
      throw new FetchError(`download is larger than expected (> ${expectedBytes} bytes)`)
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

/** Throws unless the buffer has exactly the expected size and SHA-256. */
export function verifyBuffer(buffer, label, expected) {
  const actual = sha256Buffer(buffer)
  if (buffer.length !== expected.bytes || actual !== expected.sha256) {
    throw new FetchError(
      `${label}: SHA-256 mismatch (size ${buffer.length}, sha256 ${actual}; expected size ` +
        `${expected.bytes}, sha256 ${expected.sha256}). Nothing was installed.`,
    )
  }
}

/** Downloads a URL (https) with retries and verifies size and SHA-256 before returning it. */
export async function downloadVerified(url, expected, retries = 3) {
  console.log(`  downloading ${url}`)
  let buffer
  for (let attempt = 1; ; attempt++) {
    try {
      buffer = await fetchBuffer(url, expected.bytes)
      break
    } catch (error) {
      if (attempt >= retries) throw error
      console.warn(`  attempt ${attempt} failed (${error.message}); retrying`)
      await new Promise((resolve) => setTimeout(resolve, 2000 * attempt))
    }
  }
  verifyBuffer(buffer, url, expected)
  return buffer
}

/**
 * Returns the archive bytes after checking size and SHA-256 against the manifest.
 * source: undefined (use release.baseUrl), a directory, or an https URL prefix.
 */
export async function loadArchive(manifest, key, source) {
  const target = manifest.targets[key]
  if (source !== undefined && !/^https:\/\//i.test(source)) {
    const file = path.resolve(source, target.archive)
    let buffer
    try {
      buffer = await readFile(file)
    } catch (error) {
      if (error?.code === 'ENOENT') throw new FetchError(`archive not found: ${file}`)
      throw error
    }
    verifyBuffer(buffer, target.archive, target)
    return buffer
  }
  const base = source === undefined ? manifest.release.baseUrl : source.replace(/\/*$/, '/')
  return downloadVerified(new URL(target.archive, base).href, target)
}

/** Verifies, extracts and installs one target. Returns 'installed' or 'up-to-date'. */
export async function installTarget({ manifest, key, outDir, source, force = false }) {
  const target = manifest.targets[key]
  if (!target) throw new FetchError(`binaries.json has no target ${key}`, 2)
  if (!force && (await isInstalled(manifest, key, outDir))) return 'up-to-date'

  const archive = await loadArchive(manifest, key, source)
  const tmpRoot = path.join(outDir, '.fetch-tmp')
  const staging = path.join(tmpRoot, `${key}-${process.pid}`)
  await rm(staging, { recursive: true, force: true })
  try {
    const files = await extractTarGz(archive, staging, key)
    compareFileLists(target.files, files, `${target.archive} contents`)
    const embedded = path.join(staging, 'MANIFEST.json')
    if (existsSync(embedded)) {
      const info = JSON.parse(await readFile(embedded, 'utf8'))
      if (info.target !== key || info.whisperCpp?.commit !== manifest.whisperCpp.commit) {
        throw new FetchError(`${target.archive}: embedded MANIFEST.json does not match ${key}`)
      }
    }
    const destination = path.join(outDir, key)
    await rm(destination, { recursive: true, force: true })
    await rename(staging, destination)
  } finally {
    await rm(staging, { recursive: true, force: true })
    // Only succeeds when no other staging folder is left in it.
    await rmdir(tmpRoot).catch(() => {})
  }
  return 'installed'
}

// ---------------------------------------------------------------------------------------------
// CLI

const HELP = `Usage: node scripts/fetch-whisper.mjs [options]

Installs the pinned whisper-cli binaries into resources/whisper/<platform>-<arch>/ after
verifying their SHA-256 against resources/whisper/binaries.json.

Options:
  --target <key>     platform-arch to install (repeatable). Default: this machine.
                     Keys: ${TARGET_KEYS.join(', ')}
  --all              install every target in the manifest
  --check            only verify what is installed; download nothing (exit 1 if not up to date)
  --force            reinstall even if the installed files already match
  --manifest <file>  binaries.json to trust (default: resources/whisper/binaries.json)
  --source <where>   a directory holding the archives, or an https URL prefix. Default: the
                     release in binaries.json. For a private repository download the assets with
                     "gh release download" and pass the folder here.
  --out <dir>        install root (default: resources/whisper)
  --pin <file>       VERSION.json whose whisper.cpp commit the manifest must match
  -h, --help         show this text
`

function hostKey() {
  return `${process.platform}-${process.arch}`
}

export async function main(argv) {
  const { values } = parseArgs({
    args: argv,
    allowPositionals: false,
    options: {
      target: { type: 'string', multiple: true },
      all: { type: 'boolean', default: false },
      check: { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      manifest: { type: 'string', default: DEFAULT_MANIFEST },
      source: { type: 'string' },
      out: { type: 'string', default: DEFAULT_OUT_DIR },
      pin: { type: 'string', default: DEFAULT_PIN_FILE },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })
  if (values.help) {
    console.log(HELP)
    return 0
  }

  if (!existsSync(values.manifest)) {
    throw new FetchError(
      `${values.manifest} does not exist yet.\n` +
        'It is created by the first successful run of the "whisper-build" workflow (TRX-04): ' +
        'download its "whisper-cli-release" artifact and commit binaries.json to resources/whisper/.',
      2,
    )
  }
  const manifest = parseManifest(await readJsonFile(values.manifest, 'manifest'))

  if (existsSync(values.pin)) {
    const pin = await readJsonFile(values.pin, 'pin file')
    if (pin?.whisperCpp?.commit !== manifest.whisperCpp.commit) {
      throw new FetchError(
        `${values.manifest} was built from whisper.cpp ${manifest.whisperCpp.commit}, but ` +
          `${values.pin} pins ${pin?.whisperCpp?.commit}. Rebuild the binaries (TRX-04) or fix the pin.`,
        2,
      )
    }
  }

  const keys = values.all ? Object.keys(manifest.targets) : (values.target ?? [hostKey()])
  for (const key of keys) {
    if (!TARGET_KEYS.includes(key)) {
      throw new FetchError(`unknown target ${key} (known: ${TARGET_KEYS.join(', ')})`, 2)
    }
    if (!manifest.targets[key]) {
      throw new FetchError(`${values.manifest} has no binaries for ${key}`, 2)
    }
  }

  let failures = 0
  for (const key of keys) {
    if (values.check) {
      const ok = await isInstalled(manifest, key, values.out)
      console.log(`${key}: ${ok ? 'up to date' : 'NOT installed or modified'}`)
      if (!ok) failures++
      continue
    }
    console.log(`${key}: whisper.cpp ${manifest.whisperCpp.tag} (${manifest.targets[key].archive})`)
    const status = await installTarget({
      manifest,
      key,
      outDir: values.out,
      source: values.source,
      force: values.force,
    })
    console.log(`${key}: ${status} in ${path.join(values.out, key)}`)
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
        console.error(`fetch-whisper: ${error.message}`)
        process.exitCode = error.exitCode
      } else if (error?.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
        console.error(`fetch-whisper: ${error.message}\n\n${HELP}`)
        process.exitCode = 2
      } else {
        console.error(error)
        process.exitCode = 1
      }
    },
  )
}
