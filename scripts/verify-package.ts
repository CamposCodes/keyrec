// Checks an unpacked electron-builder output against electron-builder.yml (task ARCH-15).
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/verify-package.ts [dir...]
//        [--allow-missing ffmpeg,whisper] [--platform win32|darwin|linux] [--arch x64|arm64]
//
// With no directory it checks every unpacked build in dist/: win-unpacked, win-arm64-unpacked,
// linux-unpacked, linux-arm64-unpacked, mac and mac-arm64. It lists what it found (the package
// contents) and exits 1 when a check fails. A CI job runs it after `npm run dist` (or after
// `electron-builder --dir`) and after `npm run fetch:ffmpeg` and `npm run fetch:whisper`.
//
// --allow-missing turns the named groups (ffmpeg, whisper, models) from a failure into a notice.
// Use it only while the binaries do not exist yet. The licence texts of ffmpeg (NOTICE.txt and
// COPYING.LGPLv3 in resources/licenses/ffmpeg) are not a group: they are checked every time, and so
// are the translated macOS permission prompts (en.lproj and pt_BR.lproj, InfoPlist.strings).
//
// Plain Node, erasable TypeScript only (Node runs it by stripping the types, no build step).
import {
  existsSync,
  openSync,
  closeSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
} from 'node:fs'
import { basename, join, relative } from 'node:path'
import { argv, exit } from 'node:process'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

export type PackagePlatform = 'win32' | 'darwin' | 'linux'
export type PackageArch = 'x64' | 'arm64'
export interface PackageTarget {
  platform: PackagePlatform
  arch: PackageArch
}

export interface Check {
  name: string
  ok: boolean
  detail?: string
}

export interface VerifyOptions {
  /** The unpacked output folder: dist/win-unpacked, dist/linux-unpacked, dist/mac-arm64, ... */
  dir: string
  /** Detected from the folder name when left out. */
  target?: PackageTarget
  /** Groups (ffmpeg, whisper, models) whose absence is a notice and not a failure. */
  allowMissing?: readonly string[]
  /** productName in electron-builder.yml. */
  productName?: string
}

export interface VerifyResult {
  dir: string
  target: PackageTarget
  checks: Check[]
  /** Lines that describe what is in the package. */
  listing: string[]
  ok: boolean
}

interface AsarNode {
  files?: Record<string, AsarNode>
  unpacked?: boolean
  link?: string
}

const NATIVE_EXTENSIONS = ['.node', '.dll', '.so', '.dylib', '.exe']
const KEPT_LANGUAGE_FILES = ['en-US.pak', 'pt-BR.pak']
const KEPT_LPROJ = ['en.lproj', 'pt_BR.lproj']
// The translated permission prompts of macOS (PKG-07): build/locales/mac/<lang>.lproj/InfoPlist.strings,
// which mac.extraResources puts next to the Chromium .lproj folders in Contents/Resources.
const INFO_PLIST_STRINGS = 'InfoPlist.strings'
// The licence texts that ship with the ffmpeg binaries (CAP-02), in licenses/ffmpeg/ of the source
// tree and in resources/licenses/ffmpeg/ of the package. The LGPL asks that its text and the source
// offer travel with every copy of the binaries.
const FFMPEG_LICENSE_FILES = ['NOTICE.txt', 'COPYING.LGPLv3']
const USAGE_KEYS = [
  'NSMicrophoneUsageDescription',
  'NSScreenCaptureUsageDescription',
  'NSAudioCaptureUsageDescription',
]
const ALL_PREBUILDS = [
  'darwin-arm64',
  'darwin-x64',
  'linux-arm64',
  'linux-x64',
  'linuxmusl-arm64',
  'linuxmusl-x64',
  'win32-arm64',
  'win32-x64',
]

/** Folder name chosen by electron-builder to platform and CPU. x64 carries no CPU suffix. */
export function detectTarget(dirName: string): PackageTarget | undefined {
  const known: Record<string, PackageTarget> = {
    'win-unpacked': { platform: 'win32', arch: 'x64' },
    'win-arm64-unpacked': { platform: 'win32', arch: 'arm64' },
    'linux-unpacked': { platform: 'linux', arch: 'x64' },
    'linux-arm64-unpacked': { platform: 'linux', arch: 'arm64' },
    mac: { platform: 'darwin', arch: 'x64' },
    'mac-arm64': { platform: 'darwin', arch: 'arm64' },
  }
  return known[dirName]
}

/** Asar archives start with two size fields and a pickled JSON header. */
export function readAsarHeader(file: string): AsarNode {
  const fd = openSync(file, 'r')
  try {
    const sizeField = Buffer.alloc(8)
    readSync(fd, sizeField, 0, 8, 0)
    const pickleSize = sizeField.readUInt32LE(4)
    const pickle = Buffer.alloc(pickleSize)
    readSync(fd, pickle, 0, pickleSize, 8)
    const jsonLength = pickle.readUInt32LE(4)
    return JSON.parse(pickle.toString('utf8', 8, 8 + jsonLength)) as AsarNode
  } finally {
    closeSync(fd)
  }
}

/** Every file in an asar header as a slash path, with its `unpacked` flag. */
export function listAsar(node: AsarNode, prefix = ''): Map<string, { unpacked: boolean }> {
  const result = new Map<string, { unpacked: boolean }>()
  for (const [name, child] of Object.entries(node.files ?? {})) {
    const path = prefix === '' ? name : `${prefix}/${name}`
    if (child.files) {
      for (const [key, value] of listAsar(child, path)) result.set(key, value)
    } else {
      result.set(path, { unpacked: child.unpacked === true })
    }
  }
  return result
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return []
  const found: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) found.push(...walk(full))
    else found.push(full)
  }
  return found
}

/** "12 files, for example a, b, c": enough to see what went wrong without a page of paths. */
function sample(paths: readonly string[]): string {
  return `${String(paths.length)} files, for example ${paths.slice(0, 3).join(', ')}`
}

function formatSize(bytes: number): string {
  return bytes > 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.ceil(bytes / 1024)} KB`
}

/** The strings of the Info.plist keys that electron-builder wrote (XML plist). */
function plistStrings(file: string): Map<string, string> {
  const text = readFileSync(file, 'utf8')
  const result = new Map<string, string>()
  for (const match of text.matchAll(/<key>([^<]+)<\/key>\s*<string>([^<]*)<\/string>/g)) {
    const [, key, value] = match
    if (key !== undefined && value !== undefined) result.set(key, value)
  }
  return result
}

export function verifyPackage(options: VerifyOptions): VerifyResult {
  const productName = options.productName ?? 'KEYREC'
  const target = options.target ?? detectTarget(basename(options.dir))
  if (!target) {
    throw new Error(
      `cannot tell the platform and CPU from "${options.dir}"; pass --platform and --arch`,
    )
  }
  const allowMissing = new Set(options.allowMissing ?? [])
  const checks: Check[] = []
  const listing: string[] = []
  const check = (name: string, ok: boolean, detail?: string): void => {
    checks.push({ name, ok, ...(detail === undefined ? {} : { detail }) })
  }

  const key = `${target.platform}-${target.arch}`
  const exe = target.platform === 'win32' ? '.exe' : ''
  const appRoot =
    target.platform === 'darwin' ? join(options.dir, `${productName}.app`, 'Contents') : options.dir
  const resources =
    target.platform === 'darwin' ? join(appRoot, 'Resources') : join(appRoot, 'resources')
  listing.push(`package ${options.dir} (${key})`)

  // The program itself.
  const program =
    target.platform === 'win32'
      ? join(appRoot, `${productName}.exe`)
      : target.platform === 'darwin'
        ? join(appRoot, 'MacOS', productName)
        : join(appRoot, productName.toLowerCase())
  check('the application executable exists', existsSync(program), relative(options.dir, program))

  // app.asar: contents, and nothing native left inside it.
  const asarFile = join(resources, 'app.asar')
  if (!existsSync(asarFile)) {
    check('resources/app.asar exists', false, relative(options.dir, asarFile))
  } else {
    const files = listAsar(readAsarHeader(asarFile))
    const unpackedInAsar = [...files].filter(([, value]) => value.unpacked).map(([path]) => path)
    listing.push(
      `app.asar ${formatSize(statSync(asarFile).size)}: ${String(files.size)} files, ` +
        `${String(unpackedInAsar.length)} unpacked`,
    )
    for (const required of [
      'package.json',
      'out/main/index.js',
      'out/preload/index.js',
      'out/renderer/index.html',
      'node_modules/better-sqlite3/lib/index.js',
    ]) {
      check(`asar contains ${required}`, files.has(required))
    }
    const nativeInside = [...files]
      .filter(
        ([path, value]) => !value.unpacked && NATIVE_EXTENSIONS.some((ext) => path.endsWith(ext)),
      )
      .map(([path]) => path)
    check(
      'no native binary is left packed inside the asar (list it in asarUnpack)',
      nativeInside.length === 0,
      sample(nativeInside),
    )
    const stray = [...files.keys()].filter(
      (path) =>
        /^(src|tests?|docs|resources|coverage|dist)\//.test(path) ||
        path.endsWith('.map') ||
        path.startsWith('node_modules/better-sqlite3/deps/') ||
        path.startsWith('node_modules/better-sqlite3/src/'),
    )
    check(
      'asar holds no sources, tests, source maps or SQLite sources',
      stray.length === 0,
      sample(stray),
    )
    const prebuilds = [...files.keys()].filter((path) =>
      path.startsWith('node_modules/better-sqlite3/prebuilds/'),
    )
    check(
      `asar lists only the ${key} prebuild`,
      prebuilds.length === 1 &&
        prebuilds[0] === `node_modules/better-sqlite3/prebuilds/${key}.node`,
      prebuilds.join(', '),
    )
  }

  // app.asar.unpacked: exactly the one prebuilt binary.
  const unpackedRoot = join(resources, 'app.asar.unpacked')
  const unpackedFiles = walk(unpackedRoot).map((file) =>
    relative(unpackedRoot, file).split('\\').join('/'),
  )
  const expectedUnpacked = `node_modules/better-sqlite3/prebuilds/${key}.node`
  listing.push(`app.asar.unpacked: ${unpackedFiles.join(', ') || '(empty)'}`)
  check(
    `app.asar.unpacked holds ${expectedUnpacked} and nothing else`,
    unpackedFiles.length === 1 && unpackedFiles[0] === expectedUnpacked,
    unpackedFiles.join(', '),
  )
  const otherPrebuilds = walk(appRoot).filter((file) =>
    ALL_PREBUILDS.some((name) => name !== key && file.endsWith(`${name}.node`)),
  )
  check(
    'no prebuild of another platform or CPU is in the package',
    otherPrebuilds.length === 0,
    otherPrebuilds.slice(0, 3).join(', '),
  )

  // extraResources: the binaries and manifests the app reads at run time.
  const groups: [string, string[]][] = [
    ['ffmpeg', [`bin/${key}/ffmpeg${exe}`]],
    ['whisper', [`whisper/${key}/whisper-cli${exe}`]],
    ['models', ['models/models.json']],
  ]
  for (const [group, paths] of groups) {
    for (const path of paths) {
      const present = existsSync(join(resources, path))
      if (present || !allowMissing.has(group)) {
        check(`resources/${path} exists`, present)
      } else {
        listing.push(`notice: resources/${path} is missing (allowed for ${group})`)
      }
    }
  }
  // ffprobe stays out: the app never runs it (src/main/ffmpeg/locate.ts, electron-builder.yml).
  check(
    `resources/bin/${key} holds no ffprobe`,
    !existsSync(join(resources, 'bin', key, `ffprobe${exe}`)),
  )
  // Not covered by --allow-missing: the texts are in the repository and electron-builder copies the
  // whole licenses/ folder, so they are there even where a binary is not yet.
  for (const name of FFMPEG_LICENSE_FILES) {
    const file = join(resources, 'licenses', 'ffmpeg', name)
    check(`resources/licenses/ffmpeg/${name} exists`, existsSync(file))
  }
  for (const folder of ['bin', 'whisper']) {
    const dir = join(resources, folder)
    const wrong = existsSync(dir)
      ? readdirSync(dir, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && entry.name !== key)
          .map((entry) => `${folder}/${entry.name}`)
      : []
    check(
      `resources/${folder} holds no other platform or CPU`,
      wrong.length === 0,
      wrong.join(', '),
    )
  }
  for (const folder of ['bin', 'whisper', 'models', 'licenses']) {
    const dir = join(resources, folder)
    if (existsSync(dir))
      listing.push(
        `resources/${folder}/: ${walk(dir)
          .map((f) => relative(dir, f))
          .join(', ')}`,
      )
  }

  // Chromium locale files that electronLanguages keeps.
  if (target.platform === 'darwin') {
    const dirs = [
      resources,
      join(appRoot, 'Frameworks', 'Electron Framework.framework', 'Resources'),
    ]
    const found = dirs.flatMap((dir) =>
      existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.lproj')) : [],
    )
    const extra = found.filter((name) => !KEPT_LPROJ.includes(name))
    check(
      'only en.lproj and pt_BR.lproj are left in the bundle',
      found.length > 0 && extra.length === 0,
      extra.slice(0, 5).join(', '),
    )
    for (const lproj of KEPT_LPROJ) {
      const file = join(resources, lproj, INFO_PLIST_STRINGS)
      check(
        `Resources/${lproj}/${INFO_PLIST_STRINGS} exists`,
        existsSync(file) && statSync(file).size > 0,
      )
    }
    const infoPlist = join(appRoot, 'Info.plist')
    if (existsSync(infoPlist)) {
      const strings = plistStrings(infoPlist)
      for (const usageKey of USAGE_KEYS) {
        check(`Info.plist has ${usageKey}`, (strings.get(usageKey) ?? '').length > 0)
      }
    } else {
      check('Info.plist exists', false)
    }
  } else {
    const dir = join(appRoot, 'locales')
    const found = existsSync(dir) ? readdirSync(dir).sort() : []
    check(
      `locales holds only ${KEPT_LANGUAGE_FILES.join(' and ')}`,
      found.length === KEPT_LANGUAGE_FILES.length &&
        KEPT_LANGUAGE_FILES.every((name) => found.includes(name)),
      found.join(', '),
    )
  }

  return { dir: options.dir, target, checks, listing, ok: checks.every((item) => item.ok) }
}

/** The unpacked folders that electron-builder leaves in dist/. */
export function findPackages(distDir: string): string[] {
  if (!existsSync(distDir)) return []
  return readdirSync(distDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && detectTarget(entry.name) !== undefined)
    .map((entry) => join(distDir, entry.name))
}

function main(): number {
  const { values, positionals } = parseArgs({
    args: argv.slice(2),
    allowPositionals: true,
    options: {
      'allow-missing': { type: 'string' },
      platform: { type: 'string' },
      arch: { type: 'string' },
    },
  })
  const dirs = positionals.length > 0 ? positionals : findPackages('dist')
  if (dirs.length === 0) {
    console.error('no package to check: run `npm run dist` or `electron-builder --dir` first')
    return 2
  }
  const forced =
    values.platform !== undefined && values.arch !== undefined
      ? { platform: values.platform as PackagePlatform, arch: values.arch as PackageArch }
      : undefined
  const allowMissing = (values['allow-missing'] ?? '').split(',').filter((name) => name !== '')
  let failed = false
  for (const dir of dirs) {
    const result = verifyPackage({ dir, allowMissing, ...(forced ? { target: forced } : {}) })
    console.log(result.listing.join('\n'))
    for (const item of result.checks) {
      console.log(
        `${item.ok ? 'ok  ' : 'FAIL'} ${item.name}${item.ok || !item.detail ? '' : ` (${item.detail})`}`,
      )
    }
    if (!result.ok) failed = true
  }
  return failed ? 1 : 0
}

if (argv[1] !== undefined && import.meta.url === pathToFileURL(argv[1]).href) {
  exit(main())
}
