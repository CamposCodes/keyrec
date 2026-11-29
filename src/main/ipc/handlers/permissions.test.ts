import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary.
const electron = vi.hoisted(() => ({
  ipcMain: {
    handle: vi.fn<(channel: string, listener: unknown) => void>(),
    removeHandler: vi.fn<(channel: string) => void>(),
  },
  BrowserWindow: { getAllWindows: vi.fn<() => unknown[]>(() => []) },
  app: { relaunch: vi.fn<() => void>(), quit: vi.fn<() => void>() },
  desktopCapturer: { getSources: vi.fn<(options: unknown) => Promise<unknown[]>>() },
  shell: { openExternal: vi.fn<(url: string) => Promise<void>>() },
  systemPreferences: {
    getMediaAccessStatus: vi.fn<(kind: string) => string>(),
    askForMediaAccess: vi.fn<(kind: string) => Promise<boolean>>(),
  },
}))

vi.mock('electron', () => electron)

import {
  startIpcRouter,
  type HandlerFiles,
  type InvokeEventLike,
  type IpcLogger,
  type IpcMainLike,
  type IpcRouter,
} from '../router'
import { APP_ORIGIN } from '../../security/protocol'
import { buildRegistry, decodeIpcError } from '../../../shared/ipc/core'
import {
  contract,
  samples,
  type PermissionRequestResult,
  type PermissionsSnapshot,
} from '../../../shared/ipc/permissions'
import {
  disposePermissionsService,
  getPermissionsService,
  setPermissionsOverride,
  type PermissionsHost,
} from '../../services/permissions'

// The handlers of the `permissions` domain (ARCH-14), run through the real router with the real
// contract: the sender check and the schemas are the ones the app uses, and only `ipcMain` and the
// OS are fakes. What the service does with each call is tested in ../../services/permissions.test.ts.

const APP_URL = `${APP_ORIGIN}/index.html`
const MAC_SCREEN = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
const MAC_MICROPHONE = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'

const registry = buildRegistry({ './permissions.ts': contract })
// Loaded lazily, as in production, by the key the router derives the domain name from.
const handlerFiles: HandlerFiles = { './handlers/permissions.ts': () => import('./permissions') }

type Listener = (event: InvokeEventLike, ...args: unknown[]) => Promise<unknown>

interface Started {
  readonly router: IpcRouter
  readonly warn: Mock<IpcLogger['warn']>
  readonly error: Mock<IpcLogger['error']>
  /** Calls a channel as the page at `url`. */
  readonly call: (channel: string, payload?: unknown, url?: string | null) => Promise<unknown>
}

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
  const warn = vi.fn<IpcLogger['warn']>()
  const error = vi.fn<IpcLogger['error']>()
  const router = await startIpcRouter({
    registry,
    handlerFiles,
    ipc,
    logger: { warn, error },
    trustedOrigins: [APP_ORIGIN],
    windows: () => [],
  })
  const call: Started['call'] = (channel, payload, url = APP_URL) => {
    const listener = listeners.get(channel)
    if (listener === undefined) return Promise.reject(new Error(`nothing registered: ${channel}`))
    const event: InvokeEventLike = {
      sender: { id: 3 },
      senderFrame: url === null ? null : { url },
    }
    return payload === undefined ? listener(event) : listener(event, payload)
  }
  return { router, warn, error, call }
}

interface Fake {
  readonly host: PermissionsHost
  /** What the fake OS says. */
  readonly os: Record<'microphone' | 'screen', unknown>
  readonly opened: string[]
}

/** Installs a fake host for the app's service, in the way TEST-02's seam will. */
function installFakeHost(platform: NodeJS.Platform = 'darwin'): Fake {
  const os: Fake['os'] = { microphone: 'denied', screen: 'denied' }
  const opened: string[] = []
  const host: PermissionsHost = {
    platform,
    env: {},
    readMediaAccess: (kind) => os[kind],
    askForMicrophone: vi.fn(() => Promise.resolve(true)),
    registerScreenCapture: vi.fn(() => Promise.resolve()),
    openExternal: vi.fn((url: string) => {
      opened.push(url)
      return Promise.resolve()
    }),
    relaunch: vi.fn(),
  }
  setPermissionsOverride(host)
  return { host, os, opened }
}

let started: Started | undefined

async function begin(): Promise<Started> {
  started = await start()
  return started
}

/** The code a rejected call carries. */
async function codeOf(call: Promise<unknown>): Promise<string | undefined> {
  try {
    await call
  } catch (error) {
    return decodeIpcError(error)?.code
  }
  return undefined
}

beforeEach(() => {
  vi.useFakeTimers()
  electron.shell.openExternal.mockReset().mockResolvedValue(undefined)
  electron.desktopCapturer.getSources.mockReset().mockResolvedValue([])
  electron.systemPreferences.getMediaAccessStatus.mockReset().mockReturnValue('denied')
  electron.systemPreferences.askForMediaAccess.mockReset().mockResolvedValue(true)
  electron.app.relaunch.mockReset()
  electron.app.quit.mockReset()
})

afterEach(() => {
  started?.router.dispose()
  started = undefined
  disposePermissionsService()
  setPermissionsOverride(undefined)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the permissions handlers', () => {
  it('serve every invoke channel of the contract, so the router has nothing to warn about', async () => {
    installFakeHost()
    const { router, warn } = await begin()
    expect(router.channels).toEqual([...registry.invoke.keys()])
    expect(warn).not.toHaveBeenCalled()
  })

  it.each([...registry.invoke.keys()])(
    'answer %s with a response that passes the response schema, for every valid sample',
    async (channel) => {
      installFakeHost()
      const { call } = await begin()
      const info = registry.invoke.get(channel)
      const entry = Object.entries(samples).find(([name]) => name === channel)?.[1]
      expect(info).toBeDefined()
      expect(entry?.valid.length).toBeGreaterThan(0)
      for (const payload of entry?.valid ?? []) {
        const result = await call(channel, payload)
        expect(info?.response.safeParse(result).success).toBe(true)
      }
    },
  )

  it.each([...registry.invoke.keys()])(
    'reject %s for every invalid sample, with IPC_E_PAYLOAD, before the service hears of it',
    async (channel) => {
      const fake = installFakeHost()
      const { call } = await begin()
      const entry = Object.entries(samples).find(([name]) => name === channel)?.[1]
      for (const payload of entry?.invalid ?? []) {
        await expect(codeOf(call(channel, payload))).resolves.toBe('IPC_E_PAYLOAD')
      }
      expect(fake.opened).toEqual([])
      expect(fake.host.relaunch).not.toHaveBeenCalled()
      expect(fake.host.registerScreenCapture).not.toHaveBeenCalled()
    },
  )

  it.each([...registry.invoke.keys()])(
    'refuse %s from a page that is not the app, and open and relaunch nothing',
    async (channel) => {
      const fake = installFakeHost()
      const { call, warn } = await begin()
      const valid = Object.entries(samples).find(([name]) => name === channel)?.[1].valid[0]
      for (const url of [
        'https://evil.test/page',
        'file:///C:/x.html',
        'app://keyrec.evil.test/',
        null,
      ]) {
        await expect(codeOf(call(channel, valid, url))).resolves.toBe('IPC_E_SENDER')
      }
      expect(fake.opened).toEqual([])
      expect(fake.host.relaunch).not.toHaveBeenCalled()
      expect(warn).toHaveBeenCalledWith(
        'Rejected an IPC call from a frame that is not an app page',
        expect.objectContaining({ code: 'IPC_E_SENDER', channel }) as unknown,
      )
    },
  )

  it('permissions.status reads the OS now', async () => {
    const fake = installFakeHost()
    const { call } = await begin()
    expect(await call('permissions.status')).toMatchObject({
      platform: 'darwin',
      microphone: { status: 'denied', action: 'settings' },
    })
    fake.os.microphone = 'granted'
    expect(await call('permissions.status')).toMatchObject({
      microphone: { status: 'granted', action: 'none' },
    })
  })

  it('permissions.request(screen) makes macOS list the app and opens the Screen Recording page', async () => {
    const fake = installFakeHost('darwin')
    const { call } = await begin()
    const result = (await call('permissions.request', {
      kind: 'screen',
    })) as PermissionRequestResult
    expect(result.outcome).toBe('settings-opened')
    expect(fake.host.registerScreenCapture).toHaveBeenCalledTimes(1)
    expect(fake.opened).toEqual([MAC_SCREEN])
  })

  it('permissions.request(microphone) shows the system dialog while it can', async () => {
    const fake = installFakeHost('darwin')
    fake.os.microphone = 'not-determined'
    const { call } = await begin()
    const result = (await call('permissions.request', {
      kind: 'microphone',
    })) as PermissionRequestResult
    expect(result.outcome).toBe('granted')
    expect(fake.host.askForMicrophone).toHaveBeenCalledTimes(1)
    expect(fake.opened).toEqual([])
  })

  it('permissions.openSettings answers whether a page opened', async () => {
    const mac = installFakeHost('darwin')
    const { call } = await begin()
    await expect(call('permissions.openSettings', { kind: 'microphone' })).resolves.toEqual({
      opened: true,
    })
    expect(mac.opened).toEqual([MAC_MICROPHONE])

    installFakeHost('linux')
    await expect(call('permissions.openSettings', { kind: 'microphone' })).resolves.toEqual({
      opened: false,
    })
  })

  it('reaches shell.openExternal with the constant link, through the real default host', async () => {
    // Only the platform is overridden: the status, the dialog and the link all go through Electron.
    setPermissionsOverride({ platform: 'darwin', env: {} })
    const { call } = await begin()
    await call('permissions.openSettings', { kind: 'screen' })
    expect(electron.shell.openExternal).toHaveBeenCalledExactlyOnceWith(MAC_SCREEN)

    setPermissionsOverride({ platform: 'win32', env: {} })
    await call('permissions.openSettings', { kind: 'microphone' })
    expect(electron.shell.openExternal).toHaveBeenLastCalledWith('ms-settings:privacy-microphone')
  })

  it('polling starts on request, answers with the state, and stops on request', async () => {
    const fake = installFakeHost()
    const { call } = await begin()
    const snapshot = (await call('permissions.startPolling')) as PermissionsSnapshot
    expect(snapshot.screen.status).toBe('denied')
    expect(getPermissionsService().polling).toBe(true)
    expect(vi.getTimerCount()).toBe(1)

    await expect(call('permissions.stopPolling')).resolves.toBeUndefined()
    expect(getPermissionsService().polling).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    expect(fake.opened).toEqual([])
  })

  it('permissions.relaunch relaunches once, and a failure is masked from the page', async () => {
    const fake = installFakeHost()
    const { call, error } = await begin()
    await call('permissions.relaunch')
    await call('permissions.relaunch')
    expect(fake.host.relaunch).toHaveBeenCalledTimes(1)

    disposePermissionsService()
    const failing = installFakeHost()
    vi.mocked(failing.host.relaunch).mockImplementation(() => {
      throw new Error('C:\\Users\\someone\\KEYREC.exe could not start')
    })
    const code = await codeOf(call('permissions.relaunch'))
    expect(code).toBe('IPC_E_HANDLER')
    // The page learns that it failed, and not why: the log keeps the original.
    expect(error).toHaveBeenCalledWith(
      'An IPC handler failed unexpectedly',
      expect.objectContaining({
        code: 'IPC_E_HANDLER',
        channel: 'permissions.relaunch',
      }) as unknown,
    )
  })

  it('starts a clean service after the module disposed the old one', async () => {
    const fake = installFakeHost()
    const { call } = await begin()
    await call('permissions.relaunch')
    expect(fake.host.relaunch).toHaveBeenCalledTimes(1)

    disposePermissionsService()
    await call('permissions.relaunch')
    expect(fake.host.relaunch).toHaveBeenCalledTimes(2)
  })
})
