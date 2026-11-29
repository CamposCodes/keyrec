// Electron fuses and ASAR integrity for every packaged build (task ARCH-16; docs/plan/01-architecture-
// security.md section 4, checklist item 18). electron-builder runs the default export below as its
// `afterPack` hook (electron-builder.yml), which is after the app and its integrity digest are in the
// package and before anything is signed, so a signature always covers the flipped bytes.
//
// What it does, per package, and in this order:
//   1. Picks the fuse profile (below) and refuses a profile that must never reach a release.
//   2. Checks that app.asar exists and that the executable carries the digest of its header. With
//      EnableEmbeddedAsarIntegrityValidation on, Electron ends the process when the digest is missing
//      or wrong, so a build that lost it fails here and not on a user's machine.
//   3. Flips every fuse of the Electron binary (`strictlyRequireAllFuses`: a fuse that this file does
//      not know yet fails the build, so an Electron upgrade cannot add one that stays at its default)
//      and reads the fuse wire back to prove it.
//
// FUSE PROFILES (KEYREC_FUSE_PROFILE)
//   release  The default, and the only profile a user may receive. Fuses of the plan, section 4:
//              RunAsNode                              off  ELECTRON_RUN_AS_NODE is ignored
//              EnableCookieEncryption                 on
//              EnableNodeOptionsEnvironmentVariable   off  NODE_OPTIONS, NODE_EXTRA_CA_CERTS ignored
//              EnableNodeCliInspectArguments          off  --inspect*, SIGUSR1 inspector ignored
//              EnableEmbeddedAsarIntegrityValidation  on   macOS and Windows (Linux: no effect)
//              OnlyLoadAppFromAsar                    on   no app/ folder, no default_app.asar
//              LoadBrowserProcessSpecificV8Snapshot   off  needs a snapshot file that is not built
//              GrantFileProtocolExtraPrivileges       off  the app uses app://, never file://
//              WasmTrapHandlers                       on   Electron's default. A fuse that came after
//                                                          the plan; it is about WebAssembly speed.
//   e2e      The release profile with ONE difference: EnableNodeCliInspectArguments is on.
//
// WHY THERE IS AN e2e PROFILE
//   Playwright starts Electron with `--inspect=0` and waits for the "Debugger listening on ws://..."
//   line (playwright-core, server/electron). With EnableNodeCliInspectArguments off the flag is
//   ignored, the line never comes and `electron.launch` times out (seen with Playwright 1.65.1 on the
//   release build: "Timeout 30000ms exceeded"). So the packaged E2E pipeline (ARCH-19) needs a build
//   that keeps that one fuse on. Every other fuse stays locked, in particular the ASAR integrity
//   pair, so the tampered-asar test runs against a build that enforces it.
//
//   Building it (the variable is read by this hook only; Playwright itself needs nothing else).
//   `npm run dist` builds the production bundle first, which is what packaged specs need, because
//   they run without the test seams. A separate output folder keeps the e2e build away from the
//   artifacts that a plain `npm run dist` writes to dist/:
//     bash        KEYREC_FUSE_PROFILE=e2e npm run dist -- --dir -c.directories.output=dist-e2e
//     PowerShell  $env:KEYREC_FUSE_PROFILE = 'e2e'; npm run dist -- --dir -c.directories.output=dist-e2e
//   Launch dist-e2e/win-unpacked/KEYREC.exe (or the .app, or linux-unpacked/keyrec) with
//   `electron.launch({ executablePath, args: ['--user-data-dir=<temp>'] })`, which is the `packaged`
//   project of playwright.config.ts (KEYREC_E2E_EXECUTABLE).
//
//   Three things keep the variant out of a release:
//     - It is opt-in. No variable, or `release`, is the locked profile. Anything else is an error.
//     - The hook throws for `e2e` on a tag (GITHUB_REF_TYPE=tag, GITHUB_REF=refs/tags/...) and when
//       forceCodeSigning is on, which is how ARCH-17 builds a release (-c.forceCodeSigning=true). A
//       signed e2e build for the updater smoke test (PKG-08) is still possible with a test
//       certificate, because secrets alone do not trigger the refusal.
//     - `--check` (below) reads the fuses of the finished build. Release pipelines run it with
//       `--profile release` on every artifact, which fails if the inspector fuse is on.
//
// ELECTRON_RUN_AS_NODE AND TEST MODE
//   RunAsNode is off in both profiles, so a packaged KEYREC ignores ELECTRON_RUN_AS_NODE: started with
//   the variable set it runs as the application (checked on Windows), not as Node. child_process.fork()
//   from main fails too, because it relies on the variable; use utilityProcess.fork (ARCH-13). The
//   TEST-04 stubs (tests/fixtures/bin/*.mjs) run as `process.execPath` + ELECTRON_RUN_AS_NODE=1 and
//   still work in test mode, because this hook only edits the executable inside electron-builder's
//   output folder. node_modules/electron/dist/electron(.exe), which the unit tests, `npm run e2e` and
//   `npm run dev` use, keeps Electron's defaults (RunAsNode on). tests/unit/afterPack-fuses.test.ts
//   reads that binary's fuses and runs a stub through it. What cannot work is a PACKAGED build that
//   uses the TEST-02 `binaries` seam; none should, because packaged specs use the production bundle,
//   in which the seams are not compiled.
//
// ASAR INTEGRITY
//   electron-builder embeds the SHA-256 of the app.asar header by itself (asar on, no
//   disableAsarIntegrity): the PE resource INTEGRITY/ELECTRONASAR in KEYREC.exe on Windows, and
//   ElectronAsarIntegrity in Info.plist on macOS. The header lists a hash for every file, so that one
//   digest covers the contents. Electron documents ASAR integrity for macOS and Windows only: the
//   fuse is set on Linux too so that the three platforms look the same, but nothing checks the archive
//   there, and the Linux package is protected by its installer only.
//   Files in app.asar.unpacked (the better-sqlite3 prebuild) are outside the archive and outside the
//   check; asarUnpack stays that short. The digest and the fuse only help together with
//   OnlyLoadAppFromAsar, which stops Electron from running an unchecked app/ folder instead.
//
//   What a tampered package does (Electron 45.5.0, measured on Windows; macOS runs the same Electron
//   code and has not been run here):
//     - The header digest does not match (a changed header, or another archive in its place): the
//       process dies at launch, "FATAL ... Integrity check failed for asar archive entry '<header>'",
//       exit code 0x80000003 within about a second, with no window and no code of the app run.
//     - A file inside the archive changed and the header did not: the app starts and ends with
//       "ASAR Integrity Violation: got a hash mismatch" (exit code 1) when that file is read.
//     - app.asar is gone and an unpacked app/ folder is in its place: exit code 1 at once, and the
//       planted code does not run.
//   With the two fuses off, the same replacement archive and the same app/ folder do run. For a
//   tampered-asar test use `tamperAsarHeader(<resources/app.asar>)` below, or replace the archive:
//   both fail the same way and fast. Start the app with a time limit, and on a copy of the build.
//
// CHECKING A FINISHED BUILD (the CI step of the plan: "fuses read matches section 4")
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON build/afterPack-fuses.ts \
//        --check dist/win-unpacked/KEYREC.exe [--profile release|e2e]
//   Prints every fuse with its state, then the ASAR integrity line, and exits 1 on a difference. The
//   path is the .exe, the .app folder or the Linux binary. Run it on the final output, after
//   signing. A local Windows build that has a signing certificate can restore an executable that
//   electron-builder cached (it does not in CI, or without a certificate), and only this check sees
//   such a stale file. The upstream tool lists the same states without the comparison:
//   `npx @electron/fuses read --app <path>`.
//
// LOADING. app-builder-lib loads a hook file with a plain require/import, with no TypeScript tooling,
// so Node strips the types (Node 24 and later). That means erasable syntax only: no enum, namespace
// or constructor parameter property, and relative imports with their `.ts` extension. The unit test
// loads this file through electron-builder's own resolver, so a violation fails `npm test`.
//
// NOT DONE HERE. macOS arm64: an unsigned build has no valid signature once the fuses are flipped.
// electron-builder signs right after this hook when it has an identity (and signs ad hoc with
// `-c.mac.identity=-`, which ARCH-15's notes already ask of a local build); this hook does not reset
// the ad-hoc signature itself, because `codesign --deep` could also re-sign the whisper binaries
// that the whisper build signed (mac.signIgnore).
import { createHash } from 'node:crypto'
import { closeSync, existsSync, openSync, readFileSync, readSync, writeSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { argv, exit } from 'node:process'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import {
  FuseState,
  FuseV1Options,
  FuseVersion,
  flipFuses,
  getCurrentFuseWire,
} from '@electron/fuses'

export type FuseProfileName = 'release' | 'e2e'

/** The environment variable that selects the profile. Unset or empty means `release`. */
export const FUSE_PROFILE_ENV = 'KEYREC_FUSE_PROFILE'

/** One boolean for every fuse of @electron/fuses: a fuse it adds later is a type error here. */
type FuseSettings = Readonly<Record<FuseV1Options, boolean>>

const RELEASE_FUSES: FuseSettings = {
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableCookieEncryption]: true,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
  [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: false,
  [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
  [FuseV1Options.WasmTrapHandlers]: true,
}

export const FUSE_PROFILES: Readonly<Record<FuseProfileName, FuseSettings>> = {
  release: RELEASE_FUSES,
  e2e: { ...RELEASE_FUSES, [FuseV1Options.EnableNodeCliInspectArguments]: true },
}

type Env = Readonly<Record<string, string | undefined>>

/** The part of electron-builder's AfterPackContext that this hook reads. */
export interface FusePackContext {
  readonly appOutDir: string
  /** `win32`, `darwin`, `mas` or `linux`. */
  readonly electronPlatformName: string
  readonly packager: {
    readonly appInfo: { readonly productFilename: string }
    /** Only the Linux packager has it: the name of the binary (linux.executableName). */
    readonly executableName?: string
    readonly config: {
      readonly forceCodeSigning?: boolean | null
      readonly electronFuses?: unknown
    }
  }
}

/** Whether `value` names a profile. */
export function isProfileName(value: string): value is FuseProfileName {
  return value === 'release' || value === 'e2e'
}

/** Reads the profile from the environment. An unknown name is an error, never `release`. */
export function profileFromEnv(env: Env): FuseProfileName {
  const value = env[FUSE_PROFILE_ENV]?.trim() ?? ''
  if (value === '') return 'release'
  if (isProfileName(value)) return value
  throw new Error(`${FUSE_PROFILE_ENV}="${value}" is not a fuse profile. Use "release" or "e2e".`)
}

/** Throws when `profile` must not be built here: the e2e profile in a release context. */
export function assertProfileAllowed(
  profile: FuseProfileName,
  env: Env,
  config: { readonly forceCodeSigning?: boolean | null },
): void {
  if (profile === 'release') return
  const reasons: string[] = []
  if (env.GITHUB_REF_TYPE === 'tag' || (env.GITHUB_REF ?? '').startsWith('refs/tags/')) {
    reasons.push('this is a build for a tag, and a tag is a release')
  }
  if (config.forceCodeSigning === true) {
    reasons.push('forceCodeSigning is on, which is how a release is built')
  }
  if (reasons.length > 0) {
    throw new Error(
      `${FUSE_PROFILE_ENV}=${profile} is refused: ${reasons.join(' and ')}. ` +
        'The e2e profile leaves the Node inspector on (EnableNodeCliInspectArguments) and is for ' +
        'the packaged E2E pipeline only.',
    )
  }
}

/** What @electron/fuses is pointed at for this package: the .exe, the .app folder or the binary. */
export function executablePath(context: FusePackContext): string {
  const { appOutDir, electronPlatformName, packager } = context
  const name = packager.appInfo.productFilename
  switch (electronPlatformName) {
    case 'win32':
      return join(appOutDir, `${name}.exe`)
    case 'darwin':
    case 'mas':
      return join(appOutDir, `${name}.app`)
    case 'linux': {
      const binary = packager.executableName
      if (binary === undefined || binary === '') {
        throw new Error('the Linux packager has no executableName, so the binary cannot be found')
      }
      return join(appOutDir, binary)
    }
    default:
      throw new Error(`unsupported platform "${electronPlatformName}"`)
  }
}

export type FuseStatus = 'enabled' | 'disabled' | 'removed' | 'inherited' | 'missing' | 'unknown'

export interface FuseRow {
  readonly name: string
  readonly expected: 'enabled' | 'disabled'
  readonly actual: FuseStatus
  readonly ok: boolean
}

export interface FuseCheck {
  readonly profile: FuseProfileName
  readonly rows: readonly FuseRow[]
  /** What else is wrong with the fuse wire: its version, or a fuse that this file does not know. */
  readonly problems: readonly string[]
  readonly ok: boolean
}

function statusOf(state: number | undefined): FuseStatus {
  switch (state) {
    case undefined:
      return 'missing'
    case FuseState.ENABLE:
      return 'enabled'
    case FuseState.DISABLE:
      return 'disabled'
    case FuseState.REMOVED:
      return 'removed'
    case FuseState.INHERIT:
      return 'inherited'
    default:
      return 'unknown'
  }
}

/** The state byte at fuse number `key` in the wire that getCurrentFuseWire returned. */
function stateAt(wire: object, key: string): number | undefined {
  const state: unknown = Reflect.get(wire, key)
  return typeof state === 'number' ? state : undefined
}

/** The name @electron/fuses gives fuse number `index`, for a message. */
function fuseName(index: number): string {
  return FuseV1Options[index] ?? `fuse #${String(index)}`
}

/**
 * Compares the fuse wire of an Electron binary with a profile. A fuse that Electron has removed
 * (state "r") passes: it cannot be flipped any more, so there is nothing left to set.
 */
export async function checkFuses(executable: string, profile: FuseProfileName): Promise<FuseCheck> {
  const wire = await getCurrentFuseWire(executable)
  const expected = FUSE_PROFILES[profile]
  const problems: string[] = []
  // Plain strings, not the enum type: what the binary holds is not limited to the versions we know.
  const version: string = wire.version
  const knownVersion: string = FuseVersion.V1
  if (version !== knownVersion) {
    problems.push(`fuse wire version ${version}; this file knows version ${knownVersion}`)
  }

  const rows = Object.entries(expected).map(([key, want]): FuseRow => {
    const actual = statusOf(stateAt(wire, key))
    const expectedState = want ? 'enabled' : 'disabled'
    return {
      name: fuseName(Number(key)),
      expected: expectedState,
      actual,
      ok: actual === expectedState || actual === 'removed',
    }
  })

  for (const key of Object.keys(wire)) {
    if (/^\d+$/.test(key) && !(key in expected)) {
      problems.push(
        `${fuseName(Number(key))} is in the binary but not in this file (a newer Electron: ` +
          'update @electron/fuses and the profiles)',
      )
    }
  }
  return { profile, rows, problems, ok: problems.length === 0 && rows.every((row) => row.ok) }
}

/** Flips every fuse to the state of `profile`, then reads the wire back. Throws on any difference. */
export async function applyFuses(executable: string, profile: FuseProfileName): Promise<FuseCheck> {
  await flipFuses(executable, {
    version: FuseVersion.V1,
    strictlyRequireAllFuses: true,
    ...FUSE_PROFILES[profile],
  })
  const result = await checkFuses(executable, profile)
  if (!result.ok) {
    throw new Error(
      `the fuses of ${basename(executable)} do not match the "${profile}" profile after flipping them:\n` +
        formatFuseCheck(result),
    )
  }
  return result
}

export function formatFuseCheck(result: FuseCheck): string {
  const lines = result.rows.map((row) => {
    const detail = row.ok ? row.actual : `${row.actual}, expected ${row.expected}`
    return `  ${row.ok ? 'ok  ' : 'FAIL'} ${row.name.padEnd(38)} ${detail}`
  })
  return [...lines, ...result.problems.map((problem) => `  FAIL ${problem}`)].join('\n')
}

// ---------------------------------------------------------------------------------------------
// ASAR integrity

export type BuildPlatform = 'win32' | 'darwin' | 'linux'

export interface PackageLayout {
  readonly platform: BuildPlatform
  /** The path for @electron/fuses: the .exe, the .app folder or the Linux binary. */
  readonly executable: string
  readonly asar: string
  /** macOS only. */
  readonly infoPlist?: string
}

/** Where the parts of a package are, from the path of its executable (see `executablePath`). */
export function layoutOf(executable: string): PackageLayout {
  const trimmed = executable.replace(/[\\/]+$/, '')
  const bundle = /^(.*?\.app)(?:[\\/]Contents[\\/]MacOS[\\/].*)?$/.exec(trimmed)?.[1]
  if (bundle !== undefined) {
    return {
      platform: 'darwin',
      executable: bundle,
      asar: join(bundle, 'Contents', 'Resources', 'app.asar'),
      infoPlist: join(bundle, 'Contents', 'Info.plist'),
    }
  }
  const asar = join(dirname(trimmed), 'resources', 'app.asar')
  return { platform: /\.exe$/i.test(trimmed) ? 'win32' : 'linux', executable: trimmed, asar }
}

/**
 * The text of the asar header: after two size fields, a pickled JSON string. electron-builder hashes
 * it (SHA-256 over the string) and Electron checks the same hash when it opens the archive.
 */
export function readAsarHeaderString(file: string): string {
  const fd = openSync(file, 'r')
  try {
    const sizes = Buffer.alloc(8)
    readSync(fd, sizes, 0, 8, 0)
    const pickleSize = sizes.readUInt32LE(4)
    const pickle = Buffer.alloc(pickleSize)
    readSync(fd, pickle, 0, pickleSize, 8)
    const length = pickle.readUInt32LE(4)
    return pickle.toString('utf8', 8, 8 + length)
  } finally {
    closeSync(fd)
  }
}

export function asarHeaderHash(file: string): string {
  return createHash('sha256').update(readAsarHeaderString(file)).digest('hex')
}

/**
 * For the tampered-asar test of the packaged pipeline (ARCH-19): changes one hex digit of a file
 * hash inside the header of `file`, in place. The header stays valid JSON and its SHA-256 changes,
 * so Electron ends the process at launch ("Integrity check failed for asar archive entry
 * '<header>'") when the integrity fuse is on, and runs the app when it is off.
 */
export function tamperAsarHeader(file: string): { offset: number; before: string; after: string } {
  const header = readAsarHeaderString(file)
  const marker = '"hash":"'
  const found = header.indexOf(marker)
  if (found < 0) throw new Error(`${file} has no file hash in its header to change`)
  // The header text starts after the two size fields and the length of the pickled string.
  const offset = 16 + Buffer.byteLength(header.slice(0, found + marker.length))
  const fd = openSync(file, 'r+')
  try {
    const digit = Buffer.alloc(1)
    readSync(fd, digit, 0, 1, offset)
    const before = digit.toString('latin1')
    const after = before === '0' ? '1' : '0'
    writeSync(fd, Buffer.from(after, 'latin1'), 0, 1, offset)
    return { offset, before, after }
  } finally {
    closeSync(fd)
  }
}

/** Whether `file` holds the bytes `needle`. It reads in blocks: an Electron executable is 200 MB. */
async function fileContains(file: string, needle: Buffer): Promise<boolean> {
  const handle = await open(file, 'r')
  try {
    const { size } = await handle.stat()
    const block = 8 * 1024 * 1024
    // Each read runs past its block by a needle's length less one byte, so a match across two
    // blocks is not missed.
    const buffer = Buffer.allocUnsafe(block + needle.length - 1)
    for (let position = 0; position < size; position += block) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position)
      if (buffer.subarray(0, bytesRead).includes(needle)) return true
    }
    return false
  } finally {
    await handle.close()
  }
}

/** The algorithm and hash that electron-builder wrote for Resources/app.asar in Info.plist. */
export function macIntegrityFromPlist(
  xml: string,
): { algorithm: string; hash: string } | undefined {
  const entry =
    /<key>ElectronAsarIntegrity<\/key>\s*<dict>[\s\S]*?<key>Resources\/app\.asar<\/key>\s*<dict>([\s\S]*?)<\/dict>/.exec(
      xml,
    )?.[1]
  if (entry === undefined) return undefined
  const algorithm = /<key>algorithm<\/key>\s*<string>([^<]*)<\/string>/.exec(entry)?.[1]
  const hash = /<key>hash<\/key>\s*<string>([^<]*)<\/string>/.exec(entry)?.[1]
  return algorithm === undefined || hash === undefined ? undefined : { algorithm, hash }
}

export interface IntegrityCheck {
  readonly ok: boolean
  readonly detail: string
}

/**
 * Checks that app.asar exists and that the package carries the digest of its header: the INTEGRITY
 * resource in the .exe on Windows, ElectronAsarIntegrity in Info.plist on macOS. Linux has none.
 */
export async function checkAsarIntegrity(layout: PackageLayout): Promise<IntegrityCheck> {
  if (!existsSync(layout.asar)) {
    return {
      ok: false,
      detail:
        `${layout.asar} does not exist. OnlyLoadAppFromAsar is on, so the app could not start. ` +
        'Packaging must keep asar on.',
    }
  }
  if (layout.platform === 'linux') {
    return {
      ok: true,
      detail:
        'Linux: Electron supports ASAR integrity on macOS and Windows only, nothing to compare',
    }
  }
  const hash = asarHeaderHash(layout.asar)
  const short = `${hash.slice(0, 12)}...`
  if (layout.platform === 'win32') {
    // The bytes that electron-builder puts into the resource (app-builder-lib, electronWin.js).
    const entry = JSON.stringify({ file: 'resources\\app.asar', alg: 'SHA256', value: hash })
    if (await fileContains(layout.executable, Buffer.from(entry))) {
      return { ok: true, detail: `resources\\app.asar header ${short} is embedded in the .exe` }
    }
    return {
      ok: false,
      detail:
        `the .exe carries no digest of the current resources\\app.asar (header ${short}): it is ` +
        'missing, or the archive changed after packaging. Do not set disableAsarIntegrity.',
    }
  }
  const embedded =
    layout.infoPlist !== undefined && existsSync(layout.infoPlist)
      ? macIntegrityFromPlist(readFileSync(layout.infoPlist, 'utf8'))
      : undefined
  if (embedded?.algorithm === 'SHA256' && embedded.hash === hash) {
    return { ok: true, detail: `Resources/app.asar header ${short} is in Info.plist` }
  }
  return {
    ok: false,
    detail:
      `Info.plist has no ElectronAsarIntegrity entry for the current Resources/app.asar (header ` +
      `${short}): it is missing, or the archive changed after packaging. Do not set ` +
      'disableAsarIntegrity.',
  }
}

// ---------------------------------------------------------------------------------------------
// The hook

/** The step itself, with the environment as a parameter so that a test can choose it. */
export async function runFuseStep(context: FusePackContext, env: Env): Promise<void> {
  const { config } = context.packager
  if (config.electronFuses != null) {
    // electron-builder would flip those after this hook and the last write wins.
    throw new Error(
      'electronFuses is set in the electron-builder configuration, and electron-builder applies it ' +
        'after this hook, which could undo it. Remove it: build/afterPack-fuses.ts is the one place ' +
        'that sets fuses.',
    )
  }
  const profile = profileFromEnv(env)
  assertProfileAllowed(profile, env, config)

  const layout = layoutOf(executablePath(context))
  const name = basename(layout.executable)
  if (!existsSync(layout.executable)) {
    throw new Error(`${layout.executable} does not exist, so there are no fuses to flip`)
  }
  console.log(`KEYREC fuses: profile "${profile}" for ${name} (${context.electronPlatformName})`)
  if (profile === 'e2e') {
    console.warn(
      'KEYREC fuses: the e2e profile leaves EnableNodeCliInspectArguments ON. This build is for ' +
        'the packaged E2E pipeline only and must never be released.',
    )
  }

  const integrity = await checkAsarIntegrity(layout)
  if (!integrity.ok) throw new Error(`ASAR integrity: ${integrity.detail}`)
  console.log(`KEYREC fuses: ASAR integrity ok, ${integrity.detail}`)

  await applyFuses(layout.executable, profile)
  console.log(
    `KEYREC fuses: all ${String(Object.keys(FUSE_PROFILES[profile]).length)} flipped and read back`,
  )
}

/** electron-builder `afterPack` hook. */
export default async function afterPack(context: FusePackContext): Promise<void> {
  await runFuseStep(context, process.env)
}

// ---------------------------------------------------------------------------------------------
// The check for a finished build

export interface Output {
  log(message: string): void
  error(message: string): void
}

const USAGE =
  'usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON build/afterPack-fuses.ts ' +
  `--check <KEYREC.exe | KEYREC.app | linux binary> [--profile release|e2e]\n` +
  `  --profile defaults to ${FUSE_PROFILE_ENV}, and then to release.`

/** The command line. Returns the exit code: 0 all good, 1 a difference, 2 wrong usage. */
export async function main(args: readonly string[], env: Env, out: Output): Promise<number> {
  let parsed: ReturnType<typeof parseCli>
  try {
    parsed = parseCli(args)
  } catch (error) {
    out.error(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`)
    return 2
  }
  if (parsed.help === true) {
    out.log(USAGE)
    return 0
  }
  if (parsed.check === undefined) {
    out.error(USAGE)
    return 2
  }

  let profile: FuseProfileName
  try {
    profile = profileFromEnv({ [FUSE_PROFILE_ENV]: parsed.profile ?? env[FUSE_PROFILE_ENV] })
  } catch (error) {
    out.error(error instanceof Error ? error.message : String(error))
    return 2
  }

  const layout = layoutOf(parsed.check)
  if (!existsSync(layout.executable)) {
    out.error(`${layout.executable} does not exist`)
    return 2
  }
  out.log(`${basename(layout.executable)} against the "${profile}" fuse profile`)
  const fuses = await checkFuses(layout.executable, profile)
  out.log(formatFuseCheck(fuses))
  const integrity = await checkAsarIntegrity(layout)
  out.log(`  ${integrity.ok ? 'ok  ' : 'FAIL'} ASAR integrity: ${integrity.detail}`)
  return fuses.ok && integrity.ok ? 0 : 1
}

function parseCli(args: readonly string[]): { check?: string; profile?: string; help?: boolean } {
  const { values } = parseArgs({
    args: [...args],
    options: { check: { type: 'string' }, profile: { type: 'string' }, help: { type: 'boolean' } },
  })
  return values
}

if (argv[1] !== undefined && import.meta.url === pathToFileURL(argv[1]).href) {
  void main(argv.slice(2), process.env, console).then(exit, (error: unknown) => {
    console.error(error)
    exit(1)
  })
}
