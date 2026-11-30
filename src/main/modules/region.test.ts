import { afterEach, describe, expect, it, vi } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary.
vi.mock('electron', () => ({
  app: { on: vi.fn(), exit: vi.fn(), isPackaged: false },
  dialog: {},
  screen: { getAllDisplays: () => [], on: vi.fn(), off: vi.fn() },
  // The quiet host of a test build looks the window of a page up (../capture/region-test-handle.ts).
  webContents: { fromId: () => undefined },
  BrowserWindow: { fromWebContents: () => null },
}))

// The Electron windows are the host's business (../capture/region-host.test.ts). Here the host is a
// stand-in, so that the module is tested for what it wires, and nothing is opened.
const hostMock = vi.hoisted(() => ({
  createElectronRegionHost: vi.fn(),
}))
vi.mock('../capture/region-host', () => hostMock)

import { i18n } from '../../shared/i18n/instance'
import { disposeRegionSelector, findRegionSelector, getRegionSelector } from '../capture/region'
import { FakeRegionHost, LAPTOP } from '../capture/region.testkit'
import { REGION_TEST_HANDLE } from '../capture/region-test-handle'
import { collectModules } from '../lifecycle'
import regionModule from './region'

afterEach(async () => {
  await regionModule.dispose?.()
  hostMock.createElectronRegionHost.mockReset()
  disposeRegionSelector()
})

describe('the region module', () => {
  it('is a valid main module that wires in `ready`, exposes a handle in `start` and cleans up in `dispose`', () => {
    const [module] = collectModules({ './modules/region.ts': { default: regionModule } })
    expect(module?.name).toBe('region')
    expect(typeof regionModule.ready).toBe('function')
    expect(typeof regionModule.start).toBe('function')
    expect(typeof regionModule.dispose).toBe('function')
    // The window comes from the page of the module that asks for it: nothing is made at startup.
    expect(regionModule.init).toBeUndefined()
  })

  it('tells the app how to open the overlays when it is ready, with the language of the app, and opens nothing', async () => {
    const host = new FakeRegionHost()
    hostMock.createElectronRegionHost.mockReturnValue(host)
    await regionModule.ready?.()
    expect(hostMock.createElectronRegionHost).toHaveBeenCalledTimes(1)
    const [options] = hostMock.createElectronRegionHost.mock.calls[0] as [{ locale: () => string }]
    expect(options.locale()).toBe(i18n.locale)
    expect(getRegionSelector().isSelecting).toBe(false)
    expect(host.windows).toEqual([])
  })

  it('puts the handle on globalThis in a test build, and takes it off on quit', async () => {
    // Vitest runs with `import.meta.env.MODE === 'test'`, which is the mode of a test build, so the
    // handle is there. A production build has neither it nor the file (tests/unit/testing/build.test.ts).
    hostMock.createElectronRegionHost.mockReturnValue(new FakeRegionHost())
    await regionModule.ready?.()
    await regionModule.start?.()
    expect(Reflect.get(globalThis, REGION_TEST_HANDLE)).toBeDefined()
    await regionModule.dispose?.()
    expect(Reflect.get(globalThis, REGION_TEST_HANDLE)).toBeUndefined()
  })

  it('opens the windows of a test build quietly: they never take the keyboard', async () => {
    const host = new FakeRegionHost([LAPTOP])
    hostMock.createElectronRegionHost.mockReturnValue(host)
    await regionModule.ready?.()
    void getRegionSelector().select()
    const window = host.windows[0]
    // The page is up, so the selector shows the window, and the one with the pointer would take the focus.
    getRegionSelector().receiveReady(window?.id ?? 0)
    expect(window?.shows).toEqual([{ focus: false }])
  })

  it('closes whatever is up on quit, and forgets the selector and the host', async () => {
    const host = new FakeRegionHost()
    hostMock.createElectronRegionHost.mockReturnValue(host)
    await regionModule.ready?.()
    await regionModule.start?.()
    const selection = getRegionSelector().select()
    expect(host.windows.length).toBeGreaterThan(0)
    await regionModule.dispose?.()
    await expect(selection).resolves.toEqual({ status: 'cancelled', reason: 'closed' })
    expect(host.windows.every((window) => window.closed)).toBe(true)
    expect(findRegionSelector()).toBeUndefined()
    expect(() => getRegionSelector()).toThrow(/no host yet/u)
  })
})
