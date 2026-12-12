import { createPackageWithOptions, getRawHeader } from '@electron/asar'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  detectTarget,
  findPackages,
  listAsar,
  readAsarHeader,
  verifyPackage,
  type PackageTarget,
} from './verify-package.ts'

// Fixture packages hold an asar written by writeAsar below, which is fast. One test also writes a
// real archive with @electron/asar, the library electron-builder uses, and checks that the header
// reader agrees with the library's own reader.

const temp: string[] = []
afterEach(() => {
  for (const dir of temp.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function put(file: string, content = 'x'): void {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
}

const INFO_PLIST = (keys: string[]): string =>
  `<?xml version="1.0"?><plist><dict>${keys
    .map((key) => `<key>${key}</key><string>why this app needs it</string>`)
    .join('')}</dict></plist>`

interface Fixture {
  dir: string
  resources: string
  target: PackageTarget
}

interface HeaderNode {
  files?: Record<string, HeaderNode>
  size?: number
  offset?: string
  unpacked?: boolean
}

/** Writes an asar the way @electron/asar lays it out: sizes, a pickled JSON header, file data. */
function writeAsar(file: string, names: string[]): void {
  const header: HeaderNode = { files: {} }
  const data: Buffer[] = []
  let offset = 0
  for (const name of names) {
    const parts = name.split('/')
    let node = header
    for (const dir of parts.slice(0, -1)) {
      node.files ??= {}
      node = node.files[dir] ??= { files: {} }
    }
    const content = Buffer.from(name)
    const unpacked = name.endsWith('.node')
    node.files ??= {}
    node.files[parts[parts.length - 1] ?? name] = unpacked
      ? { size: content.length, unpacked: true }
      : { size: content.length, offset: String(offset) }
    if (!unpacked) {
      data.push(content)
      offset += content.length
    }
  }
  const json = Buffer.from(JSON.stringify(header))
  const padding = (4 - (json.length % 4)) % 4
  const pickle = Buffer.alloc(8 + json.length + padding)
  pickle.writeUInt32LE(4 + json.length + padding, 0)
  pickle.writeUInt32LE(json.length, 4)
  json.copy(pickle, 8)
  const sizes = Buffer.alloc(8)
  sizes.writeUInt32LE(4, 0)
  sizes.writeUInt32LE(pickle.length, 4)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, Buffer.concat([sizes, pickle, ...data]))
}

/** A package folder as electron-builder leaves it, which each test then damages. */
function makePackage(target: PackageTarget, asarFiles: string[] = []): Fixture {
  const work = mkdtempSync(join(tmpdir(), 'keyrec-verify-'))
  temp.push(work)
  const key = `${target.platform}-${target.arch}`
  const exe = target.platform === 'win32' ? '.exe' : ''
  const dirName = { win32: 'win', linux: 'linux', darwin: 'mac' }[target.platform]
  const suffix = target.arch === 'x64' ? '' : '-arm64'
  const dir = join(
    work,
    target.platform === 'darwin' ? `${dirName}${suffix}` : `${dirName}${suffix}-unpacked`,
  )
  const appRoot = target.platform === 'darwin' ? join(dir, 'KEYREC.app', 'Contents') : dir
  const resources =
    target.platform === 'darwin' ? join(appRoot, 'Resources') : join(appRoot, 'resources')

  writeAsar(join(resources, 'app.asar'), [
    'package.json',
    'out/main/index.js',
    'out/preload/index.js',
    'out/renderer/index.html',
    'node_modules/better-sqlite3/lib/index.js',
    `node_modules/better-sqlite3/prebuilds/${key}.node`,
    ...asarFiles,
  ])
  put(
    join(
      resources,
      'app.asar.unpacked',
      'node_modules',
      'better-sqlite3',
      'prebuilds',
      `${key}.node`,
    ),
  )

  put(join(resources, 'bin', key, `ffmpeg${exe}`))
  put(join(resources, 'whisper', key, `whisper-cli${exe}`))
  put(join(resources, 'models', 'models.json'), '{}')
  for (const name of ['NOTICE.txt', 'COPYING.LGPLv3']) {
    put(join(resources, 'licenses', 'ffmpeg', name), 'the licence text')
  }

  if (target.platform === 'win32') put(join(appRoot, 'KEYREC.exe'))
  if (target.platform === 'linux') put(join(appRoot, 'keyrec'))
  if (target.platform === 'darwin') {
    put(join(appRoot, 'MacOS', 'KEYREC'))
    put(
      join(appRoot, 'Info.plist'),
      INFO_PLIST([
        'NSMicrophoneUsageDescription',
        'NSScreenCaptureUsageDescription',
        'NSAudioCaptureUsageDescription',
      ]),
    )
    for (const lproj of ['en.lproj', 'pt_BR.lproj']) {
      put(join(resources, lproj, 'x'))
      put(join(resources, lproj, 'InfoPlist.strings'), '"NSMicrophoneUsageDescription" = "x";')
      put(join(appRoot, 'Frameworks', 'Electron Framework.framework', 'Resources', lproj, 'x'))
    }
  } else {
    put(join(appRoot, 'locales', 'en-US.pak'))
    put(join(appRoot, 'locales', 'pt-BR.pak'))
  }
  return { dir, resources, target }
}

function failures(fixture: Fixture, allowMissing: string[] = []): string[] {
  return verifyPackage({ dir: fixture.dir, allowMissing })
    .checks.filter((item) => !item.ok)
    .map((item) => item.name)
}

describe('detectTarget', () => {
  it('reads the platform and CPU from the folder electron-builder names', () => {
    expect(detectTarget('win-unpacked')).toEqual({ platform: 'win32', arch: 'x64' })
    expect(detectTarget('win-arm64-unpacked')).toEqual({ platform: 'win32', arch: 'arm64' })
    expect(detectTarget('linux-unpacked')).toEqual({ platform: 'linux', arch: 'x64' })
    expect(detectTarget('linux-arm64-unpacked')).toEqual({ platform: 'linux', arch: 'arm64' })
    expect(detectTarget('mac')).toEqual({ platform: 'darwin', arch: 'x64' })
    expect(detectTarget('mac-arm64')).toEqual({ platform: 'darwin', arch: 'arm64' })
    expect(detectTarget('mac-universal')).toBeUndefined()
    expect(detectTarget('builder-debug.yml')).toBeUndefined()
  })

  it('finds the unpacked folders of dist/', () => {
    const fixture = makePackage({ platform: 'win32', arch: 'x64' })
    expect(findPackages(join(fixture.dir, '..'))).toEqual([fixture.dir])
    expect(findPackages(join(fixture.dir, 'does-not-exist'))).toEqual([])
  })
})

describe('asar header', () => {
  const names = [
    'node_modules/better-sqlite3/lib/index.js',
    'node_modules/better-sqlite3/prebuilds/linux-x64.node',
    'out/main/index.js',
    'package.json',
  ]

  it('reads a header that @electron/asar wrote and agrees with its reader', async () => {
    const work = mkdtempSync(join(tmpdir(), 'keyrec-asar-'))
    temp.push(work)
    for (const name of names) put(join(work, 'source', name))
    const file = join(work, 'app.asar')
    await createPackageWithOptions(join(work, 'source'), file, { unpack: '*.node' })

    const files = listAsar(readAsarHeader(file))
    expect([...files.keys()].sort()).toEqual(names)
    expect(files.get('node_modules/better-sqlite3/prebuilds/linux-x64.node')).toEqual({
      unpacked: true,
    })
    expect(files.get('out/main/index.js')).toEqual({ unpacked: false })
    expect(readAsarHeader(file)).toEqual(getRawHeader(file).header)
  }, 60_000)

  it('reads the header that the fixtures use', () => {
    const fixture = makePackage({ platform: 'linux', arch: 'x64' })
    const files = listAsar(readAsarHeader(join(fixture.resources, 'app.asar')))
    expect(files.get('node_modules/better-sqlite3/prebuilds/linux-x64.node')).toEqual({
      unpacked: true,
    })
    expect(files.get('package.json')).toEqual({ unpacked: false })
  })
})

describe('verifyPackage', () => {
  it.each([
    { platform: 'win32', arch: 'x64' },
    { platform: 'win32', arch: 'arm64' },
    { platform: 'linux', arch: 'x64' },
    { platform: 'linux', arch: 'arm64' },
    { platform: 'darwin', arch: 'x64' },
    { platform: 'darwin', arch: 'arm64' },
  ] as const)('accepts a complete $platform $arch package', (target) => {
    const fixture = makePackage(target)
    const result = verifyPackage({ dir: fixture.dir })
    expect(result.checks.filter((item) => !item.ok)).toEqual([])
    expect(result.ok).toBe(true)
    expect(result.listing.join('\n')).toContain(`${target.platform}-${target.arch}`)
  })

  it('fails on a native module that was left inside the asar', () => {
    const fixture = makePackage({ platform: 'win32', arch: 'x64' }, [
      'node_modules/other/native.dll',
    ])
    expect(failures(fixture)).toContain(
      'no native binary is left packed inside the asar (list it in asarUnpack)',
    )
  })

  it('fails on better-sqlite3 sources, source maps and the prebuilds of other platforms', () => {
    const fixture = makePackage({ platform: 'linux', arch: 'x64' }, [
      'node_modules/better-sqlite3/deps/sqlite3/sqlite3.c',
      'out/main/index.js.map',
      'node_modules/better-sqlite3/prebuilds/win32-x64.node',
    ])
    const failed = failures(fixture)
    expect(failed).toContain('asar holds no sources, tests, source maps or SQLite sources')
    expect(failed).toContain('asar lists only the linux-x64 prebuild')

    put(
      join(
        fixture.resources,
        'app.asar.unpacked',
        'node_modules',
        'better-sqlite3',
        'prebuilds',
        'win32-x64.node',
      ),
    )
    expect(failures(fixture)).toContain('no prebuild of another platform or CPU is in the package')
  })

  it('fails when the unpacked folder holds more than the one prebuilt binary', () => {
    const fixture = makePackage({ platform: 'win32', arch: 'x64' })
    put(
      join(
        fixture.resources,
        'app.asar.unpacked',
        'node_modules',
        'better-sqlite3',
        'lib',
        'index.js',
      ),
    )
    expect(failures(fixture)).toContain(
      'app.asar.unpacked holds node_modules/better-sqlite3/prebuilds/win32-x64.node and nothing else',
    )
  })

  it('fails when the unpacked prebuild is for another CPU than the folder name says', () => {
    const fixture = makePackage({ platform: 'win32', arch: 'arm64' })
    rmSync(join(fixture.resources, 'app.asar.unpacked'), { recursive: true })
    put(
      join(
        fixture.resources,
        'app.asar.unpacked',
        'node_modules',
        'better-sqlite3',
        'prebuilds',
        'win32-x64.node',
      ),
    )
    expect(failures(fixture)).toContain(
      'app.asar.unpacked holds node_modules/better-sqlite3/prebuilds/win32-arm64.node and nothing else',
    )
  })

  it('fails on a missing binary or manifest, unless that group is allowed to be missing', () => {
    const fixture = makePackage({ platform: 'win32', arch: 'x64' })
    rmSync(join(fixture.resources, 'bin'), { recursive: true })
    rmSync(join(fixture.resources, 'whisper'), { recursive: true })
    rmSync(join(fixture.resources, 'models'), { recursive: true })

    expect(failures(fixture)).toEqual([
      'resources/bin/win32-x64/ffmpeg.exe exists',
      'resources/whisper/win32-x64/whisper-cli.exe exists',
      'resources/models/models.json exists',
    ])
    expect(failures(fixture, ['ffmpeg', 'whisper'])).toEqual([
      'resources/models/models.json exists',
    ])
    expect(
      verifyPackage({ dir: fixture.dir, allowMissing: ['ffmpeg'] }).listing.join('\n'),
    ).toContain('notice: resources/bin/win32-x64/ffmpeg.exe is missing (allowed for ffmpeg)')
  })

  it('fails when ffprobe ships, which the app never runs', () => {
    const fixture = makePackage({ platform: 'win32', arch: 'x64' })
    put(join(fixture.resources, 'bin', 'win32-x64', 'ffprobe.exe'))
    expect(failures(fixture)).toEqual(['resources/bin/win32-x64 holds no ffprobe'])
  })

  it('fails when the binaries of another platform ship too', () => {
    const fixture = makePackage({ platform: 'linux', arch: 'x64' })
    put(join(fixture.resources, 'whisper', 'win32-x64', 'whisper-cli.exe'))
    expect(failures(fixture)).toContain('resources/whisper holds no other platform or CPU')
  })

  it('fails when Chromium locales were not trimmed', () => {
    const win = makePackage({ platform: 'win32', arch: 'x64' })
    put(join(win.dir, 'locales', 'de.pak'))
    expect(failures(win)).toContain('locales holds only en-US.pak and pt-BR.pak')

    const mac = makePackage({ platform: 'darwin', arch: 'arm64' })
    put(join(mac.resources, 'de.lproj', 'x'))
    expect(failures(mac)).toContain('only en.lproj and pt_BR.lproj are left in the bundle')
  })

  it('fails when a macOS permission description is missing from Info.plist', () => {
    const mac = makePackage({ platform: 'darwin', arch: 'x64' })
    put(
      join(mac.dir, 'KEYREC.app', 'Contents', 'Info.plist'),
      INFO_PLIST(['NSMicrophoneUsageDescription']),
    )
    expect(failures(mac)).toEqual([
      'Info.plist has NSScreenCaptureUsageDescription',
      'Info.plist has NSAudioCaptureUsageDescription',
    ])
  })

  it('fails when a translated macOS permission prompt did not reach the bundle', () => {
    const mac = makePackage({ platform: 'darwin', arch: 'arm64' })
    rmSync(join(mac.resources, 'pt_BR.lproj', 'InfoPlist.strings'))
    expect(failures(mac)).toEqual(['Resources/pt_BR.lproj/InfoPlist.strings exists'])

    rmSync(join(mac.resources, 'en.lproj', 'InfoPlist.strings'))
    expect(failures(mac)).toEqual([
      'Resources/en.lproj/InfoPlist.strings exists',
      'Resources/pt_BR.lproj/InfoPlist.strings exists',
    ])

    // An empty file prompts with nothing: it is as good as missing.
    put(join(mac.resources, 'en.lproj', 'InfoPlist.strings'), '')
    put(join(mac.resources, 'pt_BR.lproj', 'InfoPlist.strings'), '"k" = "v";')
    expect(failures(mac)).toEqual(['Resources/en.lproj/InfoPlist.strings exists'])
  })

  it('wants no InfoPlist.strings outside macOS', () => {
    for (const platform of ['win32', 'linux'] as const) {
      const fixture = makePackage({ platform, arch: 'x64' })
      expect(verifyPackage({ dir: fixture.dir }).checks.map((item) => item.name)).not.toContain(
        'Resources/en.lproj/InfoPlist.strings exists',
      )
    }
  })

  it.each([
    { platform: 'win32', arch: 'x64' },
    { platform: 'linux', arch: 'arm64' },
    { platform: 'darwin', arch: 'arm64' },
  ] as const)(
    'fails when the ffmpeg licence texts are missing from a $platform package, whatever is allowed to be missing',
    (target) => {
      const fixture = makePackage(target)
      rmSync(join(fixture.resources, 'licenses', 'ffmpeg', 'NOTICE.txt'))
      expect(failures(fixture)).toEqual(['resources/licenses/ffmpeg/NOTICE.txt exists'])
      // --allow-missing is for binaries that were not fetched. The texts are in the repository.
      expect(failures(fixture, ['ffmpeg', 'whisper', 'models'])).toEqual([
        'resources/licenses/ffmpeg/NOTICE.txt exists',
      ])

      rmSync(join(fixture.resources, 'licenses'), { recursive: true })
      expect(failures(fixture)).toEqual([
        'resources/licenses/ffmpeg/NOTICE.txt exists',
        'resources/licenses/ffmpeg/COPYING.LGPLv3 exists',
      ])
    },
  )

  it('reports a folder whose platform it cannot tell', () => {
    expect(() => verifyPackage({ dir: join(tmpdir(), 'somewhere-else') })).toThrow(
      /pass --platform and --arch/,
    )
  })
})
