import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary. The router
// reads `ipcMain` and `BrowserWindow`, the listing reads `desktopCapturer` and `BrowserWindow`, and
// the capability probe reads `app.commandLine`.
const electron = vi.hoisted(() => ({
  ipcMain: { handle: vi.fn(), removeHandler: vi.fn() },
  BrowserWindow: { getAllWindows: vi.fn<() => unknown[]>(() => []) },
  desktopCapturer: { getSources: vi.fn<(options: unknown) => Promise<unknown[]>>() },
  app: { commandLine: { getSwitchValue: vi.fn<(name: string) => string>(() => '') } },
}))

vi.mock('electron', () => electron)

// The permission service is only asked when a listing fails or comes back empty.
const permissions = vi.hoisted(() => ({
  assertGranted: vi.fn<(kinds: readonly string[]) => unknown>(),
}))

vi.mock('../../services/permissions', () => ({
  getPermissionsService: () => ({ assertGranted: permissions.assertGranted }),
}))

import { KeyrecError } from '../../../shared/errors'
import * as captureSourcesDomain from '../../../shared/ipc/capture-sources'
import { buildRegistry, decodeIpcError } from '../../../shared/ipc/core'
import { setCaptureCapabilitiesOverride } from '../../capture/capabilities'
import { APP_ORIGIN } from '../../security/protocol'
import {
  loadHandlers,
  startIpcRouter,
  type HandlerFiles,
  type InvokeEventLike,
  type IpcLogger,
  type IpcMainLike,
  type IpcRouter,
} from '../router'
import handlers from './capture-sources'

// The handler of the `capture-sources` domain (CAP-05): that it answers with the listing, and that
// the domain works through the real router (sender check, argument check, defaults, response check,
// error codes). The listing itself is tested in ../../capture/sources.test.ts and the router's own
// behaviour in tests/unit/ipc/router.test.ts with fixture domains.

const CHANNEL = 'sources.list'
const APP_URL = `${APP_ORIGIN}/index.html`

const registry = buildRegistry({ './capture-sources.ts': captureSourcesDomain.contract })
const handlerFiles: HandlerFiles = {
  './handlers/capture-sources.ts': () => Promise.resolve({ default: handlers }),
}

type Listener = (event: InvokeEventLike, ...args: unknown[]) => Promise<unknown>

interface Started {
  invoke: (url: string | null, ...args: unknown[]) => Promise<unknown>
  logger: { warn: Mock<IpcLogger['warn']>; error: Mock<IpcLogger['error']> }
}

const started: IpcRouter[] = []

async function start(): Promise<Started> {
  const listeners = new Map<string, Listener>()
  const ipc: IpcMainLike = {
    handle: (channel, listener) => {
      listeners.set(channel, listener)
    },
    removeHandler: (channel) => {
      listeners.delete(channel)
    },
  }
  const logger = { warn: vi.fn<IpcLogger['warn']>(), error: vi.fn<IpcLogger['error']>() }
  const router = await startIpcRouter({
    registry,
    handlerFiles,
    ipc,
    logger,
    trustedOrigins: [APP_ORIGIN],
    windows: () => [],
  })
  started.push(router)
  return {
    logger,
    invoke: (url, ...args) => {
      const listener = listeners.get(CHANNEL)
      if (listener === undefined) return Promise.reject(new Error('no listener registered'))
      const event: InvokeEventLike = {
        sender: { id: 5 },
        senderFrame: url === null ? null : { url },
      }
      return listener(event, ...args)
    },
  }
}

async function codeOf(call: Promise<unknown>): Promise<string | undefined> {
  try {
    await call
  } catch (error) {
    return decodeIpcError(error)?.code
  }
  return undefined
}

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])

function picture(): unknown {
  const image = {
    isEmpty: () => false,
    getSize: () => ({ width: 148, height: 83 }),
    resize: () => image,
    toJPEG: () => JPEG,
  }
  return image
}

function source(id: string, name: string): unknown {
  return {
    id,
    name,
    display_id: id.startsWith('screen:') ? '2120179087' : '',
    thumbnail: picture(),
    appIcon: null,
  }
}

function machine(platform: 'win32' | 'linux', env: Record<string, string> = {}): void {
  setCaptureCapabilitiesOverride({
    platform,
    systemVersion: platform === 'win32' ? '10.0.26200' : '6.8.0-45-generic',
    env,
    commandLineSwitch: () => '',
  })
}

beforeEach(() => {
  electron.desktopCapturer.getSources.mockReset()
  electron.BrowserWindow.getAllWindows.mockReset().mockReturnValue([])
  electron.app.commandLine.getSwitchValue.mockReset().mockReturnValue('')
  permissions.assertGranted.mockReset()
  machine('win32')
})

afterEach(() => {
  for (const router of started.splice(0)) router.dispose()
  setCaptureCapabilitiesOverride(undefined)
  vi.restoreAllMocks()
})

describe('the capture-sources handler file', () => {
  it('is a handler set for exactly the channel of the contract', async () => {
    const loaded = await loadHandlers(handlerFiles, registry)
    expect([...loaded.keys()]).toEqual([CHANNEL])
  })
})

describe('the capture-sources domain through the router', () => {
  it('answers a call from an app page with the listing', async () => {
    electron.desktopCapturer.getSources.mockResolvedValue([
      source('screen:0:0', 'Tela 1'),
      source('window:263156:0', 'Notes - Document'),
    ])
    const { invoke, logger } = await start()
    await expect(invoke(APP_URL)).resolves.toEqual({
      picker: 'app',
      sources: [
        {
          id: 'screen:0:0',
          kind: 'screen',
          name: 'Tela 1',
          displayId: '2120179087',
          thumbnail: `data:image/jpeg;base64,${JPEG.toString('base64')}`,
        },
        {
          id: 'window:263156:0',
          kind: 'window',
          name: 'Notes - Document',
          displayId: '',
          thumbnail: `data:image/jpeg;base64,${JPEG.toString('base64')}`,
        },
      ],
    })
    expect(electron.desktopCapturer.getSources).toHaveBeenCalledWith({
      types: ['screen', 'window'],
      thumbnailSize: { width: 148, height: 84 },
      fetchWindowIcons: false,
    })
    expect(logger.warn).not.toHaveBeenCalled()
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('passes the kind and the thumbnails switch of the request to the listing', async () => {
    electron.desktopCapturer.getSources.mockResolvedValue([source('window:1:0', 'A window')])
    const { invoke } = await start()
    const answer = await invoke(APP_URL, { kind: 'window', thumbnails: false })
    expect(electron.desktopCapturer.getSources).toHaveBeenCalledWith({
      types: ['window'],
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: false,
    })
    expect(answer).toMatchObject({ sources: [{ id: 'window:1:0', thumbnail: null }] })
  })

  it('does not list anything on a Wayland session, where that would open the portal’s dialog', async () => {
    machine('linux', { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' })
    const { invoke } = await start()
    await expect(invoke(APP_URL)).resolves.toEqual({ picker: 'portal', sources: [] })
    expect(electron.desktopCapturer.getSources).not.toHaveBeenCalled()
  })

  it('refuses a call from a page that is not the app, and logs it', async () => {
    const { invoke, logger } = await start()
    expect(await codeOf(invoke('https://example.com/'))).toBe('IPC_E_SENDER')
    expect(await codeOf(invoke(null))).toBe('IPC_E_SENDER')
    expect(logger.warn).toHaveBeenCalledTimes(2)
    expect(electron.desktopCapturer.getSources).not.toHaveBeenCalled()
  })

  it.each([
    ['a kind that does not exist', [{ kind: 'tab' }]],
    ['a string', ['screen']],
    ['an extra key', [{ kind: 'screen', path: 'C:\\' }]],
    ['two arguments', [{}, {}]],
  ])('refuses a request with %s, and lists nothing', async (_name, args) => {
    const { invoke } = await start()
    expect(await codeOf(invoke(APP_URL, ...args))).toBe('IPC_E_PAYLOAD')
    expect(electron.desktopCapturer.getSources).not.toHaveBeenCalled()
  })

  it('passes on CAP_E_STREAM when Electron cannot list, and masks nothing that the page may act on', async () => {
    electron.desktopCapturer.getSources.mockRejectedValue(new Error('Failed to get sources.'))
    const { invoke, logger } = await start()
    expect(await codeOf(invoke(APP_URL))).toBe('CAP_E_STREAM')
    expect(logger.warn).toHaveBeenCalledTimes(1)
  })

  it('passes on CAP_E_PERMISSION_SCREEN when the OS has not allowed screen recording', async () => {
    electron.desktopCapturer.getSources.mockRejectedValue(new Error('Failed to get sources.'))
    permissions.assertGranted.mockImplementation(() => {
      throw new KeyrecError('CAP_E_PERMISSION_SCREEN')
    })
    const { invoke } = await start()
    expect(await codeOf(invoke(APP_URL))).toBe('CAP_E_PERMISSION_SCREEN')
  })

  it('shares one listing between calls that overlap', async () => {
    let finish: (sources: unknown[]) => void = () => undefined
    electron.desktopCapturer.getSources.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    const { invoke } = await start()
    const first = invoke(APP_URL)
    const second = invoke(APP_URL)
    await vi.waitFor(() => {
      expect(electron.desktopCapturer.getSources).toHaveBeenCalledTimes(1)
    })
    finish([source('screen:0:0', 'Tela 1')])
    expect(await first).toEqual(await second)
    expect(electron.desktopCapturer.getSources).toHaveBeenCalledTimes(1)
  })
})
