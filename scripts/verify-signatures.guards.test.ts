import { createPackageWithOptions } from '@electron/asar'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  PLACEHOLDER_RULES,
  SEAM_RULES,
  detectPackage,
  guardBundle,
  guardConfigFiles,
  guardDist,
  guardPackage,
  isChecksummed,
  openAsar,
  parseChecksums,
  readAsarFile,
  readUpdateFeed,
  resourcesOf,
  scanText,
  verifyChecksums,
  writeChecksums,
} from './verify-signatures.guards.ts'
import type { Check } from './verify-signatures.shared.ts'

// ARCH-17: what must never ship (the seam marker of TEST-02, placeholder values of ARCH-15), what the
// shipped package must have (the update feed, the whisper signing record) and SHA256SUMS. The asar
// reader is tested against archives that @electron/asar, the library electron-builder uses, writes.

const temp: string[] = []
afterEach(() => {
  for (const dir of temp.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'keyrec-guards-'))
  temp.push(dir)
  return dir
}

function put(file: string, content: string | Buffer = 'x'): string {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
  return file
}

function failed(checks: readonly Check[]): string[] {
  return checks.filter((item) => !item.ok).map((item) => item.name)
}

const ASAR_FILES: Readonly<Record<string, string>> = {
  'package.json': '{"name":"keyrec","version":"0.1.0","main":"./out/main/index.js"}',
  'out/main/index.js': 'console.log("main")',
  'out/preload/index.js': 'console.log("preload")',
  'out/renderer/index.html': '<!doctype html><title>KEYREC</title>',
}

async function makeAsar(dest: string, files: Readonly<Record<string, string>>): Promise<void> {
  const source = tempDir()
  for (const [name, content] of Object.entries(files)) put(join(source, name), content)
  mkdirSync(dirname(dest), { recursive: true })
  await createPackageWithOptions(source, dest, { unpack: '*.node' })
}

const FEED =
  'owner: CamposCodes\nrepo: keyrec\nprovider: github\nupdaterCacheDirName: keyrec-updater\n'

interface AppOptions {
  asar?: Readonly<Record<string, string>>
  feed?: string | null
  whisperManifest?: unknown
  extraResources?: Readonly<Record<string, string>>
}

/** An unpacked app as electron-builder leaves it: win-unpacked, mac-arm64, linux-unpacked, ... */
async function makeApp(folder: string, options: AppOptions = {}): Promise<string> {
  const root = join(tempDir(), folder)
  const target = detectPackage(folder)
  if (target === undefined) {
    mkdirSync(root, { recursive: true })
    return root
  }
  const resources = resourcesOf(root, target)
  await makeAsar(join(resources, 'app.asar'), options.asar ?? ASAR_FILES)
  if (options.feed !== null) put(join(resources, 'app-update.yml'), options.feed ?? FEED)
  put(join(resources, 'whisper', 'VERSION.json'), '{"whisperCpp":{"tag":"v1.9.6"}}')
  put(join(resources, 'ffmpeg', 'VERSION.json'), '{"pin":{"ffmpegVersion":"9.1"}}')
  put(join(resources, 'models', 'models.json'), '{"models":[]}')
  const key = `${target.platform}-${target.arch}`
  put(
    join(resources, 'whisper', key, 'MANIFEST.json'),
    JSON.stringify(
      options.whisperManifest ?? { signing: { signed: true, method: 'developer-id' }, files: [] },
    ),
  )
  for (const [name, content] of Object.entries(options.extraResources ?? {})) {
    put(join(resources, name), content)
  }
  return root
}

describe('the seam rules (a copy of the ones in tests/unit/testing/build.test.ts)', () => {
  const flagged = (text: string): string[] =>
    scanText('bundle.js', text, SEAM_RULES).map((f) => f.rule)

  it.each([
    ['the seam marker', "const tag = '__KEYREC_TEST_SEAM__'"],
    ['the bridge on globalThis', "Object.defineProperty(globalThis, '__keyrecTest', {})"],
    ['the variable that turns the seams on', 'process.env.KEYREC_TEST_CONFIG'],
    ['a file of src/main/testing', '// src/main/testing/seams/shell.ts'],
    ['a file of src/main/testing', '// src\\main\\testing\\early.ts'],
    ['the stub contract', "env: { STUB_MODE: 'ok' }"],
    ['the stub contract', "const name = 'STUB_CALLS_FILE'"],
    ['the stub contract', 'env = { STUB_CALLS_FILE: file }'],
    ['the fake media device switch', "appendSwitch('use-fake-device-for-media-stream')"],
    ['the fake permission prompt switch', "appendSwitch('use-fake-ui-for-media-stream')"],
  ])('flags %s: %s', (rule, source) => {
    expect(flagged(source)).toContain(rule)
  })

  it('accepts the code that a production bundle does have', () => {
    const innocent = [
      '// src/main/modules/testing.ts',
      'var testing_default = defineModule({ name: "testing", order: -2e3, init() {}, async ready() {} });',
      '// src/main/transcription/binary.ts',
      'function setWhisperBinaryOverride(override) { activeOverride = override }',
      '// src/main/security/permissions.ts',
      'const mode = "test"; const stub = "STUBBORN"; const config = "KEYREC_CONFIG"',
      "// `{ command: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1', STUB_MODE } }`",
    ].join('\n')
    expect(flagged(innocent)).toEqual([])
  })
})

describe('the placeholder rules', () => {
  const flagged = (text: string): string[] =>
    scanText('file', text, PLACEHOLDER_RULES).map((finding) => finding.rule)

  it.each([
    ['https://keyrec.invalid/releases', 'a placeholder host'],
    ['email: owner@keyrec.invalid', 'a placeholder host'],
    ['homepage: example.invalid', 'a placeholder host'],
    ['author: TODO(human) name', 'a TODO(human) marker'],
  ])('flags %s', (text, rule) => {
    expect(flagged(text).join(' ')).toContain(rule)
  })

  it.each([
    ['a real host', 'url: https://github.com/CamposCodes/keyrec'],
    ['the word on its own', '"status": "invalid"'],
    ['a longer name', 'reason: invalid_type'],
    ['a different TLD', 'host: keyrec.example'],
  ])('accepts %s', (_name, text) => {
    expect(flagged(text)).toEqual([])
  })
})

describe('guardBundle (out/, before it goes into app.asar)', () => {
  it('passes a production build', () => {
    const dir = tempDir()
    put(join(dir, 'main', 'index.js'), 'console.log("main")')
    put(join(dir, 'preload', 'index.js'), 'console.log("preload")')
    put(join(dir, 'renderer', 'index.html'), '<html></html>')
    expect(failed(guardBundle(dir))).toEqual([])
  })

  it('fails a build that holds the seam marker, and says in which file', () => {
    const dir = tempDir()
    put(join(dir, 'main', 'index.js'), 'const tag = "__KEYREC_TEST_SEAM__"')
    const [result] = guardBundle(dir)
    expect(result?.ok).toBe(false)
    expect(result?.detail).toContain('main/index.js: the seam marker')
  })

  it('finds the marker in a chunk, in a renderer page and in a JSON file', () => {
    for (const where of [
      ['main', 'chunk-1.js'],
      ['renderer', 'index.html'],
      ['main', 'data.json'],
    ]) {
      const dir = tempDir()
      put(join(dir, 'main', 'index.js'), 'ok')
      put(join(dir, ...where), 'x __keyrecTest x')
      expect(failed(guardBundle(dir)), where.join('/')).toHaveLength(1)
    }
  })

  it('refuses a folder that is not a build, rather than passing an empty scan', () => {
    expect(failed(guardBundle(tempDir()))).toHaveLength(1)
    expect(failed(guardBundle(join(tempDir(), 'missing')))).toHaveLength(1)
  })
})

describe('guardConfigFiles', () => {
  it('passes files without a placeholder, fails one with it, and fails a missing file', () => {
    const dir = tempDir()
    const good = put(
      join(dir, 'package.json'),
      '{"homepage":"https://github.com/CamposCodes/keyrec"}',
    )
    const bad = put(join(dir, 'electron-builder.yml'), 'homepage: https://owner.invalid\n')
    const checks = guardConfigFiles([good, bad, join(dir, 'nothing.yml')])
    expect(checks.map((item) => item.ok)).toEqual([true, false, false])
    expect(checks[1]?.detail).toContain('a placeholder host ending in .invalid')
  })
})

describe('the asar reader', () => {
  it('reads every packed file of an archive that @electron/asar wrote, byte for byte', async () => {
    const dir = tempDir()
    const big = 'a'.repeat(300_000) + '\n' + 'b'.repeat(70_000)
    const files = {
      ...ASAR_FILES,
      'out/main/big.js': big,
      'node_modules/x/lib/index.js': 'module.exports = 1',
    }
    const archive = join(dir, 'app.asar')
    await makeAsar(archive, { ...files, 'node_modules/x/prebuilds/win32-x64.node': 'ELF-ish' })
    const asar = openAsar(archive)
    for (const [name, content] of Object.entries(files)) {
      expect(readAsarFile(asar, name)?.toString('utf8'), name).toBe(content)
    }
    expect(asar.entries.size).toBe(Object.keys(files).length)
  })

  it('leaves out unpacked files, which are not in the archive, and answers undefined for a missing path', async () => {
    const archive = join(tempDir(), 'app.asar')
    await makeAsar(archive, { ...ASAR_FILES, 'node_modules/x/prebuilds/win32-x64.node': 'native' })
    const asar = openAsar(archive)
    expect([...asar.entries.keys()].some((path) => path.endsWith('.node'))).toBe(false)
    expect(readAsarFile(asar, 'out/nothing.js')).toBeUndefined()
  })

  it('reads an empty file', async () => {
    const archive = join(tempDir(), 'app.asar')
    await makeAsar(archive, { ...ASAR_FILES, 'out/main/empty.js': '' })
    expect(readAsarFile(openAsar(archive), 'out/main/empty.js')?.length).toBe(0)
  })
})

describe('readUpdateFeed', () => {
  it('reads the app-update.yml that electron-builder wrote for the publish flags of release.yml', () => {
    // Verbatim from a real `electron-builder --win nsis --publish never -c.publish.provider=github
    // -c.publish.owner=CamposCodes -c.publish.repo=keyrec` run (26.18.1).
    expect(readUpdateFeed(FEED)).toEqual({
      provider: 'github',
      owner: 'CamposCodes',
      repo: 'keyrec',
    })
  })

  it('reads quoted values, and answers nothing for a file without a feed', () => {
    expect(readUpdateFeed('provider: "github"\nowner: \'a\'\nrepo: b\n')).toEqual({
      provider: 'github',
      owner: 'a',
      repo: 'b',
    })
    expect(readUpdateFeed('provider: generic\nurl: https://x\n')).toEqual({ provider: 'generic' })
    expect(readUpdateFeed('')).toEqual({})
  })
})

describe('guardPackage', () => {
  it('passes an unpacked app of each platform', async () => {
    for (const folder of [
      'win-unpacked',
      'win-arm64-unpacked',
      'mac',
      'mac-arm64',
      'linux-unpacked',
      'linux-arm64-unpacked',
    ]) {
      const dir = await makeApp(folder)
      expect(failed(guardPackage(dir, { whisperSigned: true })), folder).toEqual([])
    }
  })

  it('knows where the resources of each layout are', () => {
    expect(resourcesOf('d/win-unpacked', { platform: 'win32', arch: 'x64' })).toBe(
      join('d', 'win-unpacked', 'resources'),
    )
    expect(resourcesOf('d/mac-arm64', { platform: 'darwin', arch: 'arm64' })).toBe(
      join('d', 'mac-arm64', 'KEYREC.app', 'Contents', 'Resources'),
    )
    expect(detectPackage('mac')).toEqual({ platform: 'darwin', arch: 'x64' })
    expect(detectPackage('win-unpacked')).toEqual({ platform: 'win32', arch: 'x64' })
    expect(detectPackage('toString')).toBeUndefined()
    expect(detectPackage('dist')).toBeUndefined()
  })

  it('fails a folder that is not one of electron-builder', async () => {
    const dir = await makeApp('dist')
    expect(failed(guardPackage(dir, { whisperSigned: false }))).toHaveLength(1)
  })

  it('fails an app that holds the seam marker inside app.asar, which a scan of out/ would not see', async () => {
    const dir = await makeApp('win-unpacked', {
      asar: { ...ASAR_FILES, 'out/main/index.js': 'const m = "__KEYREC_TEST_SEAM__"' },
    })
    const checks = guardPackage(dir, { whisperSigned: false })
    expect(failed(checks)).toHaveLength(1)
    expect(checks.find((item) => !item.ok)?.detail).toContain('out/main/index.js: the seam marker')
  })

  it('fails an app whose package.json carries a placeholder', async () => {
    const dir = await makeApp('linux-unpacked', {
      asar: { ...ASAR_FILES, 'package.json': '{"homepage":"https://keyrec.invalid"}' },
    })
    expect(failed(guardPackage(dir, { whisperSigned: false }))).toEqual([
      expect.stringContaining('package.json inside app.asar has no placeholder'),
    ])
  })

  it('fails an app without app.asar, and one whose archive has no out/ files', async () => {
    const dir = await makeApp('win-unpacked')
    rmSync(join(dir, 'resources', 'app.asar'))
    expect(failed(guardPackage(dir, { whisperSigned: false }))).toEqual([
      expect.stringContaining('has resources/app.asar'),
    ])
    const hollow = await makeApp('win-unpacked', { asar: { 'package.json': '{}' } })
    expect(failed(guardPackage(hollow, { whisperSigned: false })).join(' ')).toContain(
      'app.asar holds no test seam',
    )
  })

  describe('the update feed (publish github CamposCodes/keyrec, given to electron-builder as -c flags)', () => {
    it('fails an app without app-update.yml, which would never find an update', async () => {
      const dir = await makeApp('win-unpacked', { feed: null })
      expect(failed(guardPackage(dir, { whisperSigned: false }))).toEqual([
        expect.stringContaining('app-update.yml exists'),
      ])
    })

    it.each([
      ['another owner', 'owner: someone\nrepo: keyrec\nprovider: github\n'],
      ['another repository', 'owner: CamposCodes\nrepo: other\nprovider: github\n'],
      ['another provider', 'provider: generic\nurl: https://updates.example.org\n'],
      [
        'a feed with a placeholder owner',
        'owner: keyrec.invalid\nrepo: keyrec\nprovider: github\n',
      ],
    ])('fails %s', async (_name, feed) => {
      const dir = await makeApp('win-unpacked', { feed })
      expect(failed(guardPackage(dir, { whisperSigned: false })).length).toBeGreaterThan(0)
    })

    it('takes the owner and the repository to compare with from its options', async () => {
      const dir = await makeApp('win-unpacked', { feed: 'owner: a\nrepo: b\nprovider: github\n' })
      expect(failed(guardPackage(dir, { whisperSigned: false, owner: 'a', repo: 'b' }))).toEqual([])
    })
  })

  describe('the data files that ship next to the binaries', () => {
    it('fails a binaries.json from a local whisper build (its baseUrl is an .invalid host)', async () => {
      const dir = await makeApp('win-unpacked', {
        extraResources: {
          'whisper/binaries.json': '{"release":{"baseUrl":"https://example.invalid/"}}',
        },
      })
      const checks = guardPackage(dir, { whisperSigned: false })
      expect(checks.find((item) => !item.ok)?.detail).toContain(
        'whisper/binaries.json: a placeholder host',
      )
    })
  })

  describe('the whisper signing record (the whisper build signs once, release.yml checks)', () => {
    it('passes a signed record on Windows and macOS', async () => {
      for (const folder of ['win-unpacked', 'mac-arm64']) {
        const dir = await makeApp(folder)
        expect(failed(guardPackage(dir, { whisperSigned: true })), folder).toEqual([])
      }
    })

    it.each([
      ['an unsigned record', { signing: { signed: false, method: null } }],
      ['a record without a method', { signing: { signed: true } }],
      ['a record without signing', { files: [] }],
    ])('fails %s', async (_name, whisperManifest) => {
      const dir = await makeApp('mac-arm64', { whisperManifest })
      expect(failed(guardPackage(dir, { whisperSigned: true }))).toEqual([
        expect.stringContaining('whisper-cli was signed by the whisper build'),
      ])
      expect(failed(guardPackage(dir, { whisperSigned: false }))).toEqual([])
    })

    it('fails a bundle that has no MANIFEST.json for its target', async () => {
      const dir = await makeApp('win-unpacked')
      rmSync(join(dir, 'resources', 'whisper', 'win32-x64'), { recursive: true })
      const [problem] = guardPackage(dir, { whisperSigned: true }).filter((item) => !item.ok)
      expect(problem?.detail).toBe('MANIFEST.json is missing')
    })

    it('does not ask Linux for a signature, which it does not have', async () => {
      const dir = await makeApp('linux-unpacked', {
        whisperManifest: { signing: { signed: false, method: null } },
      })
      expect(failed(guardPackage(dir, { whisperSigned: true }))).toEqual([])
    })
  })
})

describe('guardDist (the electron-builder output folder)', () => {
  const latest = (version: string): string =>
    `version: ${version}\nfiles:\n  - url: KEYREC-${version}-win-x64-setup.exe\n    sha512: abc\n    size: 1\npath: KEYREC-${version}-win-x64-setup.exe\nsha512: abc\nreleaseDate: '2026-11-29T13:04:20.050Z'\n`

  it('passes update metadata of the version that is being released', () => {
    const dir = tempDir()
    put(join(dir, 'latest.yml'), latest('0.1.0'))
    put(join(dir, 'latest-mac.yml'), latest('0.1.0'))
    expect(
      failed(guardDist(dir, { updateInfo: ['latest.yml', 'latest-mac.yml'], version: '0.1.0' })),
    ).toEqual([])
  })

  it('fails metadata of another version, a missing file and a placeholder', () => {
    const dir = tempDir()
    put(join(dir, 'latest.yml'), latest('0.0.9'))
    put(join(dir, 'latest-linux.yml'), `${latest('0.1.0')}url: https://x.invalid/\n`)
    const checks = guardDist(dir, {
      updateInfo: ['latest.yml', 'latest-mac.yml', 'latest-linux.yml'],
      version: '0.1.0',
    })
    expect(checks.map((item) => item.ok)).toEqual([false, false, false])
    expect(checks[0]?.detail).toBe('version is 0.0.9, not 0.1.0')
    expect(checks[1]?.name).toContain('exists')
    expect(checks[2]?.detail).toContain('placeholder')
  })

  it('checks the version only when it is given one', () => {
    const dir = tempDir()
    put(join(dir, 'latest.yml'), latest('9.9.9'))
    expect(failed(guardDist(dir, { updateInfo: ['latest.yml'] }))).toEqual([])
  })
})

describe('SHA256SUMS', () => {
  function release(): string {
    const dir = tempDir()
    put(join(dir, 'KEYREC-0.1.0-win-x64-setup.exe'), 'installer')
    put(join(dir, 'KEYREC-0.1.0-mac-arm64.dmg'), 'disk image')
    put(join(dir, 'latest.yml'), 'version: 0.1.0\n')
    return dir
  }

  it('writes the format of sha256sum, over every file except the checksums and the signatures', () => {
    const dir = release()
    put(join(dir, 'KEYREC-0.1.0-win-x64-setup.exe.asc'), 'signature')
    put(join(dir, 'keyrec-release-key.asc'), 'key')
    expect(writeChecksums(dir)).toBe(3)
    const lines = readFileSync(join(dir, 'SHA256SUMS'), 'utf8').trim().split('\n')
    expect(lines).toHaveLength(3)
    expect(lines.map((line) => line.replace(/^[0-9a-f]{64} {2}/, ''))).toEqual([
      'KEYREC-0.1.0-mac-arm64.dmg',
      'KEYREC-0.1.0-win-x64-setup.exe',
      'latest.yml',
    ])
    // What `sha256sum` prints for that file: the hash, two spaces, the name.
    expect(lines[1]).toBe(
      `${createHash('sha256').update('installer').digest('hex')}  KEYREC-0.1.0-win-x64-setup.exe`,
    )
    expect(isChecksummed('SHA256SUMS')).toBe(false)
    expect(isChecksummed('SHA256SUMS.asc')).toBe(false)
    expect(isChecksummed('a.AppImage.asc')).toBe(false)
    expect(isChecksummed('a.AppImage')).toBe(true)
  })

  it('passes what it wrote, and keeps passing after files that it does not cover are added', () => {
    const dir = release()
    writeChecksums(dir)
    put(join(dir, 'SHA256SUMS.asc'), 'signature')
    expect(failed(verifyChecksums(dir))).toEqual([])
  })

  it('fails a file that changed after the sums were written', () => {
    const dir = release()
    writeChecksums(dir)
    writeFileSync(join(dir, 'KEYREC-0.1.0-mac-arm64.dmg'), 'tampered')
    const checks = verifyChecksums(dir)
    expect(failed(checks)).toEqual(['every checksum in SHA256SUMS matches its file'])
    expect(checks.at(-1)?.detail).toContain('KEYREC-0.1.0-mac-arm64.dmg')
  })

  it('fails a file that is not listed, and a listed file that is gone', () => {
    const dir = release()
    writeChecksums(dir)
    put(join(dir, 'extra.zip'), 'late')
    rmSync(join(dir, 'latest.yml'))
    expect(failed(verifyChecksums(dir))).toEqual([
      'SHA256SUMS lists no file that is missing',
      'SHA256SUMS lists every file of the release',
    ])
  })

  it('fails a missing, an empty and a malformed file', () => {
    const dir = release()
    expect(failed(verifyChecksums(dir))).toHaveLength(1)
    writeFileSync(join(dir, 'SHA256SUMS'), '')
    expect(failed(verifyChecksums(dir))[0]).toContain('is well formed')
    writeFileSync(join(dir, 'SHA256SUMS'), 'not a checksum line\n')
    expect(failed(verifyChecksums(dir))[0]).toContain('is well formed')
  })

  it('parses the formats of sha256sum and shasum, and refuses paths and repeats', () => {
    const digest = 'a'.repeat(64)
    expect(parseChecksums(`${digest}  one.exe\n${digest} *two.dmg\n\n`)).toEqual({
      entries: new Map([
        ['one.exe', digest],
        ['two.dmg', digest],
      ]),
      problems: [],
    })
    const bad = parseChecksums(`${digest}  dir/one.exe\n${digest}  a\n${digest}  a\nzzz\n`)
    expect(bad.problems).toEqual([
      'dir/one.exe has a path: SHA256SUMS lists plain file names',
      'a is listed twice',
      'line 4 is not "<sha256>  <name>"',
    ])
  })
})
