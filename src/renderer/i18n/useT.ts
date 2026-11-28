import { useI18n } from 'vue-i18n'
import type { TranslationKey } from '../../shared/i18n/schema.ts'
import type { MessageValues } from '../../shared/i18n/message.ts'
import type { TranslateFunction } from '../../shared/i18n/translator.ts'

/**
 * `t` for a component or composable, with checked keys: only keys of `locales/en` compile, so a
 * typo or a deleted key is a type error (src/shared/i18n/schema.ts says how a feature registers
 * its namespace). vue-i18n's own `t` from `useI18n()`, and `$t`, accept any string, because its key
 * typing only completes, so use this instead.
 *
 *   const t = useT()
 *   t('common.actions.cancel')
 *   t('common.counts.words', { count: format.number(1842) }, 1842)
 *
 * Reactive: a render function or computed that calls it runs again when the locale changes.
 */
export function useT(): TranslateFunction<TranslationKey> {
  const { t } = useI18n({ useScope: 'global' })
  return (key: string, second?: MessageValues | number, third?: number): string => {
    if (second === undefined) return t(key)
    if (typeof second === 'number') return t(key, second)
    return third === undefined ? t(key, second) : t(key, second, third)
  }
}
