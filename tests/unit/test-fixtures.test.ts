import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  FIXTURES_DIR,
  GENERATORS,
  makeBarsY4m,
  makeFakeModel,
  makeToneWav,
  readCatalog,
  readFixture,
  sha256,
  truncateWebmMidCluster,
} from '../../scripts/test-fixtures/gen-media.mjs'

// The shared fixture corpus (docs/plan/05-test-strategy.md section 13): the generators are
// deterministic, every file in the corpus is the one the catalog describes, and the corpus stays
// under its size budget. To change a generator, run
//   node scripts/test-fixtures/gen-media.mjs --update
// and commit the files and tests/fixtures/catalog.json it rewrites.

const catalog = readCatalog()
const entries = Object.entries(catalog.fixtures)

/** Committed fixtures may not take more than this together (05 section 13). */
const BUDGET_BYTES = 5 * 1024 * 1024

function dbfs(amplitude: number): number {
  return 20 * Math.log10(amplitude)
}

interface Wav {
  channels: number
  sampleRate: number
  bitsPerSample: number
  dataBytes: number
  samples: Int16Array
}

function readWav(wav: Buffer): Wav {
  expect(wav.toString('latin1', 0, 4)).toBe('RIFF')
  expect(wav.toString('latin1', 8, 16)).toBe('WAVEfmt ')
  expect(wav.readUInt32LE(4)).toBe(wav.length - 8)
  expect(wav.readUInt32LE(16)).toBe(16)
  expect(wav.readUInt16LE(20)).toBe(1)
  expect(wav.toString('latin1', 36, 40)).toBe('data')
  const channels = wav.readUInt16LE(22)
  const sampleRate = wav.readUInt32LE(24)
  const bitsPerSample = wav.readUInt16LE(34)
  expect(wav.readUInt32LE(28)).toBe((sampleRate * channels * bitsPerSample) / 8)
  expect(wav.readUInt16LE(32)).toBe((channels * bitsPerSample) / 8)
  const dataBytes = wav.readUInt32LE(40)
  expect(wav.length).toBe(44 + dataBytes)
  const samples = new Int16Array(dataBytes / 2)
  for (let i = 0; i < samples.length; i += 1) samples[i] = wav.readInt16LE(44 + i * 2)
  return { channels, sampleRate, bitsPerSample, dataBytes, samples }
}

describe('makeToneWav', () => {
  const wav = makeToneWav()
  const { samples, ...format } = readWav(wav)

  it('is a 10 s, 48 kHz, mono, 16-bit PCM file with a canonical 44-byte header', () => {
    expect(format).toEqual({
      channels: 1,
      sampleRate: 48_000,
      bitsPerSample: 16,
      dataBytes: 960_000,
    })
    expect(wav.length).toBe(960_044)
    expect(samples).toHaveLength(480_000)
  })

  it('has a peak of -20 dBFS and, sine-calibrated (AES17), an RMS of -20 dBFS', () => {
    let peak = 0
    let sumOfSquares = 0
    for (const sample of samples) {
      peak = Math.max(peak, Math.abs(sample))
      sumOfSquares += (sample / 32768) ** 2
    }
    const rms = dbfs(Math.sqrt(sumOfSquares / samples.length))

    expect(dbfs(peak / 32768)).toBeCloseTo(-20, 1)
    // AES17: a full-scale sine reads 0 dBFS RMS, so add the 3.01 dB that a plain RMS lacks.
    expect(rms + 10 * Math.log10(2)).toBeCloseTo(-20, 1)
    expect(rms).toBeCloseTo(-23.01, 1)
  })

  it('peaks at +3277 and -3277: 0.1 of full scale is the PEAK of the tone, not its RMS (CAP-04)', () => {
    let highest = -Infinity
    let lowest = Infinity
    for (const sample of samples) {
      highest = Math.max(highest, sample)
      lowest = Math.min(lowest, sample)
    }

    expect(highest).toBe(3277)
    expect(lowest).toBe(-3277)
    expect(3277 / 32767).toBeCloseTo(0.1, 4)
  })

  it('repeats exactly every 48 samples (1 kHz at 48 kHz) and is zero at the start', () => {
    let different = 0
    for (let n = 0; n + 48 < samples.length; n += 1) {
      if (samples[n + 48] !== samples[n]) different += 1
    }

    expect(samples[0]).toBe(0)
    expect(different).toBe(0)
  })

  it('crosses zero 2000 times a second', () => {
    let crossings = 0
    for (let n = 1; n <= 48_000; n += 1) {
      const before = (samples[n - 1] ?? 0) < 0
      const now = (samples[n] ?? 0) < 0
      if (before !== now) crossings += 1
    }

    expect(crossings).toBe(2000)
  })

  it('stays clear of every rounding boundary, so another JavaScript engine rounds the same way', () => {
    // A last-bit difference in Math.sin could only change a sample that sits next to a .5.
    const peak = 10 ** (-20 / 20) * 32767
    let nearest = Infinity
    for (let k = 0; k < 48; k += 1) {
      const value = Math.abs(peak * Math.sin((2 * Math.PI * k) / 48))
      nearest = Math.min(nearest, Math.abs((value % 1) - 0.5))
    }
    expect(nearest).toBeGreaterThan(1e-3)
  })

  it('takes its length, rate, frequency and level from the options', () => {
    const quiet = readWav(
      makeToneWav({ seconds: 0.5, sampleRate: 16_000, frequency: 440, peakDbfs: -6 }),
    )

    expect(quiet.sampleRate).toBe(16_000)
    expect(quiet.samples).toHaveLength(8000)
    expect(dbfs(Math.max(...quiet.samples) / 32768)).toBeCloseTo(-6, 1)
  })
})

describe('makeBarsY4m', () => {
  const width = 640
  const height = 360
  const frameBytes = width * height * 1.5
  const video = makeBarsY4m()
  const header = 'YUV4MPEG2 W640 H360 F30:1 Ip A1:1 C420jpeg\n'

  function frame(index: number): Buffer {
    const start = header.length + index * (6 + frameBytes)
    expect(video.toString('latin1', start, start + 6)).toBe('FRAME\n')
    return video.subarray(start + 6, start + 6 + frameBytes)
  }

  it('is a YUV4MPEG2 stream of 90 frames (3 s at 30 fps) of 640x360 4:2:0', () => {
    expect(video.toString('latin1', 0, header.length)).toBe(header)
    expect(video.length).toBe(header.length + 90 * (6 + frameBytes))
    expect(video.toString('latin1', video.length - frameBytes - 6, video.length - frameBytes)).toBe(
      'FRAME\n',
    )
  })

  it('paints eight bars, white first and black last, over a black strip', () => {
    const first = frame(0)
    const lumaAt = (x: number, y: number): number => first[y * width + x] ?? -1

    expect(lumaAt(10, 10)).toBe(180) // white at 75%
    expect(lumaAt(width - 10, 10)).toBe(16) // black
    expect(lumaAt(width - 10, 10)).toBeLessThan(lumaAt(10, 10))
    const columns = new Set(Array.from({ length: 8 }, (_, bar) => lumaAt(bar * 80 + 40, 100)))
    expect(columns.size).toBe(8)
    expect(lumaAt(width - 10, height - 5)).toBe(16) // the strip under the bars
  })

  it('differs from frame to frame only where the frame number is, and no two frames are the same', () => {
    const first = frame(0)
    const second = frame(1)
    const barsBytes = width * 270
    expect(first.subarray(0, barsBytes).equals(second.subarray(0, barsBytes))).toBe(true)
    expect(first.equals(second)).toBe(false)

    const hashes = new Set(Array.from({ length: 90 }, (_, index) => sha256(frame(index))))
    expect(hashes.size).toBe(90)
  })

  it('refuses a size that is not a multiple of 8, and takes its size and length from the options', () => {
    expect(() => makeBarsY4m({ width: 642 })).toThrow(RangeError)
    expect(makeBarsY4m({ width: 64, height: 48, fps: 10, seconds: 0.5 }).length).toBe(
      'YUV4MPEG2 W64 H48 F10:1 Ip A1:1 C420jpeg\n'.length + 5 * (6 + 64 * 48 * 1.5),
    )
  })
})

describe('makeFakeModel', () => {
  it('is 1 MiB, the same on every call and different for another seed', () => {
    const model = makeFakeModel()

    expect(model).toHaveLength(1024 * 1024)
    expect(makeFakeModel().equals(model)).toBe(true)
    expect(makeFakeModel({ seed: 'another' }).equals(model)).toBe(false)
  })

  it('takes its length from the options, also when it is not a multiple of anything', () => {
    expect(makeFakeModel({ bytes: 1000 })).toHaveLength(1000)
    expect(makeFakeModel({ bytes: 0 })).toHaveLength(0)
  })
})

describe('truncateWebmMidCluster', () => {
  const CLUSTER = [0x1f, 0x43, 0xb6, 0x75]

  /** Header bytes, then a cluster per payload, each with a one-byte size (0x80 | length). */
  function fakeWebm(...payloads: number[][]): Buffer {
    return Buffer.from([
      0x1a,
      0x45,
      0xdf,
      0xa3,
      ...payloads.flatMap((payload) => [...CLUSTER, 0x80 | payload.length, ...payload]),
    ])
  }

  it('cuts in the middle of the cluster 60% of the way through, the second of three', () => {
    const webm = fakeWebm([1, 2, 3, 4], [10, 11, 12, 13, 14, 15, 16, 17], [20, 21])

    const cut = truncateWebmMidCluster(webm)

    // header 4 + first cluster 4+1+4 + second cluster id and size 5 + half of its 8 bytes
    expect([...cut]).toEqual([...webm.subarray(0, 4 + 9 + 5 + 4)])
    expect(cut.at(-1)).toBe(13)
  })

  it('picks the cluster by its place among the clusters, not by its place in the file', () => {
    // Ten clusters of 2 bytes: the seventh (index 6) is cut in half.
    const webm = fakeWebm(...Array.from({ length: 10 }, (_, i) => [i * 2, i * 2 + 1]))

    const cut = truncateWebmMidCluster(webm)

    expect(cut).toHaveLength(4 + 6 * 7 + 5 + 1)
    expect(cut.at(-1)).toBe(12)
  })

  it('needs two clusters', () => {
    expect(() => truncateWebmMidCluster(fakeWebm([1, 2]))).toThrow(/at least two clusters/)
    expect(() => truncateWebmMidCluster(Buffer.from([1, 2, 3]))).toThrow(/at least two clusters/)
  })

  it('skips a cluster that says it is longer than the file', () => {
    const webm = Buffer.concat([
      fakeWebm([1, 2], [3, 4]),
      Buffer.from([...CLUSTER, 0x8f, 1]), // promises 15 bytes, has 1
    ])

    expect(truncateWebmMidCluster(webm)).toHaveLength(4 + 7 + 5 + 1)
  })
})

describe('the catalog', () => {
  it('describes every fixture: what it is, its size and its SHA-256', () => {
    expect(catalog.schemaVersion).toBe(1)
    expect(entries.length).toBeGreaterThan(0)
    for (const [path, entry] of entries) {
      expect(path, 'paths use forward slashes').not.toContain('\\')
      expect(entry.description.length, `${path}: description`).toBeGreaterThan(20)
      expect(Number.isInteger(entry.bytes) && entry.bytes > 0, `${path}: bytes`).toBe(true)
      expect(entry.sha256, `${path}: sha256`).toMatch(/^[0-9a-f]{64}$/)
      if (entry.generator === undefined) {
        expect(entry.source, `${path}: a fixture from outside names its source`).toBeTruthy()
        expect(entry.license, `${path}: ... and its license`).toBeTruthy()
        expect(entry.committed, `${path}: ... and is committed`).toBe(true)
      } else {
        expect(GENERATORS, `${path}: generator`).toHaveProperty(entry.generator)
      }
    }
  })

  it.each(entries.filter(([, entry]) => entry.generator !== undefined))(
    'a generator reproduces %s byte for byte',
    (path, entry) => {
      const generate = GENERATORS[entry.generator ?? '']
      const bytes = generate?.((other) => readFixture(other))

      expect(bytes?.length).toBe(entry.bytes)
      expect(sha256(bytes ?? new Uint8Array())).toBe(entry.sha256)
    },
  )

  it.each(entries.filter(([, entry]) => entry.committed))(
    'the committed file %s is the one the catalog describes',
    (path, entry) => {
      const file = join(FIXTURES_DIR, path)
      expect(existsSync(file), `${path} is missing`).toBe(true)
      const bytes = readFileSync(file)

      expect(bytes.length).toBe(entry.bytes)
      expect(sha256(bytes)).toBe(entry.sha256)
    },
  )

  it.each(entries.filter(([, entry]) => !entry.committed))(
    'the generated-on-demand file %s, when it is there, is not a stale one',
    (path, entry) => {
      const file = join(FIXTURES_DIR, path)
      if (!existsSync(file)) return

      expect(
        sha256(readFileSync(file)),
        `${path} is stale: run node scripts/test-fixtures/gen-media.mjs --update ${path}`,
      ).toBe(entry.sha256)
    },
  )
})

describe('media that was not made by a generator', () => {
  const media = (name: string): Buffer => readFixture(`media/${name}`)

  /** The body of the first chunk with this id in a RIFF file. */
  function chunk(wav: Buffer, id: string): Buffer | undefined {
    for (let at = 12; at + 8 <= wav.length;) {
      const size = wav.readUInt32LE(at + 4)
      if (wav.toString('latin1', at, at + 4) === id) return wav.subarray(at + 8, at + 8 + size)
      at += 8 + size + (size % 2)
    }
    return undefined
  }

  it('keeps speech-16k-mono.wav at 16 kHz, mono, 16-bit PCM and 11 s, as whisper-cli wants it', () => {
    const wav = media('speech-16k-mono.wav')
    const format = chunk(wav, 'fmt ')
    const data = chunk(wav, 'data')

    expect(wav.toString('latin1', 8, 12)).toBe('WAVE')
    expect(format?.readUInt16LE(0)).toBe(1) // PCM
    expect(format?.readUInt16LE(2)).toBe(1) // mono
    expect(format?.readUInt32LE(4)).toBe(16_000)
    expect(format?.readUInt16LE(14)).toBe(16)
    expect(data?.length).toBe(11 * 16_000 * 2)
  })

  it('keeps sample.webm a WebM file and sample.mp4 an MP4 file', () => {
    expect(media('sample.webm').subarray(0, 4).toString('hex')).toBe('1a45dfa3')
    expect(media('sample.webm').subarray(0, 64).toString('latin1')).toContain('webm')
    expect(media('sample.mp4').subarray(4, 8).toString('latin1')).toBe('ftyp')
  })

  it('cuts truncated.webm out of the front of sample.webm', () => {
    const whole = media('sample.webm')
    const cut = media('truncated.webm')

    expect(cut.length).toBeLessThan(whole.length)
    expect(cut.length).toBeGreaterThan(whole.length / 2)
    expect(whole.subarray(0, cut.length).equals(cut)).toBe(true)
  })
})

describe('the fixture corpus', () => {
  function sizeOfFiles(dir: string): { path: string; bytes: number }[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
      const path = join(dir, item.name)
      return item.isDirectory()
        ? sizeOfFiles(path)
        : [{ path: relative(FIXTURES_DIR, path).split(sep).join('/'), bytes: statSync(path).size }]
    })
  }

  it('stays under 5 MB, generated-on-demand files not counted', () => {
    const onDemand = new Set(entries.filter(([, entry]) => !entry.committed).map(([path]) => path))
    const committed = sizeOfFiles(FIXTURES_DIR).filter((file) => !onDemand.has(file.path))
    const total = committed.reduce((sum, file) => sum + file.bytes, 0)

    expect(
      total,
      `fixtures take ${total} bytes: ${committed
        .sort((a, b) => b.bytes - a.bytes)
        .slice(0, 3)
        .map((file) => `${file.path} ${file.bytes}`)
        .join(', ')}`,
    ).toBeLessThan(BUDGET_BYTES)
  })

  it('has git keep text fixtures at LF and leave every binary fixture of the catalog alone', () => {
    const attributes = readFileSync(join(FIXTURES_DIR, '.gitattributes'), 'utf8')

    expect(attributes).toMatch(/^\* text=auto eol=lf$/m)
    for (const [path, entry] of entries) {
      if (entry.text === true) continue // text fixtures are covered by text=auto eol=lf
      const extension = path.slice(path.lastIndexOf('.'))
      expect(attributes, `${path} is a binary file: mark *${extension} as binary`).toMatch(
        new RegExp(`^\\*\\${extension} binary$`, 'm'),
      )
    }
  })

  it('lists every fixture file in the catalog', () => {
    // README.md, the git metadata files and the PKG-03 i18n trees (whose own tests read them by
    // folder) are the only files that are not fixtures of the catalog.
    const notFixtures = (path: string): boolean =>
      path === 'README.md' ||
      path === 'catalog.json' ||
      path.endsWith('.gitattributes') ||
      path.endsWith('.gitignore') ||
      path.startsWith('i18n/')
    const onDisk = sizeOfFiles(FIXTURES_DIR)
      .map((file) => file.path)
      .filter((path) => !notFixtures(path))
    const listed = new Set(entries.map(([path]) => path))

    expect(onDisk.filter((path) => !listed.has(path))).toEqual([])
  })

  it('keeps generated-on-demand fixtures out of git', () => {
    const ignored = readFileSync(join(FIXTURES_DIR, 'media', '.gitignore'), 'utf8')
    for (const [path, entry] of entries) {
      if (!entry.committed) expect(ignored, path).toContain(path.replace(/^media\//, ''))
    }
  })
})
