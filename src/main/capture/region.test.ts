import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { frameOutline, type CaptureRegion } from '../../shared/capture/region'
import { IpcError } from '../../shared/ipc/core'
import type { OverlayStillFrame } from '../../shared/ipc/overlay'
import { createMemoryLogger } from '../log'
import {
  BOUNDS_ATTEMPTS,
  disposeRegionSelector,
  findRegionSelector,
  getRegionSelector,
  READY_TIMEOUT_MS,
  RegionSelector,
  setRegionHost,
  setRegionSelector,
  type RegionSelection,
} from './region'
import { FakeOverlayWindow, FakeRegionHost, LAPTOP, MONITOR, RETINA } from './region.testkit'

// The region selector (CAP-08): what it opens, when it shows it, what it makes of a confirmed rectangle on
// a desk of displays with different scales, and every way that a selection or a frame can end. It runs
// over fakes (region.testkit.ts), so no Electron is needed.

beforeEach(() => {
  FakeOverlayWindow.resetIds()
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  setRegionHost(undefined)
})

function make(host = new FakeRegionHost()) {
  const logs = createMemoryLogger('capture.region')
  const selector = new RegionSelector({ host, log: logs.logger })
  return { host, selector, logs }
}

/** Starts a selection and keeps its result, so that a test can read how it ended. */
function begin(selector: RegionSelector, options?: Parameters<RegionSelector['select']>[0]) {
  const outcome: { result?: RegionSelection; error?: unknown } = {}
  const promise = selector.select(options).then(
    (result) => {
      outcome.result = result
    },
    (error: unknown) => {
      outcome.error = error
    },
  )
  return { outcome, settled: () => promise }
}

/** Every page of the selection comes up. */
function allReady(host: FakeRegionHost, selector: RegionSelector): void {
  for (const window of host.windows) selector.receiveReady(window.id)
}

const RECT = { x: 100.4, y: 200.6, width: 640, height: 360 }

const STILL: OverlayStillFrame = {
  mimeType: 'image/png',
  width: 1920,
  height: 1080,
  bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
}

describe('opening the overlays', () => {
  it('opens one window per display, each at the bounds of its display (SM-07)', () => {
    const { host, selector } = make()
    begin(selector)
    expect(host.windows.map((window) => window.spec)).toEqual([
      { kind: 'select', bounds: LAPTOP.bounds },
      { kind: 'select', bounds: MONITOR.bounds },
      { kind: 'select', bounds: RETINA.bounds },
    ])
    expect(selector.isSelecting).toBe(true)
  })

  it('opens no window of its own to a desk of one display, and one for each of two', () => {
    const one = make(new FakeRegionHost([LAPTOP]))
    begin(one.selector)
    expect(one.host.windows).toHaveLength(1)
    const two = make(new FakeRegionHost([LAPTOP, MONITOR]))
    begin(two.selector)
    expect(two.host.windows).toHaveLength(2)
  })

  it('tells each page what to draw: the scale of its display, and a starting box on the display of the pointer only', () => {
    const { host, selector } = make()
    host.cursor = MONITOR.id
    begin(selector)
    const setups = host.windows.map((window) => selector.receiveReady(window.id))
    expect(setups).toEqual([
      { mode: 'select', locale: 'en', scaleFactor: 1.25, initialBox: false },
      { mode: 'select', locale: 'en', scaleFactor: 1, initialBox: true },
      { mode: 'select', locale: 'en', scaleFactor: 2, initialBox: false },
    ])
  })

  it('starts the box on the first display when the pointer cannot be found, and speaks the language of the app', () => {
    const { host, selector } = make()
    host.cursor = undefined
    host.language = 'pt-BR'
    begin(selector)
    const first = selector.receiveReady(host.windows[0]?.id ?? 0)
    expect(first).toMatchObject({ locale: 'pt-BR', initialBox: true })
  })

  it('shows nothing until every page is up, and then all together: the one with the pointer takes the focus', () => {
    const { host, selector } = make()
    host.cursor = RETINA.id
    begin(selector)
    const [laptop, monitor, retina] = host.windows
    selector.receiveReady(laptop?.id ?? 0)
    selector.receiveReady(monitor?.id ?? 0)
    expect(host.windows.flatMap((window) => window.shows)).toEqual([])
    selector.receiveReady(retina?.id ?? 0)
    expect(laptop?.shows).toEqual([{ focus: false }])
    expect(monitor?.shows).toEqual([{ focus: false }])
    expect(retina?.shows).toEqual([{ focus: true }])
  })

  it('shows after a page that asks twice (a reload) only once', () => {
    const { host, selector } = make(new FakeRegionHost([LAPTOP]))
    begin(selector)
    const window = host.windows[0]
    selector.receiveReady(window?.id ?? 0)
    selector.receiveReady(window?.id ?? 0)
    expect(window?.shows).toHaveLength(1)
  })

  it('refuses to open when there is no display, with the code of a stream that could not be opened', async () => {
    const { selector } = make(new FakeRegionHost([]))
    await expect(selector.select()).rejects.toMatchObject({
      code: 'CAP_E_STREAM',
      details: { stage: 'region' },
    })
    expect(selector.isSelecting).toBe(false)
  })

  it('closes what it opened and rejects when a window cannot be made half way', async () => {
    const host = new FakeRegionHost()
    host.openThrowsAt = 1
    const { selector } = make(host)
    await expect(selector.select()).rejects.toThrow(/could not make a window/u)
    expect(host.windows).toHaveLength(1)
    expect(host.windows[0]?.closed).toBe(true)
    expect(selector.isSelecting).toBe(false)
  })
})

describe('holding the windows to their displays', () => {
  it('leaves a window that is where it should be, and one that is within a DIP of it', () => {
    const { host, selector } = make(new FakeRegionHost([LAPTOP]))
    begin(selector)
    const window = host.windows[0]
    if (window !== undefined) window.bounds = { x: 1, y: -1, width: 1536, height: 863 }
    allReady(host, selector)
    expect(window?.calls.filter((call) => call.startsWith('setBounds'))).toEqual([])
  })

  it('puts a window that came out the wrong size back before it is shown, and again after (Windows, mixed DPI)', () => {
    const { host, selector } = make(new FakeRegionHost([LAPTOP, MONITOR]))
    begin(selector)
    const wrong = host.windows[1]
    if (wrong !== undefined) {
      // It came out as the first display's size scaled to its own, 17% too big: a window of the wrong DPI.
      wrong.bounds = { x: 1536, y: 0, width: 2995, height: 1685 }
      // The first attempt is ignored, as the system does, and the second is obeyed.
      wrong.drift = (requested, attempt) =>
        attempt === 1 ? { x: 1536, y: 0, width: 2995, height: 1685 } : { ...requested }
    }
    allReady(host, selector)
    expect(wrong?.calls).toEqual([
      'setBounds:2560x1440@1536,0',
      'setBounds:2560x1440@1536,0',
      'show',
    ])
    expect(wrong?.bounds).toEqual(MONITOR.bounds)
  })

  it('checks again after the window is shown, which is when the system may resize it', () => {
    const { host, selector } = make(new FakeRegionHost([LAPTOP]))
    begin(selector)
    const window = host.windows[0]
    if (window === undefined) throw new Error('no window')
    const show = window.show.bind(window)
    window.show = (options) => {
      show(options)
      // Shown on its display, the window is made 6 DIP too wide by a thick frame.
      window.bounds = { ...window.bounds, width: window.bounds.width + 6 }
    }
    allReady(host, selector)
    expect(window.calls).toEqual(['show:focus', 'setBounds:1536x864@0,0'])
    expect(window.bounds).toEqual(LAPTOP.bounds)
  })

  it('gives up after a few tries, says so, and goes on: the selection still maps by where the window is', () => {
    const { host, selector, logs } = make(new FakeRegionHost([LAPTOP]))
    begin(selector)
    const window = host.windows[0]
    if (window === undefined) throw new Error('no window')
    window.bounds = { x: 0, y: 24, width: 1536, height: 840 }
    window.drift = () => ({ x: 0, y: 24, width: 1536, height: 840 })
    allReady(host, selector)
    // Every check puts it back as many times as there are attempts, before and after the show.
    expect(window.calls.filter((call) => call.startsWith('setBounds'))).toHaveLength(
      2 * BOUNDS_ATTEMPTS,
    )
    expect(window.shows).toHaveLength(1)
    expect(logs.records.map((record) => record.msg)).toContain(
      'An overlay window is not at the bounds of its display',
    )
  })
})

describe('what the pages say', () => {
  it('clears the selection of the other displays when one begins, and not that of the display itself (SM-07)', () => {
    const { host, selector } = make()
    begin(selector)
    allReady(host, selector)
    const [laptop, monitor, retina] = host.windows
    selector.receiveBegin(monitor?.id ?? 0)
    expect(laptop?.sent).toEqual([{ type: 'clear' }])
    expect(retina?.sent).toEqual([{ type: 'clear' }])
    expect(monitor?.sent).toEqual([])
  })

  it('does not fail when a page cannot be reached, or when a send throws', () => {
    const { host, selector, logs } = make()
    begin(selector)
    allReady(host, selector)
    const [laptop, monitor, retina] = host.windows
    if (laptop !== undefined) laptop.delivers = false
    if (retina !== undefined) retina.sendThrows = true
    expect(() => {
      selector.receiveBegin(monitor?.id ?? 0)
    }).not.toThrow()
    expect(logs.records.map((record) => record.msg)).toContain(
      'A command could not be sent to an overlay',
    )
  })

  it('does not send the command to a page that is not up yet', () => {
    const { host, selector } = make(new FakeRegionHost([LAPTOP, MONITOR]))
    begin(selector)
    const [first, second] = host.windows
    selector.receiveReady(first?.id ?? 0)
    selector.receiveBegin(first?.id ?? 0)
    expect(second?.sent).toEqual([])
  })

  it('refuses a call from a window that is not an overlay: the pop-up, or one that has closed', () => {
    const { host, selector } = make()
    begin(selector)
    expect(() => selector.receiveReady(999)).toThrow(IpcError)
    expect(() => selector.receiveReady(999)).toThrow(/IPC_E_SENDER/u)
    expect(() => {
      selector.receiveBegin(999)
    }).toThrow(/IPC_E_SENDER/u)
    expect(() => {
      selector.receiveConfirm(999, { rect: RECT, viewport: { width: 1, height: 1 } })
    }).toThrow(/IPC_E_SENDER/u)
    expect(() => {
      selector.receiveCancel(999, 'escape')
    }).toThrow(/IPC_E_SENDER/u)
    expect(selector.isOverlaySender(999)).toBe(false)
    expect(selector.isOverlaySender(host.windows[0]?.id ?? 0)).toBe(true)
  })
})

describe('a confirmed rectangle becomes a region (SM-08)', () => {
  /** Opens a selection on the desk, confirms RECT from the window of `display`, and returns what came of it. */
  async function confirmOn(displayIndex: number, host = new FakeRegionHost()) {
    const { selector } = make(host)
    const { outcome, settled } = begin(selector)
    allReady(host, selector)
    const window = host.windows[displayIndex]
    selector.receiveConfirm(window?.id ?? 0, { rect: RECT, viewport: { width: 1536, height: 864 } })
    await settled()
    return { outcome, host, selector, window }
  }

  it('is in physical pixels of the display it was made on, on even numbers: the laptop at 125%', async () => {
    const { outcome } = await confirmOn(0)
    expect(outcome.result).toEqual({
      status: 'confirmed',
      region: {
        displayId: 1,
        x: 126,
        y: 250,
        width: 800,
        height: 450,
        displayWidth: 1920,
        displayHeight: 1080,
        scaleFactor: 1.25,
      },
    })
  })

  it('is the same rectangle in other pixels on a monitor at 100%', async () => {
    const { outcome } = await confirmOn(1)
    expect(outcome.result).toEqual({
      status: 'confirmed',
      region: {
        displayId: 2,
        x: 100,
        y: 200,
        width: 640,
        height: 360,
        displayWidth: 2560,
        displayHeight: 1440,
        scaleFactor: 1,
      },
    })
  })

  it('is the same rectangle in other pixels again on a Retina display at 200%, with a negative origin on the desk', async () => {
    const { outcome } = await confirmOn(2)
    expect(outcome.result).toEqual({
      status: 'confirmed',
      region: {
        displayId: 3,
        x: 200,
        y: 402,
        width: 1280,
        height: 720,
        displayWidth: 3024,
        displayHeight: 1964,
        scaleFactor: 2,
      },
    })
  })

  it('closes every overlay, and is no longer selecting', async () => {
    const { host, selector } = await confirmOn(0)
    expect(host.windows.every((window) => window.closed)).toBe(true)
    expect(selector.isSelecting).toBe(false)
    expect(host.listenerCount).toBe(0)
  })

  it('reads the display when the person confirms, and not when the window opened', async () => {
    const host = new FakeRegionHost()
    const { selector } = make(host)
    const { outcome, settled } = begin(selector)
    allReady(host, selector)
    // The person changed that display from 125% to 150% while the overlay was up: its DIP size shrank.
    host.displayList = [
      { ...LAPTOP, bounds: { x: 0, y: 0, width: 1280, height: 720 }, scaleFactor: 1.5 },
      MONITOR,
      RETINA,
    ]
    selector.receiveConfirm(host.windows[0]?.id ?? 0, {
      rect: { x: 100, y: 100, width: 400, height: 300 },
      viewport: { width: 1280, height: 720 },
    })
    await settled()
    // 100 * 1.5 = 150, 500 * 1.5 = 750, 400 * 1.5 = 600 and 400 * 1.5 = 600 (y 150 to 600 is 450 tall).
    expect(outcome.result).toMatchObject({
      status: 'confirmed',
      region: { x: 150, y: 150, width: 600, height: 450, displayWidth: 1920, scaleFactor: 1.5 },
    })
  })

  it('counts from where the window really is, when the system put it below the menu bar', async () => {
    const host = new FakeRegionHost([MONITOR])
    const { selector, logs } = make(host)
    const { outcome, settled } = begin(selector)
    const window = host.windows[0]
    if (window === undefined) throw new Error('no window')
    // The system keeps it below a 24 DIP menu bar, and puts it there again whenever it is told otherwise.
    window.bounds = { x: 1536, y: 24, width: 2560, height: 1416 }
    window.drift = () => ({ x: 1536, y: 24, width: 2560, height: 1416 })
    allReady(host, selector)
    // The content starts 24 DIP below the top of its display, so a point 100 DIP down is 124 down the display.
    selector.receiveConfirm(window.id, {
      rect: { x: 100, y: 100, width: 640, height: 360 },
      viewport: { width: 2560, height: 1416 },
    })
    await settled()
    expect(outcome.result).toMatchObject({
      status: 'confirmed',
      region: { x: 100, y: 124, width: 640 },
    })
    expect(logs.records.map((record) => record.msg)).toContain(
      'An overlay window is not at the origin of its display',
    )
  })

  it('cuts a rectangle that overhangs its display', async () => {
    const host = new FakeRegionHost([LAPTOP])
    const { selector } = make(host)
    const { outcome, settled } = begin(selector)
    allReady(host, selector)
    selector.receiveConfirm(host.windows[0]?.id ?? 0, {
      rect: { x: 1400, y: 800, width: 500, height: 500 },
      viewport: { width: 1536, height: 864 },
    })
    await settled()
    // 1400 * 1.25 = 1750 to the end of the display at 1920, and 800 * 1.25 = 1000 to 1080.
    expect(outcome.result).toMatchObject({
      status: 'confirmed',
      region: { x: 1750, y: 1000, width: 170, height: 80 },
    })
  })

  it('refuses a rectangle that is too small to record, and keeps the selection open', () => {
    const host = new FakeRegionHost([LAPTOP])
    const { selector, logs } = make(host)
    const { outcome } = begin(selector)
    allReady(host, selector)
    const window = host.windows[0]
    expect(() => {
      selector.receiveConfirm(window?.id ?? 0, {
        rect: { x: 100, y: 100, width: 10, height: 400 },
        viewport: { width: 1536, height: 864 },
      })
    }).toThrow(/IPC_E_PAYLOAD: the selection is too small to record/u)
    expect(selector.isSelecting).toBe(true)
    expect(window?.closed).toBe(false)
    expect(outcome.result).toBeUndefined()
    expect(logs.records.map((record) => record.msg)).toContain(
      'A selection that is too small to record was confirmed',
    )
  })

  it('cancels as displays-changed when the display of the window is gone by then', async () => {
    const host = new FakeRegionHost()
    const { selector } = make(host)
    const { outcome, settled } = begin(selector)
    allReady(host, selector)
    host.displayList = [LAPTOP, MONITOR]
    selector.receiveConfirm(host.windows[2]?.id ?? 0, {
      rect: RECT,
      viewport: { width: 1512, height: 982 },
    })
    await settled()
    expect(outcome.result).toEqual({ status: 'cancelled', reason: 'displays-changed' })
    expect(host.windows.every((window) => window.closed)).toBe(true)
  })

  it('has nothing to confirm after the selection has ended: a double press does nothing', async () => {
    const host = new FakeRegionHost([LAPTOP])
    const { selector } = make(host)
    const { settled } = begin(selector)
    allReady(host, selector)
    const id = host.windows[0]?.id ?? 0
    selector.receiveCancel(id, 'escape')
    await settled()
    // The window is closed, so the sender is no longer known: that is the refusal of a window that is gone.
    expect(() => {
      selector.receiveConfirm(id, { rect: RECT, viewport: { width: 1536, height: 864 } })
    }).toThrow(/IPC_E_SENDER/u)
  })
})

describe('cancelling (SM-09)', () => {
  it.each(['escape', 'pointer'] as const)(
    'ends as cancelled with the reason %s, and closes the overlays',
    async (reason) => {
      const host = new FakeRegionHost()
      const { selector } = make(host)
      const { outcome, settled } = begin(selector)
      allReady(host, selector)
      selector.receiveCancel(host.windows[1]?.id ?? 0, reason)
      await settled()
      expect(outcome.result).toEqual({ status: 'cancelled', reason })
      expect(host.windows.every((window) => window.closed)).toBe(true)
      expect(selector.isSelecting).toBe(false)
    },
  )

  it('ends as cancelled when the machine leaves the state', async () => {
    const host = new FakeRegionHost()
    const { selector } = make(host)
    const { outcome, settled } = begin(selector)
    allReady(host, selector)
    selector.cancel()
    await settled()
    expect(outcome.result).toEqual({ status: 'cancelled', reason: 'cancelled' })
    expect(host.windows.every((window) => window.closed)).toBe(true)
  })

  it('does nothing to cancel when nothing is open', () => {
    const { selector } = make()
    expect(() => {
      selector.cancel()
    }).not.toThrow()
  })

  it('ends the selection that is open when a new one begins: it is superseded, and the new one opens', async () => {
    const host = new FakeRegionHost([LAPTOP])
    const { selector } = make(host)
    const first = begin(selector)
    const second = begin(selector)
    await first.settled()
    expect(first.outcome.result).toEqual({ status: 'cancelled', reason: 'superseded' })
    expect(host.windows).toHaveLength(2)
    expect(host.windows[0]?.closed).toBe(true)
    expect(host.windows[1]?.closed).toBe(false)
    selector.receiveCancel(host.windows[1]?.id ?? 0, 'escape')
    await second.settled()
    expect(second.outcome.result).toEqual({ status: 'cancelled', reason: 'escape' })
  })

  it('resolves cancelled when it is disposed while it waits', async () => {
    const host = new FakeRegionHost([LAPTOP])
    const { selector } = make(host)
    const { outcome, settled } = begin(selector)
    selector.dispose()
    await settled()
    expect(outcome.result).toEqual({ status: 'cancelled', reason: 'closed' })
    expect(host.windows[0]?.closed).toBe(true)
  })
})

describe('when the displays change', () => {
  it('cancels the selection as displays-changed, and closes every overlay', async () => {
    const host = new FakeRegionHost()
    const { selector } = make(host)
    const { outcome, settled } = begin(selector)
    allReady(host, selector)
    host.changeDisplays()
    await settled()
    expect(outcome.result).toEqual({ status: 'cancelled', reason: 'displays-changed' })
    expect(host.windows.every((window) => window.closed)).toBe(true)
    expect(host.listenerCount).toBe(0)
  })

  it('also cancels while the pages are still loading', async () => {
    const host = new FakeRegionHost()
    const { selector } = make(host)
    const { outcome, settled } = begin(selector)
    host.changeDisplays()
    await settled()
    expect(outcome.result).toEqual({ status: 'cancelled', reason: 'displays-changed' })
  })

  it('does not listen for it once the selection is over', async () => {
    const host = new FakeRegionHost([LAPTOP])
    const { selector } = make(host)
    const { settled } = begin(selector)
    allReady(host, selector)
    selector.receiveCancel(host.windows[0]?.id ?? 0, 'escape')
    await settled()
    expect(host.listenerCount).toBe(0)
  })
})

describe('pages that do not come up', () => {
  it('leaves out the display of a page that has not said ready in time, and shows the others', () => {
    const { host, selector, logs } = make()
    begin(selector)
    const [laptop, monitor, retina] = host.windows
    selector.receiveReady(laptop?.id ?? 0)
    selector.receiveReady(retina?.id ?? 0)
    expect(host.windows.flatMap((window) => window.shows)).toEqual([])
    vi.advanceTimersByTime(READY_TIMEOUT_MS)
    expect(monitor?.closed).toBe(true)
    expect(laptop?.shows).toHaveLength(1)
    expect(retina?.shows).toHaveLength(1)
    expect(monitor?.shows).toEqual([])
    expect(logs.records.map((record) => record.msg)).toContain(
      'An overlay page did not become ready in time, so its display is left out',
    )
  })

  it('moves the focus to a window that is left if the one with the pointer was left out', () => {
    const { host, selector } = make(new FakeRegionHost([LAPTOP, MONITOR]))
    begin(selector)
    const [laptop, monitor] = host.windows
    // The pointer is on the laptop, whose page never comes.
    selector.receiveReady(monitor?.id ?? 0)
    vi.advanceTimersByTime(READY_TIMEOUT_MS)
    expect(laptop?.closed).toBe(true)
    expect(monitor?.shows).toEqual([{ focus: true }])
  })

  it('rejects when no page comes up at all', async () => {
    const { host, selector } = make()
    const { outcome, settled } = begin(selector)
    vi.advanceTimersByTime(READY_TIMEOUT_MS)
    await settled()
    expect(outcome.error).toMatchObject({ code: 'CAP_E_STREAM', details: { stage: 'region' } })
    expect(host.windows.every((window) => window.closed)).toBe(true)
    expect(selector.isSelecting).toBe(false)
  })

  it('drops a page that fails to load and shows the others', async () => {
    const { host, selector } = make(new FakeRegionHost([LAPTOP, MONITOR]))
    begin(selector)
    const [laptop, monitor] = host.windows
    selector.receiveReady(monitor?.id ?? 0)
    laptop?.failLoading()
    await vi.advanceTimersByTimeAsync(0)
    // The one that was waited for is gone, so the rest are shown without waiting for the timeout.
    expect(monitor?.shows).toHaveLength(1)
    expect(selector.isSelecting).toBe(true)
    // And the window of the page that failed is not left behind, hidden.
    expect(laptop?.closed).toBe(true)
    expect(monitor?.closed).toBe(false)
  })

  it('rejects when every page fails to load, and leaves no window behind', async () => {
    const { host, selector } = make(new FakeRegionHost([LAPTOP, MONITOR]))
    const { outcome, settled } = begin(selector)
    for (const window of host.windows) window.failLoading()
    await settled()
    expect(outcome.error).toMatchObject({ code: 'CAP_E_STREAM', details: { stage: 'region' } })
    expect(host.windows.every((window) => window.closed)).toBe(true)
  })

  it('cancels as closed when the last window is gone while the overlays are up', async () => {
    const { host, selector } = make(new FakeRegionHost([LAPTOP, MONITOR]))
    const { outcome, settled } = begin(selector)
    allReady(host, selector)
    host.windows[0]?.vanish()
    expect(selector.isSelecting).toBe(true)
    host.windows[1]?.vanish('killed')
    await settled()
    expect(outcome.result).toEqual({ status: 'cancelled', reason: 'closed' })
  })

  it('ignores a window that was closed by the selector itself', async () => {
    const { host, selector } = make(new FakeRegionHost([LAPTOP]))
    const { outcome, settled } = begin(selector)
    allReady(host, selector)
    selector.receiveCancel(host.windows[0]?.id ?? 0, 'escape')
    await settled()
    host.windows[0]?.vanish('closed')
    expect(outcome.result).toEqual({ status: 'cancelled', reason: 'escape' })
  })
})

describe('a Wayland session: the selection is made on a still frame', () => {
  it('needs the still frame, and says so without opening a window', async () => {
    const host = new FakeRegionHost()
    host.wayland = true
    const { selector } = make(host)
    await expect(selector.select()).rejects.toMatchObject({
      code: 'CAP_E_STREAM',
      details: { stage: 'region' },
    })
    expect(host.windows).toEqual([])
  })

  it('opens one window, not one per display, and tells its page the picture', () => {
    const host = new FakeRegionHost()
    host.wayland = true
    const { selector } = make(host)
    begin(selector, { still: STILL })
    expect(host.windows.map((window) => window.spec.kind)).toEqual(['still'])
    expect(selector.receiveReady(host.windows[0]?.id ?? 0)).toEqual({
      mode: 'still',
      locale: 'en',
      still: STILL,
      initialBox: true,
    })
    expect(host.windows[0]?.shows).toEqual([{ focus: true }])
  })

  it('does not hold the window to a display: it is full-screen, and the system places it', () => {
    const host = new FakeRegionHost()
    host.wayland = true
    const { selector } = make(host)
    begin(selector, { still: STILL })
    const window = host.windows[0]
    if (window !== undefined) window.bounds = { x: 0, y: 0, width: 2560, height: 1440 }
    allReady(host, selector)
    expect(window?.calls).toEqual(['show:focus'])
  })

  it('makes the region on the pixels of the picture: the window is laid out like the page saw it', async () => {
    const host = new FakeRegionHost()
    host.wayland = true
    const { selector } = make(host)
    const { outcome, settled } = begin(selector, { still: STILL })
    allReady(host, selector)
    // A 1920x1080 picture in a 1280x800 window is 1280x720 DIP, with a 40 DIP bar above it, and a DIP
    // is 1.5 pixels of the picture. The box is 640x360 DIP at 320,220: 480,270 960x540 pixels.
    selector.receiveConfirm(host.windows[0]?.id ?? 0, {
      rect: { x: 320, y: 220, width: 640, height: 360 },
      viewport: { width: 1280, height: 800 },
    })
    await settled()
    expect(outcome.result).toEqual({
      status: 'confirmed',
      region: {
        displayId: null,
        x: 480,
        y: 270,
        width: 960,
        height: 540,
        displayWidth: 1920,
        displayHeight: 1080,
        scaleFactor: 1,
      },
    })
  })

  it('does not listen for the displays, which have nothing to do with a picture', () => {
    const host = new FakeRegionHost()
    host.wayland = true
    const { selector } = make(host)
    begin(selector, { still: STILL })
    expect(host.listenerCount).toBe(0)
  })

  it('opens the window on the first display when the pointer cannot be read, and on none when there is none', () => {
    const host = new FakeRegionHost([])
    host.wayland = true
    const { selector } = make(host)
    begin(selector, { still: STILL })
    expect(host.windows[0]?.spec.bounds).toEqual({ x: 0, y: 0, width: 1280, height: 720 })
  })

  it('ignores a still frame anywhere else: the live screen is what is selected on', () => {
    const { host, selector } = make()
    begin(selector, { still: STILL })
    expect(host.windows.map((window) => window.spec.kind)).toEqual(['select', 'select', 'select'])
  })
})

describe('the frame around a recording', () => {
  const REGION: CaptureRegion = {
    displayId: 1,
    x: 126,
    y: 250,
    width: 800,
    height: 450,
    displayWidth: 1920,
    displayHeight: 1080,
    scaleFactor: 1.25,
  }

  function showFrame(host = new FakeRegionHost(), region = REGION) {
    const { selector, logs } = make(host)
    const shown = selector.showFrame(region)
    return { selector, logs, host, shown }
  }

  it('opens a window over the display of the region, and tells its page where to draw: outside the region', async () => {
    const { host, selector, shown } = showFrame()
    expect(host.windows.map((window) => window.spec)).toEqual([
      { kind: 'frame', bounds: LAPTOP.bounds },
    ])
    const setup = selector.receiveReady(host.windows[0]?.id ?? 0)
    expect(setup).toEqual({ mode: 'frame', locale: 'en', outline: frameOutline(REGION, 1.25) })
    await expect(shown).resolves.toBe(true)
    // 100.8,200 640x360 DIP, grown by 2/1.25 + 1 = 2.6 on each side.
    expect(frameOutline(REGION, 1.25).x).toBeCloseTo(98.2, 9)
    expect(host.windows[0]?.shows).toEqual([{ focus: false }])
    expect(selector.hasFrame).toBe(true)
  })

  it('uses the scale that the display has now', async () => {
    const host = new FakeRegionHost()
    host.displayList = [{ ...LAPTOP, scaleFactor: 2 }, MONITOR, RETINA]
    const { selector, shown } = showFrame(host)
    const setup = selector.receiveReady(host.windows[0]?.id ?? 0)
    expect(setup).toMatchObject({ outline: frameOutline(REGION, 2) })
    await shown
  })

  it('is held to the bounds of its display like the selection', async () => {
    const { host, selector, shown } = showFrame()
    const window = host.windows[0]
    if (window !== undefined) window.bounds = { x: 0, y: 0, width: 1500, height: 864 }
    selector.receiveReady(window?.id ?? 0)
    await shown
    expect(window?.calls).toEqual(['setBounds:1536x864@0,0', 'show'])
  })

  it('is not drawn where windows cannot be placed, and opens nothing', async () => {
    const host = new FakeRegionHost()
    host.frameAllowed = false
    const { shown } = showFrame(host)
    await expect(shown).resolves.toBe(false)
    expect(host.windows).toEqual([])
  })

  it('is not drawn for a region of a still frame, which has no display, and says why', async () => {
    const { host, shown, logs } = showFrame(new FakeRegionHost(), {
      ...REGION,
      displayId: null,
    })
    await expect(shown).resolves.toBe(false)
    expect(host.windows).toEqual([])
    // A reason of its own, and not the one of a display that is gone.
    expect(logs.records.map((record) => record.msg)).toEqual([
      'No frame is drawn for a region of a still frame: it has no display',
    ])
  })

  it('is not drawn when the display of the region is gone, and says so', async () => {
    const { host, shown, logs } = showFrame(new FakeRegionHost([MONITOR]))
    await expect(shown).resolves.toBe(false)
    expect(host.windows).toEqual([])
    expect(logs.records.map((record) => record.msg)).toContain(
      'No frame is drawn: the display of the region is not there',
    )
  })

  it('resolves false, and never rejects, when the window cannot be made', async () => {
    const host = new FakeRegionHost()
    host.openThrowsAt = 0
    const { shown } = showFrame(host)
    await expect(shown).resolves.toBe(false)
  })

  it('resolves false and is taken down when its page does not come up in time', async () => {
    const { host, selector, shown } = showFrame()
    vi.advanceTimersByTime(READY_TIMEOUT_MS)
    await expect(shown).resolves.toBe(false)
    expect(host.windows[0]?.closed).toBe(true)
    expect(selector.hasFrame).toBe(false)
  })

  it('is taken down by hideFrame, and the window closed', async () => {
    const { host, selector, shown } = showFrame()
    selector.receiveReady(host.windows[0]?.id ?? 0)
    await shown
    selector.hideFrame()
    expect(host.windows[0]?.closed).toBe(true)
    expect(selector.hasFrame).toBe(false)
    expect(host.listenerCount).toBe(0)
    expect(() => {
      selector.hideFrame()
    }).not.toThrow()
  })

  it('is taken down when the displays change, because it was drawn for the old ones', async () => {
    const { host, selector, shown } = showFrame()
    selector.receiveReady(host.windows[0]?.id ?? 0)
    await shown
    host.changeDisplays()
    expect(host.windows[0]?.closed).toBe(true)
    expect(selector.hasFrame).toBe(false)
  })

  it('is taken down when its window goes away', async () => {
    const { host, selector, shown } = showFrame()
    selector.receiveReady(host.windows[0]?.id ?? 0)
    await shown
    host.windows[0]?.vanish()
    expect(selector.hasFrame).toBe(false)
  })

  it('is taken down when its page fails to load', async () => {
    const { host, selector, shown } = showFrame()
    host.windows[0]?.failLoading()
    await expect(shown).resolves.toBe(false)
    expect(selector.hasFrame).toBe(false)
  })

  it('replaces the frame that is up', async () => {
    const { host, selector, shown } = showFrame()
    selector.receiveReady(host.windows[0]?.id ?? 0)
    await shown
    const second = selector.showFrame({ ...REGION, displayId: 2, scaleFactor: 1 })
    expect(host.windows[0]?.closed).toBe(true)
    expect(host.windows[1]?.spec.bounds).toEqual(MONITOR.bounds)
    selector.receiveReady(host.windows[1]?.id ?? 0)
    await expect(second).resolves.toBe(true)
  })

  it('is taken down when a new selection begins', async () => {
    const { host, selector, shown } = showFrame()
    selector.receiveReady(host.windows[0]?.id ?? 0)
    await shown
    begin(selector)
    expect(host.windows[0]?.closed).toBe(true)
    expect(selector.hasFrame).toBe(false)
  })

  it('lets a frame and a selection tell their pages apart: a frame page cannot confirm or cancel a selection', async () => {
    const { host, selector, shown } = showFrame()
    const frameId = host.windows[0]?.id ?? 0
    selector.receiveReady(frameId)
    await shown
    const { outcome } = begin(selector)
    // `select` took the frame down, so open it again beside the selection.
    const again = selector.showFrame(REGION)
    const frame = host.windows.at(-1)
    selector.receiveReady(frame?.id ?? 0)
    await again
    selector.receiveCancel(frame?.id ?? 0, 'escape')
    selector.receiveConfirm(frame?.id ?? 0, { rect: RECT, viewport: { width: 1, height: 1 } })
    selector.receiveBegin(frame?.id ?? 0)
    expect(outcome.result).toBeUndefined()
    expect(selector.isSelecting).toBe(true)
  })

  it('is closed with the selector', async () => {
    const { host, selector, shown } = showFrame()
    selector.receiveReady(host.windows[0]?.id ?? 0)
    await shown
    selector.dispose()
    expect(host.windows[0]?.closed).toBe(true)
  })
})

describe('after it is disposed', () => {
  it('rejects a selection, and shows no frame', async () => {
    const { selector, host } = make()
    selector.dispose()
    selector.dispose()
    await expect(selector.select()).rejects.toThrow(/disposed/u)
    await expect(
      selector.showFrame({
        displayId: 1,
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        displayWidth: 1920,
        displayHeight: 1080,
        scaleFactor: 1,
      }),
    ).resolves.toBe(false)
    expect(host.windows).toEqual([])
  })
})

describe('the selector of the app', () => {
  it('needs a host, which the region module gives it when the app is ready', () => {
    expect(() => getRegionSelector()).toThrow(/no host yet/u)
    expect(findRegionSelector()).toBeUndefined()
  })

  it('is made on first use, and is the same one afterwards', () => {
    setRegionHost(new FakeRegionHost())
    const selector = getRegionSelector()
    expect(getRegionSelector()).toBe(selector)
    expect(findRegionSelector()).toBe(selector)
  })

  it('is disposed of, and forgotten, when the host changes or goes', async () => {
    setRegionHost(new FakeRegionHost([LAPTOP]))
    const selector = getRegionSelector()
    const { outcome, settled } = begin(selector)
    setRegionHost(undefined)
    await settled()
    expect(outcome.result).toEqual({ status: 'cancelled', reason: 'closed' })
    expect(findRegionSelector()).toBeUndefined()
  })

  it('can be replaced by one that a test made, and disposes of the one it replaces', async () => {
    setRegionHost(new FakeRegionHost([LAPTOP]))
    const first = getRegionSelector()
    const { outcome, settled } = begin(first)
    const { selector: second } = make()
    setRegionSelector(second)
    await settled()
    expect(outcome.result).toEqual({ status: 'cancelled', reason: 'closed' })
    expect(getRegionSelector()).toBe(second)
    setRegionSelector(second)
    setRegionSelector(undefined)
    expect(findRegionSelector()).toBeUndefined()
  })

  it('is closed by disposeRegionSelector, which is safe to call twice', async () => {
    setRegionHost(new FakeRegionHost([LAPTOP]))
    const { outcome, settled } = begin(getRegionSelector())
    disposeRegionSelector()
    disposeRegionSelector()
    await settled()
    expect(outcome.result).toEqual({ status: 'cancelled', reason: 'closed' })
  })
})

describe('the log', () => {
  it('says what was confirmed in numbers, and never the picture of a still frame', async () => {
    const host = new FakeRegionHost()
    host.wayland = true
    const { selector, logs } = make(host)
    const { settled } = begin(selector, { still: STILL })
    allReady(host, selector)
    selector.receiveConfirm(host.windows[0]?.id ?? 0, {
      rect: { x: 320, y: 220, width: 640, height: 360 },
      viewport: { width: 1280, height: 800 },
    })
    await settled()
    expect(logs.records.map((record) => record.msg)).toContain('A region was confirmed')
    expect(JSON.stringify(logs.records)).not.toMatch(/bytes|89,80|PNG/u)
  })
})
