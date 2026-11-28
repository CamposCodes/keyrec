import { createFormatter, type Formatter } from '../../shared/i18n/format.ts'
import { useLocale } from './useLocale.ts'

/**
 * Number, size, duration and date formatting in the active UI language (src/shared/i18n/format.ts).
 * Each call reads the active locale, so a template that calls `format.bytes(size)` renders again
 * when the language changes.
 */
export function useFormat(): Formatter {
  const { locale } = useLocale()
  const current = (): Formatter => createFormatter(locale.value)
  return {
    get locale() {
      return locale.value
    },
    number: (...args) => current().number(...args),
    percent: (...args) => current().percent(...args),
    bytes: (...args) => current().bytes(...args),
    clock: (...args) => current().clock(...args),
    timestamp: (...args) => current().timestamp(...args),
    date: (...args) => current().date(...args),
    dateTime: (...args) => current().dateTime(...args),
    relativeTime: (...args) => current().relativeTime(...args),
    languageName: (...args) => current().languageName(...args),
  }
}
