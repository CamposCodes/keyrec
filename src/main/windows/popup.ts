import type { BrowserWindow, Display, Point, Rectangle } from 'electron'
import {
  MAX_DISPLAY_POSITIONS,
  type ReadonlySettings,
  type SettingsPatch,
} from '../../shared/settingsSchema'
import { withWindowMaterial, type WindowMaterial } from '../../shared/windowMaterial'
import type { Logger } from '../log'
import { tweenBounds, type Clock, type Tween } from './animation'
import type { WindowOptions } from './factory'
import {
  anchorOf,
  boundsFor,
  clampInto,
  containsPoint,
  cornerAnchor,
  fromStored,
  hasArea,
  nearlyEqual,
  pillAnchor,
  rememberPosition,
  toStored,
  trayAnchor,
} from './geometry'
import {
  devToolsAllowed,
  isDevToolsShortcut,
  platformTraits,
  popupWindowOptions,
  vibrancyFor,
  windowMaterialFor,
  type PlatformHost,
  type PlatformTraits,
} from './platform'
import {
  layoutFor,
  MAX_PILL_TOAST_SPACE,
  PILL_TOAST_GAP,
  RESIZE_DURATION_MS,
  withToastSpace,
  type PopupLayout,
  type PopupState,
  type StackLevel,
} from './sizes'

// The pop-up window of KEYREC (UI-05): the one window that is the face of the app. It is a frameless
// panel that opens next to the tray icon, morphs between the sizes of docs/plan/BACKLOG.md ("Window
// sizes") as the recording machine changes state, becomes the 248×48 pill while recording, and goes
// away when the person clicks elsewhere. The module that starts it is src/main/modules/popup.ts. The
// pieces: the table of sizes (./sizes.ts), the rules that differ per operating system
// (./platform.ts), the geometry (./geometry.ts) and the animation (./animation.ts).
//
// This file does not import Electron at run time. Everything it touches is passed in (`PopupDeps`:
// the window factory, the screen, the settings, the clock), so that every rule is tested with fakes
// and a clock that a test advances. The real ones are wired in src/main/modules/popup.ts.
//
// ## How the rest of main uses it
//
//   import { getPopup } from '../windows/popup'
//
//   getPopup().setState('recording')                 // the machine entered a state (CAP-09)
//   getPopup().toggle({ trayBounds })                // the tray icon was clicked (UI-08)
//   getPopup().show()                                // the show/hide hotkey, a second instance (UI-09)
//
// `getPopup()` exists from the `start` phase of the popup module, whose `order` (0) is below the
// default, so a module of the default order finds it in its own `start`. Look it up when you need
// it, not when your file loads. `setState` takes the machine's state names (`PopupState`). It
// resizes the window, restacks it, keeps it out of the capture where it has to be, and brings it
// back if it was hidden and the state asks to be seen (`revealOnEnter`).
//
// ## What it does
//
// Place. The window is placed by the middle of its top edge, its anchor (./geometry.ts). A window
// that opens takes, in this order: the place the person last dragged it to on this display (the
// settings remember one per display, `window.positions`); the tray icon it was opened from, 8px
// away, under it on a menu bar and above it on a taskbar; the corner of the work area where the
// tray usually is. The pill has its own default, the top centre, 12px down. The result is pushed back
// inside the work area, so a remembered place on a display that has changed or gone is still on
// screen. A size change keeps the anchor. Only a window that nobody has dragged moves when the form
// changes between panel and pill, because the two have different defaults.
//
// Morph. A change of size takes 360 ms with `easing.out`, on every platform (./animation.ts). With
// "reduce motion" on, it is instant. An animation in flight is replaced from where it is.
//
// Dismiss. A panel hides when it loses focus unless its state says otherwise (the pill never does).
// The click on the tray icon that took the focus away would show it again at once, so a toggle that
// comes right after such a hide leaves it hidden. In a test build the window does not hide on blur
// until a test asks for it (`setHidesOnBlur`): the E2E runs start several apps at once on one
// desktop, and each one that shows its window takes the focus from the others, which would hide a
// pop-up in the middle of a test of something else. A `close` (Alt+F4, Cmd+W, `win.close()`) hides the
// window instead of destroying it, until the app quits. A page that calls `window.close()` itself
// cannot be stopped: Electron destroys the page's contents and the window with it, and sends no
// `close` event to cancel. The manager then makes a new hidden window at once, so that the next show is
// as quick as the last one, and a page that does it again and again is left alone after a few times.
// (A page that wants the pop-up hidden should ask main to hide it, which costs no window.)
//
// Toasts under the pill. The pill's window is 248×48, and the warnings of a recording that runs
// (Jornada 12) show right under it. The page measures the toasts and says how high they are
// (`recording.setToastSpace`); the window then grows to the toast's 280px and down by the 12px gap
// and that height, from the same anchor, so the pill does not move, and shrinks back when they are
// gone. The change is instant: the toast slides in by itself, and a morph of the empty window would
// only show on a window with a native material, as a growing box of glass. On Windows and Linux the
// window is also given a shape of two rectangles, the pill and the toasts, so that the corners and
// the gap between them neither draw (no acrylic there) nor take the clicks meant for the app being
// recorded. macOS has no window shapes. A panel draws its toasts inside itself and is not changed.
//
// Stay out of the capture. While the screen is being recorded or is about to be (`capturing` in the
// layout) the window is excluded from capture on macOS and Windows, unless the setting
// `capture.showPopupInRecording` is on. Linux has no such call: whoever drives the countdown hides
// the window instead.
//
// Load. The page loads from `rendererUrl('index.html')` with the window material in its query
// (src/shared/windowMaterial.ts). A load that fails is tried again, and a window that never reports
// `ready-to-show` is treated as ready once its page has loaded, because a hidden window on a machine
// that was starved once failed to load and was never shown (CHANGE-REQUESTS, "From ARCH-07").

/** A change of position is saved this long after the window stops moving. */
export const MOVE_SETTLE_MS = 400

/**
 * A toggle this soon after the window hid because it lost focus is the click that took the focus: it
 * leaves the window hidden. The mouse button goes down on the tray icon (the window loses focus and
 * hides) and comes up as the `click` event (which would show it again).
 */
export const BLUR_TOGGLE_GRACE_MS = 300

/** A window whose page has loaded but that has not said `ready-to-show` is shown after this. */
export const READY_FALLBACK_MS = 1_500

/** The pauses before each new try after a page fails to load. Three tries, then it gives up. */
export const LOAD_RETRY_DELAYS_MS: readonly number[] = [500, 1_500, 4_000]

/**
 * A window that was closed from the inside is replaced, unless that has happened this many times
 * within `CLOSE_LOOP_WINDOW_MS`: a page that closes itself as it loads would otherwise make windows
 * for ever.
 */
export const CLOSE_LOOP_LIMIT = 3
export const CLOSE_LOOP_WINDOW_MS = 10_000

/** What a caller of `show` and `toggle` may say about where the window opens. */
export interface ShowOptions {
  /** The bounds of the tray icon that asked, from the `click` event of `Tray`. */
  readonly trayBounds?: Rectangle
}

export interface PopupScreen {
  getPrimaryDisplay(): Display
  getAllDisplays(): Display[]
  getDisplayMatching(rectangle: Rectangle): Display
  getDisplayNearestPoint(point: Point): Display
  getCursorScreenPoint(): Point
  /** Calls `listener` when a display is removed or changes (size, scale, work area). Returns what stops it. */
  onDisplaysChanged(listener: () => void): () => void
}

/** The part of `SettingsService` (src/main/services/settings.ts) that the window uses. */
export interface PopupSettings {
  get(): ReadonlySettings
  set(patch: SettingsPatch): unknown
  onDidChange(listener: (next: ReadonlySettings, previous: ReadonlySettings) => void): () => void
}

export interface PopupDeps {
  readonly host: PlatformHost
  /** `app.isPackaged`. */
  readonly packaged: boolean
  readonly log: Logger
  readonly clock: Clock
  readonly screen: PopupScreen
  /** The settings service, looked up when needed: it does not exist before the `ready` phase. */
  readonly settings: () => PopupSettings
  /** `nativeTheme.shouldUseDarkColors`. */
  readonly isDark: () => boolean
  /** Calls `listener` when the theme changes. Returns what stops it. */
  readonly onThemeChanged: (listener: () => void) => () => void
  /** The system's "reduce motion": the resize is instant. */
  readonly prefersReducedMotion: () => boolean
  /** `createWindow('popup', options)` of src/main/windows/factory.ts. */
  readonly createWindow: (options: WindowOptions) => BrowserWindow
  /** Where the page is: `rendererUrl('index.html')` of src/main/security/protocol.ts. */
  readonly pageUrl: () => string
  /**
   * Whether a panel whose state says so hides when it loses focus. Default: yes. A test build starts with
   * `false`, and a test turns it on with `setHidesOnBlur(true)` when it is the blur that it tests.
   */
  readonly hideOnBlur?: boolean
}

interface PendingShow {
  readonly options: ShowOptions
  readonly focus: boolean
}

/** A load that a newer navigation replaced is not a failure (Chromium's ERR_ABORTED, -3). */
function isAbortedLoad(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const { code, errno } = error as Error & { code?: unknown; errno?: unknown }
  return code === 'ERR_ABORTED' || errno === -3
}

export class PopupManager {
  private readonly deps: PopupDeps
  private readonly traits: PlatformTraits
  private readonly material: Exclude<WindowMaterial, 'css'>

  private window: BrowserWindow | undefined
  private currentState: PopupState = 'idle'
  private ready = false
  private pendingShow: PendingShow | undefined
  private quitting = false
  /** `start` has run: a window that is gone now was closed, and is not one that was never made. */
  private started = false
  /** When windows were closed from the inside, newest last, within the last `CLOSE_LOOP_WINDOW_MS`. */
  private closes: number[] = []

  /** The anchor the window hangs from, once it has been placed. Kept while the window is hidden. */
  private anchor: Point | undefined
  /** The anchor came from a position the person chose (a remembered one, or a drag). */
  private anchorChosen = false
  private lastTrayBounds: Rectangle | undefined

  private tween: Tween | undefined
  /** Where the window was last put by this class, to tell its own moves from a person's. */
  private lastApplied: Rectangle | undefined
  private level: StackLevel | undefined
  private protectedFromCapture = false
  private lastBlurHideAt = Number.NEGATIVE_INFINITY
  private hidesOnBlurNow: boolean
  /** The height of the toasts under the pill, as the page measured it. 0 when there are none. */
  private pillToastSpace = 0
  /** The shape the window was given, as text, or `undefined` while it is a plain rectangle. */
  private shape: string | undefined

  private moveTimer: unknown
  private readyTimer: unknown
  private retryTimer: unknown
  private loadRetries = 0

  private readonly disposers: (() => void)[] = []

  constructor(deps: PopupDeps) {
    this.deps = deps
    this.traits = platformTraits(deps.host)
    this.material = windowMaterialFor(deps.host)
    this.hidesOnBlurNow = deps.hideOnBlur ?? true
  }

  /** Whether a panel that says so hides when it loses focus. */
  get hidesOnBlur(): boolean {
    return this.hidesOnBlurNow
  }

  /** Turns the hide on blur on or off. It is on, except in a test build, where a test turns it on. */
  setHidesOnBlur(enabled: boolean): void {
    this.hidesOnBlurNow = enabled
  }

  /** The material that the page of this window is told to paint. */
  get windowMaterial(): Exclude<WindowMaterial, 'css'> {
    return this.material
  }

  /** The height of the toasts under the pill that the window makes room for (0: none). */
  get toastSpace(): number {
    return this.pillToastSpace
  }

  /**
   * The page says how high the toasts under the pill are: 0 when there are none. The pill's window
   * grows to hold them, or shrinks back (see "Toasts under the pill" above). A panel keeps its size.
   */
  setToastSpace(height: number): void {
    // A panel has no room to make: a number that comes late, after the pill, is dropped.
    const next =
      Number.isFinite(height) && layoutFor(this.currentState).form === 'pill'
        ? Math.min(Math.max(Math.ceil(height), 0), MAX_PILL_TOAST_SPACE)
        : 0
    if (next === this.pillToastSpace) return
    this.pillToastSpace = next
    const win = this.alive()
    const layout = this.layout()
    if (win === undefined || layout.form !== 'pill') return
    if (win.isVisible() && this.anchor !== undefined) {
      const display = this.displayOfAnchor(this.anchor)
      this.moveTo(clampInto(boundsFor(this.anchor, layout), display.workArea), false)
    }
    this.applyShape(win)
  }

  /** The layout of the current state, with the room for the toasts under the pill. */
  private layout(): PopupLayout {
    return withToastSpace(layoutFor(this.currentState), this.pillToastSpace)
  }

  /** The state the window was last told about. `idle` until `setState` says otherwise. */
  get state(): PopupState {
    return this.currentState
  }

  /** The window, for code that has to ask it something (the E2E tests, the capture exclusion). */
  getWindow(): BrowserWindow | undefined {
    return this.alive()
  }

  isVisible(): boolean {
    return this.alive()?.isVisible() === true
  }

  // -------------------------------------------------------------------------------------------
  // Making the window
  // -------------------------------------------------------------------------------------------

  /** Makes the window, hidden, and starts loading its page. Does nothing if there is one. */
  start(): void {
    if (this.alive() !== undefined) return
    const { deps } = this
    const win = deps.createWindow(popupWindowOptions(deps.host, { dark: deps.isDark() }))
    this.window = win
    this.started = true
    this.ready = false
    this.protectedFromCapture = false
    this.level = undefined
    this.loadRetries = 0
    this.pillToastSpace = 0
    this.shape = undefined
    this.listen(win)
    this.configure(win)
    this.load(win)
  }

  private alive(): BrowserWindow | undefined {
    return this.window !== undefined && !this.window.isDestroyed() ? this.window : undefined
  }

  private ensureWindow(): BrowserWindow {
    this.start()
    const win = this.alive()
    if (win === undefined) throw new Error('The pop-up window could not be created')
    return win
  }

  private listen(win: BrowserWindow): void {
    const { deps } = this
    win.once('ready-to-show', () => {
      this.onReady(win)
    })
    win.on('blur', () => {
      this.onBlur(win)
    })
    win.on('close', (event) => {
      // The window is the face of a tray app, so closing it only hides it. It really closes when the
      // app quits, and Electron must not be kept from quitting by a window that refuses to close.
      if (this.quitting) return
      event.preventDefault()
      this.hide()
    })
    win.on('move', () => {
      this.onMove(win)
    })
    // Windows, at a shutdown, a restart or a log-off: nothing can stop the session now, and a window
    // that refuses to close would hold it up.
    win.on('session-end', () => {
      this.quitting = true
    })
    win.on('closed', () => {
      if (this.window !== win) return
      this.window = undefined
      this.ready = false
      this.cancelTimers()
      this.releaseListeners()
      if (!this.quitting) this.replaceClosedWindow()
    })

    const { webContents } = win
    webContents.on('render-process-gone', (_event, details) => {
      // The renderers go with the app when it quits, and a page is not loaded again then.
      if (this.quitting) return
      deps.log.error('The pop-up renderer is gone, so its page is loaded again', {
        reason: details.reason,
        exitCode: details.exitCode,
      })
      this.loadRetries = 0
      this.load(win)
    })
    if (devToolsAllowed(deps.packaged)) {
      // The application menu carried the DevTools shortcuts, and it is gone (see platform.ts).
      webContents.on('before-input-event', (event, input) => {
        if (!isDevToolsShortcut(input)) return
        event.preventDefault()
        if (webContents.isDevToolsOpened()) webContents.closeDevTools()
        else webContents.openDevTools({ mode: 'detach' })
      })
    } else {
      webContents.on('devtools-opened', () => {
        webContents.closeDevTools()
      })
    }

    this.disposers.push(
      deps.screen.onDisplaysChanged(() => {
        this.onDisplaysChanged()
      }),
      deps.onThemeChanged(() => {
        this.onThemeChanged(win)
      }),
      deps.settings().onDidChange((next, previous) => {
        if (next.capture.showPopupInRecording === previous.capture.showPopupInRecording) return
        if (this.window === win && !win.isDestroyed()) this.applyProtection(win)
      }),
    )
  }

  /**
   * The window was closed and the app is not quitting, so the page closed it (`window.close()`):
   * nothing can stop that, and nothing asked for the pop-up to be gone for good. A new window is made,
   * hidden, so that it is loaded by the time a tray click or a hotkey wants it.
   */
  private replaceClosedWindow(): void {
    const { deps } = this
    const now = deps.clock.now()
    this.closes = [...this.closes.filter((at) => now - at < CLOSE_LOOP_WINDOW_MS), now]
    if (this.closes.length > CLOSE_LOOP_LIMIT) {
      deps.log.error(
        'The pop-up window keeps being closed from the inside, so it is not replaced until it is asked for',
        { closes: this.closes.length, withinMs: CLOSE_LOOP_WINDOW_MS },
      )
      return
    }
    deps.log.warn('The pop-up window was closed from the inside, so a new one is made')
    this.start()
  }

  /** Stops the listeners that are not the window's own: the screen, the theme, the settings. */
  private releaseListeners(): void {
    for (const stop of this.disposers.splice(0)) stop()
  }

  /** The calls that are not options: the stacking level, and the workspaces on macOS. */
  private configure(win: BrowserWindow): void {
    if (this.traits.overFullScreen) {
      // Together with `type: 'panel'`, which is what lets the pill float over a fullscreen app.
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    }
    this.applyLevel(win)
  }

  private load(win: BrowserWindow): void {
    if (win.isDestroyed()) return
    const url = withWindowMaterial(this.deps.pageUrl(), this.material)
    void win.loadURL(url).then(
      () => {
        this.loadRetries = 0
        this.scheduleReadyFallback(win)
      },
      (error: unknown) => {
        this.onLoadFailed(win, error)
      },
    )
  }

  private onLoadFailed(win: BrowserWindow, error: unknown): void {
    const { deps } = this
    if (this.window !== win || win.isDestroyed()) return
    if (isAbortedLoad(error)) {
      deps.log.debug('The pop-up page load was replaced by a newer one')
      return
    }
    const delay = LOAD_RETRY_DELAYS_MS[this.loadRetries]
    if (delay === undefined) {
      deps.log.error('The pop-up page could not be loaded, and no more tries are left', {
        err: error,
      })
      return
    }
    this.loadRetries += 1
    deps.log.warn('The pop-up page could not be loaded, so it is tried again', {
      err: error,
      attempt: this.loadRetries,
      delayMs: delay,
    })
    this.retryTimer = deps.clock.setTimeout(() => {
      this.retryTimer = undefined
      this.load(win)
    }, delay)
  }

  private scheduleReadyFallback(win: BrowserWindow): void {
    if (this.ready || this.readyTimer !== undefined) return
    this.readyTimer = this.deps.clock.setTimeout(() => {
      this.readyTimer = undefined
      if (!this.ready)
        this.deps.log.warn('The pop-up did not report ready-to-show, so it is shown anyway')
      this.onReady(win)
    }, READY_FALLBACK_MS)
  }

  private onReady(win: BrowserWindow): void {
    if (this.window !== win || this.ready) return
    this.ready = true
    if (this.readyTimer !== undefined) this.deps.clock.clearTimeout(this.readyTimer)
    this.readyTimer = undefined
    const pending = this.pendingShow
    this.pendingShow = undefined
    if (pending !== undefined) this.reveal(pending.options, pending.focus)
  }

  // -------------------------------------------------------------------------------------------
  // Showing and hiding
  // -------------------------------------------------------------------------------------------

  /**
   * Shows the window and gives it focus: a person asked for it (the tray, a hotkey, a second launch).
   * If the page is not ready yet it is shown as soon as it is.
   */
  show(options: ShowOptions = {}): void {
    // A tray click or a hotkey that arrives while the app is quitting must not make a new window.
    if (this.quitting) return
    this.ensureWindow()
    if (!this.ready) {
      this.pendingShow = { options, focus: true }
      return
    }
    this.reveal(options, true)
  }

  hide(): void {
    this.pendingShow = undefined
    this.hideWindow('hide')
  }

  /** Hides a visible window, shows a hidden one. See `BLUR_TOGGLE_GRACE_MS` for the one exception. */
  toggle(options: ShowOptions = {}): void {
    if (this.pendingShow !== undefined) {
      this.pendingShow = undefined
      return
    }
    if (this.isVisible()) {
      this.hideWindow('toggle')
      return
    }
    if (this.deps.clock.now() - this.lastBlurHideAt < BLUR_TOGGLE_GRACE_MS) return
    this.show(options)
  }

  private hideWindow(reason: string): void {
    this.tween?.cancel()
    this.tween = undefined
    const win = this.alive()
    if (win === undefined) return
    if (win.isVisible()) {
      this.deps.log.debug('The pop-up is hidden', { reason, state: this.currentState })
    }
    win.hide()
  }

  private reveal(options: ShowOptions, focus: boolean): void {
    const win = this.alive()
    if (win === undefined) return
    const layout = this.layout()
    // The region overlays have the screen. The window comes back when the state changes.
    if (!layout.visible) return
    if (!win.isVisible()) this.place(options.trayBounds)
    this.applyShape(win)
    this.applyLevel(win)
    this.applyProtection(win)
    // The pill never takes focus from the app being recorded. A panel does when it was asked for.
    const shown = win.isVisible()
    if (focus && layout.form === 'panel') win.show()
    else win.showInactive()
    if (!shown) this.deps.log.debug('The pop-up is shown', { state: this.currentState, focus })
  }

  // -------------------------------------------------------------------------------------------
  // The state of the machine
  // -------------------------------------------------------------------------------------------

  /**
   * The machine entered `state`: the window takes its size, level and capture exclusion, and appears
   * if it was hidden and the state wants to be seen. The state is kept even before the window exists
   * or is ready, so the first time it is shown it already has the right size.
   */
  setState(state: PopupState): void {
    const previous = this.layout()
    this.currentState = state
    // The toasts under the pill go with it: a panel draws them inside itself.
    if (layoutFor(state).form !== 'pill') this.pillToastSpace = 0
    const layout = this.layout()
    const win = this.alive()
    if (win === undefined) {
      // The window is gone, because its page closed it. A state that has to be seen needs one.
      if (this.started && !this.quitting && layout.visible && layout.revealOnEnter) {
        this.pendingShow = { options: {}, focus: false }
        this.ensureWindow()
      }
      return
    }
    this.applyLevel(win)
    this.applyProtection(win)
    // Before the morph: a panel is a plain rectangle all the way.
    this.applyShape(win)

    if (!layout.visible) {
      this.pendingShow = undefined
      this.hideWindow('state')
      return
    }
    if (!win.isVisible()) {
      if (!layout.revealOnEnter) return
      if (this.ready) this.reveal({}, false)
      else this.pendingShow = { options: {}, focus: false }
      return
    }
    this.resizeTo(previous, layout)
  }

  /** A visible window takes the layout of the new state, keeping its anchor. */
  private resizeTo(previous: PopupLayout, layout: PopupLayout): void {
    if (this.anchor === undefined) {
      this.place(undefined)
      return
    }
    let display = this.displayOfAnchor(this.anchor)
    if (previous.form !== layout.form && !this.anchorChosen) {
      // A panel and the pill have their own default places, so a window that nobody dragged moves.
      this.anchor = this.defaultAnchor(layout, display, undefined)
      display = this.displayOfAnchor(this.anchor)
    }
    this.moveTo(clampInto(boundsFor(this.anchor, layout), display.workArea), true)
  }

  // -------------------------------------------------------------------------------------------
  // Where the window goes
  // -------------------------------------------------------------------------------------------

  /** Works out where a window that is about to be shown goes, and puts it there (no animation). */
  private place(trayBounds: Rectangle | undefined): void {
    const layout = this.layout()
    if (trayBounds !== undefined && hasArea(trayBounds)) this.lastTrayBounds = trayBounds
    const display =
      trayBounds !== undefined && hasArea(trayBounds)
        ? this.deps.screen.getDisplayMatching(trayBounds)
        : this.cursorDisplay()
    const stored = this.traits.positionable ? this.storedPosition(display) : undefined
    if (stored === undefined) {
      this.anchor = this.defaultAnchor(layout, display, this.lastTrayBounds)
      this.anchorChosen = false
    } else {
      this.anchor = fromStored(stored, display.workArea)
      this.anchorChosen = true
    }
    this.moveTo(clampInto(boundsFor(this.anchor, layout), display.workArea), false)
  }

  /** The display of the pointer, which is where a person is working when a hotkey fires. */
  private cursorDisplay(): Display {
    const { screen } = this.deps
    try {
      return screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    } catch {
      // The pointer cannot be read on Wayland.
      return screen.getPrimaryDisplay()
    }
  }

  private displayOfAnchor(anchor: Point): Display {
    return this.deps.screen.getDisplayNearestPoint(anchor)
  }

  private storedPosition(display: Display): { x: number; y: number } | undefined {
    return this.deps.settings().get().window.positions[String(display.id)]
  }

  /**
   * The place of a window that nobody has put anywhere: the pill's top centre, else under or above
   * the tray icon when it is on this display, else the corner where the tray usually is.
   */
  private defaultAnchor(
    layout: PopupLayout,
    display: Display,
    trayBounds: Rectangle | undefined,
  ): Point {
    const area = display.workArea
    if (layout.form === 'pill') return pillAnchor(area)
    const tray = trayBounds ?? this.lastTrayBounds
    if (
      tray !== undefined &&
      this.deps.screen.getDisplayMatching(tray).id === display.id &&
      hasArea(tray)
    ) {
      return trayAnchor(tray, area, layout)
    }
    return cornerAnchor(this.deps.host.platform, area, layout)
  }

  /**
   * Puts the window at `target`, in a morph when it is visible and the person has not asked for less
   * motion. `target` is the rectangle of the window's content, which is what a person sees: a frameless
   * Windows window with a thick frame reports a `getBounds()` a pixel or two larger than that.
   */
  private moveTo(target: Rectangle, animate: boolean): void {
    const win = this.alive()
    if (win === undefined) return
    this.tween?.cancel()
    this.tween = undefined
    if (!animate || !win.isVisible() || this.deps.prefersReducedMotion()) {
      this.applyBounds(win, target)
      return
    }
    const from = win.getContentBounds()
    if (nearlyEqual(from, target, 0)) return
    this.tween = tweenBounds({
      from,
      to: target,
      durationMs: RESIZE_DURATION_MS,
      clock: this.deps.clock,
      apply: (bounds) => {
        if (win.isDestroyed()) return
        win.setBounds(bounds)
        this.lastApplied = bounds
      },
      onFinish: () => {
        this.tween = undefined
        if (!win.isDestroyed()) this.applyBounds(win, target)
      },
    })
  }

  private applyBounds(win: BrowserWindow, target: Rectangle): void {
    win.setBounds(target)
    let actual = win.getContentBounds()
    if (Math.abs(actual.width - target.width) > 1 || Math.abs(actual.height - target.height) > 1) {
      // The window came out at another size (a frame the system added): ask for the content size.
      this.deps.log.debug(
        'The pop-up was not given the size it was asked for, so it is corrected',
        {
          asked: `${target.width}x${target.height}`,
          got: `${actual.width}x${actual.height}`,
        },
      )
      win.setContentBounds(target)
      actual = win.getContentBounds()
    }
    this.lastApplied = actual
  }

  // -------------------------------------------------------------------------------------------
  // Level, capture, theme
  // -------------------------------------------------------------------------------------------

  /**
   * The pill with toasts under it is two rectangles, in the window's own coordinates: the pill,
   * centred at the top, and the toasts, the full width, under the gap. Everything else is a plain
   * rectangle. Only a change is sent (`setShape([])` makes the window rectangular again).
   */
  private applyShape(win: BrowserWindow): void {
    if (this.deps.host.platform === 'darwin') return
    const layout = this.layout()
    const base = layoutFor(this.currentState)
    let rects: Rectangle[] = []
    if (layout.form === 'pill' && layout.height > base.height) {
      const top = base.height + PILL_TOAST_GAP
      rects = [
        {
          x: Math.round((layout.width - base.width) / 2),
          y: 0,
          width: base.width,
          height: base.height,
        },
        { x: 0, y: top, width: layout.width, height: layout.height - top },
      ]
    }
    const key = rects.length === 0 ? undefined : JSON.stringify(rects)
    if (key === this.shape) return
    this.shape = key
    win.setShape(rects)
  }

  private applyLevel(win: BrowserWindow): void {
    if (!this.traits.alwaysOnTop) return
    const { level } = layoutFor(this.currentState)
    if (level === this.level) return
    win.setAlwaysOnTop(true, level)
    this.level = level
  }

  private applyProtection(win: BrowserWindow): void {
    if (!this.traits.contentProtection) return
    const wanted =
      layoutFor(this.currentState).capturing &&
      !this.deps.settings().get().capture.showPopupInRecording
    if (wanted === this.protectedFromCapture) return
    win.setContentProtection(wanted)
    this.protectedFromCapture = wanted
  }

  private onThemeChanged(win: BrowserWindow): void {
    if (this.window !== win || win.isDestroyed()) return
    if (this.deps.host.platform === 'darwin' && this.material === 'native') {
      win.setVibrancy(vibrancyFor(this.deps.isDark()))
    }
  }

  // -------------------------------------------------------------------------------------------
  // What the window reports
  // -------------------------------------------------------------------------------------------

  private onBlur(win: BrowserWindow): void {
    if (this.window !== win || this.quitting || !win.isVisible()) return
    if (!this.hidesOnBlurNow || !layoutFor(this.currentState).hideOnBlur) return
    // In development the focus goes to DevTools when it opens, and the window must stay to be inspected.
    if (!this.deps.packaged && win.webContents.isDevToolsOpened()) return
    this.lastBlurHideAt = this.deps.clock.now()
    this.hideWindow('blur')
  }

  private onMove(win: BrowserWindow): void {
    // The moves of an animation, and of `moveTo`, are the window's own.
    if (this.window !== win || this.tween !== undefined) return
    if (this.moveTimer !== undefined) this.deps.clock.clearTimeout(this.moveTimer)
    this.moveTimer = this.deps.clock.setTimeout(() => {
      this.moveTimer = undefined
      this.commitMove(win)
    }, MOVE_SETTLE_MS)
  }

  /** The window has stopped moving. If this class did not put it there, a person dragged it. */
  private commitMove(win: BrowserWindow): void {
    if (this.window !== win || win.isDestroyed() || !win.isVisible() || this.tween !== undefined) {
      return
    }
    const bounds = win.getContentBounds()
    if (this.lastApplied !== undefined && nearlyEqual(bounds, this.lastApplied, 2)) return
    this.lastApplied = bounds
    // Under Wayland the position that Electron reports is not the person's, so none is kept.
    if (!this.traits.positionable) return
    const anchor = anchorOf(bounds)
    this.anchor = anchor
    this.anchorChosen = true
    this.remember(this.deps.screen.getDisplayMatching(bounds), anchor)
  }

  private remember(display: Display, anchor: Point): void {
    const { deps } = this
    try {
      const settings = deps.settings()
      const connected = new Set(deps.screen.getAllDisplays().map((each) => String(each.id)))
      const positions = rememberPosition(
        settings.get().window.positions,
        String(display.id),
        toStored(anchor, display.workArea),
        connected,
        MAX_DISPLAY_POSITIONS,
      )
      settings.set({ window: { positions } })
    } catch (error) {
      // Not being able to remember a place must not take the window down.
      deps.log.warn('The pop-up position could not be saved', { err: error })
    }
  }

  /** A display went away or changed: a visible window is put back on screen, without a morph. */
  private onDisplaysChanged(): void {
    const win = this.alive()
    if (win === undefined || !win.isVisible() || this.anchor === undefined) return
    const layout = this.layout()
    const display = this.displayOfAnchor(this.anchor)
    if (!containsPoint(display.bounds, this.anchor)) {
      // The display it was on is gone. It goes where the person had it on the display that is
      // left, or to that display's default.
      const stored = this.traits.positionable ? this.storedPosition(display) : undefined
      if (stored === undefined) {
        this.anchor = this.defaultAnchor(layout, display, undefined)
        this.anchorChosen = false
      } else {
        this.anchor = fromStored(stored, display.workArea)
        this.anchorChosen = true
      }
    }
    this.moveTo(clampInto(boundsFor(this.anchor, layout), display.workArea), false)
  }

  // -------------------------------------------------------------------------------------------
  // Ending
  // -------------------------------------------------------------------------------------------

  /** The app is quitting: a `close` is no longer turned into a hide. */
  prepareToQuit(): void {
    this.quitting = true
  }

  private cancelTimers(): void {
    const { clock } = this.deps
    this.tween?.cancel()
    this.tween = undefined
    for (const timer of [this.moveTimer, this.readyTimer, this.retryTimer]) {
      if (timer !== undefined) clock.clearTimeout(timer)
    }
    this.moveTimer = undefined
    this.readyTimer = undefined
    this.retryTimer = undefined
  }

  /** Stops listening and destroys the window. For the end of the app: it is not started again. */
  dispose(): void {
    this.quitting = true
    this.cancelTimers()
    this.releaseListeners()
    const win = this.alive()
    this.window = undefined
    this.ready = false
    this.pendingShow = undefined
    win?.destroy()
  }
}

export function createPopupManager(deps: PopupDeps): PopupManager {
  return new PopupManager(deps)
}

// ---------------------------------------------------------------------------------------------
// The one window of the app
// ---------------------------------------------------------------------------------------------

let active: PopupManager | undefined

/**
 * Registers the window the rest of main finds with `getPopup`. The popup module does this at start-up
 * and with `undefined` on quit. A test that needs a window registers one made over fakes.
 */
export function setPopup(manager: PopupManager | undefined): void {
  active = manager
}

/** The window, or `undefined` before the popup module has started it and after it is disposed. */
export function findPopup(): PopupManager | undefined {
  return active
}

/**
 * The window. It exists from the `start` phase of src/main/modules/popup.ts. It throws before that, so
 * look it up when you need it, in a handler or a hook, and not when your file loads.
 */
export function getPopup(): PopupManager {
  if (active === undefined) {
    throw new Error(
      'The pop-up window is not available: it starts in the start phase of src/main/modules/popup.ts',
    )
  }
  return active
}
