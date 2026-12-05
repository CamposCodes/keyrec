import type { App } from 'vue'
import { installRendererErrorForwarding } from '../../shared/errors-core'
import type { Settings } from '../../shared/settingsSchema'
import { resolveLocale } from '../../shared/i18n/locales'
import { ensureBridge } from '../bridge/missing'
import { useTheme } from '../composables/useTheme'
import { getAppI18n } from '../i18n'

// The pop-up's boot (UI-02). Runs first (main.ts runs the plugins in file-name order):
//  - makes sure `window.keyrec` is there: without the preload an inert stand-in takes its place, so the
//    page still mounts in its first state (../bridge/missing.ts);
//  - forwards uncaught errors, unhandled rejections and Vue errors to the main log;
//  - applies the saved theme and language before the first view, and follows a change with no
//    reload (`settings.onChanged`).

function systemLanguages(): readonly string[] {
  return navigator.languages.length > 0 ? navigator.languages : [navigator.language]
}

export function applySettings(settings: Settings): void {
  useTheme().setPreference(settings.general.theme)
  getAppI18n().setLocale(resolveLocale(settings.general.language, systemLanguages()))
}

export default async function installBoot(app: App): Promise<void> {
  const keyrec = ensureBridge()
  const forwarder = installRendererErrorForwarding(
    window,
    (report) => keyrec.log.rendererError(report),
    { page: window.location.pathname },
  )
  app.config.errorHandler = (error, _instance, info) => {
    forwarder.report('vue', error, { info })
  }
  const unsubscribe = keyrec.settings.onChanged(applySettings)
  app.onUnmount(() => {
    unsubscribe()
    forwarder.dispose()
  })
  try {
    applySettings(await keyrec.settings.get())
  } catch (error) {
    // The window still opens, in the OS theme and language; the failure reaches the log.
    forwarder.report('error', error)
  }
}
