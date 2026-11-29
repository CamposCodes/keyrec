import { crc32, inflateSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import { CallLog } from '../../../src/main/testing/log'
import {
  encodePng,
  installSourcesSeam,
  listSourceInfo,
  thumbnailPng,
  thumbnailSize,
  type DesktopCapturerLike,
  type NativeImageFactory,
  type SessionLike,
} from '../../../src/main/testing/seams/sources'

/** Reads a PNG the way a decoder would: the signature, every chunk with its CRC, the pixels. */
function readPng(png: Buffer): { width: number; height: number; pixels: Buffer; chunks: string[] } {
  expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  const chunks: string[] = []
  const data: Buffer[] = []
  let header: Buffer | undefined
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at)
    const type = png.toString('latin1', at + 4, at + 8)
    const body = png.subarray(at + 8, at + 8 + length)
    const checksum = png.readUInt32BE(at + 8 + length)
    expect(checksum, `CRC of ${type}`).toBe(crc32(png.subarray(at + 4, at + 8 + length)))
    chunks.push(type)
    if (type === 'IHDR') header = body
    if (type === 'IDAT') data.push(body)
    at += 12 + length
  }
  if (header === undefined) throw new Error('no IHDR')
  return {
    width: header.readUInt32BE(0),
    height: header.readUInt32BE(4),
    pixels: inflateSync(Buffer.concat(data)),
    chunks,
  }
}

describe('encodePng', () => {
  it('writes a PNG that a decoder reads: signature, CRCs, size and colours', () => {
    const png = encodePng(3, 2, (x, y) => [x * 80, y * 100, 7])
    const decoded = readPng(png)
    expect(decoded.chunks).toEqual(['IHDR', 'IDAT', 'IEND'])
    expect([decoded.width, decoded.height]).toEqual([3, 2])
    // One filter byte (0) and three bytes per pixel, row by row.
    expect(decoded.pixels).toEqual(
      Buffer.from([0, 0, 0, 7, 80, 0, 7, 160, 0, 7, 0, 0, 100, 7, 80, 100, 7, 160, 100, 7]),
    )
  })

  it('is deterministic', () => {
    expect(thumbnailPng(1, 40, 24).equals(thumbnailPng(1, 40, 24))).toBe(true)
  })
})

describe('thumbnailPng', () => {
  it('has the size asked for and a colour that tells one source from another', () => {
    const first = readPng(thumbnailPng(0, 148, 83))
    const second = readPng(thumbnailPng(1, 148, 83))
    expect([first.width, first.height]).toEqual([148, 83])
    expect(first.pixels.length).toBe(83 * (1 + 148 * 3))
    expect(first.pixels.equals(second.pixels)).toBe(false)
  })
})

describe('thumbnailSize', () => {
  it('fits 16:9 inside the box that was asked for', () => {
    expect(thumbnailSize({ width: 148, height: 84 })).toEqual({ width: 148, height: 83 })
    expect(thumbnailSize({ width: 320, height: 90 })).toEqual({ width: 160, height: 90 })
  })

  it('is 150 by 150 when nothing is asked, as in Electron, and never above 640 by 360', () => {
    expect(thumbnailSize(undefined)).toEqual({ width: 150, height: 84 })
    expect(thumbnailSize({ width: 4000, height: 4000 })).toEqual({ width: 640, height: 360 })
  })

  it('is empty for a size of 0', () => {
    expect(thumbnailSize({ width: 0, height: 0 })).toEqual({ width: 0, height: 0 })
    expect(thumbnailSize({ width: 100, height: 0 })).toEqual({ width: 0, height: 0 })
  })
})

describe('listSourceInfo', () => {
  it('lists the screens first, then the windows, with ids shaped like the real ones', () => {
    const sources = listSourceInfo({ screens: 2, windows: 3 })
    expect(sources.map((source) => source.kind)).toEqual([
      'screen',
      'screen',
      'window',
      'window',
      'window',
    ])
    for (const source of sources) expect(source.id).toMatch(/^(?:screen|window):\d+:\d+$/)
    expect(sources[0]).toEqual({
      id: 'screen:90001:0',
      name: 'Screen 1',
      kind: 'screen',
      display_id: '90001',
    })
    expect(new Set(sources.map((source) => source.id)).size).toBe(5)
  })

  it('can have no screens or no windows', () => {
    expect(listSourceInfo({ screens: 0, windows: 0 })).toEqual([])
    expect(listSourceInfo({ screens: 1, windows: 0 })).toHaveLength(1)
  })
})

interface Harness {
  readonly capturer: DesktopCapturerLike
  readonly images: { created: Buffer[]; empty: number }
  readonly nativeImage: NativeImageFactory
  readonly session: SessionLike & { original: ReturnType<typeof vi.fn> }
  readonly log: CallLog
}

function harness(): Harness {
  const images = { created: [] as Buffer[], empty: 0 }
  const original = vi.fn()
  return {
    capturer: { getSources: vi.fn(() => Promise.resolve([{ real: true }])) },
    images,
    nativeImage: {
      createFromBuffer: (buffer) => {
        images.created.push(buffer)
        return { image: images.created.length }
      },
      createEmpty: () => {
        images.empty += 1
        return { empty: true }
      },
    },
    session: { setDisplayMediaRequestHandler: original, original },
    log: new CallLog(),
  }
}

describe('getSources', () => {
  async function sources(h: Harness, options?: unknown): Promise<Record<string, unknown>[]> {
    return (await h.capturer.getSources(options)) as Record<string, unknown>[]
  }

  it('answers with the fake screens and windows instead of the real ones', async () => {
    const h = harness()
    installSourcesSeam(
      { screens: 2, windows: 3 },
      { desktopCapturer: h.capturer, nativeImage: h.nativeImage, session: h.session, log: h.log },
    )
    const list = await sources(h, {
      types: ['screen', 'window'],
      thumbnailSize: { width: 148, height: 84 },
    })
    expect(list.map((source) => source['name'])).toEqual([
      'Screen 1',
      'Screen 2',
      'Notes - Document',
      'Browser - Docs',
      'Terminal',
    ])
    expect(list[0]).toMatchObject({ id: 'screen:90001:0', display_id: '90001', appIcon: null })
  })

  it('keeps to the types that were asked for', async () => {
    const h = harness()
    installSourcesSeam(
      { screens: 2, windows: 3 },
      { desktopCapturer: h.capturer, nativeImage: h.nativeImage, session: h.session, log: h.log },
    )
    expect(await sources(h, { types: ['screen'] })).toHaveLength(2)
    expect(await sources(h, { types: ['window'] })).toHaveLength(3)
    expect(await sources(h)).toHaveLength(5)
  })

  it('gives thumbnails of the size asked for, one PNG per source, made once', async () => {
    const h = harness()
    installSourcesSeam(
      { screens: 2, windows: 0 },
      { desktopCapturer: h.capturer, nativeImage: h.nativeImage, session: h.session, log: h.log },
    )
    await sources(h, { types: ['screen'], thumbnailSize: { width: 148, height: 84 } })
    await sources(h, { types: ['screen'], thumbnailSize: { width: 148, height: 84 } })
    expect(h.images.created).toHaveLength(2)
    expect(h.images.created.map((png) => readPng(png).width)).toEqual([148, 148])
  })

  it('gives an empty image for a size of 0, as Electron does', async () => {
    const h = harness()
    installSourcesSeam(
      { screens: 1, windows: 0 },
      { desktopCapturer: h.capturer, nativeImage: h.nativeImage, session: h.session, log: h.log },
    )
    const list = await sources(h, { types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
    expect(list[0]?.['thumbnail']).toEqual({ empty: true })
    expect(h.images.created).toHaveLength(0)
  })

  it('puts the real function back', () => {
    const h = harness()
    const original = h.capturer.getSources
    const installed = installSourcesSeam(
      { screens: 1, windows: 1 },
      { desktopCapturer: h.capturer, nativeImage: h.nativeImage, session: h.session, log: h.log },
    )
    expect(h.capturer.getSources).not.toBe(original)
    installed.dispose()
    expect(h.capturer.getSources).toBe(original)
    expect(h.session.setDisplayMediaRequestHandler).toBe(h.session.original)
  })

  it('lists the fake sources on the handle', () => {
    const h = harness()
    const installed = installSourcesSeam(
      { screens: 1, windows: 2 },
      { desktopCapturer: h.capturer, nativeImage: h.nativeImage, session: h.session, log: h.log },
    )
    expect(installed.handle.list().map((source) => source.name)).toEqual([
      'Screen 1',
      'Notes - Document',
      'Browser - Docs',
    ])
  })
})

describe('the display-media handler', () => {
  type Handler = (request: Record<string, unknown>, callback: (streams: unknown) => void) => unknown

  function register(h: Harness, appHandler: unknown, options?: unknown): Handler {
    installSourcesSeam(
      { screens: 2, windows: 3 },
      { desktopCapturer: h.capturer, nativeImage: h.nativeImage, session: h.session, log: h.log },
    )
    h.session.setDisplayMediaRequestHandler(appHandler, options)
    const registered = h.session.original.mock.calls.at(-1)?.[0] as Handler | null
    if (registered === null) throw new Error('the handler was cleared')
    return registered
  }

  const FRAME = { frame: 'the-requesting-frame' }

  it('lets the app handler decide, and swaps a fake source for the requesting frame', () => {
    const h = harness()
    const handler = register(h, (_request: unknown, callback: (streams: unknown) => void) => {
      callback({ video: { id: 'screen:90001:0', name: 'Screen 1' } })
    })
    const answered = vi.fn()
    handler({ ...FRAME }, answered)
    expect(answered).toHaveBeenCalledWith({ video: 'the-requesting-frame' })
  })

  it('drops the loopback audio, which cannot be faked', () => {
    const h = harness()
    const handler = register(h, (_request: unknown, callback: (streams: unknown) => void) => {
      callback({ video: { id: 'window:91001:0', name: 'Notes' }, audio: 'loopback' })
    })
    const answered = vi.fn()
    handler({ ...FRAME }, answered)
    expect(answered).toHaveBeenCalledWith({ video: 'the-requesting-frame' })

    const withMute = register(h, (_request: unknown, callback: (streams: unknown) => void) => {
      callback({ video: { id: 'screen:90002:0', name: 'x' }, audio: 'loopbackWithMute' })
    })
    const second = vi.fn()
    withMute({ ...FRAME }, second)
    expect(second).toHaveBeenCalledWith({ video: 'the-requesting-frame' })
  })

  it('leaves a real source, and a frame that the app chose, as they are', () => {
    const h = harness()
    const real = { id: 'screen:0:0', name: 'Screen 1' }
    const handler = register(h, (_request: unknown, callback: (streams: unknown) => void) => {
      callback({ video: real, audio: 'loopback' })
    })
    const answered = vi.fn()
    handler({ ...FRAME }, answered)
    // Not one of ours: the video is left alone (the audio is still dropped, the machine may lack it).
    expect(answered).toHaveBeenCalledWith({ video: real })

    const ownFrame = register(h, (_request: unknown, callback: (streams: unknown) => void) => {
      callback({ video: { webContents: 1 }, audio: { webContents: 2 } })
    })
    const third = vi.fn()
    ownFrame({ ...FRAME }, third)
    expect(third).toHaveBeenCalledWith({ video: { webContents: 1 }, audio: { webContents: 2 } })
  })

  it('answers with nothing when the request has no frame to capture', () => {
    const h = harness()
    const handler = register(h, (_request: unknown, callback: (streams: unknown) => void) => {
      callback({ video: { id: 'screen:90001:0', name: 'Screen 1' } })
    })
    const answered = vi.fn()
    handler({}, answered)
    expect(answered).toHaveBeenCalledWith({})
  })

  it('passes a refusal and a non-answer on', () => {
    const h = harness()
    const handler = register(h, (_request: unknown, callback: (streams: unknown) => void) => {
      callback({})
    })
    const answered = vi.fn()
    handler({ ...FRAME }, answered)
    expect(answered).toHaveBeenCalledWith({})
  })

  it('never lets the system picker open', () => {
    const h = harness()
    register(h, () => undefined, { useSystemPicker: true })
    expect(h.session.original.mock.calls.at(-1)?.[1]).toEqual({ useSystemPicker: false })
  })

  it('passes a request to clear the handler through', () => {
    const h = harness()
    installSourcesSeam(
      { screens: 1, windows: 1 },
      { desktopCapturer: h.capturer, nativeImage: h.nativeImage, session: h.session, log: h.log },
    )
    h.session.setDisplayMediaRequestHandler(null)
    expect(h.session.original).toHaveBeenCalledWith(null, undefined)
  })

  it('records what the app asked for and what Electron got', () => {
    const h = harness()
    const handler = register(h, (_request: unknown, callback: (streams: unknown) => void) => {
      callback({ video: { id: 'screen:90001:0', name: 'Screen 1' }, audio: 'loopback' })
    })
    handler({ frame: { routingId: 1 } }, vi.fn())
    const installed = installSourcesSeam(
      { screens: 1, windows: 0 },
      { desktopCapturer: h.capturer, nativeImage: h.nativeImage, session: h.session, log: h.log },
    )
    expect(installed.handle.requests()).toEqual([
      {
        seq: 1,
        asked: { video: 'screen:90001:0', audio: 'loopback' },
        answered: { video: 'frame', audio: null },
      },
    ])
  })

  it('runs the handler of the session it was registered on, not another', () => {
    const h = harness()
    installSourcesSeam(
      { screens: 1, windows: 0 },
      { desktopCapturer: h.capturer, nativeImage: h.nativeImage, session: h.session, log: h.log },
    )
    const owner = { name: 'a session' }
    h.session.setDisplayMediaRequestHandler.call(owner, () => undefined)
    expect(h.session.original.mock.contexts.at(-1)).toBe(owner)
  })
})
