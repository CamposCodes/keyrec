#!/usr/bin/env node
// gen-media: the deterministic generators of the shared test corpus (docs/plan/05-test-strategy.md,
// section 13), and the command that writes them. Plain JavaScript with integer arithmetic wherever
// the bytes depend on it, no clock, no random numbers and no network: the same call gives the same
// bytes on every OS and Node version. tests/unit/test-fixtures.test.ts holds every output to the
// SHA-256 recorded in tests/fixtures/catalog.json.
//
// Usage: node scripts/test-fixtures/gen-media.mjs [--update] [name...]
//   (no option)  writes each generated fixture that is missing and checks the ones already on
//                disk against the catalog. Exit code 1 on a mismatch.
//   --update     writes the files again and records their size and SHA-256 in the catalog. Run it
//                after changing a generator, and commit the result.
//   name         only these entries, by their path in the catalog, such as media/bars-640x360-30.y4m
//
// The bars video is about 31 MB, over the 5 MB budget for committed fixtures, so it is not committed
// (tests/fixtures/media/.gitignore). Whatever needs it, such as the Playwright fixtures that pass it
// to Chromium, runs this command first or calls `ensureFixtures`.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const FIXTURES_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'tests',
  'fixtures',
)

/** @param {Uint8Array} data */
export function sha256(data) {
  return createHash('sha256').update(data).digest('hex')
}

// --- tone ---------------------------------------------------------------------------------------

const PCM16_FULL_SCALE = 32767

/** The 44-byte header of a canonical PCM WAV file. */
function wavHeader({ dataBytes, sampleRate, channels, bitsPerSample }) {
  const blockAlign = (channels * bitsPerSample) / 8
  const header = Buffer.alloc(44)
  header.write('RIFF', 0, 'latin1')
  header.writeUInt32LE(36 + dataBytes, 4)
  header.write('WAVE', 8, 'latin1')
  header.write('fmt ', 12, 'latin1')
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(channels, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * blockAlign, 28)
  header.writeUInt16LE(blockAlign, 32)
  header.writeUInt16LE(bitsPerSample, 34)
  header.write('data', 36, 'latin1')
  header.writeUInt32LE(dataBytes, 40)
  return header
}

/**
 * A mono 16-bit PCM sine. `peakDbfs` is its peak level and, by the AES17 convention the meter
 * uses (src/capture-renderer/audio/meter-core.ts), also its RMS level: a sine at -20 dBFS has the
 * peak 0.1 and reads -20 dBFS RMS. (A plain 20*log10(rms) would read it at -23 dBFS.)
 *
 * The phase of sample n is taken as ((frequency * n) mod sampleRate) / sampleRate of a turn, an
 * exact integer ratio, so that no rounding error piles up over the 480000 samples of the default.
 *
 * @param {{ seconds?: number, sampleRate?: number, frequency?: number, peakDbfs?: number }} [options]
 */
export function makeToneWav({
  seconds = 10,
  sampleRate = 48_000,
  frequency = 1_000,
  peakDbfs = -20,
} = {}) {
  const frames = Math.round(seconds * sampleRate)
  const peak = 10 ** (peakDbfs / 20) * PCM16_FULL_SCALE
  const data = Buffer.alloc(frames * 2)
  for (let n = 0; n < frames; n += 1) {
    const phase = (frequency * n) % sampleRate
    data.writeInt16LE(Math.round(peak * Math.sin((2 * Math.PI * phase) / sampleRate)), n * 2)
  }
  return Buffer.concat([
    wavHeader({ dataBytes: data.length, sampleRate, channels: 1, bitsPerSample: 16 }),
    data,
  ])
}

// --- colour bars --------------------------------------------------------------------------------

// 75% colour bars from left to right, as 8-bit RGB. 0.75 * 255 = 191.
const BARS = [
  [191, 191, 191], // white
  [191, 191, 0], // yellow
  [0, 191, 191], // cyan
  [0, 191, 0], // green
  [191, 0, 191], // magenta
  [191, 0, 0], // red
  [0, 0, 191], // blue
  [0, 0, 0], // black
]

/** Full-range 8-bit RGB to limited-range BT.601 Y'CbCr, in integers. */
function rgbToYuv([r, g, b]) {
  return [
    ((66 * r + 129 * g + 25 * b + 128) >> 8) + 16,
    ((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128,
    ((112 * r - 94 * g - 18 * b + 128) >> 8) + 128,
  ]
}

const LUMA_BLACK = 16
const LUMA_WHITE = 235
const CHROMA_NEUTRAL = 128

// A 3x5 font for the digits of the frame counter. One row per string, '1' is ink.
const DIGITS = {
  0: ['111', '101', '101', '101', '111'],
  1: ['010', '110', '010', '010', '111'],
  2: ['111', '001', '111', '100', '111'],
  3: ['111', '001', '111', '001', '111'],
  4: ['101', '101', '111', '001', '001'],
  5: ['111', '100', '111', '001', '111'],
  6: ['111', '100', '111', '101', '111'],
  7: ['111', '001', '001', '010', '010'],
  8: ['111', '101', '111', '101', '111'],
  9: ['111', '101', '111', '001', '111'],
}
const DIGIT_SCALE = 8
const DIGIT_COLUMNS = 3
const DIGIT_ROWS = 5

/**
 * Colour bars over a black strip that carries the frame number in white, as raw YUV 4:2:0 in a
 * YUV4MPEG2 stream (what Chromium's --use-file-for-fake-video-capture reads). The number is
 * painted on the luma plane only: black and white both have neutral chroma. Width and height must
 * be multiples of 8.
 *
 * @param {{ width?: number, height?: number, fps?: number, seconds?: number }} [options]
 */
export function makeBarsY4m({ width = 640, height = 360, fps = 30, seconds = 3 } = {}) {
  if (width % 8 !== 0 || height % 8 !== 0) {
    throw new RangeError(`width and height must be multiples of 8, got ${width}x${height}`)
  }
  const frames = Math.round(fps * seconds)
  const lumaSize = width * height
  const chromaSize = (width / 2) * (height / 2)
  const frameSize = lumaSize + 2 * chromaSize
  const barsHeight = (height * 3) / 4

  // The picture without the number.
  const base = Buffer.alloc(frameSize)
  base.fill(LUMA_BLACK, 0, lumaSize)
  base.fill(CHROMA_NEUTRAL, lumaSize)
  const bars = BARS.map(rgbToYuv)
  for (let x = 0; x < width; x += 1) {
    const [y, u, v] = bars[Math.floor((x * bars.length) / width)]
    for (let row = 0; row < barsHeight; row += 1) base[row * width + x] = y
    for (let row = 0; row < barsHeight / 2; row += 1) {
      if (x % 2 === 0) {
        base[lumaSize + row * (width / 2) + x / 2] = u
        base[lumaSize + chromaSize + row * (width / 2) + x / 2] = v
      }
    }
  }

  const digitWidth = DIGIT_COLUMNS * DIGIT_SCALE
  const digitHeight = DIGIT_ROWS * DIGIT_SCALE
  const left = 16
  const top = barsHeight + (height - barsHeight - digitHeight) / 2
  const header = Buffer.from(
    `YUV4MPEG2 W${width} H${height} F${fps}:1 Ip A1:1 C420jpeg\n`,
    'latin1',
  )
  const tag = Buffer.from('FRAME\n', 'latin1')
  const out = Buffer.allocUnsafe(header.length + frames * (tag.length + frameSize))
  let offset = header.copy(out)

  for (let frame = 0; frame < frames; frame += 1) {
    offset += tag.copy(out, offset)
    base.copy(out, offset)
    const label = String(frame).padStart(3, '0')
    for (let index = 0; index < label.length; index += 1) {
      const glyph = DIGITS[label[index]]
      const x0 = left + index * (digitWidth + DIGIT_SCALE)
      for (let row = 0; row < DIGIT_ROWS; row += 1) {
        for (let column = 0; column < DIGIT_COLUMNS; column += 1) {
          if (glyph[row][column] !== '1') continue
          for (let dy = 0; dy < DIGIT_SCALE; dy += 1) {
            const start =
              offset + (top + row * DIGIT_SCALE + dy) * width + x0 + column * DIGIT_SCALE
            out.fill(LUMA_WHITE, start, start + DIGIT_SCALE)
          }
        }
      }
    }
    offset += frameSize
  }
  return out
}

// --- fake model ---------------------------------------------------------------------------------

/**
 * Pseudo-random bytes that are the same on every run: the SHAKE256 extendable-output function
 * (FIPS 202) of the seed, stretched to the length. A stand-in for a model file in the downloader
 * tests (TRX-05), where only the size and the hash matter. It is not a valid ggml file.
 *
 * @param {{ bytes?: number, seed?: string }} [options]
 */
export function makeFakeModel({ bytes = 1024 * 1024, seed = 'keyrec-fake-model-v1' } = {}) {
  return createHash('shake256', { outputLength: bytes }).update(seed).digest()
}

// --- truncated webm -----------------------------------------------------------------------------

const CLUSTER_ID = Buffer.from([0x1f, 0x43, 0xb6, 0x75])

/** Reads an EBML variable-length integer (a size) at `offset`. */
function readEbmlSize(buffer, offset) {
  const first = buffer[offset]
  let length = 1
  while (length <= 8 && (first & (0x80 >> (length - 1))) === 0) length += 1
  if (length > 8) throw new Error(`invalid EBML size at byte ${offset}`)
  let value = first & (0xff >> length)
  for (let i = 1; i < length; i += 1) value = value * 256 + buffer[offset + i]
  return { length, value }
}

/**
 * Cuts a WebM file in the middle of the Cluster that lies 60% of the way through its clusters, the
 * way a crash does: the Segment and Cluster sizes still promise more than the file has, and there is
 * no index at the end. That is the input the recover job (CAP-07) and the crash recovery (CAP-12)
 * have to cope with.
 *
 * @param {Uint8Array} webm  a complete WebM file with known cluster sizes and at least two clusters
 */
export function truncateWebmMidCluster(webm) {
  const buffer = Buffer.from(webm)
  const clusters = []
  for (let at = buffer.indexOf(CLUSTER_ID); at !== -1; at = buffer.indexOf(CLUSTER_ID, at + 1)) {
    const { length, value } = readEbmlSize(buffer, at + CLUSTER_ID.length)
    const payload = at + CLUSTER_ID.length + length
    if (payload + value <= buffer.length) clusters.push({ payload, size: value })
  }
  if (clusters.length < 2) throw new Error('the file needs at least two clusters to cut inside one')
  const cut = clusters[Math.floor(clusters.length * 0.6)]
  return buffer.subarray(0, cut.payload + Math.floor(cut.size / 2))
}

// --- catalog ------------------------------------------------------------------------------------

/**
 * What each generated catalog entry is made from. `read` gives the bytes of another fixture, by its
 * path in the catalog, for the entries that are derived from one.
 *
 * @type {Record<string, (read: (path: string) => Uint8Array) => Uint8Array>}
 */
export const GENERATORS = {
  'tone-wav': () => makeToneWav(),
  'bars-y4m': () => makeBarsY4m(),
  'fake-model': () => makeFakeModel(),
  'truncated-webm': (read) => truncateWebmMidCluster(read('media/sample.webm')),
}

export function readCatalog(dir = FIXTURES_DIR) {
  return JSON.parse(readFileSync(join(dir, 'catalog.json'), 'utf8'))
}

/** Reads a fixture, by its path in the catalog, from the fixtures folder. */
export function readFixture(path, dir = FIXTURES_DIR) {
  return readFileSync(join(dir, path))
}

/**
 * Makes sure the generated fixtures are on disk and match the catalog.
 *
 * @param {{ dir?: string, names?: string[], update?: boolean, log?: (line: string) => void }} [options]
 * @returns {{ written: string[], ok: string[], failed: string[] }}
 */
export function ensureFixtures({
  dir = FIXTURES_DIR,
  names = [],
  update = false,
  log = () => undefined,
} = {}) {
  const catalog = readCatalog(dir)
  const result = { written: [], ok: [], failed: [] }
  const generated = Object.entries(catalog.fixtures).filter(
    ([path, entry]) =>
      entry.generator !== undefined && (names.length === 0 || names.includes(path)),
  )
  for (const name of names) {
    if (!generated.some(([path]) => path === name)) {
      log(`FAIL ${name}: not a generated entry of the catalog`)
      result.failed.push(name)
    }
  }

  let changed = false
  for (const [path, entry] of generated) {
    const generate = GENERATORS[entry.generator]
    if (generate === undefined) {
      log(`FAIL ${path}: no generator called "${entry.generator}"`)
      result.failed.push(path)
      continue
    }
    const file = join(dir, path)
    const bytes = generate((other) => readFixture(other, dir))
    const hash = sha256(bytes)

    if (update) {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, bytes)
      Object.assign(entry, { bytes: bytes.length, sha256: hash })
      changed = true
      result.written.push(path)
      log(`wrote ${path} (${bytes.length} bytes, sha256 ${hash})`)
      continue
    }

    if (bytes.length !== entry.bytes || hash !== entry.sha256) {
      log(
        `FAIL ${path}: the generator no longer gives the bytes of the catalog (run with --update)`,
      )
      result.failed.push(path)
      continue
    }
    if (!existsSync(file)) {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, bytes)
      result.written.push(path)
      log(`wrote ${path}`)
    } else if (sha256(readFileSync(file)) !== hash) {
      log(
        `FAIL ${path}: the file on disk differs from the catalog (run with --update to replace it)`,
      )
      result.failed.push(path)
    } else {
      result.ok.push(path)
      log(`ok ${path}`)
    }
  }

  if (changed) writeFileSync(join(dir, 'catalog.json'), `${JSON.stringify(catalog, null, 2)}\n`)
  return result
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const names = args.filter((arg) => !arg.startsWith('--'))
  const unknown = args.filter((arg) => arg.startsWith('--') && arg !== '--update')
  if (unknown.length > 0) {
    console.error(`unknown option ${unknown.join(', ')}. Usage: gen-media.mjs [--update] [name...]`)
    process.exit(2)
  }
  const { failed } = ensureFixtures({
    names,
    update: args.includes('--update'),
    log: (line) => {
      console.log(line)
    },
  })
  process.exit(failed.length === 0 ? 0 : 1)
}
