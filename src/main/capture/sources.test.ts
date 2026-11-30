import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary. The listing
// reads `desktopCapturer` and `BrowserWindow` when it runs, the capability probe reads `app`.
const electron = vi.hoisted(() => ({
  desktopCapturer: { getSources: vi.fn<(options: unknown) => Promise<unknown[]>>() },
  BrowserWindow: { getAllWindows: vi.fn<() => unknown[]>(() => []) },
  app: { commandLine: { getSwitchValue: vi.fn<(name: string) => string>(() => '') } },
}))

vi.mock('electron', () => electron)

// The permission service is only asked when a listing fails or comes back empty.
const permissions = vi.hoisted(() => ({
  assertGranted: vi.fn<(kinds: readonly string[]) => unknown>(),
}))

vi.mock('../services/permissions', () => ({
  getPermissionsService: () => ({ assertGranted: permissions.assertGranted }),
}))

import { KeyrecError } from '../../shared/errors'
import { type CaptureCapabilities } from '../../shared/ipc/capture-caps'
import * as sourcesDomain from '../../shared/ipc/capture-sources'
import {
  SOURCE_LIMITS,
  SOURCE_THUMBNAIL_SIZE,
  type CaptureSource,
  type SourceList,
} from '../../shared/ipc/capture-sources'
import { buildRegistry } from '../../shared/ipc/core'
import { createMemoryLogger } from '../log'
import {
  probeCaptureCapabilities,
  setCaptureCapabilitiesOverride,
  type ProbeEnvironment,
} from './capabilities'
import {
  createSourceLister,
  getSourceLister,
  SourceLister,
  THUMBNAIL_JPEG_QUALITY,
  type GetSourcesOptions,
  type RawSource,
  type SourceListerDeps,
  type ThumbnailImage,
} from './sources'

// Unit tests of the source listing (CAP-05): what the picker is given, from what Electron says, and
// what it is not given. Electron is mocked, and so is the permission service. That `getSources`
// really returns thumbnails inside the 148x84 box, that the JPEGs are small and that the screens and
// windows of a real desktop come out right was checked on the real Electron 45.5.0, and the real
// thing runs in tests/integration/capture/display-media.electron.test.ts.

const request = (overrides: { kind?: 'screen' | 'window'; thumbnails?: boolean } = {}) => ({
  thumbnails: true,
  ...overrides,
})

const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])
const JPEG_URL = `data:image/jpeg;base64,${JPEG_BYTES.toString('base64')}`

interface FakeImage extends ThumbnailImage {
  readonly toJPEG: ReturnType<typeof vi.fn<(quality: number) => Buffer>>
  readonly resize: ReturnType<typeof vi.fn<ThumbnailImage['resize']>>
}

function fakeImage(
  width = 148,
  height = 83,
  options: { empty?: boolean; jpeg?: Buffer } = {},
): FakeImage {
  return {
    isEmpty: () => options.empty ?? false,
    getSize: () => ({ width, height }),
    resize: vi.fn<ThumbnailImage['resize']>((to) =>
      fakeImage(to.width, to.height, { jpeg: options.jpeg ?? JPEG_BYTES }),
    ),
    toJPEG: vi.fn<(quality: number) => Buffer>(() => options.jpeg ?? JPEG_BYTES),
  }
}

function raw(
  id: string,
  name: string,
  overrides: { display_id?: string; thumbnail?: ThumbnailImage } = {},
): RawSource {
  return {
    id,
    name,
    display_id: id.startsWith('screen:') ? '2120179087' : '',
    thumbnail: fakeImage(),
    ...overrides,
  }
}

function capabilitiesOf(overrides: Partial<ProbeEnvironment>): CaptureCapabilities {
  return probeCaptureCapabilities({
    platform: 'win32',
    systemVersion: '10.0.26200',
    env: {},
    commandLineSwitch: () => '',
    ...overrides,
  })
}

const WINDOWS = capabilitiesOf({})
const X11 = capabilitiesOf({ platform: 'linux', env: { DISPLAY: ':0' } })
const WAYLAND = capabilitiesOf({
  platform: 'linux',
  env: { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' },
})

interface Harness {
  readonly lister: SourceLister
  readonly getSources: ReturnType<typeof vi.fn<SourceListerDeps['getSources']>>
  readonly assertScreenAllowed: ReturnType<typeof vi.fn<SourceListerDeps['assertScreenAllowed']>>
  readonly memory: ReturnType<typeof createMemoryLogger>
}

function harness(
  sources: readonly RawSource[],
  deps: Partial<SourceListerDeps> = {},
  capabilities: CaptureCapabilities = WINDOWS,
): Harness {
  const memory = createMemoryLogger('capture.sources')
  const getSources = vi.fn<SourceListerDeps['getSources']>(() => Promise.resolve(sources))
  const assertScreenAllowed = vi.fn<SourceListerDeps['assertScreenAllowed']>()
  const lister = new SourceLister({
    getSources,
    ownSourceIds: () => new Set<string>(),
    capabilities: () => capabilities,
    assertScreenAllowed,
    log: memory.logger,
    ...deps,
  })
  return { lister, getSources, assertScreenAllowed, memory }
}

function sourcesOf(list: SourceList): CaptureSource[] {
  return list.sources
}

beforeEach(() => {
  electron.desktopCapturer.getSources.mockReset()
  electron.BrowserWindow.getAllWindows.mockReset().mockReturnValue([])
  electron.app.commandLine.getSwitchValue.mockReset().mockReturnValue('')
  permissions.assertGranted.mockReset()
  setCaptureCapabilitiesOverride(undefined)
})

afterEach(() => {
  setCaptureCapabilitiesOverride(undefined)
  vi.restoreAllMocks()
})

describe('what is asked of Electron', () => {
  it('asks for screens and windows, 148x84 thumbnails and no window icons', async () => {
    const { lister, getSources } = harness([])
    await lister.list(request())
    expect(getSources).toHaveBeenCalledExactlyOnceWith({
      types: ['screen', 'window'],
      thumbnailSize: { width: SOURCE_THUMBNAIL_SIZE.width, height: SOURCE_THUMBNAIL_SIZE.height },
      fetchWindowIcons: false,
    } satisfies GetSourcesOptions)
  })

  it.each(['screen', 'window'] as const)('asks for %s only when the picker does', async (kind) => {
    const { lister, getSources } = harness([])
    await lister.list(request({ kind }))
    expect(getSources.mock.calls[0]?.[0].types).toEqual([kind])
  })

  it('asks for no thumbnail at all when the picker wants the names first', async () => {
    const { lister, getSources } = harness([raw('screen:0:0', 'Screen 1')])
    const list = await lister.list(request({ thumbnails: false }))
    expect(getSources.mock.calls[0]?.[0].thumbnailSize).toEqual({ width: 0, height: 0 })
    // A picture that Electron drew anyway is not sent.
    expect(sourcesOf(list)[0]?.thumbnail).toBeNull()
  })

  it('reads Electron when it is called, so that a replaced `getSources` is the one that runs', async () => {
    const lister = createSourceLister({ capabilities: () => WINDOWS, assertScreenAllowed: vi.fn() })
    // TEST-02's `sources` seam does this to `desktopCapturer` after the app has started.
    const replaced = vi.spyOn(electron.desktopCapturer, 'getSources').mockResolvedValue([])
    await lister.list(request())
    expect(replaced).toHaveBeenCalledTimes(1)
  })
})

describe('what the picker is given', () => {
  it('lists a screen and a window with their id, kind, name, display and a JPEG thumbnail', async () => {
    const { lister } = harness([
      raw('screen:0:0', 'Tela 1'),
      raw('window:263156:0', 'Notes - Document'),
    ])
    const list = await lister.list(request())
    expect(list).toEqual({
      picker: 'app',
      sources: [
        {
          id: 'screen:0:0',
          kind: 'screen',
          name: 'Tela 1',
          displayId: '2120179087',
          thumbnail: JPEG_URL,
        },
        {
          id: 'window:263156:0',
          kind: 'window',
          name: 'Notes - Document',
          displayId: '',
          thumbnail: JPEG_URL,
        },
      ],
    })
  })

  it('answers what the response schema of the contract accepts', async () => {
    const { lister } = harness([raw('screen:0:0', 'Tela 1'), raw('window:1:0', 'A window')])
    const response = buildRegistry({ './capture-sources.ts': sourcesDomain.contract }).invoke.get(
      'sources.list',
    )?.response
    expect(response?.safeParse(await lister.list(request())).success).toBe(true)
  })

  it('keeps the order that Electron gives', async () => {
    const { lister } = harness([
      raw('screen:0:0', 'Screen 1'),
      raw('screen:1:0', 'Screen 2'),
      raw('window:9:0', 'Back'),
      raw('window:3:0', 'Front'),
    ])
    expect(sourcesOf(await lister.list(request())).map((source) => source.name)).toEqual([
      'Screen 1',
      'Screen 2',
      'Back',
      'Front',
    ])
  })

  it('turns the picture into a JPEG of the quality that was chosen', async () => {
    const picture = fakeImage()
    const { lister } = harness([raw('screen:0:0', 'Screen 1', { thumbnail: picture })])
    await lister.list(request())
    expect(picture.toJPEG).toHaveBeenCalledExactlyOnceWith(THUMBNAIL_JPEG_QUALITY)
    expect(picture.resize).not.toHaveBeenCalled()
  })

  it('gives no thumbnail for a picture that Electron has not drawn, or that does not encode', async () => {
    const { lister } = harness([
      raw('screen:0:0', 'Empty', { thumbnail: fakeImage(0, 0, { empty: true }) }),
      raw('screen:1:0', 'No bytes', { thumbnail: fakeImage(148, 83, { jpeg: Buffer.alloc(0) }) }),
    ])
    expect(sourcesOf(await lister.list(request())).map((source) => source.thumbnail)).toEqual([
      null,
      null,
    ])
  })

  it('gives no thumbnail for a picture that the response schema would refuse for its size', async () => {
    const huge = Buffer.alloc(SOURCE_LIMITS.thumbnailLength)
    const { lister } = harness([
      raw('screen:0:0', 'Screen 1', { thumbnail: fakeImage(148, 83, { jpeg: huge }) }),
    ])
    const list = await lister.list(request())
    expect(sourcesOf(list)).toHaveLength(1)
    expect(sourcesOf(list)[0]?.thumbnail).toBeNull()
  })

  describe('a thumbnail bigger than the box', () => {
    it('is shrunk to fit, keeping the aspect ratio: too wide', async () => {
      const picture = fakeImage(296, 166)
      const { lister } = harness([raw('screen:0:0', 'Screen 1', { thumbnail: picture })])
      await lister.list(request())
      expect(picture.resize).toHaveBeenCalledExactlyOnceWith({
        width: 148,
        height: 83,
        quality: 'good',
      })
    })

    it('is shrunk to fit, keeping the aspect ratio: too tall', async () => {
      const picture = fakeImage(100, 200)
      const { lister } = harness([raw('window:1:0', 'Tall', { thumbnail: picture })])
      await lister.list(request())
      expect(picture.resize).toHaveBeenCalledExactlyOnceWith({
        width: 42,
        height: 84,
        quality: 'good',
      })
    })

    it('is encoded after the shrinking, from the smaller picture', async () => {
      const picture = fakeImage(296, 166)
      const { lister } = harness([raw('screen:0:0', 'Screen 1', { thumbnail: picture })])
      await lister.list(request())
      expect(picture.toJPEG).not.toHaveBeenCalled()
    })

    it('never shrinks to nothing', async () => {
      const picture = fakeImage(2000, 4)
      const { lister } = harness([raw('window:1:0', 'Strip', { thumbnail: picture })])
      await lister.list(request())
      expect(picture.resize).toHaveBeenCalledExactlyOnceWith({
        width: 148,
        height: 1,
        quality: 'good',
      })
    })
  })

  it('leaves out the windows of this app', async () => {
    const { lister } = harness(
      [raw('window:1:1', 'KEYREC'), raw('window:2:0', 'Another'), raw('screen:0:0', 'Screen 1')],
      { ownSourceIds: () => new Set(['window:1:1']) },
    )
    expect(sourcesOf(await lister.list(request())).map((source) => source.id)).toEqual([
      'window:2:0',
      'screen:0:0',
    ])
  })

  it('leaves out a window with no title, and falls back to the id for a screen with none', async () => {
    const { lister } = harness([
      raw('window:1:0', ''),
      raw('window:2:0', '   '),
      raw('screen:0:0', ''),
      raw('window:3:0', '  Padded  '),
    ])
    expect(sourcesOf(await lister.list(request())).map((source) => source.name)).toEqual([
      'screen:0:0',
      'Padded',
    ])
  })

  it('leaves out a source whose id is not one of Electron’s, and keeps the rest', async () => {
    const { lister, memory } = harness([
      raw('tab:1:1', 'A tab'),
      raw('screen:x:0', 'Broken'),
      raw('screen:0:0', 'Screen 1'),
    ])
    expect(sourcesOf(await lister.list(request())).map((source) => source.id)).toEqual([
      'screen:0:0',
    ])
    expect(memory.records.some((record) => record.data?.['skipped'] === 2)).toBe(true)
  })

  it('leaves out a source that the response schema would refuse, and keeps the rest', async () => {
    const { lister } = harness([
      raw('screen:0:0', 'Odd display', { display_id: 'x'.repeat(41) }),
      raw('screen:1:0', 'Screen 2'),
    ])
    expect(sourcesOf(await lister.list(request())).map((source) => source.name)).toEqual([
      'Screen 2',
    ])
  })

  it('cuts a long title with an ellipsis', async () => {
    const title = 'T'.repeat(500)
    const { lister } = harness([raw('window:1:0', title)])
    const [source] = sourcesOf(await lister.list(request()))
    expect(source?.name).toHaveLength(SOURCE_LIMITS.nameLength)
    expect(source?.name.endsWith('…')).toBe(true)
  })

  it('does not cut a title in the middle of a character made of two code units', async () => {
    const title = `${'a'.repeat(SOURCE_LIMITS.nameLength - 2)}😀 and more`
    const { lister } = harness([raw('window:1:0', title)])
    const [source] = sourcesOf(await lister.list(request()))
    expect(source?.name).toBe(`${'a'.repeat(SOURCE_LIMITS.nameLength - 2)}…`)
    expect(source?.name.length).toBeLessThanOrEqual(SOURCE_LIMITS.nameLength)
  })

  it('answers with at most the number of sources that the contract allows, screens first', async () => {
    const many = [
      raw('screen:0:0', 'Screen 1'),
      ...Array.from({ length: 100 }, (_, index) =>
        raw(`window:${String(index + 1)}:0`, `W${String(index)}`),
      ),
    ]
    const { lister } = harness(many)
    const list = await lister.list(request())
    expect(list.sources).toHaveLength(SOURCE_LIMITS.sources)
    expect(list.sources[0]?.id).toBe('screen:0:0')
  })

  it('logs counts and never a title', async () => {
    const { lister, memory } = harness([
      raw('screen:0:0', 'Screen 1'),
      raw('window:1:0', 'Quarterly salaries.xlsx'),
    ])
    await lister.list(request())
    const serialized = JSON.stringify(memory.records)
    expect(serialized).not.toContain('salaries')
    expect(memory.records.some((record) => record.data?.['windows'] === 1)).toBe(true)
  })
})

describe('a Wayland session', () => {
  it('does not list anything, because Electron would open the desktop’s own picker to do it', async () => {
    const { lister, getSources } = harness([raw('screen:0:0', 'Screen 1')], {}, WAYLAND)
    expect(await lister.list(request())).toEqual({ picker: 'portal', sources: [] })
    expect(getSources).not.toHaveBeenCalled()
  })

  it('lists on X11 as anywhere else', async () => {
    const { lister, getSources } = harness([raw('screen:0:0', 'Screen 1')], {}, X11)
    expect((await lister.list(request())).picker).toBe('app')
    expect(getSources).toHaveBeenCalledTimes(1)
  })
})

describe('when the listing fails', () => {
  it('is CAP_E_STREAM, with the cause, when nothing says that the OS is the reason', async () => {
    const cause = new Error('Failed to get sources.')
    const { lister, assertScreenAllowed } = harness([], {
      getSources: () => Promise.reject(cause),
    })
    const failure = await lister.list(request()).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(KeyrecError)
    expect(failure).toMatchObject({ code: 'CAP_E_STREAM', cause })
    expect(assertScreenAllowed).toHaveBeenCalledTimes(1)
  })

  it('is CAP_E_PERMISSION_SCREEN when the OS has not allowed screen recording', async () => {
    const denied = new KeyrecError('CAP_E_PERMISSION_SCREEN')
    const { lister } = harness([], {
      getSources: () => Promise.reject(new Error('Failed to get sources.')),
      assertScreenAllowed: () => {
        throw denied
      },
    })
    await expect(lister.list(request())).rejects.toBe(denied)
  })

  it('asks the OS about an empty answer, because macOS lists nothing without consent', async () => {
    const denied = new KeyrecError('CAP_E_PERMISSION_SCREEN')
    const { lister } = harness([], {
      assertScreenAllowed: () => {
        throw denied
      },
    })
    await expect(lister.list(request())).rejects.toBe(denied)
  })

  it('is an empty list when the OS has allowed it and there is just nothing to offer', async () => {
    const { lister, assertScreenAllowed } = harness([])
    expect(await lister.list(request())).toEqual({ picker: 'app', sources: [] })
    expect(assertScreenAllowed).toHaveBeenCalledTimes(1)
  })

  it('does not ask the OS when there are sources', async () => {
    const { lister, assertScreenAllowed } = harness([raw('screen:0:0', 'Screen 1')])
    await lister.list(request())
    expect(assertScreenAllowed).not.toHaveBeenCalled()
  })
})

describe('overlapping calls', () => {
  it('share one listing when they ask the same thing', async () => {
    let finish: (sources: readonly RawSource[]) => void = () => undefined
    const gate = vi.fn<SourceListerDeps['getSources']>(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const { lister } = harness([], { getSources: gate })
    const first = lister.list(request())
    const second = lister.list(request())
    expect(second).toBe(first)
    // Electron has been asked once, and has not answered yet.
    await Promise.resolve()
    finish([raw('screen:0:0', 'Screen 1')])
    expect(await first).toEqual(await second)
    expect(gate).toHaveBeenCalledTimes(1)
  })

  it('do not share a listing when they ask for different things', async () => {
    const { lister, getSources } = harness([raw('screen:0:0', 'Screen 1')])
    await Promise.all([
      lister.list(request({ kind: 'screen' })),
      lister.list(request({ kind: 'window' })),
      lister.list(request({ thumbnails: false })),
      lister.list(request()),
    ])
    expect(getSources).toHaveBeenCalledTimes(4)
  })

  it('start a new listing once the first is done, and after one that failed', async () => {
    const getSources = vi
      .fn<SourceListerDeps['getSources']>()
      .mockRejectedValueOnce(new Error('Failed to get sources.'))
      .mockResolvedValue([raw('screen:0:0', 'Screen 1')])
    const { lister } = harness([], { getSources })
    await expect(lister.list(request())).rejects.toBeInstanceOf(KeyrecError)
    await expect(lister.list(request())).resolves.toMatchObject({ picker: 'app' })
    await expect(lister.list(request())).resolves.toMatchObject({ picker: 'app' })
    expect(getSources).toHaveBeenCalledTimes(3)
  })
})

describe('the lister of this app', () => {
  // `createSourceLister()` with no dependencies reads Electron, which is mocked above.
  it('lists what `desktopCapturer.getSources` gives, and leaves out the windows of this app', async () => {
    setCaptureCapabilitiesOverride({
      platform: 'win32',
      systemVersion: '10.0.26200',
      env: {},
      commandLineSwitch: () => '',
    })
    electron.BrowserWindow.getAllWindows.mockReturnValue([
      { isDestroyed: () => false, getMediaSourceId: () => 'window:50:1' },
      { isDestroyed: () => true, getMediaSourceId: () => 'window:51:1' },
      {
        isDestroyed: () => false,
        getMediaSourceId: () => {
          throw new Error('Object has been destroyed')
        },
      },
    ])
    electron.desktopCapturer.getSources.mockResolvedValue([
      raw('screen:0:0', 'Screen 1'),
      raw('window:50:1', 'KEYREC'),
      raw('window:51:1', 'Destroyed one is not an own window any more'),
    ])
    const list = await createSourceLister().list(request({ kind: 'window' }))
    expect(electron.desktopCapturer.getSources).toHaveBeenCalledWith({
      types: ['window'],
      thumbnailSize: { width: 148, height: 84 },
      fetchWindowIcons: false,
    })
    expect(list.sources.map((source) => source.id)).toEqual(['screen:0:0', 'window:51:1'])
  })

  it('asks the permission service about screen capture when the listing fails', async () => {
    setCaptureCapabilitiesOverride({
      platform: 'darwin',
      systemVersion: '14.4',
      env: {},
      commandLineSwitch: () => '',
    })
    electron.desktopCapturer.getSources.mockRejectedValue(new Error('Failed to get sources.'))
    permissions.assertGranted.mockImplementation(() => {
      throw new KeyrecError('CAP_E_PERMISSION_SCREEN')
    })
    await expect(createSourceLister().list(request())).rejects.toMatchObject({
      code: 'CAP_E_PERMISSION_SCREEN',
    })
    expect(permissions.assertGranted).toHaveBeenCalledWith(['screen'])
  })

  it('is one lister for the whole app', () => {
    expect(getSourceLister()).toBe(getSourceLister())
    expect(getSourceLister()).toBeInstanceOf(SourceLister)
  })
})
