// The translator of the main process. Tray menu, dialogs, notifications and the like import `i18n`
// from here: `i18n.t('tray.start')`, and `i18n.onLocaleChange(rebuildMenu)` to follow a language
// change. The renderer does not use this file, it has vue-i18n (src/renderer/i18n).
//
// It speaks English until someone applies the user's language. Whatever owns the language setting
// calls this at startup and again whenever the setting changes:
//
//   i18n.setLocale(resolveLocale(settings.language, app.getPreferredSystemLanguages()))
//
// Not re-exported from ./index.ts on purpose: importing it loads every catalog.

import { loadBundledCatalogs } from './bundled.ts'
import { createTranslator } from './translator.ts'

export const i18n = createTranslator({ catalogs: loadBundledCatalogs() })
