import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmod,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateRawSync, gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  archiveFormat,
  assertLgplBinary,
  assertSafeRelativePath,
  checkInstalled,
  checkLicenseFiles,
  DEFAULT_LICENSES_DIR,
  DEFAULT_PIN_FILE,
  downloadArchive,
  downloadVerified,
  extractArchive,
  extractTar,
  extractZip,
  FetchError,
  inspectBinary,
  installTarget,
  loadArchive,
  main,
  parsePin,
  parseVersionOutput,
  readZipEntries,
  sha256Buffer,
  sha256File,
  smokeTest,
  TARGET_KEYS,
  verifyDigest,
  type ExtractRequest,
  type FetchImpl,
  type Pin,
  type PinPlatformAvailable,
  type VersionRun,
} from './fetch-ffmpeg.mjs'

// Tests of scripts/fetch-ffmpeg.mjs (CAP-02). The archives are built here, byte by byte, from made-up
// files, so that the checks that matter can be broken one at a time: the SHA-256 of the archive and of
// the files in it, the safe extraction (names, types, sizes, bombs), the licence guard, and the exit
// codes. Nothing is downloaded: `fetchImpl` stands in for the network. The real 9.1 archives were run
// through the same code by hand (docs/plan/deps-audit.md section 8.3); the last block here holds the
// committed pin and licence files to the rules that the script relies on.

// Writing files is slow on a Windows machine with a virus scanner (20 ms a write was measured), and the
// install tests write archives and binaries.
vi.setConfig({ testTimeout: 30_000 })

const SCRIPT = join(import.meta.dirname, 'fetch-ffmpeg.mjs')
const quiet = (): undefined => undefined

// ---------------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------------

const roots: string[] = []

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'keyrec-cap02-'))
  roots.push(root)
  return root
}

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
})

const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex')

const CONFIGURE =
  '--prefix=/ffbuild/prefix --pkg-config-flags=--static --enable-version3 --disable-libx264 --disable-libx265 --enable-libopus --extra-version=20260101'
const VERSION = 'n9.9-1-gdeadbeef00-20260101'
const LICENSE_TEXT = Buffer.from('GNU LESSER GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\n')

/** A stand-in for an ffmpeg executable: it carries the configure line and the version, as the real one does. */
function fakeBinary(
  name: string,
  options: { extra?: string; omitConfigure?: boolean } = {},
): Buffer {
  return Buffer.concat([
    Buffer.from(`fake ${name}\0`),
    options.omitConfigure === true ? Buffer.alloc(0) : Buffer.from(`${CONFIGURE}\0`),
    Buffer.from(`${VERSION}\0${options.extra ?? ''}`),
    Buffer.alloc(3000, 0x61),
  ])
}

// --- zip ---------------------------------------------------------------------------------------

interface ZipSpec {
  name: string
  data?: Buffer
  /** Compression method: 8 (deflate, the default) or 0 (stored). */
  method?: number
  /** Unix mode for the external attributes; 0 makes a DOS-made entry that has none. */
  mode?: number
  flags?: number
  crc?: number
  /** What the directory says about the size, when it is to be wrong. */
  size?: number
  /** The name in the local header, when it is to differ. */
  localName?: string
}

function buildZip(specs: readonly ZipSpec[], options: { comment?: string } = {}): Buffer {
  const parts: Buffer[] = []
  const directory: Buffer[] = []
  let offset = 0
  for (const spec of specs) {
    const isFolder = spec.name.endsWith('/')
    const raw = spec.data ?? Buffer.alloc(0)
    const method = isFolder ? 0 : (spec.method ?? 8)
    const packed = method === 8 ? deflateRawSync(raw) : raw
    const crc = spec.crc ?? crc32(raw)
    const size = spec.size ?? raw.length
    const name = Buffer.from(spec.name, 'utf8')
    const localName = Buffer.from(spec.localName ?? spec.name, 'utf8')

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(spec.flags ?? 0, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(0x21, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(packed.length, 18)
    local.writeUInt32LE(size, 22)
    local.writeUInt16LE(localName.length, 26)
    parts.push(local, localName, packed)

    const mode = spec.mode ?? (isFolder ? 0o040755 : 0o100644)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(((mode === 0 ? 0 : 3) << 8) | 20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(spec.flags ?? 0, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(0x21, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(packed.length, 20)
    central.writeUInt32LE(size, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE((mode << 16) >>> 0, 38)
    central.writeUInt32LE(offset, 42)
    directory.push(central, name)
    offset += 30 + localName.length + packed.length
  }
  const directoryBytes = Buffer.concat(directory)
  const comment = Buffer.from(options.comment ?? '')
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(specs.length, 8)
  end.writeUInt16LE(specs.length, 10)
  end.writeUInt32LE(directoryBytes.length, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(comment.length, 20)
  return Buffer.concat([...parts, directoryBytes, end, comment])
}

// --- tar ---------------------------------------------------------------------------------------

interface TarSpec {
  name: string
  /** The type flag: '0' file (the default), '5' folder, '2' symlink, 'L' GNU long name, 'x' PAX header... */
  type?: string
  data?: Buffer
  linkname?: string
  /** `posix` is `ustar` with a name prefix (the default); `gnu` is GNU tar's `ustar  `. */
  magic?: 'posix' | 'gnu' | 'none'
  prefix?: string
  /** What the header says, when it is to differ from `data`. */
  size?: number
  /** Corrupts the checksum. */
  badChecksum?: boolean
}

function tarHeader(spec: TarSpec): Buffer {
  const header = Buffer.alloc(512)
  header.write(spec.name.slice(0, 100), 0, 'utf8')
  header.write('0000644\0', 100, 'latin1')
  header.write('0000000\0', 108, 'latin1')
  header.write('0000000\0', 116, 'latin1')
  header.write(
    `${(spec.size ?? spec.data?.length ?? 0).toString(8).padStart(11, '0')}\0`,
    124,
    'latin1',
  )
  header.write('00000000000\0', 136, 'latin1')
  header.fill(0x20, 148, 156)
  header.write(spec.type ?? '0', 156, 'latin1')
  if (spec.linkname !== undefined) header.write(spec.linkname, 157, 'utf8')
  const magic = spec.magic ?? 'posix'
  if (magic === 'posix') header.write('ustar\x0000', 257, 'latin1')
  else if (magic === 'gnu') header.write('ustar  \x00', 257, 'latin1')
  if (spec.prefix !== undefined) header.write(spec.prefix, 345, 'utf8')
  let sum = 0
  for (const byte of header) sum += byte
  if (spec.badChecksum === true) sum += 1
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1')
  return header
}

/** Writes the right checksum into the header that starts at `offset`, after a test changed it. */
function fixChecksum(buffer: Buffer, offset = 0): void {
  let sum = 0
  for (let index = 0; index < 512; index++) {
    sum += index >= 148 && index < 156 ? 0x20 : (buffer[offset + index] ?? 0)
  }
  buffer.write(`${sum.toString(8).padStart(6, '0')}\0 `, offset + 148, 'latin1')
}

function tarEntry(spec: TarSpec): Buffer {
  const data = spec.data ?? Buffer.alloc(0)
  return Buffer.concat([tarHeader(spec), data, Buffer.alloc((512 - (data.length % 512)) % 512)])
}

function buildTar(specs: readonly TarSpec[], options: { end?: boolean } = {}): Buffer {
  return Buffer.concat([
    ...specs.map(tarEntry),
    options.end === false ? Buffer.alloc(0) : Buffer.alloc(1024),
  ])
}

/** A PAX record: "<length> <key>=<value>\n", where the length counts its own digits. */
function paxRecord(key: string, value: string): Buffer {
  const body = ` ${key}=${value}\n`
  let length = body.length + 1
  while (`${length}${body}`.length !== length) length = `${length}${body}`.length
  return Buffer.from(`${length}${body}`)
}

/** A body for `new Response`: the DOM types want a Uint8Array over an ArrayBuffer, not a Buffer. */
const asBody = (buffer: Buffer): Uint8Array<ArrayBuffer> => new Uint8Array(buffer)

async function* chunked(buffer: Buffer, size: number): AsyncGenerator<Buffer> {
  await Promise.resolve()
  for (let offset = 0; offset < buffer.length; offset += size) {
    yield buffer.subarray(offset, offset + size)
  }
}

// --- a whole archive and its pin ---------------------------------------------------------------

type Format = 'zip' | 'tar.gz' | 'tar.xz'

interface Fixture {
  key: string
  asset: string
  top: string
  format: Format
  archive: Buffer
  binaries: Record<string, Buffer>
  license: Buffer
}

function binaryNames(key: string): [string, string] {
  return key.startsWith('win32') ? ['ffmpeg.exe', 'ffprobe.exe'] : ['ffmpeg', 'ffprobe']
}

function xzAvailable(): boolean {
  return spawnSync('xz', ['--version'], { windowsHide: true }).status === 0
}

function xzCompress(tar: Buffer): Buffer {
  const run = spawnSync('xz', ['-c', '-6'], {
    input: tar,
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  })
  if (run.status !== 0) throw new Error('xz failed')
  return run.stdout
}

function makeFixture(
  key: string,
  format: Format,
  options: { binaries?: Record<string, Buffer>; extraEntries?: ZipSpec[]; license?: Buffer } = {},
): Fixture {
  const [ffmpeg, ffprobe] = binaryNames(key)
  const binaries = options.binaries ?? {
    [ffmpeg]: fakeBinary(ffmpeg),
    [ffprobe]: fakeBinary(ffprobe),
  }
  const license = options.license ?? LICENSE_TEXT
  const slug = key.replace('-', '')
  const top = `ffmpeg-${VERSION}-${slug}-lgpl-9.9`
  const asset = `${top}.${format}`
  const files: [string, Buffer][] = [
    ...Object.entries(binaries).map(([name, data]): [string, Buffer] => [
      `${top}/bin/${name}`,
      data,
    ]),
    [`${top}/bin/ffplay${ffmpeg.endsWith('.exe') ? '.exe' : ''}`, Buffer.from('not shipped')],
    [`${top}/doc/readme.html`, Buffer.from('<html></html>')],
    [`${top}/LICENSE.txt`, license],
  ]
  let archive: Buffer
  if (format === 'zip') {
    archive = buildZip([
      { name: `${top}/` },
      { name: `${top}/bin/` },
      { name: `${top}/doc/` },
      ...files.map(([name, data]) => ({ name, data })),
      ...(options.extraEntries ?? []),
    ])
  } else {
    const tar = buildTar([
      { name: `${top}/`, type: '5' },
      { name: `${top}/bin/`, type: '5' },
      { name: `${top}/doc/`, type: '5' },
      ...files.map(([name, data]) => ({ name, data })),
    ])
    archive = format === 'tar.gz' ? gzipSync(tar) : xzCompress(tar)
  }
  return { key, asset, top, format, archive, binaries, license }
}

/** The pin JSON for the fixtures, with every digest computed from them; `edit` breaks one thing. */
function makePinJson(
  fixtures: readonly Fixture[],
  edit?: (json: Record<string, unknown>) => void,
): unknown {
  const platforms: Record<string, unknown> = {
    'darwin-arm64': {
      strategy: 'build-from-source',
      prebuilt: null,
      note: 'built in CI, not yet',
    },
  }
  for (const fixture of fixtures) {
    const [ffmpeg, ffprobe] = binaryNames(fixture.key)
    platforms[fixture.key] = {
      strategy: 'prebuilt',
      asset: fixture.asset,
      url: `https://example.test/releases/${fixture.asset}`,
      bytes: fixture.archive.length,
      sha256: sha256(fixture.archive),
      archiveLayout: {
        topDirectory: fixture.top,
        binaries: [`bin/${ffmpeg}`, `bin/${ffprobe}`, `bin/ffplay`],
        license: 'LICENSE.txt',
        licenseSha256: sha256(fixture.license),
      },
      binaries: Object.fromEntries(
        Object.entries(fixture.binaries).map(([name, data]) => [
          name,
          { bytes: data.length, sha256: sha256(data) },
        ]),
      ),
      embeddedVersion: VERSION,
      configure: {
        enableGpl: false,
        enableNonfree: false,
        enableVersion3: true,
        line: CONFIGURE,
      },
    }
  }
  const json: Record<string, unknown> = {
    schemaVersion: 1,
    pin: {
      provider: 'example',
      release: 'autobuild-2026-01-01-00-00',
      ffmpegVersion: '9.9',
      describe: 'n9.9-1-gdeadbeef00',
      buildExtraVersion: '20260101',
      sourceCommit: 'd'.repeat(40),
    },
    platforms,
  }
  edit?.(json)
  return json
}

function pinOf(fixtures: readonly Fixture[], edit?: (json: Record<string, unknown>) => void): Pin {
  return parsePin(makePinJson(fixtures, edit))
}

function platformOf(pin: Pin, key: string): PinPlatformAvailable {
  const platform = pin.platforms[key]
  if (platform?.available !== true) throw new Error(`${key} is not available in the fixture pin`)
  return platform
}

/** Puts the archives of the fixtures into a folder, for `--source`. */
async function sourceFolder(fixtures: readonly Fixture[]): Promise<string> {
  const dir = join(await makeRoot(), 'source')
  await mkdir(dir)
  for (const fixture of fixtures) await writeFile(join(dir, fixture.asset), fixture.archive)
  return dir
}

async function expectFetchError(
  promise: Promise<unknown>,
  pattern: RegExp,
  exitCode = 1,
): Promise<void> {
  const error = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  )
  expect(error).toBeInstanceOf(FetchError)
  expect((error as FetchError).message).toMatch(pattern)
  expect((error as FetchError).exitCode).toBe(exitCode)
}

async function listDir(dir: string): Promise<string[]> {
  return (await readdir(dir)).sort()
}

// ---------------------------------------------------------------------------------------------
// The pin
// ---------------------------------------------------------------------------------------------

describe('digests, names and archive types', () => {
  it('hashes a buffer and a file the same way', async () => {
    const file = join(await makeRoot(), 'a.bin')
    await writeFile(file, 'abc')

    expect(sha256Buffer(Buffer.from('abc'))).toBe(sha256('abc'))
    expect(await sha256File(file)).toBe(sha256('abc'))
  })

  it('accepts a size and a SHA-256 that match, and says what differs when they do not', () => {
    const expected = { bytes: 3, sha256: sha256('abc') }

    expect(() => {
      verifyDigest('a.zip', { bytes: 3, sha256: sha256('abc') }, expected)
    }).not.toThrow()
    expect(() => {
      verifyDigest('a.zip', { bytes: 3, sha256: sha256('abd') }, expected)
    }).toThrow(/^a\.zip: SHA-256 mismatch \(size 3, sha256 [0-9a-f]{64}; expected size 3, sha256/)
    expect(() => {
      verifyDigest('a.zip', { bytes: 4, sha256: sha256('abc') }, expected)
    }).toThrow(/size 4/)
  })

  it.each([
    ['a/b', true],
    ['ffmpeg-n9.1/bin/ffmpeg.exe', true],
    ['', false],
    ['/abs', false],
    ['a//b', false],
    ['a/./b', false],
    ['a/../b', false],
    ['..', false],
    ['a\\b', false],
    ['C:/x', false],
    ['c:x', false],
    ['a\0b', false],
  ])('judges the archive path %j safe: %s', (name, safe) => {
    if (safe) expect(assertSafeRelativePath(name)).toBe(name)
    else expect(() => assertSafeRelativePath(name)).toThrow(/unsafe path/)
    expect(() => assertSafeRelativePath(7)).toThrow(/unsafe path/)
  })

  it('tells the archive formats apart by name, and refuses the others', () => {
    expect(archiveFormat('a.zip')).toBe('zip')
    expect(archiveFormat('a.tar.xz')).toBe('tar.xz')
    expect(archiveFormat('a.tar.gz')).toBe('tar.gz')
    expect(() => archiveFormat('a.7z')).toThrow(/unsupported archive type/)
  })
})

describe('parsePin', () => {
  const zip = makeFixture('win32-x64', 'zip')

  it('reads a pin and exposes only what the script uses of it', () => {
    const pin = pinOf([zip])

    expect(pin.ffmpegVersion).toBe('9.9')
    expect(pin.mirrors).toEqual([])
    const platform = platformOf(pin, 'win32-x64')
    expect(platform).toMatchObject({
      strategy: 'prebuilt',
      format: 'zip',
      topDirectory: zip.top,
      embeddedVersion: VERSION,
      configureLine: CONFIGURE,
      enableVersion3: true,
    })
    expect(platform.binaries.map((binary) => binary.name)).toEqual(['ffmpeg.exe', 'ffprobe.exe'])
    expect(pin.platforms['darwin-arm64']).toMatchObject({ available: false })
  })

  it('has no archive for a build-from-source target, and keeps its note', () => {
    const missing = pinOf([zip]).platforms['darwin-arm64']

    expect(missing).toEqual({
      key: 'darwin-arm64',
      available: false,
      strategy: 'build-from-source',
      note: 'built in CI, not yet',
    })
  })

  it('refuses a pin that is not an object, and one without platforms', () => {
    expect(() => parsePin('text')).toThrow(/not an object/)
    expect(() => parsePin(null)).toThrow(/not an object/)
    expect(() =>
      parsePin(
        makePinJson([zip], (json) => {
          delete json.platforms
        }),
      ),
    ).toThrow(/no platforms/)
  })

  const pinEdits: [string, (json: Record<string, unknown>) => void, RegExp][] = [
    [
      'an unsupported schemaVersion',
      (json: Record<string, unknown>) => (json.schemaVersion = 2),
      /schemaVersion/,
    ],
    [
      'an unknown target',
      (json: Record<string, unknown>) => {
        ;(json.platforms as Record<string, unknown>)['plan9-mips'] = {}
      },
      /unknown target plan9-mips/,
    ],
    [
      'a bad commit',
      (json: Record<string, unknown>) =>
        ((json.pin as Record<string, unknown>).sourceCommit = 'abc'),
      /sourceCommit/,
    ],
    [
      'mirrors that are not https',
      (json: Record<string, unknown>) =>
        ((json.pin as Record<string, unknown>).mirrors = ['http://example.test/']),
      /mirrors/,
    ],
    [
      'mirrors without a trailing slash',
      (json: Record<string, unknown>) =>
        ((json.pin as Record<string, unknown>).mirrors = ['https://example.test/x']),
      /mirrors/,
    ],
  ]

  it.each(pinEdits)('refuses %s', (_name, edit, pattern) => {
    expect(() => parsePin(makePinJson([zip], edit))).toThrow(pattern)
  })

  const win = (json: Record<string, unknown>): Record<string, unknown> =>
    (json.platforms as Record<string, Record<string, unknown>>)['win32-x64'] ?? {}

  it.each([
    ['a missing archive name', (p: Record<string, unknown>) => delete p.asset, /asset/],
    [
      'an archive type that is not supported',
      (p: Record<string, unknown>) => (p.asset = 'x.7z'),
      /asset/,
    ],
    ['a hash that is not hex', (p: Record<string, unknown>) => (p.sha256 = 'XYZ'), /sha256/],
    ['a negative size', (p: Record<string, unknown>) => (p.bytes = -1), /bytes/],
    [
      'a URL that is not https',
      (p: Record<string, unknown>) => (p.url = `http://example.test/${String(p.asset)}`),
      /url/,
    ],
    [
      'a URL for another file',
      (p: Record<string, unknown>) => (p.url = 'https://example.test/other.zip'),
      /does not end with the asset name/,
    ],
    [
      'a top folder with a slash',
      (p: Record<string, unknown>) =>
        ((p.archiveLayout as Record<string, unknown>).topDirectory = 'a/b'),
      /one folder name/,
    ],
    [
      'a top folder that climbs',
      (p: Record<string, unknown>) =>
        ((p.archiveLayout as Record<string, unknown>).topDirectory = '..'),
      /unsafe/,
    ],
    [
      'a licence file outside the folder',
      (p: Record<string, unknown>) =>
        ((p.archiveLayout as Record<string, unknown>).license = '../LICENSE'),
      /unsafe/,
    ],
    [
      'no ffprobe',
      (p: Record<string, unknown>) => delete (p.binaries as Record<string, unknown>)['ffprobe.exe'],
      /no ffprobe\.exe/,
    ],
    [
      'a binary the layout does not list',
      (p: Record<string, unknown>) =>
        ((p.binaries as Record<string, unknown>)['extra.exe'] = {
          bytes: 1,
          sha256: 'a'.repeat(64),
        }),
      /not in archiveLayout\.binaries/,
    ],
    [
      'a binary with a path in its name',
      (p: Record<string, unknown>) =>
        ((p.binaries as Record<string, unknown>)['../ffmpeg.exe'] = {
          bytes: 1,
          sha256: 'a'.repeat(64),
        }),
      /binaries name/,
    ],
    [
      'enableGpl true',
      (p: Record<string, unknown>) => ((p.configure as Record<string, unknown>).enableGpl = true),
      /enableGpl and enableNonfree are false/,
    ],
    [
      'enableNonfree true',
      (p: Record<string, unknown>) =>
        ((p.configure as Record<string, unknown>).enableNonfree = true),
      /enableGpl and enableNonfree are false/,
    ],
    [
      'a configure line with --enable-gpl',
      (p: Record<string, unknown>) =>
        ((p.configure as Record<string, unknown>).line =
          `${CONFIGURE} --enable-gpl --enable-libx264`),
      /--enable-gpl or --enable-nonfree/,
    ],
    [
      'a configure line with --enable-nonfree',
      (p: Record<string, unknown>) =>
        ((p.configure as Record<string, unknown>).line = `--enable-nonfree ${CONFIGURE}`),
      /--enable-gpl or --enable-nonfree/,
    ],
    [
      'a version3 flag that disagrees with the line',
      (p: Record<string, unknown>) =>
        ((p.configure as Record<string, unknown>).enableVersion3 = false),
      /disagrees with the line/,
    ],
    [
      'an unknown strategy',
      (p: Record<string, unknown>) => (p.strategy = 'download-anything'),
      /strategy/,
    ],
  ])('refuses a target with %s', (_name, edit, pattern) => {
    const json = makePinJson([zip], (root) => {
      edit(win(root))
    })
    expect(() => parsePin(json)).toThrow(pattern)
  })

  it('keeps an unavailable target out of the way of the others, whatever else the pin lists', () => {
    const json = makePinJson([zip], (root) => {
      ;(root.platforms as Record<string, unknown>)['linux-arm64'] = {
        strategy: 'build-from-source',
        note: 7,
      }
    })

    expect(parsePin(json).platforms['linux-arm64']).toMatchObject({ available: false, note: '' })
  })
})

// ---------------------------------------------------------------------------------------------
// zip
// ---------------------------------------------------------------------------------------------

describe('the zip reader', () => {
  async function zipFile(buffer: Buffer): Promise<string> {
    const file = join(await makeRoot(), 'a.zip')
    await writeFile(file, buffer)
    return file
  }

  async function entriesOf(buffer: Buffer): Promise<Awaited<ReturnType<typeof readZipEntries>>> {
    const handle = await open(await zipFile(buffer), 'r')
    try {
      return await readZipEntries(handle, buffer.length)
    } finally {
      await handle.close()
    }
  }

  it('lists folders, files, links and DOS-made entries for what they are', async () => {
    const entries = await entriesOf(
      buildZip([
        { name: 'top/' },
        { name: 'top/a.txt', data: Buffer.from('hello'), method: 0 },
        { name: 'top/b.txt', data: Buffer.from('world'), mode: 0 },
        { name: 'top/link', data: Buffer.from('a.txt'), mode: 0o120777 },
        { name: 'top/pipe', data: Buffer.alloc(0), mode: 0o010644 },
      ]),
    )

    expect(entries.map(({ name, kind }) => [name, kind])).toEqual([
      ['top/', 'directory'],
      ['top/a.txt', 'file'],
      ['top/b.txt', 'file'],
      ['top/link', 'other'],
      ['top/pipe', 'other'],
    ])
    expect(entries[1]).toMatchObject({ method: 0, size: 5, compressedSize: 5, encrypted: false })
    expect(entries[2]).toMatchObject({ method: 8, size: 5 })
  })

  it('finds the end of the directory after an archive comment', async () => {
    const entries = await entriesOf(
      buildZip([{ name: 'top/a.txt', data: Buffer.from('x') }], {
        comment: 'PK\x05\x06 not a record',
      }),
    )

    expect(entries.map((entry) => entry.name)).toEqual(['top/a.txt'])
  })

  it.each([
    [
      'nothing that looks like a zip',
      Buffer.from('not a zip file at all, just text'),
      /no end of central directory/,
    ],
    ['a file that is too short', Buffer.from('PK'), /too short/],
  ])('refuses %s', async (_name, buffer, pattern) => {
    await expect(entriesOf(buffer)).rejects.toThrow(pattern)
  })

  it('refuses ZIP64 archives, several disks and a directory outside the file', async () => {
    const base = buildZip([{ name: 'top/a.txt', data: Buffer.from('x') }])
    const endAt = base.length - 22
    const mutate = (edit: (end: Buffer) => void): Buffer => {
      const copy = Buffer.from(base)
      edit(copy.subarray(endAt))
      return copy
    }

    await expect(entriesOf(mutate((end) => end.writeUInt16LE(0xffff, 10)))).rejects.toThrow(/ZIP64/)
    await expect(entriesOf(mutate((end) => end.writeUInt32LE(0xffffffff, 16)))).rejects.toThrow(
      /ZIP64/,
    )
    await expect(entriesOf(mutate((end) => end.writeUInt16LE(1, 4)))).rejects.toThrow(
      /several disks/,
    )
    await expect(entriesOf(mutate((end) => end.writeUInt32LE(base.length, 16)))).rejects.toThrow(
      /out of range/,
    )
  })

  it('refuses a central directory entry without its signature', async () => {
    const base = buildZip([{ name: 'top/a.txt', data: Buffer.from('x') }])
    const directoryAt = base.readUInt32LE(base.length - 22 + 16)
    base.writeUInt32LE(0, directoryAt)

    await expect(entriesOf(base)).rejects.toThrow(/bad central directory entry/)
  })

  describe('extraction', () => {
    const top = 'top'
    const good = (name: string, data: string, extra: Partial<ZipSpec> = {}): ZipSpec => ({
      name: `${top}/${name}`,
      data: Buffer.from(data),
      ...extra,
    })
    const request = (path: string, extra: Partial<ExtractRequest> = {}): ExtractRequest => ({
      path,
      ...extra,
    })

    it('takes the requested files out, to disk or into memory, and checks their digests', async () => {
      const root = await makeRoot()
      const archive = join(root, 'a.zip')
      await writeFile(
        archive,
        buildZip([
          { name: `${top}/` },
          { name: `${top}/bin/` },
          good('bin/tool', 'deflated '.repeat(50)),
          good('bin/stored', 'stored', { method: 0 }),
          good('LICENSE.txt', 'the licence'),
          good('unwanted.txt', 'x'.repeat(100)),
          { name: `${top}/empty`, data: Buffer.alloc(0) },
        ]),
      )
      const dest = join(root, 'tool.out')

      const results = await extractZip(archive, {
        top,
        requests: [
          request('bin/tool', { dest, size: 450 }),
          request('bin/stored', { maxBytes: 100 }),
          request('LICENSE.txt', { maxBytes: 1000 }),
          request('empty', { maxBytes: 10 }),
        ],
      })

      expect(await readFile(dest, 'utf8')).toBe('deflated '.repeat(50))
      expect(results.get('bin/tool')).toMatchObject({
        bytes: 450,
        sha256: sha256('deflated '.repeat(50)),
        data: undefined,
      })
      expect(results.get('bin/stored')?.data?.toString()).toBe('stored')
      expect(results.get('LICENSE.txt')?.data?.toString()).toBe('the licence')
      expect(results.get('empty')).toMatchObject({ bytes: 0, sha256: sha256('') })
      expect(await listDir(root)).toEqual(['a.zip', 'tool.out'])
    })

    const refused: [string, ZipSpec[], ExtractRequest[], RegExp][] = [
      [
        'an entry above the top folder',
        [good('a.txt', 'x'), { name: '../evil', data: Buffer.from('x') }],
        [request('a.txt', { maxBytes: 9 })],
        /unsafe archive entry/,
      ],
      [
        'an absolute name',
        [good('a.txt', 'x'), { name: '/etc/passwd', data: Buffer.from('x') }],
        [request('a.txt', { maxBytes: 9 })],
        /unsafe archive entry/,
      ],
      [
        'a name with a backslash',
        [good('a.txt', 'x'), { name: `${top}\\..\\evil`, data: Buffer.from('x') }],
        [request('a.txt', { maxBytes: 9 })],
        /unsafe archive entry/,
      ],
      [
        'a drive letter',
        [good('a.txt', 'x'), { name: 'C:/evil', data: Buffer.from('x') }],
        [request('a.txt', { maxBytes: 9 })],
        /unsafe archive entry/,
      ],
      [
        'an entry that is beside the top folder',
        [good('a.txt', 'x'), { name: 'other/a.txt', data: Buffer.from('x') }],
        [request('a.txt', { maxBytes: 9 })],
        /outside top\//,
      ],
      [
        'a duplicate name',
        [good('a.txt', 'x'), good('a.txt', 'y')],
        [request('a.txt', { maxBytes: 9 })],
        /duplicate entry/,
      ],
      [
        'a symlink anywhere, even one nobody asked for',
        [good('a.txt', 'x'), good('link', 'a.txt', { mode: 0o120777 })],
        [request('a.txt', { maxBytes: 9 })],
        /link or special file/,
      ],
      [
        'an encrypted entry',
        [good('a.txt', 'x', { flags: 1 })],
        [request('a.txt', { maxBytes: 9 })],
        /encrypted/,
      ],
      [
        'a file that is not in the archive',
        [good('a.txt', 'x')],
        [request('b.txt', { maxBytes: 9 })],
        /has no top\/b\.txt/,
      ],
      [
        'a requested file that is a folder',
        [{ name: `${top}/dir/` }],
        [request('dir', { maxBytes: 9 })],
        /has no top\/dir/,
      ],
      [
        'a size that is not the one the pin says',
        [good('a.txt', 'abcd')],
        [request('a.txt', { size: 5 })],
        /is 4 bytes, the pin says 5/,
      ],
      [
        'a file that is larger than allowed',
        [good('a.txt', 'abcdefghij')],
        [request('a.txt', { maxBytes: 5 })],
        /larger than 5 bytes/,
      ],
      [
        'an unsupported compression method',
        [good('a.txt', 'abcd', { method: 12 })],
        [request('a.txt', { maxBytes: 9 })],
        /unsupported compression method 12/,
      ],
      [
        'a CRC-32 that is wrong',
        [good('a.txt', 'abcd', { crc: 123 })],
        [request('a.txt', { maxBytes: 9 })],
        /fails its CRC-32/,
      ],
      [
        'a directory that declares more than the entry holds',
        [good('a.txt', 'abcd', { size: 9, method: 0 })],
        [request('a.txt', { maxBytes: 99 })],
        /stored sizes differ/,
      ],
      [
        'a directory that declares less than the entry inflates to (an inflate bomb)',
        [good('a.txt', 'x'.repeat(5000), { size: 10 })],
        [request('a.txt', { maxBytes: 99 })],
        /inflates to more than its declared 10 bytes/,
      ],
      [
        'a directory that declares more than the entry inflates to',
        [good('a.txt', 'abcd', { size: 9 })],
        [request('a.txt', { maxBytes: 99 })],
        /has 4 bytes, the directory says 9/,
      ],
      [
        'a local header that names another file',
        [good('a.txt', 'abcd', { localName: `${top}/b.txt` })],
        [request('a.txt', { maxBytes: 9 })],
        /local header names another file/,
      ],
    ]

    it.each(refused)('refuses an archive with %s', async (_name, specs, requests, pattern) => {
      const root = await makeRoot()
      const archive = join(root, 'a.zip')
      await writeFile(archive, buildZip(specs))
      const requested = requests.map((entry) =>
        entry.size === undefined && entry.maxBytes === undefined
          ? entry
          : { ...entry, dest: join(root, 'out.bin') },
      )

      await expectFetchError(extractZip(archive, { top, requests: requested }), pattern)
    })

    it('stops at an archive with too many entries', async () => {
      const root = await makeRoot()
      const archive = join(root, 'a.zip')
      await writeFile(archive, buildZip([good('a.txt', 'x'), good('b.txt', 'y')]))

      await expectFetchError(
        extractZip(archive, { top, requests: [request('a.txt', { maxBytes: 9 })], maxEntries: 1 }),
        /more than 1 entries/,
      )
    })

    it('does not overwrite a file that is already there', async () => {
      const root = await makeRoot()
      const archive = join(root, 'a.zip')
      await writeFile(archive, buildZip([good('a.txt', 'new')]))
      const dest = join(root, 'out.bin')
      await writeFile(dest, 'old')

      await expect(
        extractZip(archive, { top, requests: [request('a.txt', { dest, maxBytes: 9 })] }),
      ).rejects.toThrow(/EEXIST/)
      expect(await readFile(dest, 'utf8')).toBe('old')
    })
  })
})

// ---------------------------------------------------------------------------------------------
// tar
// ---------------------------------------------------------------------------------------------

describe('the tar reader', () => {
  const root = 'top'
  const file = (name: string, data: string, extra: Partial<TarSpec> = {}): TarSpec => ({
    name: `${root}/${name}`,
    data: Buffer.from(data),
    ...extra,
  })
  const folder = (name: string): TarSpec => ({ name: `${root}/${name}/`, type: '5' })
  const memory = (path: string, maxBytes = 10_000): ExtractRequest => ({ path, maxBytes })

  const sample = buildTar([
    folder('bin'),
    file('bin/tool', 'tool bytes '.repeat(100)),
    file('doc/readme.html', 'x'.repeat(700)),
    file('LICENSE.txt', 'the licence text'),
  ])

  it.each([1, 7, 100, 511, 512, 513, 1000, 4096, sample.length])(
    'takes the requested files out of a stream that arrives in pieces of %i bytes',
    async (pieces) => {
      const results = await extractTar(chunked(sample, pieces), {
        root,
        requests: [memory('bin/tool', 2000), memory('LICENSE.txt')],
      })

      expect(results.get('bin/tool')?.data?.toString()).toBe('tool bytes '.repeat(100))
      expect(results.get('bin/tool')?.sha256).toBe(sha256('tool bytes '.repeat(100)))
      expect(results.get('LICENSE.txt')?.data?.toString()).toBe('the licence text')
    },
  )

  it('writes a requested file to disk and nothing else', async () => {
    const dir = await makeRoot()
    const dest = join(dir, 'tool')

    const results = await extractTar(chunked(sample, 1000), {
      root,
      requests: [{ path: 'bin/tool', dest, size: 1100 }],
    })

    expect(await readFile(dest, 'utf8')).toBe('tool bytes '.repeat(100))
    expect(results.get('bin/tool')).toMatchObject({ bytes: 1100, data: undefined })
    expect(await listDir(dir)).toEqual(['tool'])
  })

  it('reads the name of a file from a GNU long-name header or a PAX path', async () => {
    const longDirectory = `${root}/${'d'.repeat(120)}`
    const tar = buildTar([
      {
        name: '././@LongLink',
        type: 'L',
        magic: 'gnu',
        data: Buffer.from(`${longDirectory}/long.txt\0`),
      },
      {
        name: `${longDirectory}/long.txt`.slice(0, 100),
        magic: 'gnu',
        data: Buffer.from('from L'),
      },
      { name: 'PaxHeader/x', type: 'x', data: paxRecord('path', `${root}/pax.txt`) },
      { name: 'truncated-name', data: Buffer.from('from pax') },
      { name: 'ignored', type: 'g', data: paxRecord('comment', 'global') },
      { name: 'p.txt', prefix: `${root}/under`, data: Buffer.from('from prefix') },
    ])

    const results = await extractTar(chunked(tar, 333), {
      root,
      requests: [memory(`${'d'.repeat(120)}/long.txt`), memory('pax.txt'), memory('under/p.txt')],
    })

    expect(results.get(`${'d'.repeat(120)}/long.txt`)?.data?.toString()).toBe('from L')
    expect(results.get('pax.txt')?.data?.toString()).toBe('from pax')
    expect(results.get('under/p.txt')?.data?.toString()).toBe('from prefix')
  })

  it('does not read a GNU header as if it had a name prefix', async () => {
    const entry = tarHeader({ name: `${root}/g.txt`, magic: 'gnu', data: Buffer.from('gnu') })
    entry.write(`${root}/junk`, 345, 'utf8')
    fixChecksum(entry)
    const tar = Buffer.concat([entry, Buffer.from('gnu'), Buffer.alloc(509), Buffer.alloc(1024)])

    const results = await extractTar(chunked(tar, 512), { root, requests: [memory('g.txt')] })

    expect(results.get('g.txt')?.data?.toString()).toBe('gnu')
  })

  it('takes the size from a PAX header when it has one', async () => {
    const tar = buildTar([
      { name: 'PaxHeader/x', type: 'x', data: paxRecord('size', '5') },
      { name: `${root}/s.txt`, data: Buffer.from('12345'), size: 0 },
    ])

    const results = await extractTar(chunked(tar, 512), { root, requests: [memory('s.txt')] })

    expect(results.get('s.txt')?.data?.toString()).toBe('12345')
  })

  const hostile: [string, TarSpec[], RegExp, ExtractRequest[]?][] = [
    [
      'a symlink',
      [file('a.txt', 'x'), { name: `${root}/l`, type: '2', linkname: 'a.txt' }],
      /unsupported type "2"/,
    ],
    [
      'a hard link',
      [file('a.txt', 'x'), { name: `${root}/l`, type: '1', linkname: 'a.txt' }],
      /unsupported type "1"/,
    ],
    [
      'a character device',
      [file('a.txt', 'x'), { name: `${root}/dev`, type: '3' }],
      /unsupported type "3"/,
    ],
    ['a fifo', [file('a.txt', 'x'), { name: `${root}/fifo`, type: '6' }], /unsupported type "6"/],
    [
      'a GNU long link name',
      [{ name: 'L', type: 'K', data: Buffer.from('target\0') }],
      /has links/,
    ],
    [
      'an entry outside the root',
      [file('a.txt', 'x'), { name: 'other/a.txt', data: Buffer.from('x') }],
      /outside top\//,
    ],
    [
      'a name that climbs',
      [file('a.txt', 'x'), { name: `${root}/../evil`, data: Buffer.from('x') }],
      /unsafe archive entry/,
    ],
    [
      'an absolute name',
      [file('a.txt', 'x'), { name: '/etc/passwd', data: Buffer.from('x') }],
      /unsafe archive entry/,
    ],
    [
      'a name with a backslash',
      [file('a.txt', 'x'), { name: `${root}\\x`, data: Buffer.from('x') }],
      /unsafe archive entry/,
    ],
    ['a duplicate entry', [file('a.txt', 'x'), file('a.txt', 'y')], /duplicate entry/],
    ['a root that is a file', [{ name: root, data: Buffer.from('x') }], /must be a directory/],
    ['a header with a bad checksum', [file('a.txt', 'x', { badChecksum: true })], /checksum/],
    [
      'an old tar header without a magic number',
      [file('a.txt', 'x', { magic: 'none' })],
      /not a ustar or GNU tar/,
    ],
    ['a requested file that is a folder', [folder('dir')], /has no top\/dir/, [memory('dir')]],
    [
      'a requested file that is missing',
      [file('a.txt', 'x')],
      /has no top\/b\.txt/,
      [memory('b.txt')],
    ],
    [
      'a size that is not the one the pin says',
      [file('a.txt', 'abcd')],
      /is 4 bytes, the pin says 9/,
      [{ path: 'a.txt', size: 9 }],
    ],
    [
      'a file that is larger than allowed',
      [file('a.txt', 'abcdefghij')],
      /larger than 5 bytes/,
      [memory('a.txt', 5)],
    ],
    [
      'an extended header that is too big',
      [{ name: 'x', type: 'x', size: 70_000, data: Buffer.alloc(0) }],
      /oversized extended header/,
    ],
    [
      'a PAX header with a bad record',
      [{ name: 'x', type: 'x', data: Buffer.from('999 path=x\n') }],
      /bad PAX header/,
    ],
    [
      'a PAX record without an equals sign',
      [{ name: 'x', type: 'x', data: Buffer.from('7 path\n\n') }],
      /bad PAX record/,
    ],
    [
      'a PAX size that is not a number',
      [{ name: 'x', type: 'x', data: paxRecord('size', 'many') }, file('a.txt', 'x')],
      /bad PAX size/,
    ],
  ]

  it.each(hostile)('refuses an archive with %s', async (_name, specs, pattern, requests) => {
    await expectFetchError(
      extractTar(chunked(buildTar(specs), 512), {
        root,
        requests: requests ?? [memory('a.txt')],
      }),
      pattern,
    )
  })

  it('refuses a size that is written in base-256', async () => {
    const tar = buildTar([file('a.txt', 'x')])
    tar[124] = 0x80
    fixChecksum(tar)

    await expectFetchError(
      extractTar(chunked(tar, 512), { root, requests: [memory('a.txt')] }),
      /base-256/,
    )
  })

  it('refuses a header whose size is not a number', async () => {
    const tar = buildTar([file('a.txt', 'x')])
    tar.write('zzzzzzzzzzz\0', 124, 'latin1')
    fixChecksum(tar)

    await expectFetchError(
      extractTar(chunked(tar, 512), { root, requests: [memory('a.txt')] }),
      /corrupt tar header \(size\)/,
    )
  })

  it.each([
    [
      'an archive cut in the middle of a file',
      buildTar([file('a.txt', 'x'.repeat(3000))]).subarray(0, 1000),
    ],
    ['an archive without its end marker', buildTar([file('a.txt', 'x')], { end: false })],
    ['an archive cut in the middle of a header', buildTar([file('a.txt', 'x')]).subarray(0, 300)],
  ])('refuses %s', async (_name, tar) => {
    await expectFetchError(
      extractTar(chunked(tar, 512), { root, requests: [memory('a.txt')] }),
      /truncated/,
    )
  })

  it('stops an archive that inflates to more than the limit, and one with too many entries', async () => {
    await expectFetchError(
      extractTar(chunked(sample, 512), {
        root,
        requests: [memory('LICENSE.txt')],
        maxDecompressedBytes: 2000,
      }),
      /inflates to more than 2000 bytes/,
    )
    await expectFetchError(
      extractTar(chunked(sample, 512), { root, requests: [memory('LICENSE.txt')], maxEntries: 2 }),
      /more than 2 entries/,
    )
  })

  it('reads a stream that goes on after the end marker, so that xz can end with exit code 0', async () => {
    const padded = Buffer.concat([sample, Buffer.alloc(10_240)])

    const results = await extractTar(chunked(padded, 512), {
      root,
      requests: [memory('LICENSE.txt')],
    })

    expect(results.get('LICENSE.txt')?.data?.toString()).toBe('the licence text')
  })

  it('closes the stream it was given when it refuses an archive', async () => {
    let closed = false
    async function* source(): AsyncGenerator<Buffer> {
      try {
        yield* chunked(buildTar([file('a.txt', 'x', { badChecksum: true })]), 512)
      } finally {
        closed = true
      }
    }

    await expect(
      extractTar(source(), { root, requests: [memory('a.txt')] }),
    ).rejects.toBeInstanceOf(FetchError)
    expect(closed).toBe(true)
  })
})

// ---------------------------------------------------------------------------------------------
// The licence guard
// ---------------------------------------------------------------------------------------------

describe('inspectBinary and assertLgplBinary', () => {
  const expected = { configureLine: CONFIGURE, embeddedVersion: VERSION }

  async function inspect(content: Buffer): Promise<ReturnType<typeof inspectBinary>> {
    const file = join(await makeRoot(), 'ffmpeg')
    await writeFile(file, content)
    return inspectBinary(file, expected)
  }

  it('finds the configure line and the version, and no licence flag, in an LGPL build', async () => {
    expect(await inspect(fakeBinary('ffmpeg'))).toEqual({
      hasGplFlag: false,
      hasNonfreeFlag: false,
      hasConfigureLine: true,
      hasVersion: true,
    })
  })

  it.each([
    ['--enable-gpl', { hasGplFlag: true, hasNonfreeFlag: false }],
    ['--enable-nonfree', { hasGplFlag: false, hasNonfreeFlag: true }],
    ['--enable-gpl --enable-nonfree', { hasGplFlag: true, hasNonfreeFlag: true }],
  ])('sees %s anywhere in the file', async (flag, expectedFlags) => {
    const report = await inspect(fakeBinary('ffmpeg', { extra: `...${flag}...` }))

    expect(report).toMatchObject(expectedFlags)
    expect(() => {
      assertLgplBinary('ffmpeg', report)
    }).toThrow(/is not the LGPL build/)
  })

  it('reports a missing configure line and a missing version', async () => {
    const noLine = await inspect(fakeBinary('ffmpeg', { omitConfigure: true }))
    const noVersion = await inspect(Buffer.from(`${CONFIGURE}\0no version here`))

    expect(noLine).toMatchObject({ hasConfigureLine: false, hasVersion: true })
    expect(noVersion).toMatchObject({ hasConfigureLine: true, hasVersion: false })
    expect(() => {
      assertLgplBinary('ffmpeg', noLine)
    }).toThrow(/does not carry the configure line/)
    expect(() => {
      assertLgplBinary('ffmpeg', noVersion)
    }).toThrow(/does not carry the version string/)
  })

  it('finds a needle that is split between two blocks of the scan', async () => {
    const block = 8 * 1024 * 1024
    const line = Buffer.from(CONFIGURE)
    const content = Buffer.concat([
      Buffer.alloc(block - 40),
      line,
      Buffer.from(`\0${VERSION}`),
      Buffer.alloc(block),
    ])

    const report = await inspect(content)

    expect(report).toMatchObject({ hasConfigureLine: true, hasVersion: true })
  })

  it('accepts a report with no problems', () => {
    expect(() => {
      assertLgplBinary('ffmpeg', {
        hasGplFlag: false,
        hasNonfreeFlag: false,
        hasConfigureLine: true,
        hasVersion: true,
      })
    }).not.toThrow()
  })
})

// ---------------------------------------------------------------------------------------------
// Download
// ---------------------------------------------------------------------------------------------

describe('downloadVerified and loadArchive', () => {
  const body = Buffer.from('the archive bytes '.repeat(1000))
  const expected = { bytes: body.length, sha256: sha256(body) }
  /**
   * What the fake network answers with. A Response is built afresh for every request: its body can be
   * read once, and clone() would tie two streams together, so that cancelling one waits for the other.
   */
  type Answer = Error | (() => Response)

  const reply =
    (content: BodyInit | null, init: ResponseInit & { url?: string } = {}): (() => Response) =>
    () => {
      const { url, ...rest } = init
      const response = new Response(content, rest)
      if (url !== undefined) Object.defineProperty(response, 'url', { value: url })
      return response
    }

  const ok = reply(asBody(body), { status: 200 })

  function fetching(...answers: Answer[]): { impl: FetchImpl; urls: string[] } {
    const urls: string[] = []
    const impl: FetchImpl = (url) => {
      urls.push(url)
      const answer = answers[Math.min(urls.length, answers.length) - 1]
      if (answer === undefined) return Promise.reject(new Error('no answer prepared'))
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer())
    }
    return { impl, urls }
  }

  const options = (
    impl: FetchImpl,
  ): { fetchImpl: FetchImpl; log: () => undefined; retryDelayMs: number } => ({
    fetchImpl: impl,
    log: quiet,
    retryDelayMs: 0,
  })

  it('writes the file only when the size and the SHA-256 are the pinned ones', async () => {
    const dest = join(await makeRoot(), 'a.part')
    const { impl, urls } = fetching(ok)

    await downloadVerified('https://example.test/a.zip', dest, expected, options(impl))

    expect(urls).toEqual(['https://example.test/a.zip'])
    expect(await sha256File(dest)).toBe(expected.sha256)
  })

  it('deletes what it got and does not try again when the SHA-256 is wrong', async () => {
    const dest = join(await makeRoot(), 'a.part')
    const { impl, urls } = fetching(reply(asBody(Buffer.from('x'.repeat(body.length)))))

    await expectFetchError(
      downloadVerified('https://example.test/a.zip', dest, expected, options(impl)),
      /SHA-256 mismatch .* Nothing was installed/,
    )

    expect(urls).toHaveLength(1)
    await expect(stat(dest)).rejects.toThrow(/ENOENT/)
  })

  it('treats a short download as a mismatch too', async () => {
    const dest = join(await makeRoot(), 'a.part')
    const { impl } = fetching(reply(asBody(body.subarray(0, 100))))

    await expectFetchError(
      downloadVerified('https://example.test/a.zip', dest, expected, options(impl)),
      /SHA-256 mismatch/,
    )
  })

  it('tries a network failure and a server error again, and gives up after the last attempt', async () => {
    const dest = join(await makeRoot(), 'a.part')
    const flaky = fetching(new TypeError('fetch failed'), reply('busy', { status: 503 }), ok)

    await downloadVerified('https://example.test/a.zip', dest, expected, options(flaky.impl))
    expect(flaky.urls).toHaveLength(3)

    const down = fetching(new TypeError('fetch failed'))
    await expectFetchError(
      downloadVerified('https://example.test/a.zip', dest, expected, options(down.impl)),
      /download failed for https:\/\/example\.test\/a\.zip/,
    )
    expect(down.urls).toHaveLength(3)
  })

  it('does not try a 404 again', async () => {
    const dest = join(await makeRoot(), 'a.part')
    const { impl, urls } = fetching(reply('gone', { status: 404 }))

    await expectFetchError(
      downloadVerified('https://example.test/a.zip', dest, expected, options(impl)),
      /HTTP 404/,
    )
    expect(urls).toHaveLength(1)
  })

  it('refuses a download that is bigger than the pin says, by header or by body', async () => {
    const dest = join(await makeRoot(), 'a.part')
    const declared = fetching(
      reply(asBody(body), { headers: { 'content-length': String(body.length + 5) } }),
    )
    const streamed = fetching(reply(asBody(Buffer.concat([body, Buffer.from('extra')]))))

    await expectFetchError(
      downloadVerified('https://example.test/a.zip', dest, expected, options(declared.impl)),
      /larger than expected/,
    )
    await expectFetchError(
      downloadVerified('https://example.test/a.zip', dest, expected, options(streamed.impl)),
      /larger than expected/,
    )
  })

  it('refuses http, and a redirect that ends on http', async () => {
    const dest = join(await makeRoot(), 'a.part')
    const redirected = reply(asBody(body), { url: 'http://example.test/a.zip' })

    await expectFetchError(
      downloadVerified('http://example.test/a.zip', dest, expected, options(fetching(ok).impl)),
      /only https/,
      2,
    )
    await expectFetchError(
      downloadVerified(
        'https://example.test/a.zip',
        dest,
        expected,
        options(fetching(redirected).impl),
      ),
      /refusing a redirect to http/,
    )
  })

  it('reports progress at every quarter of a large download', async () => {
    const lines: string[] = []
    const big = Buffer.alloc(4 * 1024 * 1024, 7)
    const pieces = 16
    const size = big.length / pieces
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let index = 0; index < pieces; index++) {
          controller.enqueue(new Uint8Array(big.subarray(index * size, (index + 1) * size)))
        }
        controller.close()
      },
    })
    const { impl } = fetching(reply(stream))

    await downloadVerified(
      'https://example.test/big.zip',
      join(await makeRoot(), 'big.part'),
      { bytes: big.length, sha256: sha256(big) },
      { fetchImpl: impl, log: (line) => lines.push(line), retryDelayMs: 0 },
    )

    expect(lines.filter((line) => line.endsWith('MiB'))).toEqual([
      '  25% of 4 MiB',
      '  50% of 4 MiB',
      '  75% of 4 MiB',
    ])
  })

  describe('loadArchive', () => {
    const fixture = makeFixture('win32-x64', 'zip')
    const pin = (mirrors: string[] = []): Pin =>
      pinOf([fixture], (json) => {
        ;(json.pin as Record<string, unknown>).mirrors = mirrors
      })

    it('uses an archive from a folder where it is, after checking its digest', async () => {
      const dir = await sourceFolder([fixture])
      const platform = platformOf(pin(), 'win32-x64')

      const loaded = await loadArchive({
        pin: pin(),
        platform,
        source: dir,
        workDir: join(dir, 'w'),
      })

      expect(loaded).toEqual({ path: join(dir, fixture.asset), temporary: false })
    })

    it('refuses an archive in a folder that is not the pinned one, and one that is missing', async () => {
      const dir = await sourceFolder([fixture])
      const platform = platformOf(pin(), 'win32-x64')
      await writeFile(join(dir, fixture.asset), Buffer.concat([fixture.archive, Buffer.from('!')]))

      await expectFetchError(
        loadArchive({ pin: pin(), platform, source: dir, workDir: join(dir, 'w') }),
        /SHA-256 mismatch/,
      )
      await rm(join(dir, fixture.asset))
      await expectFetchError(
        loadArchive({ pin: pin(), platform, source: dir, workDir: join(dir, 'w') }),
        /archive not found/,
      )
    })

    it('tries the primary URL and then the mirrors, and accepts the first that has the pinned bytes', async () => {
      const work = join(await makeRoot(), 'work')
      const { impl, urls } = fetching(
        reply('gone', { status: 404 }),
        reply(asBody(Buffer.from('tampered'))),
        reply(asBody(fixture.archive)),
      )
      const mirrors = ['https://one.test/m/', 'https://two.test/m/']

      const loaded = await loadArchive({
        pin: pin(mirrors),
        platform: platformOf(pin(mirrors), 'win32-x64'),
        workDir: work,
        fetchImpl: impl,
        log: quiet,
      })

      expect(urls).toEqual([
        `https://example.test/releases/${fixture.asset}`,
        `https://one.test/m/${fixture.asset}`,
        `https://two.test/m/${fixture.asset}`,
      ])
      expect(loaded).toEqual({ path: join(work, fixture.asset), temporary: true })
      expect(await sha256File(loaded.path)).toBe(sha256(fixture.archive))
    })

    it('says so when every source failed, and keeps the first reason', async () => {
      const { impl } = fetching(reply('gone', { status: 404 }))
      const mirrors = ['https://one.test/m/']

      await expectFetchError(
        loadArchive({
          pin: pin(mirrors),
          platform: platformOf(pin(mirrors), 'win32-x64'),
          workDir: join(await makeRoot(), 'work'),
          fetchImpl: impl,
          log: quiet,
        }),
        /HTTP 404 for https:\/\/example\.test\/releases\/.* \(and 1 more source failed\)/,
      )
    })

    it('downloads from an https prefix given as the source', async () => {
      const { impl, urls } = fetching(reply(asBody(fixture.archive)))

      await loadArchive({
        pin: pin(),
        platform: platformOf(pin(), 'win32-x64'),
        source: 'https://mirror.test/ffmpeg',
        workDir: join(await makeRoot(), 'work'),
        fetchImpl: impl,
        log: quiet,
      })

      expect(urls).toEqual([`https://mirror.test/ffmpeg/${fixture.asset}`])
    })
  })
})

// ---------------------------------------------------------------------------------------------
// Installation
// ---------------------------------------------------------------------------------------------

describe('installTarget', () => {
  const zip = makeFixture('win32-x64', 'zip')
  const tarGz = makeFixture('linux-x64', 'tar.gz')

  async function install(
    fixture: Fixture,
    outDir: string,
    options: { pin?: Pin; source?: string; force?: boolean } = {},
  ): ReturnType<typeof installTarget> {
    const pin = options.pin ?? pinOf([fixture])
    return installTarget({
      pin,
      key: fixture.key,
      outDir,
      source: options.source ?? (await sourceFolder([fixture])),
      force: options.force,
      log: quiet,
    })
  }

  it.each([zip, tarGz])(
    'installs the binaries of a $format archive and nothing else',
    async (fixture) => {
      const out = join(await makeRoot(), 'bin')

      const status = await install(fixture, out)

      expect(status).toBe('installed')
      expect(await listDir(out)).toEqual([fixture.key])
      expect(await listDir(join(out, fixture.key))).toEqual(Object.keys(fixture.binaries).sort())
      for (const [name, data] of Object.entries(fixture.binaries)) {
        expect(await sha256File(join(out, fixture.key, name))).toBe(sha256(data))
      }
      if (process.platform !== 'win32' && !fixture.key.startsWith('win32')) {
        expect((await stat(join(out, fixture.key, 'ffmpeg'))).mode & 0o111).not.toBe(0)
      }
    },
  )

  it.skipIf(!xzAvailable())(
    'installs the binaries of a .tar.xz archive, through the xz program',
    async () => {
      const fixture = makeFixture('linux-arm64', 'tar.xz')
      const out = join(await makeRoot(), 'bin')

      expect(await install(fixture, out)).toBe('installed')

      expect(await listDir(join(out, fixture.key))).toEqual(['ffmpeg', 'ffprobe'])
      expect(await sha256File(join(out, fixture.key, 'ffprobe'))).toBe(
        sha256(fixture.binaries.ffprobe ?? ''),
      )
    },
  )

  it('leaves an install that is already right alone, and puts a changed one back', async () => {
    const out = join(await makeRoot(), 'bin')
    const source = await sourceFolder([zip])
    await install(zip, out, { source })
    const target = join(out, 'win32-x64', 'ffmpeg.exe')
    const before = (await stat(target)).mtimeMs

    expect(await install(zip, out, { source })).toBe('up-to-date')
    expect((await stat(target)).mtimeMs).toBe(before)

    await writeFile(target, 'tampered')
    expect(await install(zip, out, { source })).toBe('installed')
    expect(await sha256File(target)).toBe(sha256(zip.binaries['ffmpeg.exe'] ?? ''))

    await writeFile(join(out, 'win32-x64', 'stray.dll'), 'planted')
    expect(await install(zip, out, { source })).toBe('installed')
    expect(await listDir(join(out, 'win32-x64'))).toEqual(['ffmpeg.exe', 'ffprobe.exe'])

    expect(await install(zip, out, { source, force: true })).toBe('installed')
  })

  it('installs nothing, and leaves no staging folder, when the archive has the wrong SHA-256', async () => {
    const out = join(await makeRoot(), 'bin')
    const source = await sourceFolder([zip])
    const pin = pinOf([zip], (json) => {
      const platform = (json.platforms as Record<string, Record<string, unknown>>)['win32-x64']
      if (platform !== undefined) platform.sha256 = '0'.repeat(64)
    })

    await expectFetchError(
      install(zip, out, { pin, source }),
      /SHA-256 mismatch .* Nothing was installed/,
    )

    expect(await listDir(out)).toEqual([])
  })

  it('keeps the old install when a new one fails', async () => {
    const out = join(await makeRoot(), 'bin')
    const source = await sourceFolder([zip])
    await install(zip, out, { source })
    const bad = pinOf([zip], (json) => {
      const platform = (json.platforms as Record<string, Record<string, unknown>>)['win32-x64']
      if (platform !== undefined) platform.sha256 = '1'.repeat(64)
    })

    await expectFetchError(install(zip, out, { pin: bad, source, force: true }), /SHA-256 mismatch/)

    expect(await listDir(out)).toEqual(['win32-x64'])
    expect(await sha256File(join(out, 'win32-x64', 'ffmpeg.exe'))).toBe(
      sha256(zip.binaries['ffmpeg.exe'] ?? ''),
    )
  })

  it('installs nothing when an extracted binary is not the one the pin lists', async () => {
    const out = join(await makeRoot(), 'bin')
    const swapped = makeFixture('win32-x64', 'zip')
    const pin = pinOf([swapped], (json) => {
      const platform = (json.platforms as Record<string, Record<string, unknown>>)['win32-x64']
      const binaries = platform?.binaries as Record<string, Record<string, unknown>> | undefined
      const ffprobe = binaries?.['ffprobe.exe']
      if (ffprobe !== undefined) ffprobe.sha256 = 'f'.repeat(64)
    })

    await expectFetchError(install(swapped, out, { pin }), /ffprobe\.exe: SHA-256 mismatch/)

    expect(await listDir(out)).toEqual([])
  })

  it('refuses a build that carries --enable-gpl, whatever the pin says, and installs nothing', async () => {
    const out = join(await makeRoot(), 'bin')
    const gpl = makeFixture('win32-x64', 'zip', {
      binaries: {
        'ffmpeg.exe': fakeBinary('ffmpeg.exe', { extra: '--enable-gpl --enable-libx264' }),
        'ffprobe.exe': fakeBinary('ffprobe.exe'),
      },
    })

    await expectFetchError(install(gpl, out), /ffmpeg\.exe is not the LGPL build .*--enable-gpl/)

    expect(await listDir(out)).toEqual([])
  })

  it('refuses a binary that is not the build the pin documents', async () => {
    const out = join(await makeRoot(), 'bin')
    const other = makeFixture('win32-x64', 'zip', {
      binaries: {
        'ffmpeg.exe': fakeBinary('ffmpeg.exe', { omitConfigure: true }),
        'ffprobe.exe': fakeBinary('ffprobe.exe'),
      },
    })

    await expectFetchError(install(other, out), /does not carry the configure line/)
  })

  it('refuses an archive whose licence text is not the one the pin lists', async () => {
    const out = join(await makeRoot(), 'bin')
    const changed = makeFixture('win32-x64', 'zip', { license: Buffer.from('a different licence') })
    const pin = pinOf([changed], (json) => {
      const platform = (json.platforms as Record<string, Record<string, unknown>>)['win32-x64']
      const layout = platform?.archiveLayout as Record<string, unknown> | undefined
      if (layout !== undefined) layout.licenseSha256 = sha256(LICENSE_TEXT)
    })

    await expectFetchError(
      install(changed, out, { pin }),
      /not the licence text that the pin lists/,
    )
  })

  it('stops, with the macOS explanation and exit code 2, at a target that has no build', async () => {
    const out = join(await makeRoot(), 'bin')

    await expectFetchError(
      installTarget({ pin: pinOf([zip]), key: 'darwin-arm64', outDir: out, log: quiet }),
      /no LGPL ffmpeg build is recorded for darwin-arm64 .*built in CI, not yet.*no prebuilt LGPL ffmpeg for macOS/s,
      2,
    )
    await expectFetchError(
      installTarget({ pin: pinOf([zip]), key: 'linux-arm64', outDir: out, log: quiet }),
      /the pin does not list it/,
      2,
    )
  })

  it('refuses an archive that has a link in it, even though the pin never asks for it', async () => {
    const out = join(await makeRoot(), 'bin')
    const linked = makeFixture('win32-x64', 'zip', {
      extraEntries: [
        { name: `${zip.top}/shortcut`, data: Buffer.from('bin/ffmpeg.exe'), mode: 0o120777 },
      ],
    })

    await expectFetchError(install(linked, out), /link or special file/)

    expect(await listDir(out)).toEqual([])
  })

  it('says what to install when the xz program is missing', async () => {
    const fixture = makeFixture('linux-arm64', 'tar.gz')
    const asXz = { ...fixture, asset: fixture.asset.replace('.tar.gz', '.tar.xz') }
    const source = await sourceFolder([asXz])
    await writeFile(join(source, asXz.asset), fixture.archive)
    const pin = pinOf([asXz])
    const saved = { PATH: process.env.PATH, Path: process.env.Path }
    process.env.PATH = ''
    process.env.Path = ''
    try {
      await expectFetchError(
        installTarget({
          pin,
          key: 'linux-arm64',
          outDir: join(await makeRoot(), 'bin'),
          source,
          log: quiet,
        }),
        /xz program was not found.*install xz-utils/s,
      )
    } finally {
      if (saved.PATH === undefined) delete process.env.PATH
      else process.env.PATH = saved.PATH
      if (saved.Path === undefined) delete process.env.Path
      else process.env.Path = saved.Path
    }
  })

  it.skipIf(!xzAvailable())(
    'reports an xz failure instead of installing half of an archive',
    async () => {
      const garbage = Buffer.from('this is not xz data, but it has the pinned hash')
      const fixture = makeFixture('linux-arm64', 'tar.gz')
      const asXz: Fixture = {
        ...fixture,
        asset: fixture.asset.replace('.tar.gz', '.tar.xz'),
        archive: garbage,
      }
      const source = await sourceFolder([asXz])
      const out = join(await makeRoot(), 'bin')

      await expectFetchError(
        installTarget({ pin: pinOf([asXz]), key: 'linux-arm64', outDir: out, source, log: quiet }),
        /xz could not decompress .* \(exit code 1\)/,
      )

      expect(await listDir(out)).toEqual([])
    },
  )

  it('reports a .tar.gz that is not gzip data', async () => {
    const garbage = Buffer.from('this is not gzip data either, but it has the pinned hash')
    const fixture: Fixture = { ...makeFixture('linux-x64', 'tar.gz'), archive: garbage }
    const source = await sourceFolder([fixture])

    await expectFetchError(
      installTarget({
        pin: pinOf([fixture]),
        key: 'linux-x64',
        outDir: join(await makeRoot(), 'bin'),
        source,
        log: quiet,
      }),
      /cannot decompress/,
    )
  })

  it('extractArchive refuses a format it does not know', () => {
    expect(() => extractArchive('a.7z', '7z' as never, { top: 'top', requests: [] })).toThrow(
      /unsupported archive format 7z/,
    )
  })
})

describe('downloadArchive (the mirror helper)', () => {
  it('keeps the verified archive, installs nothing, and leaves no staging folder', async () => {
    const fixture = makeFixture('win32-x64', 'zip')
    const source = await sourceFolder([fixture])
    const dest = join(await makeRoot(), 'mirror')

    const kept = await downloadArchive({
      pin: pinOf([fixture]),
      key: 'win32-x64',
      destDir: dest,
      source,
      log: quiet,
    })

    expect(kept).toBe(join(dest, fixture.asset))
    expect(await listDir(dest)).toEqual([fixture.asset])
    expect(await sha256File(kept)).toBe(sha256(fixture.archive))
  })

  it('moves a downloaded archive into place, and refuses a target without a build', async () => {
    const fixture = makeFixture('win32-x64', 'zip')
    const dest = join(await makeRoot(), 'mirror')
    const impl: FetchImpl = () => Promise.resolve(new Response(asBody(fixture.archive)))

    const kept = await downloadArchive({
      pin: pinOf([fixture]),
      key: 'win32-x64',
      destDir: dest,
      fetchImpl: impl,
      log: quiet,
    })

    expect(await listDir(dest)).toEqual([fixture.asset])
    expect(await sha256File(kept)).toBe(sha256(fixture.archive))
    await expectFetchError(
      downloadArchive({ pin: pinOf([fixture]), key: 'darwin-arm64', destDir: dest, log: quiet }),
      /no LGPL ffmpeg build/,
      2,
    )
  })
})

// ---------------------------------------------------------------------------------------------
// Checking what is installed
// ---------------------------------------------------------------------------------------------

describe('checkInstalled and checkLicenseFiles', () => {
  const fixture = makeFixture('linux-x64', 'tar.gz')

  async function installed(): Promise<{ out: string; platform: PinPlatformAvailable }> {
    const out = join(await makeRoot(), 'bin')
    const pin = pinOf([fixture])
    await installTarget({
      pin,
      key: 'linux-x64',
      outDir: out,
      source: await sourceFolder([fixture]),
      log: quiet,
    })
    return { out, platform: platformOf(pin, 'linux-x64') }
  }

  it('says what is wrong with a target that is not installed, modified, short or padded', async () => {
    const { out, platform } = await installed()
    expect(await checkInstalled(platform, out)).toEqual({ ok: true, problems: [] })

    expect(await checkInstalled(platform, join(out, 'nowhere'))).toMatchObject({
      ok: false,
      problems: [expect.stringContaining('does not exist') as string],
    })

    const dir = join(out, 'linux-x64')
    await writeFile(join(dir, 'ffmpeg'), 'tampered')
    await rm(join(dir, 'ffprobe'))
    await writeFile(join(dir, 'extra.so'), 'planted')
    await writeFile(join(dir, '.DS_Store'), 'harmless')
    const result = await checkInstalled(platform, out)

    expect(result.ok).toBe(false)
    expect(result.problems.sort()).toEqual([
      'ffmpeg differs from the pin',
      'missing ffprobe',
      'unexpected extra.so',
    ])
  })

  it.skipIf(process.platform === 'win32')('notices a binary that is not executable', async () => {
    const { out, platform } = await installed()
    await chmod(join(out, 'linux-x64', 'ffmpeg'), 0o644)

    expect((await checkInstalled(platform, out)).problems).toEqual(['ffmpeg is not executable'])
  })

  it('notices a folder where a binary should be', async () => {
    const { out, platform } = await installed()
    await rm(join(out, 'linux-x64', 'ffmpeg'))
    await mkdir(join(out, 'linux-x64', 'ffmpeg'))

    expect((await checkInstalled(platform, out)).problems).toEqual(['ffmpeg is not a regular file'])
  })

  it('holds the licence texts to the pin', async () => {
    const dir = await makeRoot()
    const text = Buffer.from('licence text')
    await writeFile(join(dir, 'COPYING.LGPLv3'), text)
    const pin = pinOf([fixture], (json) => {
      json.licenseFiles = [
        { path: 'COPYING.LGPLv3', bytes: text.length, sha256: sha256(text) },
        { path: 'LICENSE.md', bytes: 3, sha256: 'a'.repeat(64) },
      ]
    })

    expect(await checkLicenseFiles(pin, dir)).toEqual([`${join(dir, 'LICENSE.md')} is missing`])

    await writeFile(join(dir, 'LICENSE.md'), 'abc')
    await writeFile(join(dir, 'COPYING.LGPLv3'), 'licence text.')
    expect(await checkLicenseFiles(pin, dir)).toEqual(
      [
        `${join(dir, 'LICENSE.md')} is not the licence text that the pin lists`,
        `${join(dir, 'COPYING.LGPLv3')} is not the licence text that the pin lists`,
      ].sort((a, b) => (a.includes('COPYING') ? -1 : b.includes('COPYING') ? 1 : 0)),
    )
  })

  it('refuses a pin with a repeated or malformed licence entry', () => {
    const pinJson = (licenseFiles: unknown): unknown =>
      makePinJson([fixture], (json) => {
        json.licenseFiles = licenseFiles
      })
    const entry = { path: 'A', bytes: 1, sha256: 'a'.repeat(64) }

    expect(() => parsePin(pinJson('x'))).toThrow(/invalid licenseFiles/)
    expect(() => parsePin(pinJson(['x']))).toThrow(/licenseFiles\[0\]/)
    expect(() => parsePin(pinJson([entry, entry]))).toThrow(/duplicate licenseFiles A/)
  })
})

// ---------------------------------------------------------------------------------------------
// -version smoke test
// ---------------------------------------------------------------------------------------------

describe('smokeTest and parseVersionOutput', () => {
  const pin = pinOf([makeFixture('win32-x64', 'zip')])
  const platform = platformOf(pin, 'win32-x64')
  const banner = (
    tool: string,
    extra: Partial<{ version: string; configuration: string }> = {},
  ): string =>
    [
      `${tool} version ${extra.version ?? VERSION} Copyright (c) 2000-2026 the FFmpeg developers`,
      'built with gcc 16.2.0',
      `configuration: ${extra.configuration ?? CONFIGURE}`,
      'libavutil      61. 19.100 / 61. 19.100',
    ].join('\n')

  const answering =
    (text: (command: string) => string, code: number | null = 0, error?: string) =>
    (command: string): Promise<VersionRun> =>
      Promise.resolve({ stdout: text(command), stderr: '', code, error })

  it('reads the tool, the version and the configure line of a banner', () => {
    expect(parseVersionOutput(`${banner('ffprobe')}\r\n`)).toEqual({
      tool: 'ffprobe',
      version: VERSION,
      configuration: CONFIGURE,
    })
    expect(parseVersionOutput('nonsense')).toEqual({
      tool: undefined,
      version: undefined,
      configuration: undefined,
    })
  })

  it('passes binaries that print the pinned version and configure line', async () => {
    const run = answering((command) => banner(command.includes('ffprobe') ? 'ffprobe' : 'ffmpeg'))

    const result = await smokeTest(platform, 'dir', { run })

    expect(result.ok).toBe(true)
    expect(result.reports).toEqual([
      `ffmpeg.exe: ${VERSION} (LGPL v3 or later)`,
      `ffprobe.exe: ${VERSION} (LGPL v3 or later)`,
    ])
  })

  it.each([
    ['exits with an error', answering(() => '', 3), /-version failed \(exit code 3\)/],
    [
      'cannot be started',
      answering(() => '', null, 'spawn ENOENT'),
      /-version failed \(spawn ENOENT\)/,
    ],
    [
      'prints another version',
      answering((c) => banner(c.includes('ffprobe') ? 'ffprobe' : 'ffmpeg', { version: 'n1.0' })),
      /version n1\.0, the pin says/,
    ],
    [
      'prints another configure line',
      answering((c) =>
        banner(c.includes('ffprobe') ? 'ffprobe' : 'ffmpeg', {
          configuration: '--enable-version3',
        }),
      ),
      /configure line differs/,
    ],
    [
      'prints a GPL configure line',
      answering((c) =>
        banner(c.includes('ffprobe') ? 'ffprobe' : 'ffmpeg', {
          configuration: `${CONFIGURE} --enable-gpl`,
        }),
      ),
      /has --enable-gpl or --enable-nonfree/,
    ],
    ['is the wrong tool', answering(() => banner('ffplay')), /prints "\?" instead of ffmpeg/],
  ])('fails binaries that %s', async (_name, run, pattern) => {
    const result = await smokeTest(platform, 'dir', { run })

    expect(result.ok).toBe(false)
    expect(result.problems.join('\n')).toMatch(pattern)
  })

  it.skipIf(process.platform === 'win32')(
    'runs a real process and reads what it prints',
    async () => {
      const fixture = makeFixture('linux-x64', 'tar.gz')
      const linux = platformOf(pinOf([fixture]), 'linux-x64')
      const dir = await makeRoot()
      for (const tool of ['ffmpeg', 'ffprobe']) {
        const script = `#!/bin/sh\ncat <<'EOF'\n${banner(tool)}\nEOF\n`
        await writeFile(join(dir, tool), script, { mode: 0o755 })
      }

      const result = await smokeTest(linux, dir)

      expect(result).toMatchObject({ ok: true, problems: [] })
    },
  )

  it('reports a binary that does not exist', async () => {
    const result = await smokeTest(platform, join(await makeRoot(), 'nowhere'))

    expect(result.ok).toBe(false)
    expect(result.problems[0]).toMatch(/ffmpeg\.exe: -version failed/)
  })

  it('checks a package for ffmpeg only, and wants ffprobe left out of it', async () => {
    const dir = await makeRoot()
    const run = vi.fn(answering(() => banner('ffmpeg')))

    const result = await smokeTest(platform, dir, { run, packaged: true })

    expect(result).toMatchObject({ ok: true, problems: [] })
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0]?.[0]).toBe(join(dir, 'ffmpeg.exe'))
    expect(result.reports).toEqual([
      `ffmpeg.exe: ${VERSION} (LGPL v3 or later)`,
      'ffprobe.exe: left out of the package, as it should be',
    ])
  })

  it('fails a package that still carries ffprobe', async () => {
    const dir = await makeRoot()
    await writeFile(join(dir, 'ffprobe.exe'), 'x')

    const result = await smokeTest(platform, dir, {
      run: answering(() => banner('ffmpeg')),
      packaged: true,
    })

    expect(result.ok).toBe(false)
    expect(result.problems).toEqual([
      'ffprobe.exe: the package must not carry it (the app never runs ffprobe)',
    ])
  })
})

// ---------------------------------------------------------------------------------------------
// The CLI
// ---------------------------------------------------------------------------------------------

describe('main', () => {
  const win = makeFixture('win32-x64', 'zip')
  const linux = makeFixture('linux-x64', 'tar.gz')

  interface Setup {
    pinFile: string
    source: string
    out: string
    licenses: string
    args: string[]
    lines: string[]
    warnings: string[]
    run: (extra?: string[]) => Promise<number>
  }

  async function setup(
    options: {
      fixtures?: Fixture[]
      licenseFiles?: boolean
      edit?: (json: Record<string, unknown>) => void
    } = {},
  ): Promise<Setup> {
    const fixtures = options.fixtures ?? [win, linux]
    const root = await makeRoot()
    const licenses = join(root, 'licenses')
    await mkdir(licenses)
    await writeFile(join(licenses, 'COPYING.LGPLv3'), LICENSE_TEXT)
    const pinFile = join(root, 'VERSION.json')
    await writeFile(
      pinFile,
      JSON.stringify(
        makePinJson(fixtures, (json) => {
          if (options.licenseFiles !== false) {
            json.licenseFiles = [
              { path: 'COPYING.LGPLv3', bytes: LICENSE_TEXT.length, sha256: sha256(LICENSE_TEXT) },
            ]
          }
          options.edit?.(json)
        }),
      ),
    )
    const source = await sourceFolder(fixtures)
    const out = join(root, 'bin')
    const lines: string[] = []
    const warnings: string[] = []
    const base = ['--pin', pinFile, '--source', source, '--out', out, '--licenses', licenses]
    return {
      pinFile,
      source,
      out,
      licenses,
      args: base,
      lines,
      warnings,
      run: (extra = []) =>
        main([...base, ...extra], {
          log: (line) => lines.push(line),
          warn: (line) => warnings.push(line),
        }),
    }
  }

  it('prints its usage for --help', async () => {
    const lines: string[] = []

    expect(await main(['--help'], { log: (line) => lines.push(line) })).toBe(0)

    expect(lines.join('\n')).toMatch(/Usage: node scripts\/fetch-ffmpeg\.mjs/)
  })

  it('installs the targets that were asked for, and --all installs every one that has a build', async () => {
    const one = await setup()
    expect(await one.run(['--target', 'win32-x64'])).toBe(0)
    expect(await listDir(one.out)).toEqual(['win32-x64'])
    expect(one.lines.at(-1)).toBe(`win32-x64: installed in ${join(one.out, 'win32-x64')}`)

    const all = await setup()
    expect(await all.run(['--all'])).toBe(0)
    expect(await listDir(all.out)).toEqual(['linux-x64', 'win32-x64'])
  })

  it("defaults to this machine's target", async () => {
    const host = `${process.platform}-${process.arch}`
    const fixture = makeFixture(host, host.startsWith('win32') ? 'zip' : 'tar.gz')
    const here = await setup({ fixtures: [fixture] })

    expect(await here.run()).toBe(0)

    expect(await listDir(here.out)).toEqual([host])
  })

  it('checks what is installed against the pin, and reports a difference with exit code 1', async () => {
    const s = await setup()
    await s.run(['--target', 'win32-x64'])

    expect(await s.run(['--check', '--target', 'win32-x64'])).toBe(0)
    expect(s.lines.at(-1)).toBe('win32-x64: up to date')

    await writeFile(join(s.out, 'win32-x64', 'ffmpeg.exe'), 'tampered')
    expect(await s.run(['--check', '--target', 'win32-x64'])).toBe(1)
    expect(s.lines.at(-1)).toMatch(/NOT installed or modified \(ffmpeg\.exe differs from the pin\)/)
  })

  it('keeps an archive for a mirror with --download-only, and installs nothing', async () => {
    const s = await setup()
    const mirror = join(await makeRoot(), 'mirror')

    expect(await s.run(['--download-only', mirror, '--target', 'win32-x64'])).toBe(0)

    expect(await listDir(mirror)).toEqual([win.asset])
    await expect(stat(s.out)).rejects.toThrow(/ENOENT/)
  })

  it("runs --smoke on this machine's target only, and reports a binary that fails", async () => {
    const s = await setup()

    await expectFetchError(
      s.run(['--smoke', '--target', process.platform === 'win32' ? 'linux-x64' : 'win32-x64']),
      /only works for this machine's own target/,
      2,
    )

    const host = `${process.platform}-${process.arch}`
    const fixture = makeFixture(host, host.startsWith('win32') ? 'zip' : 'tar.gz')
    const here = await setup({ fixtures: [fixture] })
    await here.run()
    expect(await here.run(['--smoke'])).toBe(1)
    expect(here.warnings.join('\n')).toMatch(/-version failed/)
  })

  it('skips a target with no build under --allow-missing, and stops at it otherwise', async () => {
    const s = await setup()

    expect(await s.run(['--target', 'darwin-arm64', '--allow-missing'])).toBe(0)
    expect(s.warnings[0]).toMatch(/darwin-arm64: skipped, no LGPL ffmpeg build is recorded/)

    await expectFetchError(s.run(['--target', 'darwin-arm64']), /no LGPL ffmpeg build/, 2)
  })

  it('stops before it downloads anything when the licence texts do not match the pin', async () => {
    const s = await setup()
    await writeFile(join(s.licenses, 'COPYING.LGPLv3'), 'edited')

    await expectFetchError(s.run(['--target', 'win32-x64']), /licence files do not match the pin/)

    await expect(stat(s.out)).rejects.toThrow(/ENOENT/)
  })

  it('skips the licence check for --smoke and --download-only, and when the pin lists none', async () => {
    const none = await setup({ licenseFiles: false })
    expect(await none.run(['--target', 'win32-x64'])).toBe(0)

    const s = await setup()
    await rm(join(s.licenses, 'COPYING.LGPLv3'))
    expect(
      await s.run(['--download-only', join(s.out, '..', 'mirror'), '--target', 'win32-x64']),
    ).toBe(0)
  })

  it.each([
    [['--target', 'plan9-mips'], /unknown target plan9-mips/],
    [['--check', '--smoke'], /only one of --check, --smoke and --download-only/],
    [['--check', '--download-only', 'x'], /only one of/],
  ])('refuses the arguments %j with exit code 2', async (args, pattern) => {
    const s = await setup()

    await expectFetchError(s.run(args), pattern, 2)
  })

  it('stops with exit code 2 at a pin file that is missing or not JSON', async () => {
    const s = await setup()
    const broken = join(await makeRoot(), 'VERSION.json')
    await writeFile(broken, '{ nope')

    await expectFetchError(main(['--pin', join(s.out, 'nothing.json')]), /pin file not found/, 2)
    await expectFetchError(main(['--pin', broken]), /pin file is not valid JSON/, 2)
  })

  describe('as a process', () => {
    function run(args: string[]): { status: number | null; stdout: string; stderr: string } {
      const result = spawnSync(process.execPath, [SCRIPT, ...args], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 60_000,
      })
      return { status: result.status, stdout: result.stdout, stderr: result.stderr }
    }

    it('exits with 0 after an install, and 1 with the mismatch on stderr when the archive is wrong', async () => {
      const s = await setup()
      const ok = run([...s.args, '--target', 'win32-x64'])
      expect(ok).toMatchObject({ status: 0, stderr: '' })
      expect(ok.stdout).toMatch(/win32-x64: installed in /)

      const root = await makeRoot()
      const bad = makeFixture('win32-x64', 'zip')
      const source = await sourceFolder([bad])
      await writeFile(join(source, bad.asset), Buffer.concat([bad.archive, Buffer.from('?')]))
      const pinFile = join(root, 'VERSION.json')
      await writeFile(pinFile, JSON.stringify(makePinJson([bad])))
      const failed = run([
        '--pin',
        pinFile,
        '--source',
        source,
        '--out',
        join(root, 'bin'),
        '--licenses',
        s.licenses,
        '--target',
        'win32-x64',
      ])

      expect(failed.status).toBe(1)
      expect(failed.stderr).toMatch(/^fetch-ffmpeg: .*SHA-256 mismatch/)
      await expect(stat(join(root, 'bin', 'win32-x64'))).rejects.toThrow(/ENOENT/)
    })

    it('exits with 2 for an unknown option and for a target that has no build', async () => {
      const s = await setup()

      const unknown = run(['--nope'])
      expect(unknown.status).toBe(2)
      expect(unknown.stderr).toMatch(/Unknown option '--nope'/)
      expect(unknown.stderr).toMatch(/Usage: node scripts\/fetch-ffmpeg\.mjs/)

      const missing = run([...s.args, '--target', 'darwin-arm64'])
      expect(missing.status).toBe(2)
      expect(missing.stderr).toMatch(/no LGPL ffmpeg build is recorded for darwin-arm64/)
    })
  })
})

// ---------------------------------------------------------------------------------------------
// What is committed
// ---------------------------------------------------------------------------------------------

describe('the committed pin and licence files', () => {
  async function committedPin(): Promise<{ raw: Record<string, unknown>; pin: Pin }> {
    const raw = JSON.parse(await readFile(DEFAULT_PIN_FILE, 'utf8')) as Record<string, unknown>
    return { raw, pin: parsePin(raw) }
  }

  it('parses, and has an LGPL build for every target that can have one', async () => {
    const { pin } = await committedPin()

    const available = TARGET_KEYS.filter((key) => pin.platforms[key]?.available === true)
    expect(available).toEqual(['win32-x64', 'win32-arm64', 'linux-x64', 'linux-arm64'])
    expect(pin.platforms['darwin-arm64']).toMatchObject({ available: false })
    expect(pin.platforms['darwin-x64']).toMatchObject({ available: false })
  })

  it('names one release throughout, with the version that its binaries print', async () => {
    const { pin } = await committedPin()

    for (const key of TARGET_KEYS) {
      const platform = pin.platforms[key]
      if (platform?.available !== true) continue
      expect(platform.embeddedVersion, key).toBe(`${pin.describe}-${pin.buildExtraVersion}`)
      expect(platform.configureLine, key).toContain(`--extra-version=${pin.buildExtraVersion}`)
      expect(platform.asset, key).toContain(pin.describe)
      expect(platform.asset, key).toBe(`${platform.topDirectory}.${platform.format}`)
      expect(platform.url, key).toContain(`/releases/download/${pin.release}/`)
      expect(platform.enableVersion3, key).toBe(true)
    }
  })

  it('has no GPL or nonfree flag in any configure line, and the pin says that it accepts LGPL v3', async () => {
    const { pin, raw } = await committedPin()

    for (const key of TARGET_KEYS) {
      const platform = pin.platforms[key]
      if (platform?.available === true) {
        expect(platform.configureLine, key).not.toMatch(/--enable-(gpl|nonfree)/)
      }
    }
    expect((raw.licenseAssessment as Record<string, unknown>).effective).toBe('LGPL v3 or later')
  })

  it('ships the licence texts that it lists, byte for byte', async () => {
    const { pin } = await committedPin()

    expect(pin.licenseFiles.map((file) => file.path)).toEqual([
      'COPYING.LGPLv3',
      'COPYING.GPLv3',
      'LICENSE.md',
    ])
    expect(await checkLicenseFiles(pin, DEFAULT_LICENSES_DIR)).toEqual([])
  })

  it('has a notice that follows the pin, so that a re-pin cannot leave it behind', async () => {
    const { pin } = await committedPin()
    const notice = await readFile(join(DEFAULT_LICENSES_DIR, 'NOTICE.txt'), 'utf8')
    // The configure lines are wrapped in the notice, so the text is compared with its white space
    // folded: a line break and its indent stand for the one space that they replace.
    const flat = notice.replace(/\s+/g, ' ')

    expect(notice).toContain(pin.release)
    expect(notice).toContain(pin.describe)
    expect(notice).toContain(pin.sourceCommit)
    for (const key of TARGET_KEYS) {
      const platform = pin.platforms[key]
      if (platform?.available !== true) continue
      expect(notice, key).toContain(platform.asset)
      expect(notice, key).toContain(platform.sha256)
      for (const binary of platform.binaries) expect(notice, key).toContain(binary.sha256)
      expect(flat, key).toContain(platform.configureLine)
    }
  })
})
