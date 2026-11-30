import type { Input, Menu, MenuItemConstructorOptions } from 'electron'
import type { WindowMaterial } from '../../shared/windowMaterial'
import type { WindowOptions } from './factory'
import { IDLE_HEIGHT, PANEL_WIDTH } from './sizes'

// What differs between operating systems for the pop-up (UI-05): which blur the window gets, the
// window options that go with it, which window calls the system supports, the application menu, and
// whether DevTools may open. Pure functions over a `PlatformHost` (plain facts about this machine),
// so each row of the matrix is tested with made-up facts and nothing here needs Electron at run
// time. The module that starts the window (src/main/modules/popup.ts) reads the real facts.
//
// What each choice rests on. The Electron 45.5.0 documentation and typings were read for it, and the
// Windows rows were also run on a Windows 11 machine. macOS and Linux could not be run on the
// machine that wrote this, so their rows rest on the documentation: the manual matrix of UI-05
// (mac vibrancy, Win11 acrylic, Win10 fallback, Linux X11) is what confirms them.
//
//   macOS     `vibrancy` blurs behind the window: 'hud' in the dark theme and 'popover' in the light
//             one (DESIGN_SPEC 2.9), `visualEffectState: 'active'` so that it does not grey out when
//             the window is not focused. The window is `transparent`, and `type: 'panel'` makes it
//             float over fullscreen apps on every space, which the pill has to do.
//   Windows   `backgroundMaterial: 'acrylic'` needs Windows 11 22H2 (build 22621) or later, a window
//             that is not `transparent`, and a page and a window background that are transparent:
//             the `backgroundColor` of alpha 0 is how the window itself is made see-through. An older
//             build gets a `transparent` window and the solid colour.
//   Linux     No native blur: a `transparent` window and the solid colour. Under Wayland an app
//             cannot place its windows or keep them on top (Electron documents both).

/** Plain facts about the machine and the build. */
export interface PlatformHost {
  /** `process.platform`. Anything but `darwin` and `win32` is treated as Linux. */
  readonly platform: string
  /** `process.getSystemVersion()`: `10.0.26200` on Windows 11. `undefined` outside Electron. */
  readonly systemVersion: string | undefined
  /** A Wayland session, by the rule of the capture probe (`isWaylandSession`). Only Linux sets it. */
  readonly wayland: boolean
  /** A build made with `--mode test`: no native blur, so that the pictures do not depend on it. */
  readonly testBuild: boolean
}

/** Windows 11 22H2, the first build where `backgroundMaterial` works (Electron's documentation). */
export const ACRYLIC_MIN_WINDOWS_BUILD = 22_621

/** The build number of a Windows version string: `10.0.26200` is `26200`. */
export function windowsBuildOf(systemVersion: string | undefined): number | undefined {
  const match = /^\d+\.\d+\.(\d+)/.exec(systemVersion ?? '')
  const build = match?.[1]
  return build === undefined ? undefined : Number(build)
}

/**
 * The material that the page paints for this window (`WindowMaterial`, src/shared/windowMaterial.ts).
 * Main always has a window of ours around the page, so the answer is never `css`: that value is for a
 * page that is shown without one.
 *
 *   native  macOS vibrancy and Windows 11 22H2 acrylic
 *   solid   Linux, Windows 10, Windows 11 before 22H2, a Windows whose version could not be read,
 *           and every test build
 */
export function windowMaterialFor(host: PlatformHost): Exclude<WindowMaterial, 'css'> {
  if (host.testBuild) return 'solid'
  if (host.platform === 'darwin') return 'native'
  if (host.platform === 'win32') {
    const build = windowsBuildOf(host.systemVersion)
    return build !== undefined && build >= ACRYLIC_MIN_WINDOWS_BUILD ? 'native' : 'solid'
  }
  return 'solid'
}

/** The macOS vibrancy for a theme (DESIGN_SPEC 2.9). */
export function vibrancyFor(dark: boolean): 'hud' | 'popover' {
  return dark ? 'hud' : 'popover'
}

/** The window background that lets a Windows acrylic window show through. */
export const TRANSPARENT_BACKGROUND = '#00000000'

export const POPUP_TITLE = 'KEYREC'

/**
 * The options of the pop-up window, on top of what the factory gives every window (hidden, off the
 * taskbar, not fullscreenable). `width` and `height` are only a starting point: the window is put at
 * its real size and place right after it is made, because a frameless window does not always come out
 * at the size it was asked for (a Windows window with a thick frame was 6 DIPs wider and 5 taller on
 * a 125% display).
 *
 * Not set here, because they are calls on the window and not options: where it stacks and on which
 * workspaces it shows (./popup.ts).
 */
export function popupWindowOptions(
  host: PlatformHost,
  appearance: { readonly dark: boolean },
): WindowOptions {
  const material = windowMaterialFor(host)
  const common = {
    title: POPUP_TITLE,
    width: PANEL_WIDTH,
    height: IDLE_HEIGHT,
    frame: false,
    resizable: false,
    // There is no title bar to minimise or maximise from, but Win+Down and Win+Up reach a frameless
    // window all the same.
    minimizable: false,
    maximizable: false,
    hasShadow: true,
    roundedCorners: true,
    // The first click on a window that is not focused goes to the control under it. The pill is shown
    // without taking focus, and its Stop button must work at the first click. (Always so on
    // Windows and Linux. macOS is the only platform where this is an option.)
    acceptFirstMouse: true,
  } satisfies WindowOptions

  if (host.platform === 'darwin') {
    return {
      ...common,
      type: 'panel',
      transparent: true,
      ...(material === 'native'
        ? { vibrancy: vibrancyFor(appearance.dark), visualEffectState: 'active' as const }
        : {}),
    }
  }
  if (host.platform === 'win32' && material === 'native') {
    return {
      ...common,
      transparent: false,
      backgroundMaterial: 'acrylic',
      backgroundColor: TRANSPARENT_BACKGROUND,
    }
  }
  return { ...common, transparent: true }
}

/** What the window calls of this platform do, so that the manager does not call one that cannot work. */
export interface PlatformTraits {
  /** The app can put the window where it wants, and read where the person put it. Not on Wayland. */
  readonly positionable: boolean
  /** `setAlwaysOnTop` works. Not on Wayland. */
  readonly alwaysOnTop: boolean
  /** `setContentProtection` exists: macOS and Windows. Elsewhere the pop-up has to hide instead. */
  readonly contentProtection: boolean
  /** macOS: the window floats over fullscreen apps, on every space. */
  readonly overFullScreen: boolean
}

export function platformTraits(host: PlatformHost): PlatformTraits {
  const linux = host.platform !== 'darwin' && host.platform !== 'win32'
  const wayland = linux && host.wayland
  return {
    positionable: !wayland,
    alwaysOnTop: !wayland,
    contentProtection: !linux,
    overFullScreen: host.platform === 'darwin',
  }
}

// ---------------------------------------------------------------------------------------------
// Application menu
// ---------------------------------------------------------------------------------------------

/** What `Menu` is asked to do. Electron's `Menu` class fits. */
export interface MenuLike {
  setApplicationMenu(menu: Menu | null): void
  buildFromTemplate(template: MenuItemConstructorOptions[]): Menu
}

/**
 * The application menu: none. Electron's default menu keeps Ctrl+R (reload), Ctrl+Shift+I (DevTools)
 * and the zoom shortcuts alive in every window on Windows and Linux, where `null` also removes the
 * menu bar from the window. A pop-up that is a tray app's face has no use for any of them.
 *
 * macOS is the exception: the Edit menu is what gives a text field its Cmd+C, Cmd+V, Cmd+X, Cmd+A and
 * Cmd+Z there (without a menu that holds them they do nothing, which would break the transcript
 * search and the hotkey fields), and the app menu is what makes Cmd+Q quit. That menu has no reload,
 * no DevTools and no zoom, which is what the rule is for, and a panel that does not take focus from
 * the app being recorded never shows it.
 */
export function applicationMenuTemplate(platform: string): MenuItemConstructorOptions[] | null {
  return platform === 'darwin' ? [{ role: 'appMenu' }, { role: 'editMenu' }] : null
}

export function installApplicationMenu(menu: MenuLike, platform: string): void {
  const template = applicationMenuTemplate(platform)
  menu.setApplicationMenu(template === null ? null : menu.buildFromTemplate(template))
}

// ---------------------------------------------------------------------------------------------
// DevTools
// ---------------------------------------------------------------------------------------------

/**
 * Whether DevTools may open: only in an app that is not packaged. (`webPreferences.devTools` is the
 * option that decides it, and it belongs to the window factory, which has no way to take it from the
 * caller. See the change request in the report of UI-05: until the factory sets it, the window
 * manager closes DevTools in a packaged app, and the missing menu leaves no shortcut to open them.)
 */
export function devToolsAllowed(packaged: boolean): boolean {
  return !packaged
}

/**
 * F12 and Ctrl+Shift+I (Cmd+Shift+I on macOS) open DevTools in development, where the application
 * menu that used to carry them is gone. `type` is `keyDown` for the press that counts.
 */
export function isDevToolsShortcut(
  input: Pick<Input, 'type' | 'key' | 'control' | 'shift' | 'meta' | 'alt'>,
): boolean {
  if (input.type !== 'keyDown') return false
  if (input.key === 'F12') return true
  return (
    input.shift && (input.control || input.meta) && !input.alt && input.key.toLowerCase() === 'i'
  )
}

// ---------------------------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------------------------

/** The argument that starts KEYREC without showing the pop-up: the one for a login item to pass. */
export const HIDDEN_START_FLAG = '--hidden'

/**
 * Whether this start should leave the pop-up hidden: the person did not just launch the app, the
 * system did, at login (macOS says so itself, `wasOpenedAtLogin`), or the command line asks for it.
 * A login item on Windows has to pass `--hidden`, which is for whoever applies `launchAtLogin`.
 */
export function startsHidden(argv: readonly string[], wasOpenedAtLogin: boolean): boolean {
  return wasOpenedAtLogin || argv.includes(HIDDEN_START_FLAG)
}
