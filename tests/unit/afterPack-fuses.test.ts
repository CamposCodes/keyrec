import { createPackageWithOptions, getRawHeader } from '@electron/asar'
import { FuseState, FuseV1Options, getCurrentFuseWire } from '@electron/fuses'
import { computeData } from 'app-builder-lib/out/asar/integrity'
import { getConfig } from 'app-builder-lib/out/util/config/config'
import { savePlistFile } from 'app-builder-lib/out/util/plist'
import { resolveFunction } from 'app-builder-lib/out/util/resolve'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import afterPack, {
  FUSE_PROFILES,
  FUSE_PROFILE_ENV,
  applyFuses,
  asarHeaderHash,
  assertProfileAllowed,
  checkAsarIntegrity,
  checkFuses,
  executablePath,
  layoutOf,
  macIntegrityFromPlist,
  main,
  profileFromEnv,
  readAsarHeaderString,
  runFuseStep,
  tamperAsarHeader,
  type FusePackContext,
  type FuseProfileName,
} from '../../build/afterPack-fuses.ts'

// ARCH-16: build/afterPack-fuses.ts, the electron-builder `afterPack` hook that flips the Electron
// fuses and checks the ASAR integrity digest. Its header comment is the documentation.
//
// The hook is tested on fake Electron binaries: a file with the fuse sentinel and a wire in it, which
// is all that @electron/fuses looks for, next to a real asar and the integrity entry that
// electron-builder writes. A real package is checked after `electron-builder` by the CLI of the same
// file (`--check`, see its header), which a CI job runs on the unpacked build. What a real binary can
// tell without a build is checked here when the Electron binary has been downloaded: the fuse wire of
// node_modules/electron/dist must be fully covered by the profiles, and must still have RunAsNode on,
// because the TEST-04 stubs depend on it.

const root = fileURLToPath(new URL('../../', import.meta.url))

// The sentinel that @electron/fuses scans for, followed by the version byte, the length byte and
// one state byte per fuse ('0' disabled, '1' enabled, 'r' removed). Not exported by the package.
const SENTINEL = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'
const ENABLED = FuseState.ENABLE
const DISABLED = FuseState.DISABLE
const REMOVED = FuseState.REMOVED

/** The wire of an Electron 45 binary as it ships, in the order of FuseV1Options. */
const ELECTRON_DEFAULTS = [
  ENABLED, // RunAsNode
  DISABLED, // EnableCookieEncryption
  ENABLED, // EnableNodeOptionsEnvironmentVariable
  ENABLED, // EnableNodeCliInspectArguments
  DISABLED, // EnableEmbeddedAsarIntegrityValidation
  DISABLED, // OnlyLoadAppFromAsar
  DISABLED, // LoadBrowserProcessSpecificV8Snapshot
  ENABLED, // GrantFileProtocolExtraPrivileges
  ENABLED, // WasmTrapHandlers
]

const scratch: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'keyrec-fuses-'))
  scratch.push(dir)
  return dir
}

function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

/** The bytes of a fuse wire, sentinel included. */
function wireBytes(states: readonly number[]): Buffer {
  return Buffer.concat([
    Buffer.from(SENTINEL),
    Buffer.from([1, states.length]),
    Buffer.from(states),
  ])
}

interface FakeBinaryOptions {
  /** Bytes before the wire. Default 4096. */
  readonly before?: number
  /** Bytes that go in front of the wire, after the filler (the integrity resource of a .exe). */
  readonly prefix?: Buffer
}

/** Writes a file that @electron/fuses takes for an Electron binary. Returns the offset of the wire. */
function fakeBinary(
  file: string,
  states: readonly number[],
  options: FakeBinaryOptions = {},
): number {
  mkdirSync(dirname(file), { recursive: true })
  const filler = Buffer.alloc(options.before ?? 4096, 0x41)
  const prefix = options.prefix ?? Buffer.alloc(0)
  writeFileSync(file, Buffer.concat([filler, prefix, wireBytes(states), Buffer.alloc(4096, 0x42)]))
  return filler.length + prefix.length + SENTINEL.length + 2
}

function wireOf(file: string, offset: number, length = ELECTRON_DEFAULTS.length): number[] {
  return [...readFileSync(file).subarray(offset, offset + length)]
}

/** A real archive, written by the library electron-builder uses. */
async function writeAsar(file: string, files: Record<string, string> = {}): Promise<void> {
  const source = join(dirname(file), '..', 'asar-source')
  for (const [name, text] of Object.entries({ 'package.json': '{"main":"main.js"}', ...files })) {
    mkdirSync(dirname(join(source, name)), { recursive: true })
    writeFileSync(join(source, name), text)
  }
  mkdirSync(dirname(file), { recursive: true })
  await createPackageWithOptions(source, file, {})
}

/** The bytes that electron-builder puts into the INTEGRITY resource of the .exe. */
function winIntegrityEntry(hash: string): Buffer {
  return Buffer.from(JSON.stringify([{ file: 'resources\\app.asar', alg: 'SHA256', value: hash }]))
}

interface FakePackage {
  readonly context: FusePackContext
  readonly executable: string
  readonly asar: string
  /** Where the wire sits in the file that @electron/fuses edits. */
  readonly wireOffset: number
  /** The file that @electron/fuses edits (inside the bundle on macOS). */
  readonly fuseFile: string
}

type Platform = 'win32' | 'darwin' | 'linux'

interface FakePackageOptions {
  /** Left out of the package on purpose. */
  readonly integrity?: 'ok' | 'missing' | 'stale'
  readonly states?: readonly number[]
  readonly config?: FusePackContext['packager']['config']
}

/** An unpacked electron-builder output with the parts that the hook reads. */
async function fakePackage(
  platform: Platform,
  options: FakePackageOptions = {},
): Promise<FakePackage> {
  const appOutDir = tempDir()
  const states = options.states ?? ELECTRON_DEFAULTS
  const integrity = options.integrity ?? 'ok'
  const productFilename = 'KEYREC'
  let asar: string
  let executable: string
  let fuseFile: string
  let wireOffset: number

  if (platform === 'darwin') {
    executable = join(appOutDir, `${productFilename}.app`)
    asar = join(executable, 'Contents', 'Resources', 'app.asar')
    fuseFile = join(
      executable,
      'Contents',
      'Frameworks',
      'Electron Framework.framework',
      'Electron Framework',
    )
    wireOffset = fakeBinary(fuseFile, states)
    await writeAsar(asar)
    const hash = integrity === 'stale' ? '0'.repeat(64) : asarHeaderHash(asar)
    // The same writer and the same shape as createMacApp in app-builder-lib.
    await savePlistFile(join(executable, 'Contents', 'Info.plist'), {
      CFBundleName: productFilename,
      ...(integrity === 'missing'
        ? {}
        : { ElectronAsarIntegrity: { 'Resources/app.asar': { algorithm: 'SHA256', hash } } }),
    })
  } else {
    executable = join(appOutDir, platform === 'win32' ? `${productFilename}.exe` : 'keyrec')
    asar = join(appOutDir, 'resources', 'app.asar')
    await writeAsar(asar)
    const hash = integrity === 'stale' ? '0'.repeat(64) : asarHeaderHash(asar)
    wireOffset = fakeBinary(executable, states, {
      prefix: platform === 'win32' && integrity !== 'missing' ? winIntegrityEntry(hash) : undefined,
    })
    fuseFile = executable
  }

  const context: FusePackContext = {
    appOutDir,
    electronPlatformName: platform,
    packager: {
      appInfo: { productFilename },
      ...(platform === 'linux' ? { executableName: 'keyrec' } : {}),
      config: options.config ?? { forceCodeSigning: false },
    },
  }
  return { context, executable, asar, wireOffset, fuseFile }
}

/** Both profiles by fuse name, for a readable comparison. */
function named(profile: FuseProfileName): Record<string, boolean> {
  return Object.fromEntries(
    Object.entries(FUSE_PROFILES[profile]).map(([index, on]) => [
      FuseV1Options[Number(index)] ?? index,
      on,
    ]),
  )
}

function quiet(): void {
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
}

/** The Electron binary that `npm ci` plus the first `require('electron')` leave in node_modules. */
function devElectron(): string | undefined {
  const dir = join(root, 'node_modules', 'electron')
  const pathFile = join(dir, 'path.txt')
  if (!existsSync(pathFile)) return undefined
  const binary = join(dir, 'dist', readFileSync(pathFile, 'utf8').trim())
  return existsSync(binary) ? binary : undefined
}

describe('the fuse profiles', () => {
  it('lock every fuse of the plan (docs/plan/01 section 4) in the release profile', () => {
    expect(named('release')).toMatchObject({
      RunAsNode: false,
      EnableCookieEncryption: true,
      EnableNodeOptionsEnvironmentVariable: false,
      EnableNodeCliInspectArguments: false,
      EnableEmbeddedAsarIntegrityValidation: true,
      OnlyLoadAppFromAsar: true,
      LoadBrowserProcessSpecificV8Snapshot: false,
      GrantFileProtocolExtraPrivileges: false,
    })
  })

  it('also set WasmTrapHandlers, a fuse that came after the plan, to Electron default', () => {
    expect(named('release').WasmTrapHandlers).toBe(true)
    expect(named('e2e').WasmTrapHandlers).toBe(true)
  })

  it('name every fuse that @electron/fuses knows, in both profiles', () => {
    const known = Object.keys(FuseV1Options)
      .filter((key) => /^\d+$/.test(key))
      .sort()
    for (const profile of ['release', 'e2e'] as const) {
      expect(Object.keys(FUSE_PROFILES[profile]).sort(), profile).toEqual(known)
    }
  })

  it('make the e2e profile the release profile plus the Node inspector, and nothing else', () => {
    const release = named('release')
    const e2e = named('e2e')
    const different = Object.keys(release).filter((name) => release[name] !== e2e[name])
    expect(different).toEqual(['EnableNodeCliInspectArguments'])
    expect(e2e.EnableNodeCliInspectArguments).toBe(true)
    // The ASAR integrity pair stays locked, so the tampered-asar test of the packaged pipeline runs
    // against a build that enforces it.
    expect(e2e).toMatchObject({
      EnableEmbeddedAsarIntegrityValidation: true,
      OnlyLoadAppFromAsar: true,
    })
  })

  it('turn ELECTRON_RUN_AS_NODE off in both, so a packaged build never runs as plain Node', () => {
    expect(named('release').RunAsNode).toBe(false)
    expect(named('e2e').RunAsNode).toBe(false)
  })

  it.skipIf(devElectron() === undefined)(
    'cover every fuse of the pinned Electron binary, which strictlyRequireAllFuses demands',
    async () => {
      const wire = await getCurrentFuseWire(devElectron() ?? '')
      const inBinary = Object.keys(wire)
        .filter((key) => /^\d+$/.test(key))
        .sort()
      expect(Object.keys(FUSE_PROFILES.release).sort()).toEqual(inBinary)

      // The real wire, flipped through the same code path as a real package.
      const states = inBinary.map((key) => Reflect.get(wire, key) as number)
      const file = join(tempDir(), 'electron-45.bin')
      const offset = fakeBinary(file, states)
      await applyFuses(file, 'release')
      expect(wireOf(file, offset, states.length)).toEqual([
        DISABLED,
        ENABLED,
        DISABLED,
        DISABLED,
        ENABLED,
        ENABLED,
        DISABLED,
        DISABLED,
        ENABLED,
      ])
    },
  )
})

describe('profile selection', () => {
  it('uses the release profile unless the environment names another', () => {
    expect(profileFromEnv({})).toBe('release')
    expect(profileFromEnv({ [FUSE_PROFILE_ENV]: '' })).toBe('release')
    expect(profileFromEnv({ [FUSE_PROFILE_ENV]: 'release' })).toBe('release')
    expect(profileFromEnv({ [FUSE_PROFILE_ENV]: 'e2e' })).toBe('e2e')
    expect(profileFromEnv({ [FUSE_PROFILE_ENV]: ' e2e ' })).toBe('e2e')
  })

  it.each(['E2E', 'test', 'dev', '1', 'true', 'debug'])(
    'refuses "%s" instead of falling back to a profile',
    (value) => {
      expect(() => profileFromEnv({ [FUSE_PROFILE_ENV]: value })).toThrow(FUSE_PROFILE_ENV)
    },
  )

  it('lets the release profile through in every context', () => {
    expect(() => {
      assertProfileAllowed('release', { GITHUB_REF_TYPE: 'tag' }, { forceCodeSigning: true })
    }).not.toThrow()
  })

  it('lets the e2e profile through on a branch or a pull request, with or without secrets', () => {
    expect(() => {
      assertProfileAllowed('e2e', {}, {})
    }).not.toThrow()
    expect(() => {
      assertProfileAllowed(
        'e2e',
        { GITHUB_REF_TYPE: 'branch', GITHUB_REF: 'refs/heads/main' },
        { forceCodeSigning: false },
      )
    }).not.toThrow()
    // A signed e2e build is possible for the updater smoke test (PKG-08): secrets alone are not a
    // reason to refuse.
    expect(() => {
      assertProfileAllowed('e2e', { CSC_LINK: 'x', APPLE_ID: 'y' }, { forceCodeSigning: false })
    }).not.toThrow()
  })

  it.each([
    ['GITHUB_REF_TYPE', 'tag'],
    ['GITHUB_REF', 'refs/tags/v1.0.0'],
  ])('refuses the e2e profile when %s says this is a tag (%s)', (name, value) => {
    expect(() => {
      assertProfileAllowed('e2e', { [name]: value }, {})
    }).toThrow(/refused.*tag/)
  })

  it('refuses the e2e profile when forceCodeSigning is on, which is how a release is built', () => {
    expect(() => {
      assertProfileAllowed('e2e', {}, { forceCodeSigning: true })
    }).toThrow(/refused.*forceCodeSigning/)
  })
})

describe('where the parts of a package are', () => {
  const context = (
    electronPlatformName: string,
    packager: Partial<FusePackContext['packager']> = {},
  ): FusePackContext => ({
    appOutDir: join('out', 'dir'),
    electronPlatformName,
    packager: { appInfo: { productFilename: 'KEYREC' }, config: {}, ...packager },
  })

  it('finds the executable of each platform', () => {
    expect(executablePath(context('win32'))).toBe(join('out', 'dir', 'KEYREC.exe'))
    expect(executablePath(context('darwin'))).toBe(join('out', 'dir', 'KEYREC.app'))
    expect(executablePath(context('mas'))).toBe(join('out', 'dir', 'KEYREC.app'))
    expect(executablePath(context('linux', { executableName: 'keyrec' }))).toBe(
      join('out', 'dir', 'keyrec'),
    )
  })

  it('stops for a Linux packager without a binary name, and for a platform it does not know', () => {
    expect(() => executablePath(context('linux'))).toThrow(/executableName/)
    expect(() => executablePath(context('freebsd'))).toThrow(/unsupported platform/)
  })

  it('reads the layout from the executable path', () => {
    const win = layoutOf(join('dist', 'win-unpacked', 'KEYREC.exe'))
    expect(win).toEqual({
      platform: 'win32',
      executable: join('dist', 'win-unpacked', 'KEYREC.exe'),
      asar: join('dist', 'win-unpacked', 'resources', 'app.asar'),
    })

    const bundle = join('dist', 'mac-arm64', 'KEYREC.app')
    const mac = layoutOf(bundle)
    expect(mac.platform).toBe('darwin')
    expect(mac.executable).toBe(bundle)
    expect(mac.asar).toBe(join(bundle, 'Contents', 'Resources', 'app.asar'))
    expect(mac.infoPlist).toBe(join(bundle, 'Contents', 'Info.plist'))
    // The binary inside the bundle, and a path with a trailing separator, give the same bundle.
    expect(layoutOf(`${bundle}/Contents/MacOS/KEYREC`).executable).toBe(bundle)
    expect(layoutOf(`${bundle}/`).executable).toBe(bundle)

    expect(layoutOf(join('dist', 'linux-unpacked', 'keyrec'))).toEqual({
      platform: 'linux',
      executable: join('dist', 'linux-unpacked', 'keyrec'),
      asar: join('dist', 'linux-unpacked', 'resources', 'app.asar'),
    })
  })
})

describe('flipping fuses (on a file that holds a fuse wire)', () => {
  it('sets all of them for the release profile, reads them back, and changes no other byte', async () => {
    const file = join(tempDir(), 'KEYREC.exe')
    const offset = fakeBinary(file, ELECTRON_DEFAULTS)
    const before = readFileSync(file)

    const result = await applyFuses(file, 'release')

    expect(result.ok).toBe(true)
    expect(wireOf(file, offset)).toEqual([
      DISABLED, // RunAsNode
      ENABLED, // EnableCookieEncryption
      DISABLED, // EnableNodeOptionsEnvironmentVariable
      DISABLED, // EnableNodeCliInspectArguments
      ENABLED, // EnableEmbeddedAsarIntegrityValidation
      ENABLED, // OnlyLoadAppFromAsar
      DISABLED, // LoadBrowserProcessSpecificV8Snapshot
      DISABLED, // GrantFileProtocolExtraPrivileges
      ENABLED, // WasmTrapHandlers
    ])
    const after = readFileSync(file)
    expect(after.length).toBe(before.length)
    after.forEach((byte, position) => {
      if (position < offset || position >= offset + ELECTRON_DEFAULTS.length) {
        expect(byte, `byte ${String(position)}`).toBe(before[position])
      }
    })
  })

  it('leaves the Node inspector on for the e2e profile, and only that one differs', async () => {
    const file = join(tempDir(), 'KEYREC.exe')
    const offset = fakeBinary(file, ELECTRON_DEFAULTS)
    await applyFuses(file, 'e2e')
    const e2e = wireOf(file, offset)
    expect(e2e[FuseV1Options.EnableNodeCliInspectArguments]).toBe(ENABLED)

    // The same wire, locked for release.
    const releaseFile = join(tempDir(), 'KEYREC.exe')
    const releaseOffset = fakeBinary(releaseFile, ELECTRON_DEFAULTS)
    await applyFuses(releaseFile, 'release')
    const release = wireOf(releaseFile, releaseOffset)
    expect(release[FuseV1Options.EnableNodeCliInspectArguments]).toBe(DISABLED)
    expect(e2e.filter((state, index) => state !== release[index])).toHaveLength(1)
  })

  it('does nothing new when it runs a second time', async () => {
    const file = join(tempDir(), 'KEYREC.exe')
    const offset = fakeBinary(file, ELECTRON_DEFAULTS)
    await applyFuses(file, 'release')
    const once = wireOf(file, offset)
    await applyFuses(file, 'release')
    expect(wireOf(file, offset)).toEqual(once)
  })

  it('tells a release binary from an e2e one: a check against the wrong profile fails', async () => {
    const file = join(tempDir(), 'KEYREC.exe')
    fakeBinary(file, ELECTRON_DEFAULTS)
    await applyFuses(file, 'e2e')

    const asRelease = await checkFuses(file, 'release')
    expect(asRelease.ok).toBe(false)
    expect(asRelease.rows.filter((row) => !row.ok)).toEqual([
      {
        name: 'EnableNodeCliInspectArguments',
        expected: 'disabled',
        actual: 'enabled',
        ok: false,
      },
    ])
    expect((await checkFuses(file, 'e2e')).ok).toBe(true)
  })

  it('fails the build when Electron has a fuse that this file does not know (strict)', async () => {
    const file = join(tempDir(), 'KEYREC.exe')
    fakeBinary(file, [...ELECTRON_DEFAULTS, ENABLED])
    await expect(applyFuses(file, 'release')).rejects.toThrow(/strictlyRequireAllFuses/)

    const check = await checkFuses(file, 'release')
    expect(check.ok).toBe(false)
    expect(check.problems.join('\n')).toMatch(/fuse #9 is in the binary but not in this file/)
  })

  it('fails when the wire is too short for a fuse of the profile', async () => {
    const file = join(tempDir(), 'KEYREC.exe')
    fakeBinary(file, ELECTRON_DEFAULTS.slice(0, 8))
    await expect(applyFuses(file, 'release')).rejects.toThrow(/not long enough/)
    const check = await checkFuses(file, 'release')
    expect(check.rows.at(-1)).toMatchObject({ name: 'WasmTrapHandlers', actual: 'missing' })
    expect(check.ok).toBe(false)
  })

  it('lets a fuse that Electron has removed through: there is nothing left to flip', async () => {
    const removed = ELECTRON_DEFAULTS.map((state, index) => (index === 7 ? REMOVED : state))

    // Read only (the --check of a finished build): the state is shown, and it is not a failure.
    const readOnly = join(tempDir(), 'KEYREC.exe')
    fakeBinary(readOnly, removed)
    const check = await checkFuses(readOnly, 'release')
    expect(check.rows[7]).toEqual({
      name: 'GrantFileProtocolExtraPrivileges',
      expected: 'disabled',
      actual: 'removed',
      ok: true,
    })

    // Flipping: @electron/fuses says so in a warning, and the build carries on.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const file = join(tempDir(), 'KEYREC.exe')
    fakeBinary(file, removed)
    expect((await applyFuses(file, 'release')).ok).toBe(true)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('marked as removed'))
  })

  it('stops on a file that has no fuse wire', async () => {
    const file = join(tempDir(), 'not-electron.bin')
    writeFileSync(file, Buffer.alloc(1024, 7))
    await expect(applyFuses(file, 'release')).rejects.toThrow(/sentinel/)
  })
})

describe('ASAR integrity', () => {
  it('hashes the header the way electron-builder and Electron do', async () => {
    const dir = tempDir()
    const asar = join(dir, 'resources', 'app.asar')
    await writeAsar(asar, {
      'out/main/index.js': 'console.log(1)',
      'out/renderer/index.html': '<p>',
    })

    // The library's own reader gives the header text, and the hash is SHA-256 over that string.
    const header = getRawHeader(asar).headerString
    expect(readAsarHeaderString(asar)).toBe(header)
    const hash = createHash('sha256').update(header).digest('hex')
    expect(asarHeaderHash(asar)).toBe(hash)

    // And electron-builder's own computation, which is what it writes into the package.
    const integrity = await computeData({
      resourcesPath: join(dir, 'resources'),
      resourcesRelativePath: 'resources',
      resourcesDestinationPath: join(dir, 'resources'),
      extraResourceMatchers: null,
    })
    expect(integrity).toEqual({ [join('resources', 'app.asar')]: { algorithm: 'SHA256', hash } })
  }, 60_000)

  it('changes with the archive: a different file list is a different header hash', async () => {
    const first = join(tempDir(), 'resources', 'app.asar')
    const second = join(tempDir(), 'resources', 'app.asar')
    await writeAsar(first, { 'main.js': 'a' })
    await writeAsar(second, { 'main.js': 'b' })
    expect(asarHeaderHash(first)).not.toBe(asarHeaderHash(second))
  })

  it('tampers with a header the way the packaged pipeline needs: one digit, still valid JSON', async () => {
    const pack = await fakePackage('win32')
    const original = readFileSync(pack.asar)
    const headerBefore = readAsarHeaderString(pack.asar)

    const change = tamperAsarHeader(pack.asar)

    const tampered = readFileSync(pack.asar)
    const differing = [...tampered].flatMap((byte, position) =>
      byte === original[position] ? [] : [position],
    )
    expect(differing).toEqual([change.offset])
    expect(change.before).not.toBe(change.after)
    const headerAfter = readAsarHeaderString(pack.asar)
    expect(() => JSON.parse(headerAfter) as unknown).not.toThrow()
    expect(headerAfter).not.toBe(headerBefore)
    expect(headerAfter).toHaveLength(headerBefore.length)
    // The package still carries the digest of the archive that was packaged.
    const result = await checkAsarIntegrity(layoutOf(pack.executable))
    expect(result.ok).toBe(false)
    expect(result.detail).toMatch(/changed after packaging/)
  })

  describe.each(['win32', 'darwin'] as const)('on %s', (platform) => {
    it('passes when the package carries the digest of the current app.asar', async () => {
      const pack = await fakePackage(platform)
      const result = await checkAsarIntegrity(layoutOf(executablePath(pack.context)))
      expect(result).toMatchObject({ ok: true })
    })

    it('fails when the package carries no digest (asar integrity switched off)', async () => {
      const pack = await fakePackage(platform, { integrity: 'missing' })
      const result = await checkAsarIntegrity(layoutOf(executablePath(pack.context)))
      expect(result.ok).toBe(false)
      expect(result.detail).toMatch(/disableAsarIntegrity/)
    })

    it('fails when app.asar changed after the digest was written (a tampered archive)', async () => {
      const pack = await fakePackage(platform, { integrity: 'stale' })
      const result = await checkAsarIntegrity(layoutOf(executablePath(pack.context)))
      expect(result.ok).toBe(false)
      expect(result.detail).toMatch(/changed after packaging/)
    })

    it('fails when there is no app.asar, which OnlyLoadAppFromAsar cannot start without', async () => {
      const pack = await fakePackage(platform)
      rmSync(pack.asar)
      const result = await checkAsarIntegrity(layoutOf(executablePath(pack.context)))
      expect(result).toMatchObject({ ok: false })
      expect(result.detail).toMatch(/OnlyLoadAppFromAsar/)
    })
  })

  it('finds a Windows digest that straddles two read blocks of a large executable', async () => {
    const dir = tempDir()
    const asar = join(dir, 'resources', 'app.asar')
    await writeAsar(asar)
    const entry = winIntegrityEntry(asarHeaderHash(asar))
    // The reader goes through the file in blocks of 8 MiB: put the entry across the first border.
    const exe = join(dir, 'KEYREC.exe')
    fakeBinary(exe, ELECTRON_DEFAULTS, { before: 8 * 1024 * 1024 - 30, prefix: entry })
    expect(await checkAsarIntegrity(layoutOf(exe))).toMatchObject({ ok: true })
  })

  it('has nothing to compare on Linux, where Electron does not check the archive', async () => {
    const pack = await fakePackage('linux')
    const result = await checkAsarIntegrity(layoutOf(executablePath(pack.context)))
    expect(result.ok).toBe(true)
    expect(result.detail).toMatch(/Linux/)
  })

  it('reads the entry from the Info.plist that electron-builder writes', async () => {
    const plist = join(tempDir(), 'Info.plist')
    await savePlistFile(plist, {
      CFBundleName: 'KEYREC',
      ElectronAsarIntegrity: { 'Resources/app.asar': { algorithm: 'SHA256', hash: 'abc123' } },
      NSMicrophoneUsageDescription: 'because',
    })
    expect(macIntegrityFromPlist(readFileSync(plist, 'utf8'))).toEqual({
      algorithm: 'SHA256',
      hash: 'abc123',
    })

    await savePlistFile(plist, { CFBundleName: 'KEYREC' })
    expect(macIntegrityFromPlist(readFileSync(plist, 'utf8'))).toBeUndefined()
    // An entry for another archive is no digest for app.asar.
    await savePlistFile(plist, {
      ElectronAsarIntegrity: { 'Resources/other.asar': { algorithm: 'SHA256', hash: 'abc123' } },
    })
    expect(macIntegrityFromPlist(readFileSync(plist, 'utf8'))).toBeUndefined()
  })
})

describe('the afterPack hook', () => {
  it.each(['win32', 'darwin', 'linux'] as const)(
    'locks the fuses of a %s package for a release',
    async (platform) => {
      quiet()
      const pack = await fakePackage(platform)
      await runFuseStep(pack.context, {})
      expect(wireOf(pack.fuseFile, pack.wireOffset)).toEqual(
        Object.values(FUSE_PROFILES.release).map((on) => (on ? ENABLED : DISABLED)),
      )
    },
  )

  it('builds the e2e variant when KEYREC_FUSE_PROFILE says so, and says it must not be released', async () => {
    quiet()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const pack = await fakePackage('win32')
    await runFuseStep(pack.context, { [FUSE_PROFILE_ENV]: 'e2e' })
    expect(
      wireOf(pack.fuseFile, pack.wireOffset)[FuseV1Options.EnableNodeCliInspectArguments],
    ).toBe(ENABLED)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('never be released'))
  })

  it('reads the profile from the process environment when electron-builder calls the default export', async () => {
    quiet()
    vi.stubEnv(FUSE_PROFILE_ENV, 'e2e')
    // A CI run for a tag has these set, and the refusal would then be right.
    vi.stubEnv('GITHUB_REF_TYPE', '')
    vi.stubEnv('GITHUB_REF', '')
    const pack = await fakePackage('win32')
    await afterPack(pack.context)
    expect(
      wireOf(pack.fuseFile, pack.wireOffset)[FuseV1Options.EnableNodeCliInspectArguments],
    ).toBe(ENABLED)

    vi.stubEnv(FUSE_PROFILE_ENV, '')
    const release = await fakePackage('win32')
    await afterPack(release.context)
    expect(
      wireOf(release.fuseFile, release.wireOffset)[FuseV1Options.EnableNodeCliInspectArguments],
    ).toBe(DISABLED)
  })

  it('refuses the e2e profile in a release context before it touches a byte', async () => {
    quiet()
    const pack = await fakePackage('win32')
    const before = sha256(pack.executable)
    await expect(
      runFuseStep(pack.context, { [FUSE_PROFILE_ENV]: 'e2e', GITHUB_REF_TYPE: 'tag' }),
    ).rejects.toThrow(/refused/)
    await expect(
      runFuseStep(
        {
          ...pack.context,
          packager: { ...pack.context.packager, config: { forceCodeSigning: true } },
        },
        { [FUSE_PROFILE_ENV]: 'e2e' },
      ),
    ).rejects.toThrow(/refused/)
    expect(sha256(pack.executable)).toBe(before)
  })

  it('refuses an unknown profile name before it touches a byte', async () => {
    quiet()
    const pack = await fakePackage('linux')
    const before = sha256(pack.executable)
    await expect(runFuseStep(pack.context, { [FUSE_PROFILE_ENV]: 'staging' })).rejects.toThrow(
      /not a fuse profile/,
    )
    expect(sha256(pack.executable)).toBe(before)
  })

  it.each(['win32', 'darwin'] as const)(
    'fails the %s build, and flips nothing, when the ASAR digest is missing',
    async (platform) => {
      quiet()
      const pack = await fakePackage(platform, { integrity: 'missing' })
      const before = sha256(pack.fuseFile)
      await expect(runFuseStep(pack.context, {})).rejects.toThrow(/ASAR integrity/)
      expect(sha256(pack.fuseFile)).toBe(before)
    },
  )

  it('fails when electronFuses is also set in the electron-builder configuration', async () => {
    quiet()
    const pack = await fakePackage('win32', { config: { electronFuses: { runAsNode: true } } })
    const before = sha256(pack.executable)
    await expect(runFuseStep(pack.context, {})).rejects.toThrow(/electronFuses/)
    expect(sha256(pack.executable)).toBe(before)
  })

  it('fails when the executable is not where electron-builder said', async () => {
    quiet()
    const pack = await fakePackage('win32')
    rmSync(pack.executable)
    await expect(runFuseStep(pack.context, {})).rejects.toThrow(/does not exist/)
  })

  it('fails when the wire has a fuse it does not know, and so does a build of a newer Electron', async () => {
    quiet()
    const pack = await fakePackage('win32', { states: [...ELECTRON_DEFAULTS, ENABLED] })
    await expect(runFuseStep(pack.context, {})).rejects.toThrow(/strictlyRequireAllFuses/)
  })
})

describe('the check of a finished build (--check)', () => {
  function capture(): { out: { log(m: string): void; error(m: string): void }; text(): string } {
    const lines: string[] = []
    return {
      out: {
        log: (message) => lines.push(message),
        error: (message) => lines.push(message),
      },
      text: () => lines.join('\n'),
    }
  }

  it('passes a release build, lists every fuse and the ASAR line, and exits 0', async () => {
    quiet()
    const pack = await fakePackage('win32')
    await runFuseStep(pack.context, {})
    const output = capture()
    const code = await main(['--check', pack.executable], {}, output.out)
    expect(code).toBe(0)
    expect(output.text()).toContain('against the "release" fuse profile')
    for (const name of Object.keys(named('release'))) expect(output.text()).toContain(name)
    expect(output.text()).toMatch(/ok\s+ASAR integrity/)
  })

  it('fails a build whose inspector fuse is on when a release is expected, and exits 1', async () => {
    quiet()
    const pack = await fakePackage('win32')
    await runFuseStep(pack.context, { [FUSE_PROFILE_ENV]: 'e2e' })

    const asRelease = capture()
    expect(
      await main(['--check', pack.executable, '--profile', 'release'], {}, asRelease.out),
    ).toBe(1)
    expect(asRelease.text()).toMatch(
      /FAIL EnableNodeCliInspectArguments\s+enabled, expected disabled/,
    )

    // The same build is right for the profile it was made for, by flag and by environment.
    expect(await main(['--check', pack.executable, '--profile', 'e2e'], {}, capture().out)).toBe(0)
    expect(
      await main(['--check', pack.executable], { [FUSE_PROFILE_ENV]: 'e2e' }, capture().out),
    ).toBe(0)
  })

  it('fails a package whose app.asar changed after packaging, and exits 1', async () => {
    quiet()
    const pack = await fakePackage('win32')
    await runFuseStep(pack.context, {})
    // Another archive in place of the one that was packaged.
    await writeAsar(pack.asar, { 'main.js': 'tampered' })
    const output = capture()
    expect(await main(['--check', pack.executable], {}, output.out)).toBe(1)
    expect(output.text()).toMatch(/FAIL ASAR integrity.*changed after packaging/)
  })

  it('fails an untouched Electron build, which still has the default fuses', async () => {
    const pack = await fakePackage('linux')
    const output = capture()
    expect(await main(['--check', pack.executable], {}, output.out)).toBe(1)
    expect(output.text()).toMatch(/FAIL RunAsNode\s+enabled, expected disabled/)
  })

  it('exits 2 for wrong usage, and 0 for --help', async () => {
    const output = capture()
    expect(await main([], {}, output.out)).toBe(2)
    expect(await main(['--help'], {}, output.out)).toBe(0)
    expect(await main(['--check'], {}, output.out)).toBe(2)
    expect(await main(['--bogus'], {}, output.out)).toBe(2)
    expect(await main(['--check', join(tempDir(), 'missing.exe')], {}, output.out)).toBe(2)
    expect(await main(['--check', 'x', '--profile', 'staging'], {}, output.out)).toBe(2)
    expect(output.text()).toContain('--check')
  })
})

describe('electron-builder.yml and the loader of electron-builder', () => {
  let config: Awaited<ReturnType<typeof getConfig>>

  beforeAll(async () => {
    config = await getConfig(root, null, null)
  }, 120_000)

  it('points afterPack at the hook, which exists', () => {
    expect(config.afterPack).toBe('./build/afterPack-fuses.ts')
    expect(existsSync(join(root, 'build', 'afterPack-fuses.ts'))).toBe(true)
  })

  it('sets no fuses itself: electronFuses would run after the hook and overwrite it', () => {
    expect(config.electronFuses).toBeUndefined()
  })

  it('keeps asar on and its integrity digest on, which the integrity fuse needs', () => {
    expect(config.asar).toBeTruthy()
    expect(config.disableAsarIntegrity).not.toBe(true)
    expect(config.disableSanityCheckAsar).not.toBe(true)
  })

  it('loads the hook the way electron-builder does: a TypeScript file with its types stripped', async () => {
    // app-builder-lib resolves a "./" path from the working directory and requires it, with no
    // TypeScript tooling. Node strips the types, so a construct that is not erasable (an enum, a
    // parameter property) or an import without the .ts extension fails here and not in a release.
    vi.spyOn(process, 'cwd').mockReturnValue(root)
    const hook = await resolveFunction<(context: unknown) => Promise<void>>(
      'app',
      config.afterPack as string,
      'afterPack',
      root,
    )
    expect(typeof hook).toBe('function')

    // It is the real hook: it refuses a configuration that also sets electronFuses.
    await expect(
      hook({
        appOutDir: tempDir(),
        electronPlatformName: 'win32',
        packager: {
          appInfo: { productFilename: 'KEYREC' },
          config: { electronFuses: { runAsNode: true } },
        },
      }),
    ).rejects.toThrow(/electronFuses/)
  }, 60_000)
})

describe('test mode: ELECTRON_RUN_AS_NODE and the TEST-04 stubs', () => {
  // The stubs run as `process.execPath` + ELECTRON_RUN_AS_NODE=1 (the TEST-02 `binaries` seam).
  // process.execPath is the Electron of node_modules in test mode, and the hook only edits the one in
  // electron-builder's output folder, so the dev binary keeps Electron's defaults. A packaged build
  // has RunAsNode off (tested above) and so cannot run them; packaged specs use no seams.
  const electron = devElectron()

  it.skipIf(electron === undefined)(
    'the Electron binary of node_modules keeps RunAsNode and the inspector on',
    async () => {
      const wire = await getCurrentFuseWire(electron ?? '')
      expect(Reflect.get(wire, String(FuseV1Options.RunAsNode))).toBe(ENABLED)
      expect(Reflect.get(wire, String(FuseV1Options.EnableNodeCliInspectArguments))).toBe(ENABLED)
    },
  )

  it.skipIf(electron === undefined)(
    'a stub still runs under that Electron with ELECTRON_RUN_AS_NODE=1',
    () => {
      const stub = join(root, 'tests', 'fixtures', 'bin', 'whisper-cli-stub.mjs')
      const run = spawnSync(electron ?? '', [stub, '--help'], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', STUB_MODE: 'ok' },
        encoding: 'utf8',
        timeout: 60_000,
        windowsHide: true,
      })
      expect(run.status).toBe(0)
      // The real whisper-cli prints its help on stderr, and so does the stub.
      expect(`${run.stdout}${run.stderr}`).toContain('usage: whisper-cli')
    },
    90_000,
  )
})
