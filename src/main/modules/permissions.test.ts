import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary.
const electron = vi.hoisted(() => ({
  app: { relaunch: vi.fn<() => void>(), quit: vi.fn<() => void>() },
  desktopCapturer: { getSources: vi.fn<(options: unknown) => Promise<unknown[]>>() },
  shell: { openExternal: vi.fn<(url: string) => Promise<void>>() },
  systemPreferences: {
    getMediaAccessStatus: vi.fn<(kind: string) => string>(),
    askForMediaAccess: vi.fn<(kind: string) => Promise<boolean>>(),
  },
}))

vi.mock('electron', () => electron)

// The module pushes through `emit`, which the router owns. Replacing it shows what was pushed.
const router = vi.hoisted(() => ({ emit: vi.fn<(channel: string, payload: unknown) => number>() }))

vi.mock('../ipc/router', () => ({ emit: router.emit }))

import type { PermissionsSnapshot } from '../../shared/ipc/permissions'
import { collectModules } from '../lifecycle'
import {
  disposePermissionsService,
  getPermissionsService,
  POLL_INTERVAL_MS,
  setPermissionsOverride,
  type PermissionsHost,
} from '../services/permissions'
import permissionsModule from './permissions'

// The wiring ARCH-14 adds to main: src/main/index.ts finds this file by its glob. The service is
// tested in ../services/permissions.test.ts and the handlers in ../ipc/handlers/permissions.test.ts.

type Os = Record<'microphone' | 'screen', unknown>

function installFakeHost(os: Os): PermissionsHost {
  const host: PermissionsHost = {
    platform: 'darwin',
    env: {},
    readMediaAccess: (kind) => os[kind],
    askForMicrophone: () => Promise.resolve(true),
    registerScreenCapture: () => Promise.resolve(),
    openExternal: () => Promise.resolve(),
    relaunch: () => undefined,
  }
  setPermissionsOverride(host)
  return host
}

beforeEach(() => {
  vi.useFakeTimers()
  router.emit.mockReset().mockReturnValue(1)
})

afterEach(async () => {
  await permissionsModule.dispose?.()
  disposePermissionsService()
  setPermissionsOverride(undefined)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the permissions module', () => {
  it('is a valid main module with a `ready` that wires and a `dispose` that cleans up', () => {
    const [module] = collectModules({ './modules/permissions.ts': { default: permissionsModule } })
    expect(module?.name).toBe('permissions')
    expect(typeof permissionsModule.ready).toBe('function')
    expect(typeof permissionsModule.dispose).toBe('function')
    // Nothing here has to run before Electron is ready, or waits for a window.
    expect(permissionsModule.init).toBeUndefined()
    expect(permissionsModule.start).toBeUndefined()
  })

  it('creates the service at `ready`, which is when the OS is first read', async () => {
    const os: Os = { microphone: 'granted', screen: 'denied' }
    const host = installFakeHost(os)
    const read = vi.spyOn(host, 'readMediaAccess')

    await permissionsModule.ready?.()

    expect(read).toHaveBeenCalledWith('microphone')
    expect(read).toHaveBeenCalledWith('screen')
  })

  it('pushes a change to the windows as permissions.changed, and a repeat not at all', async () => {
    const os: Os = { microphone: 'not-determined', screen: 'denied' }
    installFakeHost(os)
    await permissionsModule.ready?.()
    const service = getPermissionsService()

    service.status()
    expect(router.emit).not.toHaveBeenCalled()

    os.microphone = 'granted'
    const snapshot = service.status()
    service.status()

    expect(router.emit).toHaveBeenCalledExactlyOnceWith('permissions.changed', snapshot)
    expect(snapshot.microphone.status).toBe('granted')
  })

  it('pushes what the poll finds, up to the grant that ends it', async () => {
    const os: Os = { microphone: 'granted', screen: 'denied' }
    installFakeHost(os)
    await permissionsModule.ready?.()
    getPermissionsService().startPolling()

    os.screen = 'granted'
    vi.advanceTimersByTime(POLL_INTERVAL_MS)

    expect(router.emit).toHaveBeenCalledTimes(1)
    const [channel, payload] = router.emit.mock.calls[0] ?? []
    expect(channel).toBe('permissions.changed')
    expect(payload).toEqual({
      platform: 'darwin',
      microphone: { status: 'granted', action: 'none' },
      screen: { status: 'granted', action: 'none' },
      relaunchRequired: true,
      notes: [],
    } satisfies PermissionsSnapshot)
    expect(getPermissionsService().polling).toBe(false)
  })

  it('does not push twice for one change when `ready` runs again', async () => {
    const os: Os = { microphone: 'denied', screen: 'granted' }
    installFakeHost(os)
    await permissionsModule.ready?.()
    await permissionsModule.ready?.()

    os.microphone = 'granted'
    getPermissionsService().status()

    expect(router.emit).toHaveBeenCalledTimes(1)
  })

  it('stops the poll and the pushes at `dispose`, and the next service starts clean', async () => {
    const os: Os = { microphone: 'denied', screen: 'denied' }
    installFakeHost(os)
    await permissionsModule.ready?.()
    const service = getPermissionsService()
    service.startPolling()
    expect(vi.getTimerCount()).toBe(1)

    await permissionsModule.dispose?.()

    expect(service.polling).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    os.microphone = 'granted'
    service.status()
    expect(router.emit).not.toHaveBeenCalled()
    expect(getPermissionsService()).not.toBe(service)
  })

  it('survives a `dispose` before `ready`', async () => {
    await expect(Promise.resolve(permissionsModule.dispose?.())).resolves.toBeUndefined()
  })
})
