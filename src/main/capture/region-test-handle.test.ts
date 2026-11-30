import { afterEach, describe, expect, it, vi } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary.
const electron = vi.hoisted(() => ({
  fromId: vi.fn<(id: number) => unknown>(),
  fromWebContents: vi.fn<(contents: unknown) => unknown>(),
}))
vi.mock('electron', () => ({
  webContents: { fromId: electron.fromId },
  BrowserWindow: { fromWebContents: electron.fromWebContents },
}))

import { createMemoryLogger } from '../log'
import { RegionSelector } from './region'
import { FakeOverlayWindow, FakeRegionHost, LAPTOP, MONITOR } from './region.testkit'
import {
  exposeRegionForTests,
  quietRegionHost,
  REGION_TEST_HANDLE,
  type RegionTestHandle,
} from './region-test-handle'

// The handle that the E2E test uses to drive the overlays (CAP-08), which only a test build has, and the
// quiet host that a test build opens its windows through.

let remove: (() => void) | undefined

afterEach(() => {
  remove?.()
  remove = undefined
})

function setup() {
  FakeOverlayWindow.resetIds()
  const host = new FakeRegionHost([LAPTOP])
  const selector = new RegionSelector({ host, log: createMemoryLogger('capture.region').logger })
  remove = exposeRegionForTests(selector)
  const handle = Reflect.get(globalThis, REGION_TEST_HANDLE) as RegionTestHandle
  return { host, selector, handle }
}

describe('the test handle of the region overlays', () => {
  it('is named so that the production-build guard finds it, and is hidden from for...in', () => {
    setup()
    expect(REGION_TEST_HANDLE).toMatch(/^__keyrecTest/u)
    expect(Object.keys(globalThis)).not.toContain(REGION_TEST_HANDLE)
  })

  it('begins a selection without waiting for it, and gives the result when it is over', async () => {
    const { host, selector, handle } = setup()
    handle.begin()
    expect(handle.isSelecting).toBe(true)
    expect(host.windows).toHaveLength(1)
    const id = host.windows[0]?.id ?? 0
    selector.receiveReady(id)
    selector.receiveCancel(id, 'escape')
    await expect(handle.result()).resolves.toEqual({ status: 'cancelled', reason: 'escape' })
    expect(handle.isSelecting).toBe(false)
  })

  it('cancels, as the machine does', async () => {
    const { handle } = setup()
    handle.begin()
    handle.cancel()
    await expect(handle.result()).resolves.toEqual({ status: 'cancelled', reason: 'cancelled' })
  })

  it('reports a selection that fails through `result`, and not as an unhandled rejection', async () => {
    const { host, handle } = setup()
    host.displayList = []
    handle.begin()
    await expect(handle.result()).rejects.toMatchObject({ code: 'CAP_E_STREAM' })
  })

  it('has no result before a selection was begun', async () => {
    const { handle } = setup()
    await expect(handle.result()).rejects.toThrow(/No selection was begun/u)
  })

  it('shows and hides the frame', async () => {
    const { host, selector, handle } = setup()
    const shown = handle.showFrame({
      displayId: 1,
      x: 126,
      y: 250,
      width: 800,
      height: 450,
      displayWidth: 1920,
      displayHeight: 1080,
      scaleFactor: 1.25,
    })
    expect(handle.hasFrame).toBe(true)
    selector.receiveReady(host.windows[0]?.id ?? 0)
    await expect(shown).resolves.toBe(true)
    handle.hideFrame()
    expect(handle.hasFrame).toBe(false)
  })

  it('is taken off globalThis by the function that it returns', () => {
    const { host } = setup()
    expect(host).toBeDefined()
    remove?.()
    remove = undefined
    expect(Reflect.get(globalThis, REGION_TEST_HANDLE)).toBeUndefined()
  })
})

describe('the quiet host of a test build', () => {
  function quiet() {
    FakeOverlayWindow.resetIds()
    const host = new FakeRegionHost([LAPTOP, MONITOR])
    const ignoring: number[] = []
    const quietHost = quietRegionHost(host, {
      windowOf: (id) => ({
        setIgnoreMouseEvents: (ignore) => {
          if (ignore) ignoring.push(id)
        },
      }),
    })
    return { host, quietHost, ignoring }
  }

  it('is the host that it wraps, as far as the displays, the pointer, the session and the language go', () => {
    const { host, quietHost } = quiet()
    host.cursor = MONITOR.id
    host.language = 'pt-BR'
    host.wayland = true
    host.frameAllowed = false
    expect(quietHost.displays()).toBe(host.displays())
    expect(quietHost.cursorDisplayId()).toBe(MONITOR.id)
    expect(quietHost.isWayland()).toBe(true)
    expect(quietHost.canDrawFrame()).toBe(false)
    expect(quietHost.locale()).toBe('pt-BR')
    const stop = quietHost.onDisplaysChanged(() => undefined)
    expect(host.listenerCount).toBe(1)
    stop()
    expect(host.listenerCount).toBe(0)
  })

  it('opens the same windows, and has every mouse event go through them', () => {
    const { host, quietHost, ignoring } = quiet()
    const window = quietHost.openOverlay({ kind: 'select', bounds: LAPTOP.bounds })
    expect(host.windows).toHaveLength(1)
    expect(host.windows[0]?.spec).toEqual({ kind: 'select', bounds: LAPTOP.bounds })
    expect(window.id).toBe(host.windows[0]?.id)
    expect(ignoring).toEqual([window.id])
  })

  it('shows a window in its place but never gives it the keyboard', () => {
    const { host, quietHost } = quiet()
    const window = quietHost.openOverlay({ kind: 'select', bounds: LAPTOP.bounds })
    window.show({ focus: true })
    window.show({ focus: false })
    expect(host.windows[0]?.shows).toEqual([{ focus: false }, { focus: false }])
  })

  it('passes everything else on to the window: where it is, where it goes, what it is told, and when it closes', () => {
    const { host, quietHost } = quiet()
    const window = quietHost.openOverlay({ kind: 'frame', bounds: MONITOR.bounds })
    const inner = host.windows[0]
    expect(window.loaded).toBe(inner?.loaded)
    expect(window.contentBounds()).toEqual(MONITOR.bounds)
    window.setBounds({ x: 1, y: 2, width: 3, height: 4 })
    expect(inner?.bounds).toEqual({ x: 1, y: 2, width: 3, height: 4 })
    expect(window.send({ type: 'clear' })).toBe(true)
    expect(inner?.sent).toEqual([{ type: 'clear' }])
    const gone = vi.fn()
    window.onGone(gone)
    inner?.vanish('crashed')
    expect(gone).toHaveBeenCalledWith('crashed')
    window.close()
    expect(inner?.closed).toBe(true)
  })

  it('finds the window of a page through Electron when it is not told how, and copes with one that is not there', () => {
    FakeOverlayWindow.resetIds()
    const host = new FakeRegionHost([LAPTOP])
    const setIgnoreMouseEvents = vi.fn()
    electron.fromId.mockReturnValueOnce({ contents: true }).mockReturnValueOnce(undefined)
    electron.fromWebContents.mockReturnValueOnce({ setIgnoreMouseEvents })
    const quietHost = quietRegionHost(host)
    quietHost.openOverlay({ kind: 'select', bounds: LAPTOP.bounds })
    expect(setIgnoreMouseEvents).toHaveBeenCalledWith(true)
    // A page whose web contents Electron cannot find is opened all the same.
    expect(() => quietHost.openOverlay({ kind: 'select', bounds: LAPTOP.bounds })).not.toThrow()
    // And one whose web contents has no window any more (it was closed in between).
    electron.fromId.mockReturnValueOnce({ contents: true })
    electron.fromWebContents.mockReturnValueOnce(null)
    expect(() => quietHost.openOverlay({ kind: 'select', bounds: LAPTOP.bounds })).not.toThrow()
  })
})
