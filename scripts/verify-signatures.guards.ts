// What must never ship, and the checksums of what does (task ARCH-17).
//
//   guardBundle      out/, the electron-vite output that goes into app.asar: no test seam (TEST-02).
//   guardConfigFiles configuration files: no placeholder value such as an `.invalid` host (ARCH-15).
//   guardPackage     one unpacked app: the same two scans on what really sits in app.asar, the update
//                    feed (publish github CamposCodes/keyrec) and the whisper signing record.
//   guardDist        the electron-builder output: update metadata of the right version.
//   verifyChecksums  SHA256SUMS against the files next to it, both ways.
import { createHash } from 'node:crypto'
import {
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  writeFileSync,
} from 'node:fs'
import { basename, extname, join, relative } from 'node:path'
import {
  type Check,
  OFFICIAL_OWNER,
  OFFICIAL_REPO,
  PRODUCT_NAME,
  check,
  sample,
  slash,
  walk,
} from './verify-signatures.shared.ts'

export interface Finding {
  file: string
  rule: string
  excerpt: string
}

interface Rule {
  readonly rule: string
  readonly pattern: RegExp
}

/**
 * What may never be in a production bundle. A copy of the list in tests/unit/testing/build.test.ts
 * (TEST-02): that test builds the app both ways, this one looks at the build that is about to ship
 * and at the archive that did ship. verify-signatures.guards.test.ts holds the same samples.
 */
export const SEAM_RULES: readonly Rule[] = [
  { rule: 'the seam marker', pattern: /__KEYREC_TEST_SEAM__/ },
  { rule: 'the bridge on globalThis', pattern: /__keyrecTest/ },
  { rule: 'the variable that turns the seams on', pattern: /KEYREC_TEST_CONFIG/ },
  { rule: 'a file of src/main/testing', pattern: /src[\\/]main[\\/]testing[\\/]/ },
  {
    rule: 'the stub contract',
    pattern: /\bSTUB_(?:MODE|CALLS_FILE)\s*:|["'`]STUB_(?:MODE|CALLS_FILE)["'`]/,
  },
  { rule: 'the fake media device switch', pattern: /use-fake-device-for-media-stream/ },
  { rule: 'the fake permission prompt switch', pattern: /use-fake-ui-for-media-stream/ },
]

/**
 * A host such as `owner.invalid` (RFC 2606 reserves the TLD, and ARCH-15 used it for values that a
 * human still had to fill in), or the TODO marker that goes with it. Only for configuration and
 * metadata files: in code, `entry.invalid` is an ordinary property access.
 */
export const PLACEHOLDER_RULES: readonly Rule[] = [
  {
    rule: 'a placeholder host ending in .invalid',
    pattern: /\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.invalid\b/i,
  },
  { rule: 'a TODO(human) marker', pattern: /TODO\(human\)/ },
]

const BUNDLE_EXTENSIONS = new Set(['.js', '.cjs', '.mjs', '.html', '.css', '.json'])

function excerptAround(text: string, index: number): string {
  return text
    .slice(Math.max(0, index - 30), index + 60)
    .replace(/\s+/gu, ' ')
    .trim()
}

export function scanText(file: string, text: string, rules: readonly Rule[]): Finding[] {
  return rules.flatMap(({ rule, pattern }) => {
    const match = pattern.exec(text)
    return match === null ? [] : [{ file, rule, excerpt: excerptAround(text, match.index) }]
  })
}

function describeFindings(findings: readonly Finding[]): string {
  return sample(findings.map((finding) => `${finding.file}: ${finding.rule}: ${finding.excerpt}`))
}

/** `out/`, the electron-vite output that goes into app.asar. */
export function guardBundle(dir: string): Check[] {
  if (!existsSync(join(dir, 'main', 'index.js'))) {
    return [check(`${slash(dir)} is a production build (main/index.js exists)`, false)]
  }
  const findings: Finding[] = []
  let scanned = 0
  for (const file of walk(dir)) {
    if (!BUNDLE_EXTENSIONS.has(extname(file))) continue
    scanned += 1
    findings.push(...scanText(slash(relative(dir, file)), readFileSync(file, 'utf8'), SEAM_RULES))
  }
  return [
    check(
      `${slash(dir)} holds no test seam, bridge, marker or stub contract (${String(scanned)} files)`,
      findings.length === 0,
      describeFindings(findings),
    ),
  ]
}

/** Placeholders in the configuration files that the build reads. */
export function guardConfigFiles(files: readonly string[]): Check[] {
  return files.map((file) => {
    if (!existsSync(file)) return check(`${slash(file)} exists`, false)
    const findings = scanText(slash(file), readFileSync(file, 'utf8'), PLACEHOLDER_RULES)
    return check(
      `${slash(file)} has no placeholder`,
      findings.length === 0,
      describeFindings(findings),
    )
  })
}

// ---------------------------------------------------------------------------------------------
// app.asar: two sizes, a pickled JSON header and the file data (see scripts/verify-package.ts)
// ---------------------------------------------------------------------------------------------

interface AsarNode {
  files?: Record<string, AsarNode>
  size?: number
  offset?: string
  unpacked?: boolean
  link?: string
}

export interface Asar {
  file: string
  /** Where the file data starts. */
  base: number
  /** Every packed regular file by slash path, with the offset and size of its data. */
  entries: Map<string, { offset: number; size: number }>
}

export function openAsar(file: string): Asar {
  const fd = openSync(file, 'r')
  try {
    const sizes = Buffer.alloc(8)
    readSync(fd, sizes, 0, 8, 0)
    const pickleSize = sizes.readUInt32LE(4)
    const pickle = Buffer.alloc(pickleSize)
    readSync(fd, pickle, 0, pickleSize, 8)
    const jsonLength = pickle.readUInt32LE(4)
    const header = JSON.parse(pickle.toString('utf8', 8, 8 + jsonLength)) as AsarNode
    const entries = new Map<string, { offset: number; size: number }>()
    const visit = (node: AsarNode, prefix: string): void => {
      for (const [name, child] of Object.entries(node.files ?? {})) {
        const path = prefix === '' ? name : `${prefix}/${name}`
        if (child.files !== undefined) visit(child, path)
        else if (
          child.unpacked !== true &&
          child.link === undefined &&
          child.offset !== undefined
        ) {
          entries.set(path, { offset: Number(child.offset), size: child.size ?? 0 })
        }
      }
    }
    visit(header, '')
    return { file, base: 8 + pickleSize, entries }
  } finally {
    closeSync(fd)
  }
}

export function readAsarFile(asar: Asar, path: string): Buffer | undefined {
  const entry = asar.entries.get(path)
  if (entry === undefined) return undefined
  const fd = openSync(asar.file, 'r')
  try {
    const buffer = Buffer.alloc(entry.size)
    let done = 0
    while (done < entry.size) {
      const read = readSync(fd, buffer, done, entry.size - done, asar.base + entry.offset + done)
      if (read === 0) throw new Error(`${asar.file}: the archive ends inside ${path}`)
      done += read
    }
    return buffer
  } finally {
    closeSync(fd)
  }
}

// ---------------------------------------------------------------------------------------------
// Unpacked apps
// ---------------------------------------------------------------------------------------------

export interface PackageTarget {
  platform: 'win32' | 'darwin' | 'linux'
  arch: 'x64' | 'arm64'
}

/** The unpacked folder names that electron-builder uses. x64 carries no CPU suffix. */
const PACKAGE_DIRS: Readonly<Record<string, PackageTarget>> = {
  'win-unpacked': { platform: 'win32', arch: 'x64' },
  'win-arm64-unpacked': { platform: 'win32', arch: 'arm64' },
  'linux-unpacked': { platform: 'linux', arch: 'x64' },
  'linux-arm64-unpacked': { platform: 'linux', arch: 'arm64' },
  mac: { platform: 'darwin', arch: 'x64' },
  'mac-arm64': { platform: 'darwin', arch: 'arm64' },
}

export function detectPackage(dirName: string): PackageTarget | undefined {
  return Object.hasOwn(PACKAGE_DIRS, dirName) ? PACKAGE_DIRS[dirName] : undefined
}

/** The resources folder of an unpacked app (process.resourcesPath of the packaged app). */
export function resourcesOf(dir: string, target: PackageTarget): string {
  return target.platform === 'darwin'
    ? join(dir, `${PRODUCT_NAME}.app`, 'Contents', 'Resources')
    : join(dir, 'resources')
}

/** `provider`, `owner` and `repo` of the app-update.yml that electron-builder writes. */
export function readUpdateFeed(text: string): { provider?: string; owner?: string; repo?: string } {
  const value = (key: string): string | undefined =>
    new RegExp(`^${key}:\\s*(\\S+)\\s*$`, 'm').exec(text)?.[1]?.replace(/^["']|["']$/g, '')
  const provider = value('provider')
  const owner = value('owner')
  const repo = value('repo')
  return {
    ...(provider === undefined ? {} : { provider }),
    ...(owner === undefined ? {} : { owner }),
    ...(repo === undefined ? {} : { repo }),
  }
}

export interface PackageGuardOptions {
  /** The whisper build signed whisper-cli, so its MANIFEST.json must say so (Windows and macOS). */
  whisperSigned: boolean
  owner?: string
  repo?: string
}

/** One unpacked app: the asar, the update feed, the data files and the whisper signing record. */
export function guardPackage(dir: string, options: PackageGuardOptions): Check[] {
  const label = slash(dir)
  const target = detectPackage(basename(dir))
  if (target === undefined) {
    return [check(`${label} is an unpacked electron-builder folder`, false, 'unknown folder name')]
  }
  const resources = resourcesOf(dir, target)
  const checks: Check[] = []

  const asarFile = join(resources, 'app.asar')
  if (!existsSync(asarFile)) {
    checks.push(check(`${label} has resources/app.asar`, false))
  } else {
    const asar = openAsar(asarFile)
    const manifest = readAsarFile(asar, 'package.json')
    checks.push(
      check(
        `${label}: the package.json inside app.asar has no placeholder`,
        manifest !== undefined &&
          scanText('package.json', manifest.toString('utf8'), PLACEHOLDER_RULES).length === 0,
        manifest === undefined ? 'package.json is not in the archive' : undefined,
      ),
    )
    const findings: Finding[] = []
    let scanned = 0
    for (const path of asar.entries.keys()) {
      if (!path.startsWith('out/') || !BUNDLE_EXTENSIONS.has(extname(path))) continue
      scanned += 1
      const text = (readAsarFile(asar, path) ?? Buffer.alloc(0)).toString('utf8')
      findings.push(...scanText(path, text, SEAM_RULES))
    }
    checks.push(
      check(
        `${label}: app.asar holds no test seam, bridge, marker or stub contract (${String(scanned)} files)`,
        scanned > 0 && findings.length === 0,
        scanned === 0 ? 'no out/ files in the archive' : describeFindings(findings),
      ),
    )
  }

  const feedFile = join(resources, 'app-update.yml')
  if (!existsSync(feedFile)) {
    checks.push(check(`${label}: resources/app-update.yml exists (the update feed)`, false))
  } else {
    const text = readFileSync(feedFile, 'utf8')
    const feed = readUpdateFeed(text)
    const owner = options.owner ?? OFFICIAL_OWNER
    const repo = options.repo ?? OFFICIAL_REPO
    checks.push(
      check(
        `${label}: the update feed is the github provider of ${owner}/${repo}`,
        feed.provider === 'github' && feed.owner === owner && feed.repo === repo,
        `provider=${feed.provider ?? '-'} owner=${feed.owner ?? '-'} repo=${feed.repo ?? '-'}`,
      ),
    )
    const findings = scanText('app-update.yml', text, PLACEHOLDER_RULES)
    checks.push(
      check(
        `${label}: app-update.yml has no placeholder`,
        findings.length === 0,
        describeFindings(findings),
      ),
    )
  }

  // The version pins, manifests and checksums that ship next to the binaries.
  const metadata = ['whisper', 'ffmpeg', 'models'].flatMap((folder) =>
    walk(join(resources, folder)).filter((file) => file.endsWith('.json')),
  )
  const placeholders = metadata.flatMap((file) =>
    scanText(slash(relative(resources, file)), readFileSync(file, 'utf8'), PLACEHOLDER_RULES),
  )
  checks.push(
    check(
      `${label}: the JSON files in resources/whisper, ffmpeg and models have no placeholder (${String(metadata.length)} files)`,
      placeholders.length === 0,
      describeFindings(placeholders),
    ),
  )

  if (options.whisperSigned && target.platform !== 'linux') {
    const key = `${target.platform}-${target.arch}`
    const file = join(resources, 'whisper', key, 'MANIFEST.json')
    let method: string | undefined
    let signed = false
    if (existsSync(file)) {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
        signing?: { signed?: unknown; method?: unknown }
      }
      signed = parsed.signing?.signed === true
      method = typeof parsed.signing?.method === 'string' ? parsed.signing.method : undefined
    }
    checks.push(
      check(
        `${label}: whisper-cli was signed by the whisper build (MANIFEST.json of ${key})`,
        signed && method !== undefined,
        existsSync(file)
          ? `signed=${String(signed)} method=${method ?? '-'}`
          : 'MANIFEST.json is missing',
      ),
    )
  }
  return checks
}

export interface DistGuardOptions {
  /** File names that electron-builder must have written, for example latest.yml. */
  updateInfo: readonly string[]
  /** The version that every one of them must announce (package.json). */
  version?: string
}

/** The electron-builder output folder: update metadata of the right version, without placeholders. */
export function guardDist(dir: string, options: DistGuardOptions): Check[] {
  return options.updateInfo.map((name) => {
    const file = join(dir, name)
    const label = `${slash(dir)}/${name}`
    if (!existsSync(file)) return check(`${label} exists (update metadata)`, false)
    const text = readFileSync(file, 'utf8')
    const version = /^version:\s*(\S+)\s*$/m.exec(text)?.[1]
    const problems = [
      ...scanText(name, text, PLACEHOLDER_RULES).map((finding) => finding.rule),
      ...(options.version !== undefined && version !== options.version
        ? [`version is ${version ?? 'missing'}, not ${options.version}`]
        : []),
    ]
    return check(
      `${label} is the update metadata of ${options.version ?? 'this build'}`,
      problems.length === 0,
      problems.join('; '),
    )
  })
}

// ---------------------------------------------------------------------------------------------
// SHA256SUMS
// ---------------------------------------------------------------------------------------------

/** What SHA256SUMS covers: every file of the release except the checksums and the signatures. */
export function isChecksummed(name: string): boolean {
  return !name.startsWith('SHA256SUMS') && !name.endsWith('.asc')
}

function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

function checksummedFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && isChecksummed(entry.name))
    .map((entry) => entry.name)
    .sort()
}

/** Writes SHA256SUMS in the format of sha256sum, so that `sha256sum --check` reads it. */
export function writeChecksums(dir: string, name = 'SHA256SUMS'): number {
  const files = checksummedFiles(dir)
  writeFileSync(
    join(dir, name),
    files.map((file) => `${sha256(join(dir, file))}  ${file}\n`).join(''),
  )
  return files.length
}

export function parseChecksums(text: string): { entries: Map<string, string>; problems: string[] } {
  const entries = new Map<string, string>()
  const problems: string[] = []
  for (const [index, raw] of text.split('\n').entries()) {
    const line = raw.replace(/\r$/, '')
    if (line.trim() === '') continue
    const match = /^([0-9a-f]{64}) [ *](\S.*)$/.exec(line)
    const digest = match?.[1]
    const name = match?.[2]
    if (digest === undefined || name === undefined) {
      problems.push(`line ${String(index + 1)} is not "<sha256>  <name>"`)
    } else if (/[\\/]/.test(name)) {
      problems.push(`${name} has a path: SHA256SUMS lists plain file names`)
    } else if (entries.has(name)) {
      problems.push(`${name} is listed twice`)
    } else {
      entries.set(name, digest)
    }
  }
  return { entries, problems }
}

export function verifyChecksums(dir: string, name = 'SHA256SUMS'): Check[] {
  const file = join(dir, name)
  if (!existsSync(file)) return [check(`${slash(file)} exists`, false)]
  const { entries, problems } = parseChecksums(readFileSync(file, 'utf8'))
  const files = checksummedFiles(dir)
  const missing = [...entries.keys()].filter((entry) => !files.includes(entry))
  const unlisted = files.filter((entry) => !entries.has(entry))
  const wrong = [...entries]
    .filter(([entry, digest]) => files.includes(entry) && sha256(join(dir, entry)) !== digest)
    .map(([entry]) => entry)
  return [
    check(
      `${name} is well formed (${String(entries.size)} files)`,
      problems.length === 0 && entries.size > 0,
      problems.join('; '),
    ),
    check(`${name} lists no file that is missing`, missing.length === 0, sample(missing)),
    check(`${name} lists every file of the release`, unlisted.length === 0, sample(unlisted)),
    check(`every checksum in ${name} matches its file`, wrong.length === 0, sample(wrong)),
  ]
}
