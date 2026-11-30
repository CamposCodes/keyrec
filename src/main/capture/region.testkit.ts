import type { Rect } from '../../shared/capture/region'
import type { Locale } from '../../shared/i18n/locales'
import type { OverlayCommand } from '../../shared/ipc/overlay'
import type {
  OverlaySpec,
  OverlayWindow,
  RegionDisplay,
  RegionHost,
} from './region'

// Support code for the tests of the region selector (CAP-08): a desk of made-up displays, and windows
// that record what the selector asks of them and can be told to misbehave (a page that never loads, a
// window that is put somewhere else, a window that disappears). Not part of the app: `*.testkit.ts`
// files are left out of the coverage measure and of every bundle, because only tests import them.

/** A laptop at 125% (1920x1080 pixels): a Windows desk whose DIP size divides exactly. */
export const LAPTOP: RegionDisplay = {
  id: 1,
  bounds: { x: 0, y: 0, width: 1536, height: 864 },
  scaleFactor: 1.25,
}

/** A monitor at 100% to the right of the laptop. */
export const MONITOR: RegionDisplay = {
  id: 2,
  bounds: { x: 1536, y: 0, width: 2560, height: 1440 },
  scaleFactor: 1,
}

/** A Retina display (3024x1964 pixels, 1512x982 points) to the left, so that the desk has a negative origin. */
export const RETINA: RegionDisplay = {
  id: 3,
  bounds: { x: -1512, y: 0, width: 1512, height: 982 },
  scaleFactor: 2,
}

export class FakeOverlayWindow implements OverlayWindow {
  private static counter = 100

  static resetIds(): void {
    FakeOverlayWindow.counter = 100
  }

  readonly id: number
  readonly spec: OverlaySpec
  readonly loaded: Promise<void>
  /** Where the content of the window is. A window starts at the bounds that it was opened at. */
  bounds: Rect
  /** Decides where the window ends up when it is told to go somewhere: a system that does not obey. */
  drift: ((requested: Rect, attempt: number) => Rect) | undefined
  /** What `send` says: whether the page received the command. */
  delivers = true
  /** What `send` does: throws, for a window that is on its way out. */
  sendThrows = false
  /** Every call that changes something, as text. */
  readonly calls: string[] = []
  readonly sent: OverlayCommand[] = []
  readonly shows: { readonly focus: boolean }[] = []
  closed = false

  private rejectLoaded: (error: Error) => void = () => undefined
  private resolveLoaded: () => void = () => undefined
  private readonly goneListeners: ((reason: string) => void)[] = []
  private setBoundsCount = 0

  constructor(spec: OverlaySpec) {
    FakeOverlayWindow.counter += 1
    this.id = FakeOverlayWindow.counter
    this.spec = spec
    this.bounds = { ...spec.bounds }
    this.loaded = new Promise<void>((resolve, reject) => {
      this.resolveLoaded = resolve
      this.rejectLoaded = reject
    })
  }

  contentBounds(): Rect {
    return { ...this.bounds }
  }

  setBounds(bounds: Rect): void {
    this.setBoundsCount += 1
    this.calls.push(`setBounds:${bounds.width}x${bounds.height}@${bounds.x},${bounds.y}`)
    this.bounds = this.drift === undefined ? { ...bounds } : this.drift(bounds, this.setBoundsCount)
  }

  show(options: { readonly focus: boolean }): void {
    this.shows.push(options)
    this.calls.push(options.focus ? 'show:focus' : 'show')
  }

  send(command: OverlayCommand): boolean {
    if (this.sendThrows) throw new Error('the window is gone')
    this.sent.push(command)
    return this.delivers
  }

  onGone(listener: (reason: string) => void): void {
    this.goneListeners.push(listener)
  }

  close(): void {
    this.closed = true
    this.calls.push('close')
  }

  /** The page loaded. */
  finishLoading(): void {
    this.resolveLoaded()
  }

  /** The page failed to load. */
  failLoading(error = new Error('ERR_FILE_NOT_FOUND')): void {
    this.rejectLoaded(error)
  }

  /** The window goes away by itself: a crash, or something closed it. */
  vanish(reason = 'crashed'): void {
    for (const listener of this.goneListeners) listener(reason)
  }
}

export class FakeRegionHost implements RegionHost {
  displayList: RegionDisplay[]
  /** The display that the pointer is on. */
  cursor: number | undefined
  wayland = false
  frameAllowed = true
  language: Locale = 'en'
  /** What `openOverlay` does when it is told to: throws. */
  openThrowsAt: number | undefined
  readonly windows: FakeOverlayWindow[] = []
  /** How many listeners of `onDisplaysChanged` are set now. */
  listenerCount = 0

  private readonly listeners = new Set<() => void>()

  constructor(displays: readonly RegionDisplay[] = [LAPTOP, MONITOR, RETINA]) {
    this.displayList = [...displays]
    this.cursor = displays[0]?.id
  }

  displays(): readonly RegionDisplay[] {
    return this.displayList
  }

  cursorDisplayId(): number | undefined {
    return this.cursor
  }

  isWayland(): boolean {
    return this.wayland
  }

  canDrawFrame(): boolean {
    return this.frameAllowed
  }

  locale(): Locale {
    return this.language
  }

  openOverlay(spec: OverlaySpec): FakeOverlayWindow {
    if (this.openThrowsAt === this.windows.length) throw new Error('could not make a window')
    const window = new FakeOverlayWindow(spec)
    this.windows.push(window)
    return window
  }

  onDisplaysChanged(listener: () => void): () => void {
    this.listeners.add(listener)
    this.listenerCount = this.listeners.size
    return () => {
      this.listeners.delete(listener)
      this.listenerCount = this.listeners.size
    }
  }

  /** The displays changed: the system said so. */
  changeDisplays(): void {
    for (const listener of [...this.listeners]) listener()
  }

  /** The windows that were opened of a kind, in order. */
  ofKind(kind: OverlaySpec['kind']): FakeOverlayWindow[] {
    return this.windows.filter((window) => window.spec.kind === kind)
  }
}
