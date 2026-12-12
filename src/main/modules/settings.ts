import { app, nativeTheme } from 'electron'
import { i18n } from '../../shared/i18n/instance'
import { resolveLocale, type LanguageSetting } from '../../shared/i18n/locales'
import type { ThemeSetting } from '../../shared/settingsSchema'
import { emit } from '../ipc/router'
import { defineModule } from '../lifecycle'
import { createLogger } from '../log'
import { createSettingsService, setSettingsService } from '../services/settings'
import { createElectronSettingsStore } from '../services/settings-store'
import { systemLanguages } from '../services/systemLanguages'

// Settings (STO-01). Starts the settings service, which reads `<userData>/config.json` (and migrates,
// repairs or resets it if it has to: src/main/services/settings.ts), and registers it for the rest of
// main to find with `getSettingsService()`. Then it keeps main in step with the two settings that
// main applies itself, and tells the windows about every change:
//
//   general.theme     -> `nativeTheme.themeSource`, so that the native chrome, vibrancy and the
//                        `prefers-color-scheme` query of every window follow the override (UI-01)
//   general.language  -> the main-process translator (`i18n`, src/shared/i18n/instance.ts), which the
//                        tray and the dialogs speak with. `system` means the OS language list, as
//                        `app.getPreferredSystemLanguages()` gives it (PKG-03; a test fixes it with
//                        `systemLanguages` of the test config, src/main/services/systemLanguages.ts)
//
// Both are applied before the windows are told, so a page that reacts to `settings.changed` finds the
// native theme already changed. The pages are to apply the same two settings on their side
// (`useTheme()`, the vue-i18n locale) from `settings.get` and `settings.changed`; that is the renderer's
// boot wiring, not this module's. A tray that rebuilds its menu in another language listens to
// `i18n.onLocaleChange`, not to this module.
//
// `ready` is early enough for everything that follows: it runs after the log (`order` -1000), whose
// logger it uses, and before every module of the default order, so their own `ready` and `start`
// hooks, and every IPC handler, find the service. Nothing here opens a window.
//
// Not applied by anyone yet: `general.launchAtLogin` (whoever takes it calls
// `app.setLoginItemSettings`), and the settings of the features that are not written yet. The header of
// src/shared/settingsSchema.ts lists who owns what.

let unsubscribe: (() => void) | undefined

function applyTheme(theme: ThemeSetting): void {
  nativeTheme.themeSource = theme
}

function applyLanguage(language: LanguageSetting): void {
  i18n.setLocale(resolveLocale(language, systemLanguages()))
}

export default defineModule({
  name: 'settings',
  order: -500,

  ready() {
    unsubscribe?.()
    const service = createSettingsService({
      store: createElectronSettingsStore({ directory: app.getPath('userData') }),
      logger: createLogger('settings'),
    })
    setSettingsService(service)

    const { general } = service.get()
    applyTheme(general.theme)
    applyLanguage(general.language)

    unsubscribe = service.onDidChange((next, previous) => {
      if (next.general.theme !== previous.general.theme) applyTheme(next.general.theme)
      if (next.general.language !== previous.general.language) applyLanguage(next.general.language)
      emit('settings.changed', next)
    })
  },

  dispose() {
    unsubscribe?.()
    unsubscribe = undefined
    setSettingsService(undefined)
  },
})
