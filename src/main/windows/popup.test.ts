import type { Rectangle } from 'electron'
import { afterEach, describe, expect, it } from 'vitest'
import type { SettingsPatch } from '../../shared/settingsSchema'
import {
  BLUR_TOGGLE_GRACE_MS,
  CLOSE_LOOP_LIMIT,
  CLOSE_LOOP_WINDOW_MS,
  findPopup,
  getPopup,
  LOAD_RETRY_DELAYS_MS,
  MOVE_SETTLE_MS,
  READY_FALLBACK_MS,
  setPopup,
} from './popup'
import { POPUP_STATES, RESIZE_DURATION_MS, type PopupState } from './sizes'
import {
  createHarness,
  display,
  LINUX_WAYLAND,
  LINUX_X11,
  MACOS,
  PRIMARY,
  RIGHT,
  WINDOWS_10,
  WINDOWS_11,
  type Harness,
  type HarnessOptions,
} from './windows.testkit'

// The pop-up window manager, driven through fakes: a clock that a test advances, a window that records
// its calls, a desktop of displays and the real settings service over memory. Every rule of the
// header of popup.ts has a test here. Numbers are DIPs on a 1920×1080 display with a 40px taskbar
// (its work area is 1920×1040), which is `PRIMARY` of the testkit.

/** The settings of a window that was dragged to the top centre of display 1 (anchor 960, 100). */
const NEAR_THE_TOP: SettingsPatch = { window: { positions: { '1': { x: 960, y: 100 } } } }

const IDLE_AT_TOP = bounds(780, 100, 360, 236)

function bounds(x: number, y: number, width: number, height: number): Rectangle {
  return { x, y, width, height }
}

/** Lets the promise of `loadURL` settle. */
async function settle(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

function failure(): Error {
  return Object.assign(new Error('ERR_FAILED (-2) loading the page'), {
    code: 'ERR_FAILED',
    errno: -2,
  })
}

/**
 * A ready window, shown, in `state`, at the top of display 1 unless the options say otherwise. The
 * move that placing it made has settled, so no timer of the window is pending.
 */
function shownIn(state: PopupState, options: HarnessOptions = {}): Harness {
  const h = createHarness({ settings: NEAR_THE_TOP, ...options })
  h.manager.setState(state)
  h.startReady()
  h.manager.show()
  h.clock.advance(MOVE_SETTLE_MS)
  return h
}

/** The `setBounds` calls of a window since `from`, as text. */
function moves(h: Harness, from = 0): string[] {
  return h.window.callsLike('setBounds').slice(from)
}

function centreX(rectangle: Rectangle): number {
  return rectangle.x + rectangle.width / 2
}

afterEach(() => {
  setPopup(undefined)
})

// =============================================================================================

describe('making the window', () => {
  it('makes one hidden window with the options of its platform and loads the page with the material', () => {
    const h = createHarness({ host: WINDOWS_11 })
    h.manager.start()
    h.manager.start()

    expect(h.windows).toHaveLength(1)
    expect(h.created[0]).toMatchObject({
      frame: false,
      transparent: false,
      backgroundMaterial: 'acrylic',
    })
    expect(h.window.isVisible()).toBe(false)
    expect(h.window.callsLike('show')).toEqual([])
    expect(h.window.loads).toEqual(['app://keyrec/index.html?material=native'])
    expect(h.manager.windowMaterial).toBe('native')
    expect(h.manager.getWindow()).toBe(h.window.asWindow())
  })

  it.each([
    ['Windows 10', WINDOWS_10, 'solid'],
    ['Linux', LINUX_X11, 'solid'],
    ['macOS', MACOS, 'native'],
    ['a test build', { ...WINDOWS_11, testBuild: true }, 'solid'],
  ] as const)('tells the page on %s that the material is %s', (_name, host, material) => {
    const h = createHarness({ host })
    h.manager.start()
    expect(h.window.loads).toEqual([`app://keyrec/index.html?material=${material}`])
  })

  it('stacks at the floating level, and over fullscreen apps on macOS', () => {
    const mac = createHarness({ host: MACOS })
    mac.manager.start()
    expect(mac.window.calls).toEqual([
      'setVisibleOnAllWorkspaces:true:{"visibleOnFullScreen":true}',
      'setAlwaysOnTop:true:floating',
    ])

    const windows = createHarness({ host: WINDOWS_11 })
    windows.manager.start()
    expect(windows.window.calls).toEqual(['setAlwaysOnTop:true:floating'])
  })

  it('does not try to stack a window on Wayland, where it cannot', () => {
    const h = createHarness({ host: LINUX_WAYLAND })
    h.manager.start()
    expect(h.window.callsLike('setAlwaysOnTop')).toEqual([])
  })

  it('has no window, and is not visible, before it starts', () => {
    const h = createHarness()
    expect(h.manager.isVisible()).toBe(false)
    expect(h.manager.getWindow()).toBeUndefined()
    expect(h.manager.state).toBe('idle')
  })

  it('makes a new window when it is asked to show and there is none, after the app was told to stop making them', () => {
    const h = createHarness()
    h.startReady()
    for (let closed = 0; closed <= CLOSE_LOOP_LIMIT; closed += 1) h.window.destroy()
    const before = h.windows.length
    expect(h.manager.getWindow()).toBeUndefined()

    h.manager.show()

    expect(h.windows).toHaveLength(before + 1)
    h.window.emit('ready-to-show')
    expect(h.window.isVisible()).toBe(true)
  })
})

describe('showing the window once the page is ready', () => {
  it('waits for ready-to-show, then shows the idle panel and gives it focus', () => {
    const h = createHarness()
    h.manager.show()
    expect(h.window.isVisible()).toBe(false)

    h.window.emit('ready-to-show')

    expect(h.window.isVisible()).toBe(true)
    expect(h.window.callsLike('show')).toEqual(['show'])
    expect(h.manager.isVisible()).toBe(true)
  })

  it('shows once, however many times it was asked before the page was ready', () => {
    const h = createHarness()
    h.manager.show()
    h.manager.show()
    h.manager.show()
    h.window.emit('ready-to-show')
    expect(h.window.callsLike('show')).toEqual(['show'])
  })

  it('shows at once when the page is ready already', () => {
    const h = createHarness()
    h.startReady()
    h.manager.show()
    expect(h.window.callsLike('show')).toEqual(['show'])
  })

  it('shows a window whose page loaded but never said ready-to-show, and says so', async () => {
    const h = createHarness()
    h.manager.show()
    await settle()
    h.clock.advance(READY_FALLBACK_MS - 1)
    expect(h.window.isVisible()).toBe(false)

    h.clock.advance(1)

    expect(h.window.isVisible()).toBe(true)
    expect(h.log.records.map((record) => record.msg)).toContain(
      'The pop-up did not report ready-to-show, so it is shown anyway',
    )
  })

  it('does not show again when ready-to-show arrives after the fallback', async () => {
    const h = createHarness()
    h.manager.show()
    await settle()
    h.clock.advance(READY_FALLBACK_MS)
    h.window.emit('ready-to-show')
    expect(h.window.callsLike('show')).toEqual(['show'])
  })

  it('does not run the fallback, or warn, when the window was ready in time', async () => {
    const h = createHarness()
    h.manager.show()
    await settle()
    h.window.emit('ready-to-show')
    h.clock.advance(READY_FALLBACK_MS)
    expect(h.log.records.filter((record) => record.level === 'warn')).toEqual([])
    expect(h.window.callsLike('show')).toEqual(['show'])
  })

  it('stays hidden when it is hidden again before the page is ready', () => {
    const h = createHarness()
    h.manager.show()
    h.manager.hide()
    h.window.emit('ready-to-show')
    expect(h.window.isVisible()).toBe(false)
  })

  it('treats a toggle before the page is ready as cancelling the show that is waiting', () => {
    const h = createHarness()
    h.manager.show()
    h.manager.toggle()
    h.window.emit('ready-to-show')
    expect(h.window.isVisible()).toBe(false)
  })

  it('does not show the window while the app is quitting', () => {
    const h = createHarness()
    h.startReady()
    h.manager.prepareToQuit()
    h.manager.show()
    h.manager.toggle()
    expect(h.window.callsLike('show')).toEqual([])
  })
})

describe('a page that does not load', () => {
  it('is tried again after each pause, and the window is shown once a try works', async () => {
    const h = createHarness({ loadErrors: [failure(), failure()] })
    h.manager.show()
    await settle()
    expect(h.window.loads).toHaveLength(1)

    h.clock.advance(LOAD_RETRY_DELAYS_MS[0] ?? 0)
    await settle()
    expect(h.window.loads).toHaveLength(2)

    h.clock.advance(LOAD_RETRY_DELAYS_MS[1] ?? 0)
    await settle()
    expect(h.window.loads).toHaveLength(3)
    expect(h.log.records.filter((record) => record.level === 'warn')).toHaveLength(2)
    // The third try loaded, so the fallback for a missing ready-to-show is now running.
    h.clock.advance(READY_FALLBACK_MS)
    expect(h.window.isVisible()).toBe(true)
  })

  it('gives up after the last try, and logs an error', async () => {
    const h = createHarness({
      loadErrors: [failure(), failure(), failure(), failure(), failure()],
    })
    h.manager.start()
    for (const delay of LOAD_RETRY_DELAYS_MS) {
      await settle()
      h.clock.advance(delay)
    }
    await settle()

    expect(h.window.loads).toHaveLength(LOAD_RETRY_DELAYS_MS.length + 1)
    const errors = h.log.records.filter((record) => record.level === 'error')
    expect(errors.map((record) => record.msg)).toEqual([
      'The pop-up page could not be loaded, and no more tries are left',
    ])
    expect(h.clock.pending).toBe(0)
  })

  it('does not try again for a load that a newer navigation replaced', async () => {
    const aborted = Object.assign(new Error('ERR_ABORTED (-3) loading the page'), { errno: -3 })
    const h = createHarness({ loadErrors: [aborted] })
    h.manager.start()
    await settle()

    expect(h.window.loads).toHaveLength(1)
    expect(h.clock.pending).toBe(0)
    expect(h.log.records.filter((record) => record.level !== 'debug')).toEqual([])
  })

  it('does not try again for a window that is gone', async () => {
    const h = createHarness({ loadErrors: [failure()] })
    h.manager.start()
    const gone = h.window
    gone.destroy()
    await settle()

    h.clock.advance(LOAD_RETRY_DELAYS_MS.reduce((total, delay) => total + delay, 0))
    await settle()

    expect(gone.loads).toHaveLength(1)
    // Its replacement loaded at the first try.
    expect(h.window).not.toBe(gone)
    expect(h.window.loads).toHaveLength(1)
  })

  it('does not load the page again for a renderer that goes because the app is quitting', async () => {
    const h = createHarness()
    h.startReady()
    h.manager.prepareToQuit()

    h.window.webContents.emit('render-process-gone', {}, { reason: 'killed', exitCode: 1 })
    await settle()

    expect(h.window.loads).toHaveLength(1)
    expect(h.log.records.filter((record) => record.level === 'error')).toEqual([])
  })

  it('loads the page again when its renderer is gone', async () => {
    const h = createHarness()
    h.startReady()
    h.window.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 139 })
    await settle()

    expect(h.window.loads).toHaveLength(2)
    expect(h.log.records.find((record) => record.level === 'error')).toMatchObject({
      msg: 'The pop-up renderer is gone, so its page is loaded again',
      data: { reason: 'crashed', exitCode: 139 },
    })
  })
})

// =============================================================================================

describe('where a window opens that nobody has put anywhere', () => {
  it('goes to the corner of the tray on Windows: bottom right, above the taskbar', () => {
    const h = createHarness({ host: WINDOWS_11 })
    h.startReady()
    h.manager.show()
    expect(h.window.bounds).toEqual(bounds(1552, 796, 360, 236))
  })

  it.each([
    ['macOS', MACOS],
    ['Linux', LINUX_X11],
  ])('goes to the top right on %s, under the menu bar', (_name, host) => {
    const h = createHarness({ host })
    h.startReady()
    h.manager.show()
    expect(h.window.bounds).toEqual(bounds(1552, 8, 360, 236))
  })

  it('opens under an icon in the menu bar, 8px away, centred on it', () => {
    const h = createHarness({ host: MACOS })
    h.startReady()
    h.manager.show({ trayBounds: bounds(1300, 0, 24, 24) })
    expect(h.window.bounds).toEqual(bounds(1132, 32, 360, 236))
  })

  it('opens above an icon in the taskbar, 8px away', () => {
    const h = createHarness({ host: WINDOWS_11 })
    h.startReady()
    h.manager.show({ trayBounds: bounds(1700, 1048, 32, 32) })
    expect(h.window.bounds).toEqual(bounds(1536, 804, 360, 236))
  })

  it('pushes a window that would stick out beside an icon at the edge back inside the work area', () => {
    const h = createHarness({ host: WINDOWS_11 })
    h.startReady()
    h.manager.show({ trayBounds: bounds(1890, 1048, 30, 32) })
    expect(h.window.bounds).toEqual(bounds(1560, 804, 360, 236))
  })

  it('opens on the display of the icon', () => {
    const h = createHarness({ host: WINDOWS_11, displays: [PRIMARY, RIGHT] })
    h.startReady()
    h.manager.show({ trayBounds: bounds(3000, 1000, 24, 24) })
    expect(h.window.bounds).toEqual(bounds(2832, 756, 360, 236))
  })

  it('ignores an icon that has no area: the system could not place it', () => {
    const h = createHarness({ host: WINDOWS_11 })
    h.startReady()
    h.manager.show({ trayBounds: bounds(0, 0, 0, 0) })
    expect(h.window.bounds).toEqual(bounds(1552, 796, 360, 236))
  })

  it('opens on the display of the pointer when nothing points at an icon, as a hotkey needs', () => {
    const h = createHarness({ host: WINDOWS_11, displays: [PRIMARY, RIGHT] })
    h.screen.cursor = { x: 2000, y: 100 }
    h.startReady()
    h.manager.show()
    expect(h.window.bounds).toEqual(bounds(2832, 780, 360, 236))
  })

  it('opens on the primary display when the pointer cannot be read, as on Wayland', () => {
    const h = createHarness({ host: WINDOWS_11, displays: [PRIMARY, RIGHT] })
    h.screen.cursor = { x: 2000, y: 100 }
    h.screen.cursorUnavailable = true
    h.startReady()
    h.manager.show()
    expect(h.window.bounds).toEqual(bounds(1552, 796, 360, 236))
  })

  it('opens a hotkey show next to the icon it was last opened from, when that icon is on the display', () => {
    const h = createHarness({ host: WINDOWS_11 })
    h.startReady()
    h.manager.show({ trayBounds: bounds(1700, 1048, 32, 32) })
    h.manager.hide()

    h.manager.show()

    expect(h.window.bounds).toEqual(bounds(1536, 804, 360, 236))
  })

  it('does not use the icon of one display for a show on another', () => {
    const h = createHarness({ host: WINDOWS_11, displays: [PRIMARY, RIGHT] })
    h.startReady()
    h.manager.show({ trayBounds: bounds(1700, 1048, 32, 32) })
    h.manager.hide()
    h.screen.cursor = { x: 2000, y: 100 }

    h.manager.show()

    expect(h.window.bounds).toEqual(bounds(2832, 780, 360, 236))
  })

  it('puts the pill at the top centre, 12px down, and does not take focus', () => {
    const h = createHarness()
    h.startReady()
    h.manager.setState('recording')

    expect(h.window.bounds).toEqual(bounds(836, 12, 248, 48))
    expect(h.window.callsLike('show')).toEqual(['showInactive'])
  })

  it('opens at the size of the state it was told about before it existed', () => {
    const h = createHarness({ settings: NEAR_THE_TOP })
    h.manager.setState('sourceSelect')
    h.startReady()
    h.manager.show()
    expect(h.window.bounds).toEqual(bounds(780, 100, 360, 400))
  })
})

describe('the place that a person gave the window', () => {
  it('is where it opens, and it beats the icon', () => {
    const h = createHarness({ settings: NEAR_THE_TOP })
    h.startReady()
    h.manager.show({ trayBounds: bounds(1700, 1048, 32, 32) })
    expect(h.window.bounds).toEqual(IDLE_AT_TOP)
  })

  it('is read against the work area of its display', () => {
    const h = createHarness({
      displays: [PRIMARY, RIGHT],
      settings: { window: { positions: { '2': { x: 640, y: 50 } } } },
    })
    h.screen.cursor = { x: 2000, y: 100 }
    h.startReady()
    h.manager.show()
    expect(h.window.bounds).toEqual(bounds(2380, 50, 360, 236))
  })

  it('is pulled back inside the work area when it is off the display now', () => {
    const h = createHarness({ settings: { window: { positions: { '1': { x: 5000, y: 5000 } } } } })
    h.startReady()
    h.manager.show()
    expect(h.window.bounds).toEqual(bounds(1560, 804, 360, 236))
  })

  it('is ignored under Wayland, where an app cannot place a window', () => {
    const h = createHarness({ host: LINUX_WAYLAND, settings: NEAR_THE_TOP })
    h.startReady()
    h.manager.show()
    expect(h.window.bounds).toEqual(bounds(1552, 8, 360, 236))
  })

  it('is saved when the window stops moving, and not on every step of a drag', () => {
    const h = shownIn('idle')
    const before = h.settings.store.writes.length

    h.window.drag({ x: 500, y: 300 })
    h.clock.advance(MOVE_SETTLE_MS - 1)
    h.window.drag({ x: 520, y: 310 })
    h.clock.advance(MOVE_SETTLE_MS - 1)
    expect(h.settings.store.writes).toHaveLength(before)

    h.clock.advance(1)

    // The anchor is the middle of the top edge: 520 + 180, 310.
    expect(h.positions()).toEqual({ '1': { x: 700, y: 310 } })
    expect(h.settings.store.writes).toHaveLength(before + 1)
  })

  it('is where the window opens next, and where a change of size keeps it', () => {
    const h = shownIn('idle')
    h.window.drag({ x: 500, y: 300 })
    h.clock.advance(MOVE_SETTLE_MS)
    h.manager.hide()

    h.manager.show()
    expect(h.window.bounds).toEqual(bounds(500, 300, 360, 236))

    h.manager.setState('sourceSelect')
    h.clock.advance(RESIZE_DURATION_MS + 50)
    expect(h.window.bounds).toEqual(bounds(500, 300, 360, 400))
  })

  it('is kept per display', () => {
    const h = shownIn('idle', { displays: [PRIMARY, RIGHT], settings: {} })
    h.window.drag({ x: 2400, y: 200 })
    h.clock.advance(MOVE_SETTLE_MS)
    expect(h.positions()).toEqual({ '2': { x: 660, y: 200 } })
  })

  it('keeps the places of displays that are not connected, but never more than the settings hold', () => {
    // The most the settings schema accepts is 32 displays, and none of these is connected.
    const others = Object.fromEntries(
      Array.from({ length: 32 }, (_, index) => [String(100 + index), { x: index, y: index }]),
    )
    const h = shownIn('idle', { settings: { window: { positions: others } } })
    expect(Object.keys(h.positions())).toHaveLength(32)

    h.window.drag({ x: 500, y: 300 })
    h.clock.advance(MOVE_SETTLE_MS)

    const after = h.positions()
    expect(Object.keys(after)).toHaveLength(32)
    expect(after['1']).toEqual({ x: 680, y: 300 })
    // The first of the displays that are not connected made room.
    expect(after['100']).toBeUndefined()
    expect(after['101']).toEqual({ x: 1, y: 1 })
  })

  it('keeps the place of a display that is not connected while there is room', () => {
    const h = shownIn('idle', { settings: { window: { positions: { '9': { x: 5, y: 6 } } } } })
    h.window.drag({ x: 500, y: 300 })
    h.clock.advance(MOVE_SETTLE_MS)
    expect(h.positions()).toEqual({ '1': { x: 680, y: 300 }, '9': { x: 5, y: 6 } })
  })

  it('is not saved for the moves that the window makes itself', () => {
    const h = shownIn('idle', { settings: {} })
    h.manager.setState('sourceSelect')
    h.clock.advance(RESIZE_DURATION_MS + 50)
    h.manager.setState('recording')
    h.clock.advance(RESIZE_DURATION_MS + 50)
    h.manager.setState('done')
    h.clock.advance(RESIZE_DURATION_MS + 50)
    h.clock.advance(MOVE_SETTLE_MS * 2)

    expect(h.positions()).toEqual({})
    expect(h.settings.store.writes).toHaveLength(0)
  })

  it('is not saved for a move that lands where the window was put', () => {
    const h = shownIn('idle', { settings: {} })
    const placed = h.window.getContentBounds()
    h.window.drag({ x: placed.x + 1, y: placed.y })
    h.clock.advance(MOVE_SETTLE_MS)
    expect(h.positions()).toEqual({})
  })

  it('is not saved for a window that is hidden by the time the move settles', () => {
    const h = shownIn('idle', { settings: {} })
    h.window.drag({ x: 100, y: 100 })
    h.manager.hide()
    h.clock.advance(MOVE_SETTLE_MS)
    expect(h.positions()).toEqual({})
  })

  it('is not saved under Wayland, where the position that Electron reports is not the person’s', () => {
    const h = shownIn('idle', { host: LINUX_WAYLAND, settings: {} })
    h.window.drag({ x: 100, y: 100 })
    h.clock.advance(MOVE_SETTLE_MS)
    expect(h.positions()).toEqual({})
  })

  it('does not take the window down when it cannot be saved: it logs and carries on', () => {
    const h = shownIn('idle', { settings: {} })
    h.settings.store.writeError = new Error('disk full')

    h.window.drag({ x: 500, y: 300 })
    expect(() => {
      h.clock.advance(MOVE_SETTLE_MS)
    }).not.toThrow()

    expect(h.log.records.find((record) => record.level === 'warn')?.msg).toBe(
      'The pop-up position could not be saved',
    )
    expect(h.manager.isVisible()).toBe(true)
    // The next move is still looked at.
    h.settings.store.writeError = undefined
    h.window.drag({ x: 520, y: 320 })
    h.clock.advance(MOVE_SETTLE_MS)
    expect(h.positions()).toEqual({ '1': { x: 700, y: 320 } })
  })
})

// =============================================================================================

describe('the size of each state', () => {
  it.each(POPUP_STATES.filter((state) => state !== 'regionSelect'))(
    'takes the size of %s from the table, whatever it was before',
    (state) => {
      const h = shownIn('idle')
      h.manager.setState(state)
      h.clock.advance(RESIZE_DURATION_MS + 50)

      const layoutWidth = state === 'recording' || state === 'paused' ? 248 : 360
      expect(h.window.bounds.width).toBe(layoutWidth)
      expect(h.window.bounds.y).toBe(100)
      expect(centreX(h.window.bounds)).toBe(960)
    },
  )

  it('morphs in 360 ms, keeping the top centre, through sizes in between', () => {
    const h = shownIn('idle')
    const from = moves(h).length
    h.manager.setState('sourceSelect')

    h.clock.advance(120)
    const early = h.window.bounds
    h.clock.advance(120)
    const middle = h.window.bounds
    expect(early.height).toBeGreaterThan(236)
    expect(middle.height).toBeGreaterThan(early.height)
    expect(middle.height).toBeLessThan(400)
    expect([early.x, early.y, early.width]).toEqual([780, 100, 360])

    h.clock.advance(RESIZE_DURATION_MS - 240 + 16)
    expect(h.window.bounds).toEqual(bounds(780, 100, 360, 400))
    expect(moves(h, from).length).toBeGreaterThan(10)
    expect(h.clock.pending).toBeLessThanOrEqual(1)
  })

  it('morphs between a panel and the pill with the centre kept, once the person has placed it', () => {
    const h = shownIn('idle')
    h.manager.setState('recording')
    h.clock.advance(100)
    expect(Math.abs(centreX(h.window.bounds) - 960)).toBeLessThanOrEqual(1)
    h.clock.advance(RESIZE_DURATION_MS)
    expect(h.window.bounds).toEqual(bounds(836, 100, 248, 48))

    h.manager.setState('paused')
    h.clock.advance(RESIZE_DURATION_MS)
    expect(h.window.bounds).toEqual(bounds(836, 100, 248, 48))

    h.manager.setState('done')
    h.clock.advance(RESIZE_DURATION_MS + 50)
    expect(h.window.bounds).toEqual(bounds(780, 100, 360, 480))
  })

  it('moves a window that nobody placed to the default of the form it changes to', () => {
    const h = createHarness({ host: WINDOWS_11 })
    h.startReady()
    h.manager.show({ trayBounds: bounds(1700, 1048, 32, 32) })
    expect(h.window.bounds).toEqual(bounds(1536, 804, 360, 236))

    h.manager.setState('recording')
    h.clock.advance(RESIZE_DURATION_MS + 50)
    expect(h.window.bounds).toEqual(bounds(836, 12, 248, 48))

    h.manager.setState('done')
    h.clock.advance(RESIZE_DURATION_MS + 50)
    // Back to a panel, which goes where the tray icon is: above it, so its bottom edge is 8px up.
    expect(h.window.bounds).toEqual(bounds(1536, 560, 360, 480))
  })

  it('does not move at all between two states of the same size', () => {
    const h = shownIn('recording')
    const before = h.window.calls.length
    h.manager.setState('paused')
    h.clock.advance(RESIZE_DURATION_MS)
    expect(h.window.calls.slice(before)).toEqual([])
    expect(h.clock.pending).toBe(0)
  })

  it('is instant when the person asked for less motion: one step, and no morph in flight', () => {
    const h = shownIn('idle', { reducedMotion: true })
    const before = moves(h).length

    h.manager.setState('sourceSelect')
    expect(h.window.bounds).toEqual(bounds(780, 100, 360, 400))
    h.clock.advance(RESIZE_DURATION_MS + 50)

    expect(moves(h, before)).toEqual(['setBounds:360x400@780,100'])
  })

  it('takes over from where it is when the state changes in the middle of a morph', () => {
    const h = shownIn('idle')
    h.manager.setState('sourceSelect')
    h.clock.advance(100)
    const midway = h.window.bounds.height
    expect(midway).toBeGreaterThan(236)
    expect(midway).toBeLessThan(400)

    h.manager.setState('done')
    h.clock.advance(16)
    // The first steps of the second morph start from the midway height, not from 236 or 400.
    expect(h.window.bounds.height).toBeGreaterThanOrEqual(midway)
    expect(h.window.bounds.height).toBeLessThan(480)

    h.clock.advance(RESIZE_DURATION_MS + 50)
    expect(h.window.bounds).toEqual(bounds(780, 100, 360, 480))
  })

  it('stays inside the work area when a state is taller than the room under the window', () => {
    const h = shownIn('idle', { settings: { window: { positions: { '1': { x: 960, y: 900 } } } } })
    expect(h.window.bounds).toEqual(bounds(780, 804, 360, 236))

    h.manager.setState('settings')
    h.clock.advance(RESIZE_DURATION_MS + 50)

    expect(h.window.bounds).toEqual(bounds(780, 520, 360, 520))
  })

  it('corrects a size that the system did not honour, from the size of the content', () => {
    const h = createHarness({ settings: NEAR_THE_TOP })
    h.startReady()
    // A frameless Windows window with a thick frame came out 2 DIPs wider and 1 taller.
    h.window.extraSize = { width: 2, height: 1 }

    h.manager.show()

    expect(h.window.callsLike('setBounds')).toEqual(['setBounds:360x236@780,100'])
    expect(h.window.callsLike('setContentBounds')).toEqual(['setContentBounds:360x236@780,100'])
    expect(h.window.bounds).toEqual(IDLE_AT_TOP)
    expect(h.log.records.find((record) => record.level === 'debug')?.msg).toBe(
      'The pop-up was not given the size it was asked for, so it is corrected',
    )
  })

  it('leaves a size that is within a pixel of what was asked for', () => {
    const h = createHarness({ settings: NEAR_THE_TOP })
    h.startReady()
    h.window.extraSize = { width: 1, height: 1 }
    h.manager.show()
    expect(h.window.callsLike('setContentBounds')).toEqual([])
  })
})

const toasts = (height: number) => ({ menu: 0, toasts: height })
const menu = (height: number) => ({ menu: height, toasts: 0 })

describe('the toasts under the pill (Jornada 12)', () => {
  /** The pill at the top centre of display 1, as nobody placed it: 248x48 at (836, 12). */
  function pill(options: HarnessOptions = {}): Harness {
    const h = createHarness(options)
    h.startReady()
    h.manager.setState('recording')
    h.clock.advance(MOVE_SETTLE_MS)
    return h
  }

  it('grows the pill to the 280px toast, 12px under it, keeping the pill where it is', () => {
    const h = pill()
    h.manager.setPillSpace(toasts(70))

    // 280 wide around the same centre; 48 + 12 + 72 (70 rounded up to a multiple of 4) high.
    expect(h.window.bounds).toEqual(bounds(820, 12, 280, 132))
    expect(h.manager.pillSpace.toasts).toBe(72)
    // At once: the toast slides in by itself.
    expect(h.clock.pending).toBeLessThanOrEqual(1)
    expect(h.window.callsLike('setShape')).toEqual(['setShape:248x48@16,0,280x72@0,60'])
  })

  it('shrinks back to the pill, a plain rectangle again, once the toasts are gone', () => {
    const h = pill()
    h.manager.setPillSpace(toasts(70))
    h.manager.setPillSpace(toasts(0))

    expect(h.window.bounds).toEqual(bounds(836, 12, 248, 48))
    expect(h.window.callsLike('setShape')).toEqual([
      'setShape:248x48@16,0,280x72@0,60',
      'setShape:',
    ])
  })

  it('reshapes only when the room changes, and ignores a height that is not a number', () => {
    const h = pill()
    h.manager.setPillSpace(toasts(70))
    h.manager.setPillSpace(toasts(70))
    h.manager.setPillSpace(toasts(69.2))
    expect(h.window.callsLike('setShape')).toHaveLength(1)
    h.manager.setPillSpace(toasts(Number.NaN))
    expect(h.manager.pillSpace.toasts).toBe(0)
    expect(h.window.bounds).toEqual(bounds(836, 12, 248, 48))
  })

  it('does not change a panel, which draws its toasts inside itself', () => {
    const h = shownIn('idle')
    const before = h.window.bounds
    h.manager.setPillSpace(toasts(70))

    expect(h.window.bounds).toEqual(before)
    expect(h.window.callsLike('setShape')).toEqual([])
    // Nor keeps the number for a pill to come: the pill's page says its own.
    expect(h.manager.pillSpace.toasts).toBe(0)
  })

  it('drops the room for the toasts when the pill becomes a panel, before the morph', () => {
    const h = pill()
    h.manager.setPillSpace(toasts(70))
    h.manager.setState('stopping')
    expect(h.window.callsLike('setShape').at(-1)).toBe('setShape:')
    h.clock.advance(RESIZE_DURATION_MS + 50)
    expect(h.window.bounds.width).toBe(360)
    expect(h.manager.pillSpace.toasts).toBe(0)

    // The next pill starts without toasts.
    h.manager.setState('recording')
    h.clock.advance(RESIZE_DURATION_MS + 50)
    expect([h.window.bounds.width, h.window.bounds.height]).toEqual([248, 48])
  })

  it('makes room under a pill that is shown later, at the size it already knows', () => {
    const h = createHarness()
    h.manager.setState('recording')
    h.startReady()
    expect(h.window.isVisible()).toBe(false)
    h.manager.setPillSpace(toasts(40))
    h.manager.show()

    expect(h.window.bounds).toEqual(bounds(820, 12, 280, 100))
    expect(h.window.callsLike('setShape')).toEqual(['setShape:248x48@16,0,280x40@0,60'])
  })

  it('grows on macOS too, with no shape: the system has none', () => {
    const h = pill({ host: MACOS })
    h.manager.setPillSpace(toasts(70))

    expect([h.window.bounds.width, h.window.bounds.height]).toEqual([280, 132])
    expect(h.window.callsLike('setShape')).toEqual([])
  })
})

describe('the ⋯ menu under the pill (DESIGN_SPEC 4.4, Jornada 10)', () => {
  function pill(): Harness {
    const h = createHarness()
    h.startReady()
    h.manager.setState('recording')
    h.clock.advance(MOVE_SETTLE_MS)
    return h
  }

  it('grows the pill down for the open menu, 8px under it, and keeps the pill where it is', () => {
    const h = pill()
    h.manager.setPillSpace(menu(94.5))

    // The menu fits in the pill's 248px: only the height grows, by 8 + 96 (94.5 rounded up to 4).
    expect(h.window.bounds).toEqual(bounds(836, 12, 248, 152))
    expect(h.manager.pillSpace).toEqual({ menu: 96, toasts: 0 })
    expect(h.clock.pending).toBeLessThanOrEqual(1)
    // The pill and the 200px menu 44px in, under the ⋯: the corners and the gap take no clicks.
    expect(h.window.callsLike('setShape')).toEqual(['setShape:248x48@0,0,200x96@44,56'])
  })

  it('shrinks back to the 248x48 pill once the menu closes', () => {
    const h = pill()
    h.manager.setPillSpace(menu(96))
    h.manager.setPillSpace(menu(0))

    expect(h.window.bounds).toEqual(bounds(836, 12, 248, 48))
    expect(h.manager.pillSpace).toEqual({ menu: 0, toasts: 0 })
    expect(h.window.callsLike('setShape').at(-1)).toBe('setShape:')
  })

  it('holds the menu and the toasts at once, the taller of the two, at the toast width', () => {
    const h = pill()
    h.manager.setPillSpace({ menu: 96, toasts: 40 })

    expect(h.window.bounds).toEqual(bounds(820, 12, 280, 152))
    expect(h.window.callsLike('setShape')).toEqual([
      'setShape:248x48@16,0,200x96@60,56,280x40@0,60',
    ])
  })

  it('does not change a panel, and forgets the menu when the pill goes', () => {
    const idle = shownIn('idle')
    const before = idle.window.bounds
    idle.manager.setPillSpace(menu(96))
    expect(idle.window.bounds).toEqual(before)
    expect(idle.manager.pillSpace.menu).toBe(0)

    const h = pill()
    h.manager.setPillSpace(menu(96))
    h.manager.setState('stopping')
    expect(h.manager.pillSpace.menu).toBe(0)
  })
})

describe('a window that is hidden when the state changes', () => {
  it('comes back, without taking focus, for a state that has to be seen', () => {
    const h = shownIn('idle')
    h.manager.hide()

    h.manager.setState('countdown')

    expect(h.window.isVisible()).toBe(true)
    expect(h.window.calls.at(-1)).toBe('showInactive')
    expect(h.window.bounds).toEqual(bounds(780, 100, 360, 220))
  })

  it('stays hidden for idle, which is where the machine goes after a dismissal', () => {
    const h = shownIn('done')
    h.manager.hide()
    h.manager.setState('idle')
    expect(h.window.isVisible()).toBe(false)
  })

  it('shows when the page is ready, if the state asked for it before', () => {
    const h = createHarness({ settings: NEAR_THE_TOP })
    h.manager.start()
    h.manager.setState('done')
    expect(h.window.isVisible()).toBe(false)

    h.window.emit('ready-to-show')

    expect(h.window.isVisible()).toBe(true)
    expect(h.window.callsLike('show')).toEqual(['showInactive'])
    expect(h.window.bounds).toEqual(bounds(780, 100, 360, 480))
  })

  it('hides for the region overlays, and comes back when the state leaves them', () => {
    const h = shownIn('sourceSelect')

    h.manager.setState('regionSelect')
    expect(h.window.isVisible()).toBe(false)

    h.manager.setState('sourceSelect')
    expect(h.window.isVisible()).toBe(true)
    expect(h.window.bounds).toEqual(bounds(780, 100, 360, 400))
  })

  it('does not show for the overlays, even when the page becomes ready later', () => {
    const h = createHarness()
    h.manager.start()
    h.manager.show()
    h.manager.setState('regionSelect')
    h.window.emit('ready-to-show')
    expect(h.window.isVisible()).toBe(false)
  })
})

describe('the stacking level', () => {
  it('is floating for a panel and screen-saver for the pill, changed only when it differs', () => {
    const h = shownIn('idle')
    expect(h.window.callsLike('setAlwaysOnTop')).toEqual(['setAlwaysOnTop:true:floating'])

    h.manager.setState('recording')
    h.manager.setState('paused')
    h.manager.setState('done')
    h.manager.setState('settings')

    expect(h.window.callsLike('setAlwaysOnTop')).toEqual([
      'setAlwaysOnTop:true:floating',
      'setAlwaysOnTop:true:screen-saver',
      'setAlwaysOnTop:true:floating',
    ])
  })

  it('is set before the pill appears, when the pill is what shows the window', () => {
    const h = createHarness()
    h.startReady()
    h.manager.setState('recording')
    expect(h.window.callsLike('setAlwaysOnTop').at(-1)).toBe('setAlwaysOnTop:true:screen-saver')
  })

  it('is not set on Wayland, where it does nothing', () => {
    const h = shownIn('idle', { host: LINUX_WAYLAND })
    h.manager.setState('recording')
    expect(h.window.callsLike('setAlwaysOnTop')).toEqual([])
  })
})

describe('keeping the window out of the capture', () => {
  it('starts with the countdown and ends after the flush, once for each', () => {
    const h = shownIn('idle')
    expect(h.window.callsLike('setContentProtection')).toEqual([])

    for (const state of [
      'sourceSelect',
      'countdown',
      'recording',
      'paused',
      'recording',
      'stopping',
    ] as const) {
      h.manager.setState(state)
    }
    expect(h.window.callsLike('setContentProtection')).toEqual(['setContentProtection:true'])

    h.manager.setState('finalizing')
    h.manager.setState('transcribing')
    h.manager.setState('done')
    expect(h.window.callsLike('setContentProtection')).toEqual([
      'setContentProtection:true',
      'setContentProtection:false',
    ])
  })

  it('is not asked for when the person chose to show the pop-up in the recording', () => {
    const h = shownIn('idle', {
      settings: { ...NEAR_THE_TOP, capture: { showPopupInRecording: true } },
    })
    h.manager.setState('countdown')
    h.manager.setState('recording')
    expect(h.window.callsLike('setContentProtection')).toEqual([])
  })

  it('follows the setting while a recording is on', () => {
    const h = shownIn('recording')
    expect(h.window.callsLike('setContentProtection')).toEqual(['setContentProtection:true'])

    h.settings.service.set({ capture: { showPopupInRecording: true } })
    expect(h.window.callsLike('setContentProtection')).toEqual([
      'setContentProtection:true',
      'setContentProtection:false',
    ])

    h.settings.service.set({ capture: { showPopupInRecording: false } })
    expect(h.window.callsLike('setContentProtection').at(-1)).toBe('setContentProtection:true')
  })

  it('ignores a setting that is not the one it follows', () => {
    const h = shownIn('recording')
    const before = h.window.calls.length
    h.settings.service.set({ general: { countdownSec: 5 } })
    expect(h.window.calls.slice(before)).toEqual([])
  })

  it('is set before the window appears, when the state that shows it is a capturing one', () => {
    const h = createHarness()
    h.startReady()
    h.manager.setState('countdown')
    const calls = h.window.calls
    expect(calls.indexOf('setContentProtection:true')).toBeLessThan(calls.indexOf('showInactive'))
  })

  it('is never asked for on Linux, which has no such call', () => {
    const h = shownIn('idle', { host: LINUX_X11 })
    h.manager.setState('recording')
    expect(h.window.callsLike('setContentProtection')).toEqual([])
  })

  it('works on macOS and Windows', () => {
    for (const host of [MACOS, WINDOWS_11]) {
      const h = shownIn('idle', { host })
      h.manager.setState('recording')
      expect(h.window.callsLike('setContentProtection'), host.platform).toEqual([
        'setContentProtection:true',
      ])
    }
  })
})

// =============================================================================================

describe('hiding on blur', () => {
  it.each(['idle', 'sourceSelect', 'countdown'] as const)('hides a panel in %s', (state) => {
    const h = shownIn(state)
    h.window.emit('blur')
    expect(h.window.isVisible()).toBe(false)
  })

  it.each([
    'recording',
    'paused',
    'settings',
    'transcribing',
    'stopping',
    'finalizing',
    'done',
    'permissions',
    'error',
    'boot',
  ] as const)('never hides in %s', (state) => {
    const h = shownIn(state)
    h.window.emit('blur')
    expect(h.window.isVisible()).toBe(true)
  })

  it('does nothing for a window that is hidden already', () => {
    const h = shownIn('idle')
    h.manager.hide()
    h.window.emit('blur')
    h.manager.show()
    expect(h.window.isVisible()).toBe(true)
  })

  it('leaves the window alone while DevTools are open in development, where they take the focus', () => {
    const h = shownIn('idle', { packaged: false })
    h.window.webContents.devToolsOpen = true
    h.window.emit('blur')
    expect(h.window.isVisible()).toBe(true)
  })

  it('hides all the same in a packaged app, where DevTools cannot be open', () => {
    const h = shownIn('idle', { packaged: true })
    h.window.webContents.devToolsOpen = true
    h.window.emit('blur')
    expect(h.window.isVisible()).toBe(false)
  })

  it('does not hide while the app is quitting', () => {
    const h = shownIn('idle')
    h.manager.prepareToQuit()
    h.window.emit('blur')
    expect(h.window.isVisible()).toBe(true)
  })

  it('is on unless the dependencies say otherwise', () => {
    expect(createHarness().manager.hidesOnBlur).toBe(true)
    expect(createHarness({ hideOnBlur: true }).manager.hidesOnBlur).toBe(true)
  })

  it('can be off, as in a test build, and a test turns it on when the blur is what it tests', () => {
    const h = shownIn('idle', { hideOnBlur: false })
    expect(h.manager.hidesOnBlur).toBe(false)
    h.window.emit('blur')
    expect(h.window.isVisible()).toBe(true)

    h.manager.setHidesOnBlur(true)
    expect(h.manager.hidesOnBlur).toBe(true)
    h.window.emit('blur')
    expect(h.window.isVisible()).toBe(false)

    h.manager.show()
    h.manager.setHidesOnBlur(false)
    h.window.emit('blur')
    expect(h.window.isVisible()).toBe(true)
  })

  it('does not count a blur that did not hide the window for the toggle after it', () => {
    const h = shownIn('idle', { hideOnBlur: false })
    h.window.emit('blur')
    h.manager.toggle()
    // The window was visible, so the toggle hid it: it was not a click on the tray icon.
    expect(h.window.isVisible()).toBe(false)
    h.manager.toggle()
    expect(h.window.isVisible()).toBe(true)
  })
})

describe('what the log says', () => {
  const debug = (h: Harness): { msg: string; data: unknown }[] =>
    h.log.records
      .filter((record) => record.level === 'debug')
      .map((record) => ({ msg: record.msg, data: record.data }))

  it('says that the window was shown, with the state and whether it took focus', () => {
    const h = createHarness({ settings: NEAR_THE_TOP })
    h.startReady()
    h.manager.show()
    expect(debug(h)).toContainEqual({
      msg: 'The pop-up is shown',
      data: { state: 'idle', focus: true },
    })
  })

  it('says why the window was hidden', () => {
    const h = shownIn('idle')
    h.window.emit('blur')
    h.manager.show()
    h.manager.toggle()
    h.manager.show()
    h.manager.hide()
    h.manager.show()
    h.manager.setState('regionSelect')

    const reasons = debug(h)
      .filter((entry) => entry.msg === 'The pop-up is hidden')
      .map((entry) => (entry.data as { reason: string }).reason)
    expect(reasons).toEqual(['blur', 'toggle', 'hide', 'state'])
  })

  it('says nothing for a window that is hidden already', () => {
    const h = shownIn('idle')
    h.manager.hide()
    const before = debug(h).length
    h.manager.hide()
    h.manager.hide()
    expect(debug(h)).toHaveLength(before)
  })
})

describe('toggling', () => {
  it('hides a window that is shown, and shows one that is hidden', () => {
    const h = shownIn('idle')
    h.manager.toggle()
    expect(h.window.isVisible()).toBe(false)
    h.manager.toggle()
    expect(h.window.isVisible()).toBe(true)
  })

  it('leaves the window hidden for the click on the tray icon that took its focus away', () => {
    const h = shownIn('idle')
    h.window.emit('blur')
    expect(h.window.isVisible()).toBe(false)

    h.clock.advance(BLUR_TOGGLE_GRACE_MS - 1)
    h.manager.toggle()
    expect(h.window.isVisible()).toBe(false)
  })

  it('shows the window for a click that comes after that moment', () => {
    const h = shownIn('idle')
    h.window.emit('blur')
    h.clock.advance(BLUR_TOGGLE_GRACE_MS)
    h.manager.toggle()
    expect(h.window.isVisible()).toBe(true)
  })

  it('does not apply that moment to a window that was hidden some other way', () => {
    const h = shownIn('idle')
    h.manager.hide()
    h.manager.toggle()
    expect(h.window.isVisible()).toBe(true)
  })

  it('passes the tray bounds on to the show', () => {
    const h = createHarness({ host: WINDOWS_11 })
    h.startReady()
    h.manager.toggle({ trayBounds: bounds(1700, 1048, 32, 32) })
    expect(h.window.bounds).toEqual(bounds(1536, 804, 360, 236))
  })
})

describe('closing', () => {
  it('only hides the window, because it is the face of a tray app', () => {
    const h = shownIn('idle')
    expect(h.window.requestClose()).toBe(true)
    expect(h.window.isVisible()).toBe(false)
    expect(h.window.destroyed).toBe(false)
  })

  it('lets the window close once the app is quitting, so that Electron can quit', () => {
    const h = shownIn('idle')
    h.manager.prepareToQuit()
    expect(h.window.requestClose()).toBe(false)
    expect(h.window.isVisible()).toBe(true)
  })

  it('lets the window close at a Windows shutdown, restart or log-off, which nothing can stop', () => {
    const h = shownIn('idle')
    expect(h.window.requestClose()).toBe(true)
    h.manager.show()

    h.window.emit('session-end')

    expect(h.window.requestClose()).toBe(false)
  })

  it('replaces a window that its page closed, with a hidden one, so that the next show is quick', () => {
    const h = shownIn('idle')
    const first = h.window

    first.destroy()

    expect(h.windows).toHaveLength(2)
    expect(h.window).not.toBe(first)
    expect(h.manager.getWindow()).toBe(h.window.asWindow())
    expect(h.manager.isVisible()).toBe(false)
    expect(h.window.loads).toEqual(['app://keyrec/index.html?material=native'])
    expect(h.log.records.find((record) => record.level === 'warn')?.msg).toBe(
      'The pop-up window was closed from the inside, so a new one is made',
    )

    h.window.emit('ready-to-show')
    h.manager.show()
    expect(h.window.isVisible()).toBe(true)
  })

  it('gives the replacement the listeners of the window, and lets go of the old ones', () => {
    const h = shownIn('idle')
    const first = h.window
    expect(h.screen.subscribers).toBe(1)

    first.destroy()

    expect(h.screen.subscribers).toBe(1)
    h.window.emit('ready-to-show')
    h.manager.show()
    h.window.emit('blur')
    expect(h.window.isVisible()).toBe(false)
  })

  it('brings the window back for a state that has to be seen, and not for idle', () => {
    const h = shownIn('settings')
    h.window.destroy()
    h.window.emit('ready-to-show')
    expect(h.window.isVisible()).toBe(false)

    h.manager.setState('idle')
    expect(h.window.isVisible()).toBe(false)

    h.manager.setState('countdown')
    expect(h.window.isVisible()).toBe(true)
    expect(h.window.calls).toContain('showInactive')
    expect(h.window.bounds).toMatchObject({ width: 360, height: 220 })
  })

  it('makes a window for a state that has to be seen even when it stopped replacing them', () => {
    const h = shownIn('idle')
    for (let closed = 0; closed <= CLOSE_LOOP_LIMIT; closed += 1) h.window.destroy()
    expect(h.manager.getWindow()).toBeUndefined()

    h.manager.setState('countdown')
    h.window.emit('ready-to-show')

    expect(h.manager.isVisible()).toBe(true)
  })

  it('stops replacing a window that is closed again and again, and says so', () => {
    const h = shownIn('idle')
    for (let closed = 0; closed <= CLOSE_LOOP_LIMIT; closed += 1) h.window.destroy()

    // The first three were replaced. The one after them was not.
    expect(h.windows).toHaveLength(CLOSE_LOOP_LIMIT + 1)
    expect(h.manager.getWindow()).toBeUndefined()
    expect(h.log.records.filter((record) => record.level === 'error').map((r) => r.msg)).toEqual([
      'The pop-up window keeps being closed from the inside, so it is not replaced until it is asked for',
    ])
  })

  it('counts only the closes of the last few seconds', () => {
    const h = shownIn('idle')
    for (let round = 0; round < CLOSE_LOOP_LIMIT * 3; round += 1) {
      h.window.destroy()
      h.clock.advance(CLOSE_LOOP_WINDOW_MS)
    }
    expect(h.manager.getWindow()).toBeDefined()
    expect(h.log.records.filter((record) => record.level === 'error')).toEqual([])
  })

  it('does not replace a window that closes because the app is quitting', () => {
    const h = shownIn('idle')
    h.manager.prepareToQuit()
    h.window.destroy()
    expect(h.windows).toHaveLength(1)
    expect(h.manager.getWindow()).toBeUndefined()
  })

  it('does not make a window for a state before it was ever started', () => {
    const h = createHarness()
    h.manager.setState('countdown')
    expect(h.windows).toHaveLength(0)
  })
})

// =============================================================================================

describe('displays that change', () => {
  it('puts a visible window back where the person had it on the display that is left, clamped', () => {
    const h = shownIn('idle', {
      displays: [PRIMARY, RIGHT],
      settings: {
        window: { positions: { '1': { x: 100, y: 200 }, '2': { x: 640, y: 50 } } },
      },
    })
    h.screen.cursor = { x: 2000, y: 100 }
    h.manager.hide()
    h.manager.show()
    expect(h.window.bounds).toEqual(bounds(2380, 50, 360, 236))

    h.screen.change([PRIMARY])

    // Display 1's remembered anchor is (100, 200): its left half would be off the display.
    expect(h.window.bounds).toEqual(bounds(0, 200, 360, 236))
  })

  it('puts it at the default of the display that is left when nothing was remembered there', () => {
    const h = shownIn('idle', {
      host: WINDOWS_11,
      displays: [PRIMARY, RIGHT],
      settings: { window: { positions: { '2': { x: 640, y: 50 } } } },
    })
    h.screen.cursor = { x: 2000, y: 100 }
    h.manager.hide()
    h.manager.show()
    expect(h.window.bounds).toEqual(bounds(2380, 50, 360, 236))

    h.screen.change([PRIMARY])

    expect(h.window.bounds).toEqual(bounds(1552, 796, 360, 236))
  })

  it('clamps a window into a work area that became smaller', () => {
    const h = shownIn('idle', { settings: { window: { positions: { '1': { x: 960, y: 700 } } } } })
    expect(h.window.bounds).toEqual(bounds(780, 700, 360, 236))

    const smaller = display(1, PRIMARY.bounds, bounds(0, 0, 1920, 800))
    h.screen.change([smaller])

    expect(h.window.bounds).toEqual(bounds(780, 564, 360, 236))
  })

  it('leaves a window that still fits where it is', () => {
    const h = shownIn('idle')
    const before = h.window.calls.length
    h.screen.change([PRIMARY, RIGHT])
    expect(h.window.bounds).toEqual(IDLE_AT_TOP)
    expect(h.window.calls.length).toBeGreaterThanOrEqual(before)
  })

  it('does nothing to a window that is hidden: the next show works it out again', () => {
    const h = shownIn('idle', { displays: [PRIMARY, RIGHT] })
    h.manager.hide()
    const before = h.window.calls.length

    h.screen.change([PRIMARY])

    expect(h.window.calls).toHaveLength(before)
    h.manager.show()
    expect(h.window.bounds).toEqual(IDLE_AT_TOP)
  })

  it('opens on a display that is left, at a place that was remembered for a display that is gone', () => {
    const h = createHarness({
      host: WINDOWS_11,
      displays: [PRIMARY, RIGHT],
      settings: { window: { positions: { '2': { x: 640, y: 50 } } } },
    })
    h.startReady()
    h.screen.change([PRIMARY])
    h.manager.show()
    // Display 2 is not connected any more, and nothing is remembered for display 1: the default.
    expect(h.window.bounds).toEqual(bounds(1552, 796, 360, 236))
  })

  it('stops listening when the window is disposed', () => {
    const h = shownIn('idle')
    expect(h.screen.subscribers).toBe(1)
    h.manager.dispose()
    expect(h.screen.subscribers).toBe(0)
  })
})

describe('the theme on macOS', () => {
  it('moves the vibrancy between hud and popover with the theme', () => {
    const h = createHarness({ host: MACOS, dark: false })
    h.manager.start()
    expect(h.created[0]).toMatchObject({ vibrancy: 'popover' })

    h.changeTheme(true)
    h.changeTheme(false)

    expect(h.window.callsLike('setVibrancy')).toEqual(['setVibrancy:hud', 'setVibrancy:popover'])
  })

  it('starts dark with hud', () => {
    const h = createHarness({ host: MACOS, dark: true })
    h.manager.start()
    expect(h.created[0]).toMatchObject({ vibrancy: 'hud' })
  })

  it.each([
    ['Windows', WINDOWS_11],
    ['Linux', LINUX_X11],
    ['a macOS test build', { ...MACOS, testBuild: true }],
  ])('leaves the window alone on %s', (_name, host) => {
    const h = createHarness({ host })
    h.manager.start()
    h.changeTheme(true)
    expect(h.window.callsLike('setVibrancy')).toEqual([])
  })

  it('ignores a theme change that arrives after the window is gone', () => {
    const h = createHarness({ host: MACOS })
    h.manager.start()
    h.window.destroy()
    expect(() => {
      h.changeTheme(true)
    }).not.toThrow()
  })
})

// =============================================================================================

describe('DevTools', () => {
  function press(h: Harness, input: Record<string, unknown>): { prevented: boolean } {
    const event = {
      prevented: false,
      preventDefault() {
        event.prevented = true
      },
    }
    h.window.webContents.emit('before-input-event', event, input)
    return event
  }

  const F12 = { type: 'keyDown', key: 'F12', control: false, shift: false, meta: false, alt: false }

  it('open and close from F12 in an app that is not packaged, detached from the small window', () => {
    const h = createHarness({ packaged: false })
    h.manager.start()

    expect(press(h, F12).prevented).toBe(true)
    expect(h.window.webContents.calls).toEqual(['openDevTools:{"mode":"detach"}'])
    press(h, F12)
    expect(h.window.webContents.calls.at(-1)).toBe('closeDevTools')
  })

  it('open from Ctrl+Shift+I', () => {
    const h = createHarness({ packaged: false })
    h.manager.start()
    press(h, { ...F12, key: 'I', control: true, shift: true })
    expect(h.window.webContents.calls).toEqual(['openDevTools:{"mode":"detach"}'])
  })

  it('leave every other key alone', () => {
    const h = createHarness({ packaged: false })
    h.manager.start()
    expect(press(h, { ...F12, key: 'a' }).prevented).toBe(false)
    expect(h.window.webContents.calls).toEqual([])
  })

  it('have no shortcut in a packaged app, and are closed if something opens them anyway', () => {
    const h = createHarness({ packaged: true })
    h.manager.start()
    expect(h.window.webContents.listenerCount('before-input-event')).toBe(0)

    h.window.webContents.openDevTools()
    expect(h.window.webContents.calls).toEqual(['openDevTools:{}', 'closeDevTools'])
    expect(h.window.webContents.isDevToolsOpened()).toBe(false)
  })

  it('are left open in development, where the shortcut opened them', () => {
    const h = createHarness({ packaged: false })
    h.manager.start()
    expect(h.window.webContents.listenerCount('devtools-opened')).toBe(0)
  })
})

describe('the one window of the app', () => {
  it('is found with getPopup once it is registered, and not before or after', () => {
    const h = createHarness()
    expect(findPopup()).toBeUndefined()
    expect(() => getPopup()).toThrow(/start phase of src\/main\/modules\/popup\.ts/)

    setPopup(h.manager)
    expect(getPopup()).toBe(h.manager)
    expect(findPopup()).toBe(h.manager)

    setPopup(undefined)
    expect(findPopup()).toBeUndefined()
  })
})

describe('ending', () => {
  it('destroys the window and stops every timer and listener', () => {
    const h = shownIn('idle')
    h.window.drag({ x: 10, y: 10 })
    expect(h.clock.pending).toBeGreaterThan(0)
    const win = h.window

    h.manager.dispose()

    expect(win.destroyed).toBe(true)
    expect(h.clock.pending).toBe(0)
    expect(h.manager.getWindow()).toBeUndefined()
    expect(h.screen.subscribers).toBe(0)
  })

  it('does not show or make a window after that', () => {
    const h = shownIn('idle')
    h.manager.dispose()
    h.manager.show()
    h.manager.toggle()
    expect(h.windows).toHaveLength(1)
  })

  it('survives being disposed before it started, and twice', () => {
    const h = createHarness()
    expect(() => {
      h.manager.dispose()
      h.manager.dispose()
    }).not.toThrow()
  })

  it('cancels a morph that is under way', () => {
    const h = shownIn('idle')
    h.manager.setState('sourceSelect')
    h.clock.advance(50)
    h.manager.dispose()
    expect(h.clock.pending).toBe(0)
  })
})
