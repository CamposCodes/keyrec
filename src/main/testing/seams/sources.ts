import { deflateSync } from 'node:zlib'
import { TEST_SEAM_MARKER } from '../marker'
import type { CallLog } from '../log'
import { Patches } from '../patch'

// The `sources` seam (docs/plan/05-test-strategy.md, section 5.2): what the screen picker lists, and
// what a screen capture gives back, without a screen. Two parts.
//
// 1. `desktopCapturer.getSources` answers with fake screens and windows (2 and 3 by default) whose
//    thumbnails are small PNGs drawn here, one colour each. The ids look like the real ones
//    (`screen:90001:0`, `window:91001:0`), so a handler that checks their shape accepts them. The
//    thumbnail size that the caller asks for is honoured (148x84 for the picker), and a size of 0 gives
//    an empty image, as Electron does.
//
// 2. The display-media handler that the app registers with `session.setDisplayMediaRequestHandler`
//    (CAP-05) is wrapped. The app's own handler still runs, on the fake sources, so its checks and
//    its choice of source are exercised. The answer is then changed on its way to Electron:
//      - a fake source becomes the requesting frame (`request.frame`), which gives a live video track
//        on every OS and needs no screen recording permission (checked on Electron 45.5.0, with a
//        window that is not shown). The track shows the capture page itself, not bars: the fake
//        camera of `--use-file-for-fake-video-capture` serves getUserMedia only, desktop capture is
//        not replaced by it.
//      - `audio: 'loopback'` is dropped. System audio cannot be faked, and a request for a loopback
//        that the machine lacks would fail the whole stream.
//      - `useSystemPicker` is turned off, so that the macOS 15 picker never opens.
//    A real source, or a frame that the app chose itself, goes through as it is.

const SCREEN_ID_BASE = 90_001
const WINDOW_ID_BASE = 91_001
const WINDOW_NAMES = ['Notes - Document', 'Browser - Docs', 'Terminal']

// ---------------------------------------------------------------------------------------------
// A PNG, drawn
// ---------------------------------------------------------------------------------------------

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, checksum])
}

export type Rgb = readonly [number, number, number]

/** An 8-bit RGB PNG. `pixel(x, y)` gives the colour of each pixel. Deterministic. */
export function encodePng(
  width: number,
  height: number,
  pixel: (x: number, y: number) => Rgb,
): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth
  header[9] = 2 // colour type: RGB
  const stride = 1 + width * 3
  const raw = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y += 1) {
    const row = y * stride // the filter byte, 0, is already there
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = pixel(x, y)
      raw[row + 1 + x * 3] = r
      raw[row + 2 + x * 3] = g
      raw[row + 3 + x * 3] = b
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

const PALETTE: readonly Rgb[] = [
  [66, 133, 244],
  [52, 168, 83],
  [251, 188, 5],
  [234, 67, 53],
  [171, 71, 188],
  [0, 172, 193],
  [255, 112, 67],
  [121, 134, 203],
]

/** A thumbnail: one colour of the palette, a lighter frame, and a darker band that tells two apart. */
export function thumbnailPng(index: number, width: number, height: number): Buffer {
  const base = PALETTE[index % PALETTE.length] ?? PALETTE[0] ?? [0, 0, 0]
  const lighten = (value: number): number => Math.min(255, value + 60)
  const darken = (value: number): number => Math.round(value * 0.7)
  return encodePng(width, height, (x, y) => {
    if (x < 3 || y < 3 || x >= width - 3 || y >= height - 3) {
      return [lighten(base[0]), lighten(base[1]), lighten(base[2])]
    }
    // A diagonal band whose position depends on the index.
    if ((x + y + index * 11) % 40 < 8) return [darken(base[0]), darken(base[1]), darken(base[2])]
    return base
  })
}

/** The size of a thumbnail: the requested box, 16:9 inside it, never bigger than 640x360. */
export function thumbnailSize(requested: unknown): { width: number; height: number } {
  const box =
    typeof requested === 'object' && requested !== null
      ? (requested as { width?: unknown; height?: unknown })
      : {}
  const width = typeof box.width === 'number' ? box.width : 150
  const height = typeof box.height === 'number' ? box.height : 150
  if (width <= 0 || height <= 0) return { width: 0, height: 0 }
  const fitWidth = Math.min(width, Math.floor((height * 16) / 9), 640)
  return { width: fitWidth, height: Math.max(1, Math.floor((fitWidth * 9) / 16)) }
}

// ---------------------------------------------------------------------------------------------
// The fake sources
// ---------------------------------------------------------------------------------------------

/** What the seam needs of Electron's `nativeImage`. */
export interface NativeImageFactory {
  createFromBuffer(buffer: Buffer): unknown
  createEmpty(): unknown
}

/** What `desktopCapturer.getSources` resolves with, for each source. */
export interface FakeSource {
  readonly id: string
  readonly name: string
  readonly display_id: string
  readonly thumbnail: unknown
  readonly appIcon: unknown
}

export interface SourceInfo {
  readonly id: string
  readonly name: string
  readonly kind: 'screen' | 'window'
  readonly display_id: string
}

export interface SourcesOptions {
  readonly screens: number
  readonly windows: number
}

export function listSourceInfo(options: SourcesOptions): SourceInfo[] {
  const screens = Array.from({ length: options.screens }, (_, index): SourceInfo => {
    const id = SCREEN_ID_BASE + index
    return {
      id: `screen:${id}:0`,
      name: `Screen ${index + 1}`,
      kind: 'screen',
      display_id: String(id),
    }
  })
  const windows = Array.from({ length: options.windows }, (_, index): SourceInfo => {
    const id = WINDOW_ID_BASE + index
    return {
      id: `window:${id}:0`,
      name: WINDOW_NAMES[index] ?? `Window ${index + 1}`,
      kind: 'window',
      display_id: '',
    }
  })
  return [...screens, ...windows]
}

// ---------------------------------------------------------------------------------------------
// The display-media handler
// ---------------------------------------------------------------------------------------------

type Streams = Record<string, unknown>
type Callback = (streams: Streams) => void
type DisplayMediaHandler = (request: Record<string, unknown>, callback: Callback) => unknown

/** The part of a session (its prototype) that the seam wraps. */
export interface SessionLike {
  setDisplayMediaRequestHandler(handler: unknown, options?: unknown): void
}

export interface DesktopCapturerLike {
  getSources(options?: unknown): Promise<unknown>
}

export interface SourcesDeps {
  readonly desktopCapturer: DesktopCapturerLike
  readonly nativeImage: NativeImageFactory
  /** The prototype of `Session`, so that every session is covered. */
  readonly session: SessionLike
  readonly log: CallLog
}

export interface DisplayMediaRequestRecord {
  readonly seq: number
  /** What the app's handler asked Electron for. */
  readonly asked: { video: string | null; audio: string | null }
  /** What Electron got. */
  readonly answered: { video: string | null; audio: string | null }
}

export interface SourcesHandle {
  readonly tag: string
  /** The fake sources, as the picker sees them (without the thumbnails). */
  list(): SourceInfo[]
  /** The display-media requests so far. */
  requests(): DisplayMediaRequestRecord[]
}

export interface InstalledSources {
  readonly handle: SourcesHandle
  dispose(): void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function describeStream(stream: unknown): string | null {
  if (typeof stream === 'string') return stream
  if (isRecord(stream)) {
    if (typeof stream['id'] === 'string') return stream['id']
    return 'frame'
  }
  return null
}

export function installSourcesSeam(options: SourcesOptions, deps: SourcesDeps): InstalledSources {
  const patches = new Patches()
  const infos = listSourceInfo(options)
  const fakeIds = new Set(infos.map((info) => info.id))
  const images = new Map<string, unknown>()

  const imageFor = (index: number, size: { width: number; height: number }): unknown => {
    if (size.width === 0 || size.height === 0) return deps.nativeImage.createEmpty()
    const key = `${index}:${size.width}x${size.height}`
    let image = images.get(key)
    if (image === undefined) {
      image = deps.nativeImage.createFromBuffer(thumbnailPng(index, size.width, size.height))
      images.set(key, image)
    }
    return image
  }

  patches.replace(deps.desktopCapturer, 'getSources', (requested?: unknown) => {
    const asked = isRecord(requested) ? requested : {}
    const types = Array.isArray(asked['types'])
      ? (asked['types'] as unknown[])
      : ['screen', 'window']
    const size = thumbnailSize(asked['thumbnailSize'])
    const sources = infos
      .map((info, index): FakeSource | undefined =>
        types.includes(info.kind)
          ? {
              id: info.id,
              name: info.name,
              display_id: info.display_id,
              thumbnail: imageFor(index, size),
              appIcon: null,
            }
          : undefined,
      )
      .filter((source): source is FakeSource => source !== undefined)
    deps.log.record('sources', 'getSources', { types, size, count: sources.length })
    return Promise.resolve(sources)
  })

  const translate = (streams: unknown, request: Record<string, unknown>): Streams => {
    if (!isRecord(streams)) return {}
    const answer: Streams = { ...streams }
    const video = streams['video']
    if (isRecord(video) && typeof video['id'] === 'string' && fakeIds.has(video['id'])) {
      // No frame to capture: refuse, as the app would see if the user had cancelled.
      if (request['frame'] === undefined || request['frame'] === null) return {}
      answer['video'] = request['frame']
    }
    if (answer['audio'] === 'loopback' || answer['audio'] === 'loopbackWithMute') {
      delete answer['audio']
    }
    return answer
  }

  const wrapHandler = (handler: DisplayMediaHandler): DisplayMediaHandler => {
    return (request, callback) =>
      handler(request, (streams) => {
        const answer = translate(streams, request)
        const asked = isRecord(streams) ? streams : {}
        deps.log.record('sources', 'displayMedia', {
          asked: { video: describeStream(asked['video']), audio: describeStream(asked['audio']) },
          answered: {
            video: describeStream(answer['video']),
            audio: describeStream(answer['audio']),
          },
        })
        callback(answer)
      })
  }

  // `replace` hands back the function it replaced, which the replacement calls in its turn.
  const originalSetter = patches.replace(
    deps.session,
    'setDisplayMediaRequestHandler',
    function replacement(this: unknown, handler: unknown, handlerOptions?: unknown): void {
      const wrapped =
        typeof handler === 'function' ? wrapHandler(handler as DisplayMediaHandler) : handler
      // The system picker is a native window: never in a test.
      const adjusted = isRecord(handlerOptions)
        ? { ...handlerOptions, useSystemPicker: false }
        : handlerOptions
      Reflect.apply(originalSetter, this, [wrapped, adjusted])
    },
  )

  return {
    handle: {
      tag: `${TEST_SEAM_MARKER}:sources`,
      list: () => [...infos],
      requests: () =>
        deps.log.list({ seam: 'sources', name: 'displayMedia' }).map((entry) => ({
          seq: entry.seq,
          ...(entry.data as Omit<DisplayMediaRequestRecord, 'seq'>),
        })),
    },
    dispose() {
      patches.restoreAll()
    },
  }
}
