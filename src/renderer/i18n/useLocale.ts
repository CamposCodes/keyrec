import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  isLocale,
  LOCALE_NAMES,
  SOURCE_LOCALE,
  SUPPORTED_LOCALES,
  type Locale,
} from '../../shared/i18n/locales.ts'

/**
 * The UI language, for a language picker or for code that depends on it. Works with whichever
 * vue-i18n instance the app installed, so a test can mount with its own.
 *
 * This switches the renderer only. Changing the language setting also has to reach the main
 * process (`i18n.setLocale` in src/shared/i18n/instance.ts, for the tray) and every other window.
 */
export function useLocale() {
  const { locale } = useI18n({ useScope: 'global' })
  return {
    /** The active locale. Reactive. */
    locale: computed<Locale>(() => (isLocale(locale.value) ? locale.value : SOURCE_LOCALE)),
    setLocale(next: Locale): void {
      locale.value = next
    },
    /** Every supported locale, and each one's name written in itself, for a picker. */
    locales: SUPPORTED_LOCALES,
    localeNames: LOCALE_NAMES,
  }
}
