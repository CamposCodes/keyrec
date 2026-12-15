import type { ElectronApplication, Page } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { cpus } from 'node:os'
import { join } from 'node:path'
import { MOVE_SETTLE_MS } from '../../src/main/windows/popup'
import {
  IDLE_HEIGHT,
  POPUP_LAYOUTS,
  PILL_TOP_GAP,
  PILL_WIDTH,
  RESIZE_DURATION_MS,
  type PopupState,
} from '../../src/main/windows/sizes'
import { expect, test } from './fixtures/app'
import { fault } from './fixtures/faults'
import { startRecording, useVideos, WIN } from './recording/helpers'

/** The pill's controls collapsed (`pill.controls`), as this spec is written for the 280 pill. */
const COMPACT_PILL = { pill: { controls: 'compact' } } as const

test.use({ settingsFile: COMPACT_PILL })

// The pop-up window (UI-05) in the real app: its bounds in every state, where a panel and the pill
// go, what blur does, where the pill remembers to open, the missing application menu, and the load of
// its page.
// The unit tests of src/main/windows cover every rule with fakes; this spec shows that Electron does
// what the fakes assume, on the operating system it runs on.
//
// It drives the window through the handle that a test build puts on `globalThis` of the main process
// (src/main/modules/popup.ts), because the recording machine that drives it for real (CAP-09) and the
// tray (UI-08) do not exist yet. The numbers are the ones of docs/plan/BACKLOG.md ("Window sizes") via
// src/main/windows/sizes.ts, which sizes.test.ts holds to the plan. Sizes are the content size of the
// window, which is what a person sees: on Windows a frameless window with a thick frame reports a
// `getBounds()` a pixel or two larger than the content.
//
// Reduced motion is on (the fixtures set it for the page), but that is the page's media query. The
// window's own morph follows the operating system's setting, so a state change takes 360 ms here and
// the specs poll for the end of it.
//
// The pill at the bottom edge (`window.pillEdge`) starts the app on a settings file that says so, and
// its last test records for real, so that the page draws the ⋯ menu and a toast above the pill.
//
// The pill here is the compact one (280×48, with the ⋯ menu): every launch starts on a settings file
// that collapses its controls, which are kept open by default since point 18 (2026-12-14).
//
// KEYREC_LOAD_TEST=1 also runs the last test, which starts the app on a machine that is kept busy.

/** What the main process says about the window. Plain data. */
interface WindowInfo {
  readonly id: number
  readonly visible: boolean
  readonly content: Rectangle
  readonly alwaysOnTop: boolean
  readonly resizable: boolean
  readonly destroyed: boolean
  readonly url: string
  readonly state: string
  readonly workArea: Rectangle
  readonly displayId: number
  readonly scale: number
}

interface Rectangle {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** The part of `window.keyrec` that this spec reads. */
interface Keyrec {
  settings: {
    get(): Promise<{ window: { positions: Record<string, SavedPosition> } }>
  }
}

/** A place saved in `window.positions`. */
interface SavedPosition {
  readonly x: number
  readonly y: number
  readonly areaWidth?: number
  readonly areaHeight?: number
  readonly scale?: number
}

/** The handle of a test build: the window manager of src/main/windows/popup.ts. */
interface Handle {
  readonly state: string
  readonly hidesOnBlur: boolean
  setHidesOnBlur(enabled: boolean): void
  setState(state: string): void
  setPillSpace(space: { menu: number; toasts: number }): void
  readonly pillGrowth: 'down' | 'up'
  resetPosition(): void
  show(): void
  hide(): void
  toggle(): void
  isVisible(): boolean
  getWindow(): Electron.BrowserWindow | undefined
}

const PLATFORM = process.platform
const WAYLAND = PLATFORM === 'linux' && (process.env.XDG_SESSION_TYPE ?? '').startsWith('wayland')
/** `setContentProtection` exists on Windows and macOS only; on Linux the pop-up hides instead (platform.ts). */
const PROTECTS = PLATFORM === 'win32' || PLATFORM === 'darwin'

/**
 * The window of the pop-up, once it exists: on a slow machine the app is still reading its folders
 * when the test starts, and the window comes a moment later.
 */
async function windowInfo(app: ElectronApplication): Promise<WindowInfo> {
  const last: { info: WindowInfo | null } = { info: null }
  await expect
    .poll(
      async () => {
        last.info = await readWindowInfo(app)
        return last.info !== null
      },
      { message: 'the pop-up has a window', timeout: 15_000 },
    )
    .toBe(true)
  if (last.info === null) throw new Error('the pop-up has no window')
  return last.info
}

function readWindowInfo(app: ElectronApplication): Promise<WindowInfo | null> {
  return app.evaluate(({ screen }) => {
    const handle = Reflect.get(globalThis, '__keyrecTestPopup') as Handle | undefined
    const win = handle?.getWindow()
    if (handle === undefined || win === undefined) return null
    const content = win.getContentBounds()
    const display = screen.getDisplayMatching(content)
    return {
      id: win.id,
      visible: win.isVisible(),
      content,
      alwaysOnTop: win.isAlwaysOnTop(),
      resizable: win.isResizable(),
      destroyed: win.isDestroyed(),
      url: win.webContents.getURL(),
      state: handle.state,
      workArea: display.workArea,
      displayId: display.id,
      scale: display.scaleFactor,
    }
  })
}

function setState(app: ElectronApplication, state: PopupState): Promise<void> {
  return app.evaluate((_electron, next) => {
    ;(Reflect.get(globalThis, '__keyrecTestPopup') as Handle).setState(next)
  }, state)
}

/** The renderer's own `blur` handling is not what is under test: this is the event the OS sends. */
function loseFocus(app: ElectronApplication): Promise<void> {
  return app.evaluate(() => {
    ;(Reflect.get(globalThis, '__keyrecTestPopup') as Handle).getWindow()?.emit('blur')
  })
}

/**
 * A test build does not hide the window on blur, because the E2E runs start several apps at once on one
 * desktop, and each one that shows its window takes the focus from the others. A test of the blur turns
 * the hiding on first.
 */
function hideOnBlur(app: ElectronApplication, enabled: boolean): Promise<void> {
  return app.evaluate((_electron, on) => {
    ;(Reflect.get(globalThis, '__keyrecTestPopup') as Handle).setHidesOnBlur(on)
  }, enabled)
}

function call(app: ElectronApplication, method: 'show' | 'hide' | 'toggle'): Promise<void> {
  return app.evaluate((_electron, name) => {
    ;(Reflect.get(globalThis, '__keyrecTestPopup') as Handle)[name]()
  }, method)
}

/** What a person does: drags the window, which the OS reports as a move. */
function drag(app: ElectronApplication, to: { x: number; y: number }): Promise<void> {
  return app.evaluate((_electron, target) => {
    ;(Reflect.get(globalThis, '__keyrecTestPopup') as Handle)
      .getWindow()
      ?.setPosition(target.x, target.y)
  }, to)
}

async function waitUntilShown(app: ElectronApplication): Promise<WindowInfo> {
  await expect
    .poll(async () => (await windowInfo(app)).visible, { message: 'the pop-up is shown' })
    .toBe(true)
  return windowInfo(app)
}

/** Waits for the end of a morph: the content is within a pixel of `width` × `height`. */
async function expectSize(
  app: ElectronApplication,
  width: number,
  height: number,
  label: string,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const { content } = await windowInfo(app)
        return Math.max(Math.abs(content.width - width), Math.abs(content.height - height))
      },
      { message: `the size of ${label} is ${String(width)}×${String(height)} (±1)` },
    )
    .toBeLessThanOrEqual(1)
}

/**
 * Lets `ms` pass on the clock of the main process, which is the clock of the timers under test. For the
 * check that something does NOT happen, which needs time to pass: waiting on that clock says that the
 * timer would have fired, where a sleep in the test process only hopes so.
 */
async function letTimePass(app: ElectronApplication, ms: number): Promise<void> {
  const start = await app.evaluate(() => performance.now())
  await expect
    .poll(() => app.evaluate(() => performance.now()), {
      message: `${String(ms)} ms pass in the main process`,
      intervals: [50],
    })
    .toBeGreaterThanOrEqual(start + ms)
}

/** The anchor of the window: the middle of its top edge. */
function anchorOf(info: WindowInfo): { x: number; y: number } {
  return { x: info.content.x + info.content.width / 2, y: info.content.y }
}

function readPositions(page: Page): Promise<Record<string, SavedPosition>> {
  return page.evaluate(async () => {
    const settings = await (Reflect.get(window, 'keyrec') as Keyrec).settings.get()
    return settings.window.positions
  })
}

/** How far the window is from the centre of its work area, both ways, at most. */
function offCentre(info: WindowInfo): number {
  const { content, workArea } = info
  return Math.max(
    Math.abs(content.x + content.width / 2 - (workArea.x + workArea.width / 2)),
    Math.abs(content.y + content.height / 2 - (workArea.y + workArea.height / 2)),
  )
}

/** How far the window is from the pill's default, the top centre of its work area 12px down. */
function offPillDefault(info: WindowInfo): number {
  const { content, workArea } = info
  return Math.max(
    Math.abs(content.x + content.width / 2 - (workArea.x + workArea.width / 2)),
    Math.abs(content.y - (workArea.y + PILL_TOP_GAP)),
  )
}

/** How far the window is from the pill's default at the bottom edge: 12px above the work area's bottom. */
function offPillBottom(info: WindowInfo): number {
  const { content, workArea } = info
  return Math.max(
    Math.abs(content.x + content.width / 2 - (workArea.x + workArea.width / 2)),
    Math.abs(content.y + content.height - (workArea.y + workArea.height - PILL_TOP_GAP)),
  )
}

/** Gives the main process the room the page would ask for under (or above) the pill. */
function room(app: ElectronApplication, space: { menu: number; toasts: number }): Promise<void> {
  return app.evaluate((_electron, next) => {
    ;(Reflect.get(globalThis, '__keyrecTestPopup') as Handle).setPillSpace(next)
  }, space)
}

function pillGrowth(app: ElectronApplication): Promise<'down' | 'up'> {
  return app.evaluate(() => (Reflect.get(globalThis, '__keyrecTestPopup') as Handle).pillGrowth)
}

/** Whether the window is kept out of the capture now. */
function contentProtected(app: ElectronApplication): Promise<boolean> {
  return app.evaluate(
    () =>
      (Reflect.get(globalThis, '__keyrecTestPopup') as Handle).getWindow()?.isContentProtected() ===
      true,
  )
}

/** Writes the settings file that the next launch reads: the pill at the bottom edge. */
async function pillAtTheBottom(userDataDir: string): Promise<void> {
  await writeFile(
    join(userDataDir, 'config.json'),
    JSON.stringify({ schemaVersion: 1, ...COMPACT_PILL, window: { pillEdge: 'bottom' } }, null, 2),
  )
}

/** Whether the window lies entirely inside the work area of its display. */
function insideWorkArea(info: WindowInfo): boolean {
  const { content, workArea } = info
  return (
    content.x >= workArea.x &&
    content.y >= workArea.y &&
    content.x + content.width <= workArea.x + workArea.width &&
    content.y + content.height <= workArea.y + workArea.height
  )
}

/**
 * Makes the window the pill, drags it 200px left of the top centre of its work area and 120px down,
 * and waits until the app has saved the place.
 */
async function placePill(app: ElectronApplication, page: Page): Promise<WindowInfo> {
  await waitUntilShown(app)
  await setState(app, 'recording')
  await expectSize(app, PILL_WIDTH, 48, 'recording')
  // The size is within a pixel before the morph has quite ended, and a move made during the morph
  // is the window's own (it is not saved, and the end of the morph puts the window back).
  await letTimePass(app, RESIZE_DURATION_MS + 100)
  const before = await windowInfo(app)
  const { workArea } = before
  const target = {
    x: Math.round(workArea.x + workArea.width / 2 - 200 - before.content.width / 2),
    y: workArea.y + 120,
  }
  await drag(app, target)
  // Tells a window that did not move from a place that was not saved.
  await expect
    .poll(async () => (await windowInfo(app)).content.x, { message: 'the window was dragged' })
    .not.toBe(before.content.x)
  await expect
    .poll(async () => Object.keys(await readPositions(page)), {
      message: 'the place was saved',
    })
    .toContain(String(before.displayId))
  return windowInfo(app)
}

// =============================================================================================

test.describe('the first window', () => {
  test('opens the idle pop-up, frameless, on top, centred in the work area', async ({ app }) => {
    const info = await waitUntilShown(app)

    expect(info.state).toBe('idle')
    await expectSize(app, 360, 236, 'idle')
    expect(info.resizable).toBe(false)
    if (!WAYLAND) expect(info.alwaysOnTop).toBe(true)

    // Centred in the work area, both ways, which keeps it clear of the taskbar and the menu bar.
    const placed = await windowInfo(app)
    expect(insideWorkArea(placed)).toBe(true)
    expect(offCentre(placed)).toBeLessThanOrEqual(1)
  })

  test('is the only window: its page is the app page, with the solid material of a test build', async ({
    app,
    popup,
  }) => {
    const info = await waitUntilShown(app)

    expect(info.url).toMatch(/^app:\/\/keyrec\/index\.html\?material=solid$/)
    expect(new URL(popup.url()).searchParams.get('material')).toBe('solid')
    const windows = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((win) => win.webContents.getURL()),
    )
    expect(windows.filter((url) => url.includes('index.html'))).toHaveLength(1)
  })

  test('has no application menu, so reload, DevTools and zoom have no shortcut', async ({
    app,
  }) => {
    await waitUntilShown(app)
    const roles = await app.evaluate(({ Menu }) => {
      const menu = Menu.getApplicationMenu()
      return menu === null
        ? null
        : menu.items.map((item) => (item.role ?? item.label).toLowerCase())
    })

    if (PLATFORM === 'darwin') {
      // Only the app and Edit menus: the Edit menu is what gives a text field Cmd+C and Cmd+V.
      expect(roles).toEqual(['appmenu', 'editmenu'])
    } else {
      expect(roles).toBeNull()
    }
  })

  test('hides instead of closing for a close request, as Alt+F4 and Cmd+W make, and shows again on request', async ({
    app,
  }) => {
    const before = await waitUntilShown(app)

    await app.evaluate(() => {
      ;(Reflect.get(globalThis, '__keyrecTestPopup') as Handle).getWindow()?.close()
    })

    await expect.poll(async () => (await windowInfo(app)).visible).toBe(false)
    const hidden = await windowInfo(app)
    expect(hidden.destroyed).toBe(false)
    expect(hidden.id).toBe(before.id)

    await call(app, 'show')
    await expect.poll(async () => (await windowInfo(app)).visible).toBe(true)
  })

  // Electron destroys the contents of a page that calls window.close() and sends no close event that
  // could be cancelled, so the window cannot be kept. The manager makes another, hidden, at once.
  test('makes a new hidden window when its page closes itself, which nothing can stop, and shows it on request', async ({
    app,
    popup,
  }) => {
    const before = await waitUntilShown(app)

    // The page goes while it is running the script, so this call may fail on the way out.
    await popup
      .evaluate(() => {
        window.close()
      })
      .catch(() => undefined)

    await expect
      .poll(
        async () => {
          const info = await windowInfo(app).catch(() => undefined)
          return info !== undefined && info.id !== before.id && !info.destroyed && !info.visible
        },
        { message: 'a new window is there, hidden' },
      )
      .toBe(true)

    await call(app, 'show')
    await expect.poll(async () => (await windowInfo(app)).visible).toBe(true)
    expect((await windowInfo(app)).url).toMatch(/^app:\/\/keyrec\/index\.html\?material=solid$/)
    await expectSize(app, 360, 236, 'idle')
  })
})

// =============================================================================================

test.describe('the size of each state', () => {
  const sized = (
    Object.entries(POPUP_LAYOUTS) as [PopupState, (typeof POPUP_LAYOUTS)[PopupState]][]
  )
    .filter(([, layout]) => layout.visible)
    .map(([state, layout]) => ({ state, layout }))

  test('is the size of the table in every state: a panel centred, the pill at the top centre', async ({
    app,
  }) => {
    await waitUntilShown(app)

    for (const { state, layout } of sized) {
      await setState(app, state)
      await expectSize(app, layout.width, layout.height, state)

      const info = await windowInfo(app)
      expect(info.state).toBe(state)
      const off = layout.form === 'pill' ? offPillDefault(info) : offCentre(info)
      expect(off, `${state}: place`).toBeLessThanOrEqual(1)
      expect(info.visible, state).toBe(true)
    }
  })

  test('stays on top in every state (the levels themselves are in the manual matrix)', async ({
    app,
  }) => {
    test.skip(WAYLAND, 'Wayland has no always-on-top')
    await waitUntilShown(app)
    for (const state of ['recording', 'done', 'paused'] as const) {
      await setState(app, state)
      expect((await windowInfo(app)).alwaysOnTop, state).toBe(true)
    }
  })

  test('hides for the region overlays and comes back with the state that follows', async ({
    app,
  }) => {
    await waitUntilShown(app)
    await setState(app, 'sourceSelect')
    await setState(app, 'regionSelect')
    await expect.poll(async () => (await windowInfo(app)).visible).toBe(false)

    await setState(app, 'sourceSelect')
    await expect.poll(async () => (await windowInfo(app)).visible).toBe(true)
    await expectSize(app, 360, 428, 'sourceSelect')
  })

  test('grows the pill down for the open ⋯ menu, and back to 280x48 when it closes', async ({
    app,
  }) => {
    await waitUntilShown(app)
    await setState(app, 'recording')
    await expectSize(app, PILL_WIDTH, 48, 'recording')
    const before = await windowInfo(app)
    const room = (space: { menu: number; toasts: number }) =>
      app.evaluate((_electron, next) => {
        ;(Reflect.get(globalThis, '__keyrecTestPopup') as Handle).setPillSpace(next)
      }, space)

    // A menu 95px tall: 8px under the pill and 96 (rounded up to 4) more, the width unchanged.
    await room({ menu: 95, toasts: 0 })
    await expectSize(app, PILL_WIDTH, 48 + 8 + 96, 'recording with the menu open')
    const open = await windowInfo(app)
    expect(Math.abs(anchorOf(open).x - anchorOf(before).x)).toBeLessThanOrEqual(1)
    expect(Math.abs(anchorOf(open).y - anchorOf(before).y)).toBeLessThanOrEqual(1)
    // With a toast as well: the pill's 280px (the toast takes its width), and the taller of the two.
    await room({ menu: 95, toasts: 40 })
    await expectSize(app, 280, 48 + 8 + 96, 'recording with the menu and a toast')

    await room({ menu: 0, toasts: 0 })
    await expectSize(app, PILL_WIDTH, 48, 'recording with the menu closed')
  })

  test('grows a panel down for its alerts, 12px under it, and keeps the panel where it is (DESIGN_SPEC 3.7)', async ({
    app,
  }) => {
    await waitUntilShown(app)
    await setState(app, 'idle')
    await expectSize(app, 360, IDLE_HEIGHT, 'idle')
    const before = await windowInfo(app)

    // An alert 70px tall: 12px under the panel and 72 (rounded up to 4) more, the width unchanged.
    await room(app, { menu: 0, toasts: 70 })
    await expectSize(app, 360, IDLE_HEIGHT + 12 + 72, 'idle with an alert')
    const grown = await windowInfo(app)
    expect(Math.abs(grown.content.x - before.content.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(grown.content.y - before.content.y)).toBeLessThanOrEqual(1)

    await room(app, { menu: 0, toasts: 0 })
    await expectSize(app, 360, IDLE_HEIGHT, 'idle with the alert gone')
  })

  test('puts the pill at the top centre, 12px down, when nobody has dragged it', async ({
    app,
  }) => {
    await waitUntilShown(app)
    await setState(app, 'recording')
    await expectSize(app, PILL_WIDTH, 48, 'recording')

    expect(offPillDefault(await windowInfo(app))).toBeLessThanOrEqual(1)
  })
})

// =============================================================================================

test.describe('blur', () => {
  const hidesOnBlur = (
    Object.entries(POPUP_LAYOUTS) as [PopupState, (typeof POPUP_LAYOUTS)[PopupState]][]
  )
    .filter(([, layout]) => layout.visible)
    .map(([state, layout]) => ({ state, hides: layout.hideOnBlur }))

  test('is not hidden by the focus going elsewhere in a test build, until a test asks for it', async ({
    app,
  }) => {
    await waitUntilShown(app)
    expect(
      await app.evaluate(
        () => (Reflect.get(globalThis, '__keyrecTestPopup') as Handle).hidesOnBlur,
      ),
    ).toBe(false)

    await loseFocus(app)
    expect((await windowInfo(app)).visible).toBe(true)

    await hideOnBlur(app, true)
    await loseFocus(app)
    expect((await windowInfo(app)).visible).toBe(false)
  })

  test('hides the panels that say so, and never the pill', async ({ app }) => {
    await waitUntilShown(app)
    await hideOnBlur(app, true)

    for (const { state, hides } of hidesOnBlur) {
      await setState(app, state)
      await expect.poll(async () => (await windowInfo(app)).visible, { message: state }).toBe(true)

      await loseFocus(app)

      expect((await windowInfo(app)).visible, `${state} after blur`).toBe(!hides)
      // Bring it back for the next state, as a tray click would.
      if (hides) await call(app, 'show')
      await expect.poll(async () => (await windowInfo(app)).visible).toBe(true)
    }
  })

  test('leaves the pill on screen when the window loses focus while recording', async ({ app }) => {
    await waitUntilShown(app)
    await hideOnBlur(app, true)
    await setState(app, 'recording')
    await expectSize(app, PILL_WIDTH, 48, 'recording')

    await loseFocus(app)
    await loseFocus(app)

    expect((await windowInfo(app)).visible).toBe(true)
    await setState(app, 'paused')
    await loseFocus(app)
    expect((await windowInfo(app)).visible).toBe(true)
  })
})

// =============================================================================================

test.describe('the place that a person gave the pill', () => {
  test('is saved per display, with the work area and the scale, and restored when the app starts again', async ({
    app,
    popup,
    relaunch,
  }) => {
    test.skip(WAYLAND, 'Wayland does not let an app place its windows')
    const placed = await placePill(app, popup)
    const anchor = anchorOf(placed)
    const positions = await readPositions(popup)
    const saved = positions[String(placed.displayId)]
    expect(saved).toBeDefined()
    // Relative to the work area of its display, as the middle of the top edge.
    expect(Math.abs((saved?.x ?? 0) - (anchor.x - placed.workArea.x))).toBeLessThanOrEqual(1)
    expect(Math.abs((saved?.y ?? 0) - (anchor.y - placed.workArea.y))).toBeLessThanOrEqual(1)
    expect(saved?.areaWidth).toBe(placed.workArea.width)
    expect(saved?.areaHeight).toBe(placed.workArea.height)
    expect(saved?.scale).toBe(placed.scale)

    // The relaunch quits the first app, which only works if the window lets itself close on quit.
    const second = await relaunch()
    // A panel opens centred whatever was saved.
    expect(offCentre(await waitUntilShown(second.app))).toBeLessThanOrEqual(1)
    await setState(second.app, 'recording')
    await expectSize(second.app, PILL_WIDTH, 48, 'recording')

    const reopened = await windowInfo(second.app)
    expect(Math.abs(anchorOf(reopened).x - anchor.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(anchorOf(reopened).y - anchor.y)).toBeLessThanOrEqual(1)
  })

  test('is not saved for the moves that the window makes itself', async ({ app, popup }) => {
    await waitUntilShown(app)
    for (const state of ['sourceSelect', 'recording', 'done', 'idle'] as const) {
      await setState(app, state)
      await expect.poll(async () => (await windowInfo(app)).state).toBe(state)
    }
    // Longer than the time that the window waits before it saves a place.
    await letTimePass(app, MOVE_SETTLE_MS * 2)

    expect(await readPositions(popup)).toEqual({})
  })

  test('is not saved for a panel, which opens centred again', async ({ app, popup }) => {
    test.skip(WAYLAND, 'Wayland does not let an app place its windows')
    const before = await waitUntilShown(app)
    await drag(app, { x: before.workArea.x + 40, y: before.workArea.y + 40 })
    await letTimePass(app, MOVE_SETTLE_MS * 2)
    expect(await readPositions(popup)).toEqual({})

    await call(app, 'hide')
    await call(app, 'show')
    await expect.poll(async () => (await windowInfo(app)).visible).toBe(true)
    expect(offCentre(await windowInfo(app))).toBeLessThanOrEqual(1)
  })

  test('goes back to the default when it is off the display, instead of being pulled inside', async ({
    app,
    popup,
  }) => {
    test.skip(WAYLAND, 'Wayland does not let an app place its windows')
    await waitUntilShown(app)
    await setState(app, 'recording')
    await expectSize(app, PILL_WIDTH, 48, 'recording')
    await letTimePass(app, RESIZE_DURATION_MS + 100)
    await drag(app, { x: -4_000, y: -4_000 })
    // The place is saved for the display that the window is nearest to, which need not be the one it
    // was on: on a machine with two displays it is the other one.
    await expect
      .poll(async () => Object.keys(await readPositions(popup)).length, {
        message: 'the place was saved',
      })
      .toBeGreaterThan(0)

    await call(app, 'hide')
    await call(app, 'show')
    await expect.poll(async () => (await windowInfo(app)).visible).toBe(true)

    const info = await windowInfo(app)
    expect(insideWorkArea(info)).toBe(true)
    expect(offPillDefault(info)).toBeLessThanOrEqual(1)
  })
})

// =============================================================================================

test.describe('the pill at the bottom edge (window.pillEdge), which grows up', () => {
  test('sits 12px above the taskbar, and grows up for the menu and a toast: the pill stays, the window stays inside the work area and out of the capture', async ({
    userDataDir,
    relaunch,
  }) => {
    test.skip(WAYLAND, 'Wayland does not let an app place its windows')
    await pillAtTheBottom(userDataDir)
    const { app } = await relaunch()
    await waitUntilShown(app)
    await setState(app, 'recording')
    await expectSize(app, PILL_WIDTH, 48, 'recording')

    const before = await windowInfo(app)
    expect(offPillBottom(before)).toBeLessThanOrEqual(1)
    expect(await pillGrowth(app)).toBe('up')
    const bottom = before.content.y + before.content.height

    // The menu: 8px and 96 more, all of it above the pill. The bottom of the window, which is the
    // bottom of the pill, does not move.
    await room(app, { menu: 95, toasts: 0 })
    await expectSize(app, PILL_WIDTH, 48 + 8 + 96, 'the bottom pill with the menu open')
    const open = await windowInfo(app)
    expect(Math.abs(open.content.y + open.content.height - bottom)).toBeLessThanOrEqual(1)
    expect(Math.abs(open.content.y - (before.content.y - 8 - 96))).toBeLessThanOrEqual(1)
    expect(insideWorkArea(open)).toBe(true)
    expect(await contentProtected(app)).toBe(PROTECTS)

    // A toast as well: the pill's 280px, and the taller of the two, still from the same bottom.
    await room(app, { menu: 0, toasts: 40 })
    await expectSize(app, 280, 48 + 12 + 40, 'the bottom pill with a toast')
    const toast = await windowInfo(app)
    expect(Math.abs(toast.content.y + toast.content.height - bottom)).toBeLessThanOrEqual(1)
    expect(insideWorkArea(toast)).toBe(true)
    expect(await contentProtected(app)).toBe(PROTECTS)

    await room(app, { menu: 0, toasts: 0 })
    await expectSize(app, PILL_WIDTH, 48, 'the bottom pill with nothing open')
    expect(offPillBottom(await windowInfo(app))).toBeLessThanOrEqual(1)
    expect(await contentProtected(app)).toBe(PROTECTS)
  })

  test('grows a pill dragged into the lower half up, and goes back to the top for the reset', async ({
    app,
    popup,
  }) => {
    test.skip(WAYLAND, 'Wayland does not let an app place its windows')
    await waitUntilShown(app)
    await setState(app, 'recording')
    await expectSize(app, PILL_WIDTH, 48, 'recording')
    // As in placePill: the size is within a pixel before the morph has ended, and a move made during
    // the morph is the window's own (not saved, and the next step of the morph puts the window back).
    await letTimePass(app, RESIZE_DURATION_MS + 100)
    expect(await pillGrowth(app)).toBe('down')
    const { workArea, content } = await windowInfo(app)
    // Three quarters of the way down: in the lower half.
    const y = Math.round(workArea.y + (workArea.height * 3) / 4)
    await drag(app, { x: content.x, y })
    await expect
      .poll(async () => Object.keys(await readPositions(popup)).length, {
        message: 'the place was saved',
      })
      .toBeGreaterThan(0)
    await expect.poll(() => pillGrowth(app)).toBe('up')

    await room(app, { menu: 95, toasts: 0 })
    await expectSize(app, PILL_WIDTH, 48 + 8 + 96, 'the dragged pill with the menu open')
    const open = await windowInfo(app)
    expect(Math.abs(open.content.y + open.content.height - (y + 48))).toBeLessThanOrEqual(1)
    await room(app, { menu: 0, toasts: 0 })
    await expectSize(app, PILL_WIDTH, 48, 'the dragged pill with the menu closed')

    // What the tray item and `popup.resetPosition` do: every place forgotten, the pill at the top.
    await popup.evaluate(() => window.keyrec.popup.resetPosition())
    await expect.poll(async () => offPillDefault(await windowInfo(app))).toBeLessThanOrEqual(1)
    expect(await readPositions(popup)).toEqual({})
    expect(await pillGrowth(app)).toBe('down')
  })

  test.describe('in a real recording', () => {
    test.use({ testConfig: WIN })

    test('the page draws the ⋯ menu and a toast above the pill, and the window stays inside the work area', async ({
      userDataDir,
      workDir,
      relaunch,
      faults,
      machine,
    }) => {
      test.skip(WAYLAND, 'Wayland does not let an app place its windows')
      await pillAtTheBottom(userDataDir)
      const { app, popup } = await relaunch()
      await useVideos(app, workDir)
      await startRecording(popup, machine)
      await expectSize(app, PILL_WIDTH, 48, 'recording')
      expect(offPillBottom(await windowInfo(app))).toBeLessThanOrEqual(1)

      const pill = popup.locator('.kr-surface--pill')
      await popup.getByRole('button', { name: 'More', exact: true }).click()
      const menu = popup.getByRole('menu')
      await expect(menu).toBeVisible()
      // Above the pill: the menu ends 8px over the pill, which is at the bottom of the window, and
      // it is still 44px from the pill's left edge.
      await expect
        .poll(async () => {
          const [menuBox, pillBox, inner] = await Promise.all([
            menu.boundingBox(),
            pill.boundingBox(),
            popup.evaluate(() => window.innerHeight),
          ])
          if (menuBox === null || pillBox === null) return null
          return {
            pillAtTheBottom: Math.round(pillBox.y + pillBox.height) === inner,
            gap: Math.round(pillBox.y - (menuBox.y + menuBox.height)),
            left: Math.round(menuBox.x - pillBox.x),
            insideTheWindow: menuBox.y >= 0,
          }
        })
        .toEqual({ pillAtTheBottom: true, gap: 8, left: 44, insideTheWindow: true })
      const open = await windowInfo(app)
      expect(open.content.height).toBeGreaterThan(48)
      expect(insideWorkArea(open)).toBe(true)
      expect(await contentProtected(app)).toBe(PROTECTS)
      await popup.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)
      await expectSize(app, PILL_WIDTH, 48, 'the menu closed')

      // A low disk warning shows as a toast 12px above the pill (Jornada 12, mirrored). A toast goes
      // after 4 s, so it is checked whole in one assertion.
      await faults.add(fault.lowDisk('210MB'))
      const host = popup.locator('.kr-toast-host--pill')
      await expect
        .poll(
          async () => {
            const [hostBox, pillBox, count] = await Promise.all([
              host.boundingBox(),
              pill.boundingBox(),
              host.locator('.kr-toast').count(),
            ])
            if (hostBox === null || pillBox === null || count === 0) return null
            return {
              gap: Math.round(pillBox.y - (hostBox.y + hostBox.height)),
              insideTheWindow: hostBox.y >= 0,
            }
          },
          { timeout: 25_000 },
        )
        .toEqual({ gap: 12, insideTheWindow: true })
      expect(insideWorkArea(await windowInfo(app))).toBe(true)
      expect(await contentProtected(app)).toBe(PROTECTS)
    })
  })
})

// =============================================================================================

// A hidden window on a machine that was starved once failed to load and was never shown
// (docs/plan/CHANGE-REQUESTS.md, "From ARCH-07"). This starts the app while twice as many busy loops as
// there are cores keep the machine starved, and expects the window to appear. It is slow and it loads
// the machine, so it runs only when asked for: KEYREC_LOAD_TEST=1 npm run e2e -- popup-window.
test.describe('under load', () => {
  test.skip(process.env.KEYREC_LOAD_TEST !== '1', 'set KEYREC_LOAD_TEST=1 to run')

  const burners: ChildProcess[] = []
  let loadedAt = 0

  // Before the test body, and so before the `app` fixture that the test asks for starts Electron.
  test.beforeEach(() => {
    for (let index = 0; index < cpus().length * 2; index += 1) {
      burners.push(
        spawn(process.execPath, ['-e', 'for (;;) {}'], { stdio: 'ignore', windowsHide: true }),
      )
    }
    loadedAt = Date.now()
  })

  test.afterEach(() => {
    for (const burner of burners.splice(0)) burner.kill()
  })

  test('shows the pop-up with its page loaded', async ({ app, popup }) => {
    test.slow()
    const info = await waitUntilShown(app)
    // The loop is still running: the app was started, and shown, while the machine was starved.
    expect(burners.length).toBeGreaterThan(0)
    expect(burners.every((burner) => burner.exitCode === null)).toBe(true)
    test.info().annotations.push({
      type: 'time from the start of the load to a visible window',
      description: `${String(Date.now() - loadedAt)} ms with ${String(burners.length)} busy loops`,
    })

    expect(info.url).toContain('index.html')
    await expect(popup.locator('#app > *').first()).toBeAttached({ timeout: 60_000 })
    await expectSize(app, 360, 236, 'idle')
  })
})

// =============================================================================================

/** One shape the window gave Windows, with the scale of the display it was on at that moment. */
interface SentShape {
  readonly rects: readonly { x: number; y: number; width: number; height: number }[]
  readonly scale: number
}

/**
 * Makes the main process believe that the window's display has the scale `scale`: the display that
 * `screen.getDisplayMatching` returns is the real one, with another scale factor. This is how a test
 * with one monitor stands for the machine of point 5 (2026-12-13), a 125% display beside a 100% one.
 */
function simulateScale(app: ElectronApplication, scale: number): Promise<void> {
  return app.evaluate(({ screen }, next) => {
    type Matching = Electron.Screen['getDisplayMatching']
    const saved = Reflect.get(globalThis, '__keyrecRealDisplayMatching') as Matching | undefined
    const real = saved ?? screen.getDisplayMatching.bind(screen)
    Reflect.set(globalThis, '__keyrecRealDisplayMatching', real)
    screen.getDisplayMatching = (rectangle) => ({ ...real(rectangle), scaleFactor: next })
  }, scale)
}

/** Records every `setShape` of the window from now on, with the scale of its display then. */
function recordShapes(app: ElectronApplication): Promise<void> {
  return app.evaluate(({ screen }) => {
    const win = (Reflect.get(globalThis, '__keyrecTestPopup') as Handle).getWindow()
    if (win === undefined) throw new Error('no pop-up window')
    const sent: SentShape[] = []
    Reflect.set(globalThis, '__keyrecSentShapes', sent)
    const original = win.setShape.bind(win)
    win.setShape = (rects) => {
      sent.push({ rects, scale: screen.getDisplayMatching(win.getContentBounds()).scaleFactor })
      original(rects)
    }
  })
}

function sentShapes(app: ElectronApplication): Promise<SentShape[]> {
  return app.evaluate(() => [...(Reflect.get(globalThis, '__keyrecSentShapes') as SentShape[])])
}

test.describe('the shape on displays of different scales (point 5, simulated)', () => {
  test.skip(PLATFORM === 'darwin', 'macOS draws the window as it is; the app sets no shape there')

  test('a panel with an alert, hidden on a 125% display and shown on a 100% one, sends its shape again', async ({
    app,
  }) => {
    await waitUntilShown(app)
    await setState(app, 'idle')
    await expectSize(app, 360, IDLE_HEIGHT, 'idle')
    await simulateScale(app, 1.25)
    await recordShapes(app)

    // The alert under the panel: the window is two rectangles, set at 125%.
    await room(app, { menu: 0, toasts: 70 })
    await expectSize(app, 360, IDLE_HEIGHT + 12 + 72, 'idle with an alert')
    await expect.poll(async () => (await sentShapes(app)).length).toBeGreaterThan(0)
    const first = (await sentShapes(app)).at(-1)
    expect(first?.scale).toBe(1.25)
    expect(first?.rects).toHaveLength(2)

    // Hidden there, shown on the 100% display: the same rectangles again, now at 100%.
    await call(app, 'hide')
    await simulateScale(app, 1)
    await call(app, 'show')
    await waitUntilShown(app)
    await expect
      .poll(async () => (await sentShapes(app)).at(-1)?.scale, {
        message: 'the shape is sent again on the display of another scale',
      })
      .toBe(1)
    expect((await sentShapes(app)).at(-1)?.rects).toEqual(first?.rects)

    // Hidden and shown again on the same display: nothing more to send.
    const count = (await sentShapes(app)).length
    await call(app, 'hide')
    await call(app, 'show')
    await waitUntilShown(app)
    await letTimePass(app, RESIZE_DURATION_MS + 200)
    expect(await sentShapes(app)).toHaveLength(count)
  })

  test('the pill with its menu open, dragged to a display of another scale, sends its shape again', async ({
    app,
  }) => {
    test.skip(WAYLAND, 'Wayland does not let an app place its windows')
    await waitUntilShown(app)
    await setState(app, 'recording')
    await expectSize(app, PILL_WIDTH, 48, 'recording')
    await simulateScale(app, 1.25)
    await recordShapes(app)
    await room(app, { menu: 95, toasts: 0 })
    await expectSize(app, PILL_WIDTH, 48 + 8 + 96, 'recording with the menu open')
    await expect.poll(async () => (await sentShapes(app)).at(-1)?.scale).toBe(1.25)
    const open = (await sentShapes(app)).at(-1)
    expect(open?.rects).toHaveLength(2)

    // Dragged onto the 100% display: once the move settles, the shape follows the new scale.
    await simulateScale(app, 1)
    const { content } = await windowInfo(app)
    await drag(app, { x: content.x - 120, y: content.y + 60 })
    await expect
      .poll(async () => (await sentShapes(app)).at(-1)?.scale, {
        message: 'the shape is sent again after the drag',
      })
      .toBe(1)
    expect((await sentShapes(app)).at(-1)?.rects).toEqual(open?.rects)
  })
})
