import { screen, type BrowserWindow, type Display } from 'electron'
import type { Locale } from '../../shared/i18n/locales'
import type { OverlayCommand } from '../../shared/ipc/overlay'
import { emitTo } from '../ipc/router'
import { createLogger, type Logger } from '../log'
import { rendererUrl } from '../security/protocol'
import { createWindow, type WindowOptions } from '../windows/factory'
import { getCaptureCapabilities } from './capabilities'
import type { OverlayKind, OverlaySpec, OverlayWindow, RegionDisplay, RegionHost } from './region'

// The Electron half of the region overlays (CAP-08): it makes the windows, reads the displays and the
// pointer, and nothing else. What the windows are asked to do, and what their answers mean, is
// ./region.ts; the page they load is src/overlay, through src/renderer/overlay.html.
//
// The windows come from the hardened factory (ARCH-07) as the `overlay` kind: the same locked
// preferences as every window, with Chromium's throttling kept (the page is on screen while it is used).
// The factory leaves a window hidden, off the taskbar and not fullscreenable, and what is left is what
// this file decides, because it differs per operating system:
//
//   all     frameless, transparent, no shadow, square corners, not movable, not resizable, and no
//           thick frame on Windows (which would make the window a few DIP bigger than its display, and
//           take the shadow and the animation of a window that is meant to be a layer). It sits at the
//           `screen-saver` level, above full-screen apps on macOS and above the taskbar on Windows.
//   macOS   a `panel`, so that it can float over a full-screen app and take the keyboard without
//           activating the app, on every space; and `enableLargerThanScreen`, because without it the
//           system keeps a window below the menu bar and the selection would be 24 DIP too low.
//   Windows `thickFrame: false`. The window is kept out of screen captures (`setContentProtection`,
//           WDA_EXCLUDEFROMCAPTURE).
//   Linux   X11 is a window like any other, and needs a compositor to be see-through (every desktop
//           has one by default). Wayland cannot place a window or keep it on top, so the selection is
//           an ordinary full-screen window with a still frame in it (`still`), and there is no frame.
//
// Two kinds of window do not take the focus or the mouse: the recording frame is `focusable: false` and
// click-through (`setIgnoreMouseEvents`, which is the whole point of it). A selection window takes both,
// and Enter and Escape are handled by its page.
//
// Electron is read when a function runs, never when this file loads, so that a file that imports it
// loads under a test's mock of `electron` that lacks some exports.

/** The page of the overlay windows, next to the pop-up's `index.html`. */
export const OVERLAY_PAGE = 'overlay.html'

/** The title of the window before its page has set its own (which is in the language of the app). */
export const OVERLAY_TITLE = 'KEYREC region'

/** What the windows are painted with where the page paints nothing. */
export const TRANSPARENT = '#00000000'
export const OPAQUE_BLACK = '#000000'

/** A window whose page has loaded but that has not said `ready-to-show` is shown after this. */
export const READY_FALLBACK_MS = 1_500

/** `did-fail-load` reports ERR_ABORTED (-3) for a navigation that was replaced: not a failure. */
const ERR_ABORTED = -3

/** The metrics of a display that move a pixel. The work area is left out: a menu bar and a taskbar change it. */
export const MOVING_METRICS: ReadonlySet<string> = new Set(['bounds', 'scaleFactor', 'rotation'])

// ---------------------------------------------------------------------------------------------
// The window
// ---------------------------------------------------------------------------------------------

/**
 * The options of an overlay window, on top of what the factory gives every window. `platform` is
 * `process.platform`: the options are for the window system that is really there, and not for the one
 * that a test pretends to be on.
 */
export function overlayWindowOptions(spec: OverlaySpec, platform: string): WindowOptions {
  const { kind, bounds } = spec
  const still = kind === 'still'
  return {
    title: OVERLAY_TITLE,
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    // The still frame is an ordinary full-screen window, and that is all that a Wayland client can be.
    // The factory says `fullscreenable: false` for every window, which would keep it from being one.
    fullscreenable: still,
    fullscreen: still,
    hasShadow: false,
    // Windows 11 rounds the corners of a frameless window, which would leave four notches in the dim layer.
    roundedCorners: false,
    skipTaskbar: true,
    // The first click on a window that is not focused is a click on the screen, not one that is lost.
    acceptFirstMouse: true,
    focusable: kind !== 'frame',
    transparent: !still,
    backgroundColor: still ? OPAQUE_BLACK : TRANSPARENT,
    ...(platform === 'darwin'
      ? { type: 'panel' as const, ...(still ? {} : { enableLargerThanScreen: true }) }
      : {}),
    ...(platform === 'win32' ? { thickFrame: false } : {}),
  }
}

/** What `configureOverlay` calls: the part of an Electron window it uses. */
export type ConfigurableWindow = Pick<
  BrowserWindow,
  'setAlwaysOnTop' | 'setVisibleOnAllWorkspaces' | 'setContentProtection' | 'setIgnoreMouseEvents'
>

/** The facts of this machine that the configuration depends on. */
export interface OverlayEnvironment {
  /** `process.platform`. */
  readonly platform: string
  /** A Wayland session: no window can be kept on top there. */
  readonly wayland: boolean
}

/**
 * The calls that are not options: the stacking level, the workspaces on macOS, the exclusion from
 * captures, and click-through for the frame. Each is made only where the system has it: Wayland has no
 * always-on-top, and only macOS and Windows can keep a window out of a capture.
 */
export function configureOverlay(
  win: ConfigurableWindow,
  kind: OverlayKind,
  environment: OverlayEnvironment,
): void {
  if (kind !== 'still' && !environment.wayland) win.setAlwaysOnTop(true, 'screen-saver')
  if (environment.platform === 'darwin') {
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  }
  if (environment.platform === 'darwin' || environment.platform === 'win32') {
    win.setContentProtection(true)
  }
  // Every mouse event goes to the window below: the line is a drawing and not something to click.
  if (kind === 'frame') win.setIgnoreMouseEvents(true)
}

// ---------------------------------------------------------------------------------------------
// The host
// ---------------------------------------------------------------------------------------------

function toDisplay(display: Display): RegionDisplay {
  const { x, y, width, height } = display.bounds
  return { id: display.id, bounds: { x, y, width, height }, scaleFactor: display.scaleFactor }
}

export interface ElectronRegionHostOptions {
  /** The language of the app, read when a window opens. */
  readonly locale: () => Locale
  /** Default: `createLogger('capture.region')`. */
  readonly log?: Logger
  /** Default: `process.platform`. */
  readonly platform?: string
}

export function createElectronRegionHost(options: ElectronRegionHostOptions): RegionHost {
  const log = options.log ?? createLogger('capture.region')
  const platform = options.platform ?? process.platform

  const openOverlay = (spec: OverlaySpec): OverlayWindow => {
    const win = createWindow('overlay', overlayWindowOptions(spec, platform))
    configureOverlay(win, spec.kind, {
      platform,
      wayland: getCaptureCapabilities().displayServer === 'wayland',
    })
    const contents = win.webContents
    // Read now: `id` is gone with the window.
    const id = contents.id

    const loaded = new Promise<void>((resolve, reject) => {
      contents.once('did-finish-load', () => {
        resolve()
      })
      contents.on(
        'did-fail-load',
        (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
          if (!isMainFrame || errorCode === ERR_ABORTED) return
          reject(new Error(`The overlay page failed to load: ${errorDescription} (${errorCode})`))
        },
      )
      win.loadURL(rendererUrl(OVERLAY_PAGE)).catch((error: unknown) => {
        reject(error instanceof Error ? error : new Error(String(error)))
      })
    })
    // Whoever opened the window may not look at `loaded` until later.
    loaded.catch((error: unknown) => {
      log.error('The overlay page could not be loaded', { err: error })
    })

    // The first paint. A window shown before it flashes an empty frame, and a hidden window that never
    // reports it (it was seen once on a machine under load, docs/plan/CHANGE-REQUESTS.md "From ARCH-07")
    // is shown once its page has loaded and a moment has passed.
    let painted = false
    let revealed = false
    let reveal: (() => void) | undefined
    const markPainted = (): void => {
      painted = true
      reveal?.()
    }
    win.once('ready-to-show', markPainted)
    contents.once('did-finish-load', () => {
      setTimeout(markPainted, READY_FALLBACK_MS)
    })

    return {
      id,
      loaded,
      contentBounds: () => win.getContentBounds(),
      setBounds: (bounds) => {
        win.setBounds(bounds)
      },
      show({ focus }) {
        const run = (): void => {
          if (revealed || win.isDestroyed()) return
          revealed = true
          if (spec.kind === 'frame' || !focus) {
            win.showInactive()
          } else {
            win.show()
            win.focus()
            contents.focus()
          }
          // A window made full-screen by its options may need it said again once it is on screen.
          if (spec.kind === 'still' && !win.isFullScreen()) win.setFullScreen(true)
        }
        if (painted) run()
        else reveal = run
      },
      send(command: OverlayCommand): boolean {
        // `emitTo` checks the command against its schema and the page against the app's origin, and
        // says how many windows it reached.
        return emitTo(contents, 'overlay.command', command) > 0
      },
      onGone(listener: (reason: string) => void): void {
        let told = false
        const tell = (reason: string): void => {
          if (told) return
          told = true
          listener(reason)
        }
        contents.on('render-process-gone', (_event, details) => {
          tell(details.reason)
        })
        win.once('closed', () => {
          tell('closed')
        })
      },
      close(): void {
        if (!win.isDestroyed()) win.destroy()
      },
    }
  }

  return {
    displays: () => screen.getAllDisplays().map(toDisplay),
    cursorDisplayId() {
      try {
        return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id
      } catch {
        // The pointer cannot be read everywhere (not on Wayland).
        return undefined
      }
    },
    isWayland: () => getCaptureCapabilities().displayServer === 'wayland',
    canDrawFrame() {
      const { platform: system, displayServer } = getCaptureCapabilities()
      // Windows and macOS place their windows; on Linux only X11 does.
      return system !== 'linux' || displayServer === 'x11'
    },
    locale: options.locale,
    openOverlay,
    onDisplaysChanged(listener) {
      const added = (): void => {
        listener()
      }
      const removed = (): void => {
        listener()
      }
      const changed = (_event: unknown, _display: Display, metrics: string[]): void => {
        if (metrics.some((metric) => MOVING_METRICS.has(metric))) listener()
      }
      screen.on('display-added', added)
      screen.on('display-removed', removed)
      screen.on('display-metrics-changed', changed)
      return () => {
        screen.off('display-added', added)
        screen.off('display-removed', removed)
        screen.off('display-metrics-changed', changed)
      }
    },
  }
}
