import { app, globalShortcut } from 'electron'
import type { HotkeyPlatform } from '../../shared/ipc/hotkeys'
import { isWaylandSession } from '../capture/capabilities'
import { emitHotkeyEvent } from '../hotkeys/events'
import { claimSingleInstance, type SingleInstance } from '../hotkeys/instance'
import {
  createHotkeyManager,
  HOTKEY_REPEAT_GUARD_MS,
  setHotkeyManager,
  type HotkeyManager,
} from '../hotkeys/manager'
import { emit } from '../ipc/router'
import { defineModule } from '../lifecycle'
import { createLogger } from '../log'
import { getSettingsService } from '../services/settings'
import { systemClock } from '../windows/animation'
import { findPopup } from '../windows/popup'

// The global hotkeys and the single instance (UI-09). What a hotkey does, and what the manager asks of
// Electron, is in ../hotkeys/manager.ts; the events that the recording machine (CAP-09) takes are in
// ../hotkeys/events.ts; the lock that keeps a second copy out is in ../hotkeys/instance.ts. The
// `hotkeys` IPC domain (src/shared/ipc/hotkeys.ts) is how the settings screen sees a conflict, and its
// handlers find the manager that this module makes.
//
//   init    Takes the single-instance lock, or ends the process when this is the second copy. A second
//           copy that is started later makes the first show its pop-up. It has to be before `ready`,
//           and after the testing module (`order` -2000) has set the user-data folder that the lock
//           is for, so this module keeps the default order.
//   ready   Makes the manager, which registers nothing yet, and hands every change of it to the
//           windows as `hotkeys.changed`. The IPC handlers and the settings are there by now.
//   start   Registers the hotkeys. Global shortcuts go here, in the phase after every `ready`, and the
//           pop-up (`order` 0) is already made, though a hotkey looks it up when it is pressed and does
//           not depend on that.
//   quit    The hotkeys are let go at `will-quit`, which is the last moment that the quit can still be
//           stopped and, with the lifecycle's own handler, the point after which it cannot: a key press
//           must not reach a recording machine that is being shut down while the other modules are
//           disposed one by one. `dispose` does the same again, for a quit that skipped it.
//
// Not at all in the second copy. On Electron the process is gone by the end of `init`; the checks for
// `primary` are for a process that is somehow still here, which must not register hotkeys that the
// first copy holds.

const log = createLogger('hotkeys')

let instance: SingleInstance | undefined
let manager: HotkeyManager | undefined
let stopTelling: (() => void) | undefined
/** A second copy was started before the pop-up existed: it is shown as soon as it does. */
let showWhenStarted = false

function platformOf(platform: NodeJS.Platform): HotkeyPlatform {
  return platform === 'darwin' || platform === 'win32' ? platform : 'linux'
}

function showPopupForSecondCopy(): void {
  const popup = findPopup()
  if (popup === undefined) {
    showWhenStarted = true
    return
  }
  popup.show()
}

const onWillQuit = (): void => {
  manager?.dispose()
}

export default defineModule({
  name: 'hotkeys',

  init() {
    instance?.dispose()
    instance = claimSingleInstance({
      app,
      // `electron-vite dev` restarts the app without waiting for the last one to end, so the next copy
      // would find its lock and leave (see ../hotkeys/instance.ts). `import.meta.env.DEV` is fixed
      // when the bundle is built: only a development run is without the lock.
      skip: import.meta.env.DEV,
      log,
      onSecondInstance: showPopupForSecondCopy,
    })
  },

  ready() {
    if (instance?.primary === false) return
    stopTelling?.()
    manager?.dispose()
    manager = createHotkeyManager({
      // Not `const { register } = globalShortcut`, and not `globalShortcut` kept anywhere else: the
      // test seam of TEST-02 replaces the methods of this object in its `ready` hook, and the manager
      // has to meet the replacement.
      shortcuts: () => globalShortcut,
      settings: getSettingsService,
      emit: emitHotkeyEvent,
      toggleWindow: () => {
        findPopup()?.toggle()
      },
      log,
      clock: systemClock,
      platform: platformOf(process.platform),
      wayland: process.platform === 'linux' && isWaylandSession(process.env),
      // The E2E tests press a hotkey through the seam as fast as they like, and a test build is where
      // they run: only there is the guard against key repeat off (see ../hotkeys/manager.ts).
      repeatGuardMs: import.meta.env.MODE === 'test' ? 0 : HOTKEY_REPEAT_GUARD_MS,
    })
    setHotkeyManager(manager)
    stopTelling = manager.subscribe((snapshot) => {
      emit('hotkeys.changed', snapshot)
    })
  },

  start() {
    if (instance?.primary === false || manager === undefined) return
    manager.start()
    app.off('will-quit', onWillQuit)
    app.on('will-quit', onWillQuit)
    if (showWhenStarted) {
      showWhenStarted = false
      findPopup()?.show()
    }
  },

  dispose() {
    app.off('will-quit', onWillQuit)
    stopTelling?.()
    stopTelling = undefined
    manager?.dispose()
    manager = undefined
    setHotkeyManager(undefined)
    instance?.dispose()
    instance = undefined
    showWhenStarted = false
  },
})
