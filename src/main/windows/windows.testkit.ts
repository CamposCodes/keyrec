import type { BrowserWindow, Display, Point, Rectangle } from 'electron'
import type { SettingsPatch } from '../../shared/settingsSchema'
import { createMemoryLogger, type MemoryLogger } from '../log'
import { createMemorySettingsService, type MemorySettings } from '../services/settings.testkit'
import type { Clock } from './animation'
import type { WindowOptions } from './factory'
import type { Position } from './geometry'
import type { PlatformHost } from './platform'
import { PopupManager, type PopupDeps, type PopupScreen } from './popup'

// Support code for the tests of the pop-up window (UI-05). Not part of the app: `*.testkit.ts` files
// are left out of the coverage measure and of every bundle, because only tests import them.
//
//   const h = createHarness({ host: WINDOWS_11 })
//   h.manager.start()
//   h.window.emit('ready-to-show')
//   h.manager.show()
//   h.clock.advance(400)
//
// Everything the window manager touches is a fake that a test can read and steer: a clock that moves
// when the test says so (`ManualClock`), a window that records its calls and can be told what size
// to come out at (`FakeWindow`), a desktop of displays (`FakeScreen`) and the real settings service
// over a memory store.

// ---------------------------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------------------------

export class ManualClock implements Clock {
  private time = 0
  private nextId = 1
  private readonly timers = new Map<number, { at: number; callback: () => void }>()

  now(): number {
    return this.time
  }

  setTimeout(callback: () => void, delayMs: number): number {
    const id = this.nextId
    this.nextId += 1
    this.timers.set(id, { at: this.time + delayMs, callback })
    return id
  }

  clearTimeout(handle: unknown): void {
    if (typeof handle === 'number') this.timers.delete(handle)
  }

  /** Timers that have not run and have not been cleared. */
  get pending(): number {
    return this.timers.size
  }

  /** Moves time forward by `ms`, running the timers that come due, in order, at their own time. */
  advance(ms: number): void {
    const end = this.time + ms
    for (;;) {
      const due = [...this.timers.entries()]
        .filter(([, timer]) => timer.at <= end)
        .sort(([idA, a], [idB, b]) => a.at - b.at || idA - idB)[0]
      if (due === undefined) break
      const [id, timer] = due
      this.timers.delete(id)
      this.time = Math.max(this.time, timer.at)
      timer.callback()
    }
    this.time = end
  }
}

// ---------------------------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------------------------

type Listener = (...args: unknown[]) => void

class Emitter {
  private readonly handlers = new Map<string, Listener[]>()

  on(event: string, listener: Listener): this {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), listener])
    return this
  }

  once(event: string, listener: Listener): this {
    const wrapper: Listener = (...args) => {
      this.handlers.set(
        event,
        (this.handlers.get(event) ?? []).filter((each) => each !== wrapper),
      )
      listener(...args)
    }
    return this.on(event, wrapper)
  }

  emit(event: string, ...args: unknown[]): void {
    for (const listener of this.handlers.get(event) ?? []) listener(...args)
  }

  listenerCount(event: string): number {
    return this.handlers.get(event)?.length ?? 0
  }
}

export class FakeWebContents extends Emitter {
  readonly calls: string[] = []
  devToolsOpen = false

  isDevToolsOpened(): boolean {
    return this.devToolsOpen
  }

  openDevTools(options?: object): void {
    this.calls.push(`openDevTools:${JSON.stringify(options ?? {})}`)
    this.devToolsOpen = true
    this.emit('devtools-opened')
  }

  closeDevTools(): void {
    this.calls.push('closeDevTools')
    this.devToolsOpen = false
  }
}

export function formatRectangle(rectangle: Rectangle): string {
  return `${rectangle.width}x${rectangle.height}@${rectangle.x},${rectangle.y}`
}

/** What the close event looks like to a listener: it can be cancelled. */
export interface CloseEvent {
  prevented: boolean
  preventDefault(): void
}

export class FakeWindow extends Emitter {
  readonly webContents = new FakeWebContents()
  /** Every call that changes something, as text: `show`, `setBounds:360x236@10,10`, ... */
  readonly calls: string[] = []
  readonly loads: string[] = []
  readonly options: WindowOptions
  destroyed = false
  visible = false
  /** The content rectangle: what a person sees. */
  bounds: Rectangle
  /**
   * What the system adds to a size it is asked for with `setBounds`, as a frame does. `setContentBounds`
   * is exact. Used to test the correction.
   */
  extraSize = { width: 0, height: 0 }
  /** The errors that the next calls of `loadURL` reject with, in order. An empty list resolves. */
  loadErrors: Error[] = []

  constructor(options: WindowOptions) {
    super()
    this.options = options
    this.bounds = { x: 0, y: 0, width: options.width ?? 800, height: options.height ?? 600 }
  }

  isDestroyed(): boolean {
    return this.destroyed
  }

  isVisible(): boolean {
    return this.visible && !this.destroyed
  }

  show(): void {
    this.calls.push('show')
    this.visible = true
  }

  showInactive(): void {
    this.calls.push('showInactive')
    this.visible = true
  }

  hide(): void {
    this.calls.push('hide')
    this.visible = false
  }

  destroy(): void {
    this.calls.push('destroy')
    this.destroyed = true
    this.visible = false
    this.emit('closed')
  }

  getContentBounds(): Rectangle {
    return { ...this.bounds }
  }

  setBounds(bounds: Rectangle): void {
    this.calls.push(`setBounds:${formatRectangle(bounds)}`)
    this.bounds = {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width + this.extraSize.width,
      height: bounds.height + this.extraSize.height,
    }
    this.emit('move')
  }

  setContentBounds(bounds: Rectangle): void {
    this.calls.push(`setContentBounds:${formatRectangle(bounds)}`)
    this.bounds = { ...bounds }
    this.emit('move')
  }

  setAlwaysOnTop(flag: boolean, level?: string): void {
    this.calls.push(`setAlwaysOnTop:${String(flag)}:${level ?? ''}`)
  }

  setVisibleOnAllWorkspaces(visible: boolean, options?: object): void {
    this.calls.push(`setVisibleOnAllWorkspaces:${String(visible)}:${JSON.stringify(options ?? {})}`)
  }

  setContentProtection(enable: boolean): void {
    this.calls.push(`setContentProtection:${String(enable)}`)
  }

  setShape(rects: Rectangle[]): void {
    this.calls.push(`setShape:${rects.map(formatRectangle).join(',')}`)
  }

  setVibrancy(type: string | null): void {
    this.calls.push(`setVibrancy:${String(type)}`)
  }

  loadURL(url: string): Promise<void> {
    this.loads.push(url)
    const error = this.loadErrors.shift()
    return error === undefined ? Promise.resolve() : Promise.reject(error)
  }

  /** What a person does: drags the window, which makes the system move it and say so. */
  drag(to: Point): void {
    this.bounds = { ...this.bounds, x: to.x, y: to.y }
    this.emit('move')
  }

  /** The close event that Electron emits for `window.close()`. Returns whether a listener cancelled it. */
  requestClose(): boolean {
    const event: CloseEvent = {
      prevented: false,
      preventDefault() {
        event.prevented = true
      },
    }
    this.emit('close', event)
    return event.prevented
  }

  /** The calls that start with `prefix`. */
  callsLike(prefix: string): string[] {
    return this.calls.filter((call) => call.startsWith(prefix))
  }

  asWindow(): BrowserWindow {
    return this as unknown as BrowserWindow
  }
}

// ---------------------------------------------------------------------------------------------
// The desktop
// ---------------------------------------------------------------------------------------------

export function display(
  id: number,
  bounds: Rectangle,
  workArea: Rectangle = bounds,
  scaleFactor = 1,
): Display {
  return { id, bounds, workArea, scaleFactor } as unknown as Display
}

/** A 1920×1080 primary display with a 40px taskbar at the bottom. */
export const PRIMARY = display(
  1,
  { x: 0, y: 0, width: 1920, height: 1080 },
  { x: 0, y: 0, width: 1920, height: 1040 },
)
/** A display to the right of the primary one. */
export const RIGHT = display(
  2,
  { x: 1920, y: 0, width: 1280, height: 1024 },
  { x: 1920, y: 0, width: 1280, height: 1024 },
)
/** A display to the left of the primary one: its coordinates are negative. */
export const LEFT = display(
  3,
  { x: -1280, y: 100, width: 1280, height: 1024 },
  { x: -1280, y: 100, width: 1280, height: 1024 },
)

function intersectionArea(a: Rectangle, b: Rectangle): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return width > 0 && height > 0 ? width * height : 0
}

function distanceToRectangle(point: Point, rectangle: Rectangle): number {
  const dx = Math.max(rectangle.x - point.x, 0, point.x - (rectangle.x + rectangle.width))
  const dy = Math.max(rectangle.y - point.y, 0, point.y - (rectangle.y + rectangle.height))
  return Math.hypot(dx, dy)
}

export class FakeScreen implements PopupScreen {
  displays: Display[]
  cursor: Point = { x: 100, y: 100 }
  /** The pointer cannot be read, as on Wayland. */
  cursorUnavailable = false
  private readonly listeners = new Set<() => void>()

  constructor(displays: Display[]) {
    this.displays = displays
  }

  getPrimaryDisplay(): Display {
    const [primary] = this.displays
    if (primary === undefined) throw new Error('the fake screen has no display')
    return primary
  }

  getAllDisplays(): Display[] {
    return [...this.displays]
  }

  getDisplayMatching(rectangle: Rectangle): Display {
    let best: Display | undefined
    let bestArea = 0
    for (const candidate of this.displays) {
      const area = intersectionArea(candidate.bounds, rectangle)
      if (area > bestArea) {
        best = candidate
        bestArea = area
      }
    }
    return (
      best ??
      this.getDisplayNearestPoint({
        x: rectangle.x + rectangle.width / 2,
        y: rectangle.y + rectangle.height / 2,
      })
    )
  }

  getDisplayNearestPoint(point: Point): Display {
    let best = this.getPrimaryDisplay()
    let bestDistance = Number.POSITIVE_INFINITY
    for (const candidate of this.displays) {
      const distance = distanceToRectangle(point, candidate.bounds)
      if (distance < bestDistance) {
        best = candidate
        bestDistance = distance
      }
    }
    return best
  }

  getCursorScreenPoint(): Point {
    if (this.cursorUnavailable) throw new Error('the cursor position is not available')
    return this.cursor
  }

  onDisplaysChanged(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  get subscribers(): number {
    return this.listeners.size
  }

  /** The desktop changed: a display went away, was added or changed its size. */
  change(displays: Display[]): void {
    this.displays = displays
    for (const listener of [...this.listeners]) listener()
  }
}

// ---------------------------------------------------------------------------------------------
// Hosts
// ---------------------------------------------------------------------------------------------

export const WINDOWS_11: PlatformHost = {
  platform: 'win32',
  systemVersion: '10.0.26200',
  wayland: false,
  testBuild: false,
}
export const WINDOWS_10: PlatformHost = { ...WINDOWS_11, systemVersion: '10.0.19045' }
export const MACOS: PlatformHost = {
  platform: 'darwin',
  systemVersion: '15.1.0',
  wayland: false,
  testBuild: false,
}
export const LINUX_X11: PlatformHost = {
  platform: 'linux',
  systemVersion: '6.8.0',
  wayland: false,
  testBuild: false,
}
export const LINUX_WAYLAND: PlatformHost = { ...LINUX_X11, wayland: true }

// ---------------------------------------------------------------------------------------------
// The whole thing
// ---------------------------------------------------------------------------------------------

export interface HarnessOptions {
  readonly host?: PlatformHost
  readonly packaged?: boolean
  readonly displays?: Display[]
  /**
   * Settings that differ from the defaults. The harness's pill is compact (280×48, the pill most of
   * the window rules are written for) unless `settings.pill` says otherwise or `newInstallation` is
   * set.
   */
  readonly settings?: SettingsPatch
  /**
   * Starts from the settings of a new installation, with no file at all: the pill then opens with
   * its controls kept open (392×48, `pill.controls` defaults to `expanded` since point 18).
   */
  readonly newInstallation?: boolean
  readonly dark?: boolean
  readonly reducedMotion?: boolean
  /** The errors that `loadURL` of the first window the manager makes rejects with, in order. */
  readonly loadErrors?: readonly Error[]
  /** Whether a panel hides on blur. The app's own default is true, so is this one. */
  readonly hideOnBlur?: boolean
}

export interface Harness {
  readonly manager: PopupManager
  readonly deps: PopupDeps
  readonly clock: ManualClock
  readonly screen: FakeScreen
  readonly settings: MemorySettings
  readonly log: MemoryLogger
  /** Every window the manager made, oldest first, and the options it made each with. */
  readonly windows: FakeWindow[]
  readonly created: WindowOptions[]
  /** The newest window. Throws before there is one. */
  readonly window: FakeWindow
  /** Theme and motion, which a test can change. */
  readonly appearance: { dark: boolean; reducedMotion: boolean }
  /** Fires the theme listeners, as `nativeTheme` does on a change. */
  changeTheme(dark: boolean): void
  /** `start()`, then the page is ready: the window is made and can be shown. */
  startReady(): FakeWindow
  /** The settings now: what the window remembered, for instance. */
  positions(): Record<string, Position>
}

export function createHarness(options: HarnessOptions = {}): Harness {
  const clock = new ManualClock()
  const screen = new FakeScreen(options.displays ?? [PRIMARY])
  const settings = createMemorySettingsService(
    options.newInstallation === true
      ? {}
      : { settings: { pill: { controls: 'compact' }, ...options.settings } },
  )
  const log = createMemoryLogger('popup')
  const windows: FakeWindow[] = []
  const created: WindowOptions[] = []
  const appearance = { dark: options.dark ?? false, reducedMotion: options.reducedMotion ?? false }
  const themeListeners = new Set<() => void>()

  const deps: PopupDeps = {
    host: options.host ?? WINDOWS_11,
    packaged: options.packaged ?? false,
    log: log.logger,
    clock,
    screen,
    settings: () => settings.service,
    isDark: () => appearance.dark,
    onThemeChanged: (listener) => {
      themeListeners.add(listener)
      return () => {
        themeListeners.delete(listener)
      }
    },
    prefersReducedMotion: () => appearance.reducedMotion,
    createWindow: (windowOptions) => {
      created.push(windowOptions)
      const window = new FakeWindow(windowOptions)
      if (windows.length === 0) window.loadErrors = [...(options.loadErrors ?? [])]
      windows.push(window)
      return window.asWindow()
    },
    pageUrl: () => 'app://keyrec/index.html',
    ...(options.hideOnBlur === undefined ? {} : { hideOnBlur: options.hideOnBlur }),
  }
  const manager = new PopupManager(deps)

  const harness: Harness = {
    manager,
    deps,
    clock,
    screen,
    settings,
    log,
    windows,
    created,
    get window(): FakeWindow {
      const newest = windows.at(-1)
      if (newest === undefined) throw new Error('the manager has not made a window yet')
      return newest
    },
    appearance,
    changeTheme(dark) {
      appearance.dark = dark
      for (const listener of [...themeListeners]) listener()
    },
    startReady() {
      manager.start()
      harness.window.emit('ready-to-show')
      return harness.window
    },
    positions() {
      return { ...settings.service.get().window.positions }
    },
  }
  return harness
}
