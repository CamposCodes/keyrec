import { app } from 'electron'
import { defineModule } from '../lifecycle'
import { createLogger } from '../log'
import { getSettingsService } from '../services/settings'

// Launch at login (UI-10): applies `general.launchAtLogin` with `app.setLoginItemSettings` at
// startup and whenever the setting changes. Electron has that call on macOS and Windows only, so on
// Linux the settings screen hides the switch (it reads the platform from `hotkeys.status`) and this
// module does nothing.
//
// On Windows the login item starts KEYREC with `--hidden`, so that it waits in the tray instead of
// showing the pop-up (CHANGE-REQUESTS, "UI-10: setLoginItemSettings args"). A test build never
// touches the real login items of the machine: the call would change the registry of the person who
// runs the tests.

const log = createLogger('login-item')
let unsubscribe: (() => void) | undefined

export function loginItemSupported(platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'darwin' || platform === 'win32'
}

export interface LoginItemTarget {
  setLoginItemSettings(settings: Electron.Settings): void
}

/** Applies `openAtLogin` on this platform. Returns false where there is no login item to set. */
export function applyLaunchAtLogin(
  openAtLogin: boolean,
  target: LoginItemTarget = app,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (!loginItemSupported(platform)) return false
  target.setLoginItemSettings(
    platform === 'win32' ? { openAtLogin, args: ['--hidden'] } : { openAtLogin },
  )
  return true
}

export default defineModule({
  name: 'login-item',
  ready() {
    if (import.meta.env.MODE === 'test' || !loginItemSupported()) return
    const settings = getSettingsService()
    const apply = (value: boolean): void => {
      try {
        applyLaunchAtLogin(value)
      } catch (err) {
        log.error('Could not apply launch at login', { err })
      }
    }
    apply(settings.get().general.launchAtLogin)
    unsubscribe = settings.onDidChange((next, previous) => {
      if (next.general.launchAtLogin !== previous.general.launchAtLogin)
        apply(next.general.launchAtLogin)
    })
  },
  dispose() {
    unsubscribe?.()
    unsubscribe = undefined
  },
})
