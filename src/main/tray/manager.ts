import type { MenuItemConstructorOptions, NativeImage, Rectangle } from 'electron'
import type { Translator } from '../../shared/i18n/translator'
import { buildTrayMenu, trayTooltip, type RecentItem, type TrayMenuActions } from './menu'
import {
  formatElapsed,
  iconAnimation,
  trayIconState,
  type RecordingState,
  type TrayIconState,
} from './state'

// The tray icon and its menu (UI-08). The icon follows the recording machine and the pop-up
// (./state.ts); the menu (./menu.ts) is rebuilt when the machine changes state, when the language
// changes (`i18n.onLocaleChange`), when the hotkeys change, and when the library may have a new
// recording. A left click toggles the pop-up, anchored under the icon; a right click shows the menu
// (Electron shows the context menu itself on Windows and Linux, and on macOS for a click with a menu
// set, so a right click needs no code). On macOS the elapsed time runs next to the icon while a
// recording runs.
//
// Everything that touches Electron or another module comes in through `TrayDeps`, so the unit tests
// drive the manager with fakes; src/main/modules/tray.ts wires the real ones.

export interface TrayLike {
  setImage(image: NativeImage): void
  setToolTip(toolTip: string): void
  setTitle(title: string): void
  setContextMenu(menu: unknown): void
  on(event: 'click', listener: (event: unknown, bounds: Rectangle) => void): unknown
  destroy(): void
}

export interface MachineView {
  readonly state: RecordingState
  /** When the recording started (ms since the epoch), 0 before. */
  readonly startedAt: number
  readonly pauses: readonly { readonly wallStart: number; readonly wallEnd: number | null }[]
}

export interface TrayDeps {
  readonly platform: NodeJS.Platform
  readonly i18n: Pick<Translator, 't' | 'onLocaleChange'>
  createTray(image: NativeImage): TrayLike
  /** The image of a frame of build/tray, with its 1x, 1.25x, 1.5x and 2x representations. */
  frameImage(frame: string): NativeImage
  buildMenu(template: MenuItemConstructorOptions[]): unknown
  machine: {
    get(): MachineView
    subscribe(listener: () => void): () => void
  }
  popup: {
    isVisible(): boolean
    toggle(trayBounds: Rectangle | undefined): void
    /** Calls `listener` when the pop-up shows or hides. */
    onVisibilityChange(listener: () => void): () => void
  }
  hotkeys: {
    get(): { readonly startStop: string; readonly pause: string }
    onChange(listener: () => void): () => void
  }
  library: {
    recent(): readonly RecentItem[]
    hasLastTranscript(): boolean
  }
  actions: Omit<TrayMenuActions, never>
  reducedMotion(): boolean
  now(): number
  setInterval(callback: () => void, ms: number): unknown
  clearInterval(handle: unknown): void
}

export class TrayManager {
  private tray: TrayLike | undefined
  private readonly stops: (() => void)[] = []
  private animation: unknown
  private clock: unknown
  private frameKey = ''
  private lastState: RecordingState | undefined

  constructor(private readonly deps: TrayDeps) {}

  start(): void {
    const { deps } = this
    const view = deps.machine.get()
    const icon = trayIconState(view.state, deps.popup.isVisible())
    const tray = deps.createTray(deps.frameImage(this.firstFrame(icon, view.state)))
    this.tray = tray
    tray.on('click', (_event, bounds) => {
      deps.popup.toggle(bounds)
    })
    this.stops.push(
      deps.machine.subscribe(() => {
        this.refresh()
      }),
      deps.popup.onVisibilityChange(() => {
        this.refreshIcon()
      }),
      deps.i18n.onLocaleChange(() => {
        this.rebuildMenu()
      }),
      deps.hotkeys.onChange(() => {
        this.rebuildMenu()
      }),
    )
    // Set right after construction: the tooltip, the menu, and `setImage` for the first state, which
    // is what the `tray` test seam sees first (CHANGE-REQUESTS "UI-08: call tray.setImage").
    this.refresh(true)
  }

  /** Rebuilds the menu, for instance after the library changed. */
  rebuildMenu(): void {
    const tray = this.tray
    if (!tray) return
    const { deps } = this
    const view = deps.machine.get()
    const template = buildTrayMenu(
      {
        state: view.state,
        hotkeys: deps.hotkeys.get(),
        recent: deps.library.recent(),
        hasLastTranscript: deps.library.hasLastTranscript(),
      },
      deps.i18n.t,
      deps.actions,
    )
    tray.setContextMenu(deps.buildMenu(template))
    tray.setToolTip(trayTooltip(view.state, deps.i18n.t))
  }

  dispose(): void {
    for (const stop of this.stops.splice(0)) stop()
    this.stopAnimation()
    this.stopClock()
    this.tray?.destroy()
    this.tray = undefined
  }

  private refresh(force = false): void {
    const state = this.deps.machine.get().state
    if (force || state !== this.lastState) {
      this.lastState = state
      this.rebuildMenu()
    }
    this.refreshIcon(force)
    this.refreshClock()
  }

  private firstFrame(icon: TrayIconState, state: RecordingState): string {
    const frames = iconAnimation(icon, {
      paused: state === 'paused',
      reducedMotion: this.deps.reducedMotion(),
    }).frames
    return frames[0] ?? 'tray-closed'
  }

  private refreshIcon(force = false): void {
    const tray = this.tray
    if (!tray) return
    const { deps } = this
    const view = deps.machine.get()
    const icon = trayIconState(view.state, deps.popup.isVisible())
    const animation = iconAnimation(icon, {
      paused: view.state === 'paused',
      reducedMotion: deps.reducedMotion(),
    })
    const key = `${animation.frames.join(',')}/${String(animation.frameMs)}`
    if (!force && key === this.frameKey) return
    this.frameKey = key
    this.stopAnimation()
    let index = 0
    tray.setImage(deps.frameImage(animation.frames[0] ?? 'tray-closed'))
    if (animation.frameMs > 0 && animation.frames.length > 1) {
      this.animation = deps.setInterval(() => {
        index = (index + 1) % animation.frames.length
        this.tray?.setImage(deps.frameImage(animation.frames[index] ?? 'tray-closed'))
      }, animation.frameMs)
    }
  }

  private stopAnimation(): void {
    if (this.animation !== undefined) this.deps.clearInterval(this.animation)
    this.animation = undefined
  }

  private refreshClock(): void {
    if (this.deps.platform !== 'darwin') return
    const state = this.deps.machine.get().state
    const running = state === 'recording' || state === 'paused'
    if (!running) {
      this.stopClock()
      this.tray?.setTitle('')
      return
    }
    this.tick()
    if (this.clock === undefined) {
      this.clock = this.deps.setInterval(() => {
        this.tick()
      }, 1_000)
    }
  }

  private tick(): void {
    const view = this.deps.machine.get()
    if (view.startedAt <= 0) return
    const now = this.deps.now()
    const paused = view.pauses.reduce(
      (sum, pause) => sum + ((pause.wallEnd ?? now) - pause.wallStart),
      0,
    )
    this.tray?.setTitle(formatElapsed(now - view.startedAt - paused))
  }

  private stopClock(): void {
    if (this.clock !== undefined) this.deps.clearInterval(this.clock)
    this.clock = undefined
  }
}
