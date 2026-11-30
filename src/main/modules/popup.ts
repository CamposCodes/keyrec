import { app, Menu, nativeTheme, screen, systemPreferences } from 'electron'
import { isWaylandSession } from '../capture/capabilities'
import { defineModule } from '../lifecycle'
import { createLogger } from '../log'
import { rendererUrl } from '../security/protocol'
import { getSettingsService } from '../services/settings'
import { systemClock } from '../windows/animation'
import { createWindow } from '../windows/factory'
import { installApplicationMenu, startsHidden, type PlatformHost } from '../windows/platform'
import {
  createPopupManager,
  findPopup,
  setPopup,
  type PopupDeps,
  type PopupScreen,
} from '../windows/popup'

// The pop-up window (UI-05): starts the one window of the app, and removes the application menu. What
// the window does, and how the rest of main drives it (`getPopup().setState(...)`, `.toggle(...)`),
// is in ../windows/popup.ts. The sizes per state are ../windows/sizes.ts, and what differs per
// operating system is ../windows/platform.ts.
//
// Phases.
//   ready   The application menu goes (`Menu.setApplicationMenu(null)`; on macOS a menu with only the
//           app and Edit items, see `applicationMenuTemplate`). The default menu keeps Ctrl+R,
//           Ctrl+Shift+I and the zoom shortcuts alive on Windows and Linux. No window exists yet.
//   start   The window is made, hidden, and its page starts to load. It is shown as soon as the page
//           is ready, unless the system started the app at login (`startsHidden`). `start` comes after
//           every module's `ready`, so the `app://` handler (ARCH-08), the IPC handlers (ARCH-06) and the
//           settings (STO-01) are all there before the page loads.
//   quit    `before-quit` lets the window close (until then a `close` only hides it), and `dispose`
//           destroys it. A `window-all-closed` listener keeps Electron from quitting on Windows and
//           Linux when the last window is gone, because KEYREC is a tray app: only the tray's Quit,
//           Cmd+Q and the end of the session end it.
//
// `order` is 0, below the default of 100, so that the window exists when the `start` hook of a module
// that drives it (the tray, the hotkeys, the recording machine) runs. The settings service, which the
// window reads, starts earlier still (`order` -500).
//
// This file replaces the placeholder window of ARCH-02 (scaffold-window.ts, now deleted). Its own
// `activate` handler would have opened a second window next to this one, so the one `activate`
// handler of the app is here: a click on the Dock icon shows the pop-up.

const log = createLogger('popup')

function readSystemVersion(): string | undefined {
  // `getSystemVersion` is something Electron adds to `process`: a plain Node process has none.
  const read = (process as { getSystemVersion?: () => string }).getSystemVersion
  return typeof read === 'function' ? read.call(process) : undefined
}

function currentHost(): PlatformHost {
  return {
    platform: process.platform,
    systemVersion: readSystemVersion(),
    wayland: process.platform === 'linux' && isWaylandSession(process.env),
    // Fixed when the bundle is built: `electron-vite build --mode test` makes it true. Nothing native
    // is asked of the window then (docs/plan/05-test-strategy.md section 9).
    testBuild: import.meta.env.MODE === 'test',
  }
}

function electronScreen(): PopupScreen {
  return {
    getPrimaryDisplay: () => screen.getPrimaryDisplay(),
    getAllDisplays: () => screen.getAllDisplays(),
    getDisplayMatching: (rectangle) => screen.getDisplayMatching(rectangle),
    getDisplayNearestPoint: (point) => screen.getDisplayNearestPoint(point),
    getCursorScreenPoint: () => screen.getCursorScreenPoint(),
    onDisplaysChanged(listener) {
      screen.on('display-added', listener)
      screen.on('display-removed', listener)
      screen.on('display-metrics-changed', listener)
      return () => {
        screen.off('display-added', listener)
        screen.off('display-removed', listener)
        screen.off('display-metrics-changed', listener)
      }
    },
  }
}

function currentDeps(): PopupDeps {
  return {
    host: currentHost(),
    packaged: app.isPackaged,
    log,
    clock: systemClock,
    screen: electronScreen(),
    settings: getSettingsService,
    isDark: () => nativeTheme.shouldUseDarkColors,
    onThemeChanged(listener) {
      nativeTheme.on('updated', listener)
      return () => {
        nativeTheme.off('updated', listener)
      }
    },
    prefersReducedMotion: () => systemPreferences.getAnimationSettings().prefersReducedMotion,
    createWindow: (options) => createWindow('popup', options),
    pageUrl: () => rendererUrl('index.html'),
    // A test build does not hide the window on blur until a test asks for it (see windows/popup.ts).
    hideOnBlur: import.meta.env.MODE !== 'test',
  }
}

/** macOS says when it started the app at login. Windows has no such flag (see `startsHidden`). */
function wasOpenedAtLogin(): boolean {
  return process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin
}

let stopListening: (() => void) | undefined
let removeTestHandle: (() => void) | undefined

export default defineModule({
  name: 'popup',
  order: 0,

  ready() {
    installApplicationMenu(Menu, process.platform)
  },

  async start() {
    stopListening?.()
    const manager = createPopupManager(currentDeps())
    setPopup(manager)
    manager.start()

    const onActivate = (): void => {
      manager.show()
    }
    const onBeforeQuit = (): void => {
      manager.prepareToQuit()
    }
    // Having a listener is what stops Electron from quitting when the last window closes (its default
    // on Windows and Linux). The window is replaced when a page closes it, and a window that is not
    // replaced (a page that closes itself again and again) must not take the app with it.
    const onAllClosed = (): void => {
      log.info('Every window is closed: the app keeps running in the tray')
    }
    app.on('activate', onActivate)
    app.on('before-quit', onBeforeQuit)
    app.on('window-all-closed', onAllClosed)
    stopListening = () => {
      app.off('activate', onActivate)
      app.off('before-quit', onBeforeQuit)
      app.off('window-all-closed', onAllClosed)
    }

    if (startsHidden(process.argv, wasOpenedAtLogin())) {
      log.info('The pop-up stays hidden: the system started the app at login')
    } else {
      manager.show()
    }

    // Test builds only. The mode is fixed when the bundle is built, so a production bundle has neither
    // this call nor ../windows/test-handle.ts, and a test build keeps that file in a chunk of its own
    // (the way TEST-02 keeps the seams), not in the entry. What it is for is written in that file.
    if (import.meta.env.MODE === 'test') {
      const { exposePopupForTests } = await import('../windows/test-handle')
      removeTestHandle = exposePopupForTests(manager)
    }
  },

  dispose() {
    removeTestHandle?.()
    removeTestHandle = undefined
    stopListening?.()
    stopListening = undefined
    findPopup()?.dispose()
    setPopup(undefined)
  },
})
