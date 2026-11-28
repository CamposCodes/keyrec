// The translator for code that has no Vue: the main process (tray menu, dialogs, notifications) and
// anything else that runs without vue-i18n. It reads the same locales/*.json as the renderer and
// understands the message subset of ./message.ts, which vue-i18n renders to the same text.
// tests: src/shared/i18n/engines.test.ts renders every committed message with both.

import { flattenCatalog, type Catalogs } from './catalog.ts'
import { createFormatter, type Formatter } from './format.ts'
import { SOURCE_LOCALE, SUPPORTED_LOCALES, type Locale } from './locales.ts'
import { parseMessage, renderMessage, type MessageValues, type ParsedMessage } from './message.ts'
import type { TranslationKey } from './schema.ts'

/**
 * The same call shapes vue-i18n's `t` takes for the supported syntax:
 *   t('common.actions.cancel')
 *   t('common.counts.words', 3)                     plural form for 3, `{count}` is 3
 *   t('some.key', { name: 'a.mp4' })                named placeholders
 *   t('common.counts.words', { count: '1,842' }, 1842)   placeholders and the plural number
 */
export interface TranslateFunction<Key extends string> {
  (key: Key, count?: number): string
  (key: Key, values: MessageValues, count?: number): string
}

export type LocaleListener = (locale: Locale, previous: Locale) => void

export interface Translator<Key extends string = TranslationKey> {
  /** The active locale. */
  readonly locale: Locale
  /** Translates `key` in the active locale. Never throws: a missing message gives the key. */
  readonly t: TranslateFunction<Key>
  /** Whether `key` has a message in the active locale or in the fallback locale. */
  has(key: string): boolean
  /** Switches the locale, then tells the listeners. Does nothing when it does not change. */
  setLocale(locale: Locale): void
  /** Calls `listener` after every change of locale. Returns the function that removes it. */
  onLocaleChange(listener: LocaleListener): () => void
  /** Formatters for the active locale. */
  readonly format: Formatter
}

export interface TranslatorOptions {
  readonly catalogs: Catalogs
  /** The starting locale. Default: the fallback locale. */
  readonly locale?: Locale
  /** Used for a key the active locale lacks. Default: the source locale, English. */
  readonly fallbackLocale?: Locale
  /**
   * Called when the active locale has no message for a key, whether or not the fallback has one.
   * Default: a console warning, once per locale and key.
   */
  readonly onMissing?: (key: string, locale: Locale) => void
}

export function createTranslator<Key extends string = TranslationKey>(
  options: TranslatorOptions,
): Translator<Key> {
  const fallbackLocale = options.fallbackLocale ?? SOURCE_LOCALE
  let locale = options.locale ?? fallbackLocale

  const sources = new Map<Locale, Map<string, string>>()
  const parsed = new Map<Locale, Map<string, ParsedMessage>>()
  for (const supported of SUPPORTED_LOCALES) {
    sources.set(supported, flattenCatalog(options.catalogs[supported]))
    parsed.set(supported, new Map())
  }

  function messageFor(forLocale: Locale, key: string): ParsedMessage | undefined {
    const cache = parsed.get(forLocale)
    const cached = cache?.get(key)
    if (cached !== undefined) return cached
    const source = sources.get(forLocale)?.get(key)
    if (source === undefined) return undefined
    // Problems in a message are check:i18n's business. Rendering stays best-effort here.
    const { message } = parseMessage(source)
    cache?.set(key, message)
    return message
  }

  const warned = new Set<string>()
  const onMissing =
    options.onMissing ??
    ((key: string, missingIn: Locale): void => {
      const id = `${missingIn}:${key}`
      if (warned.has(id)) return
      warned.add(id)
      console.warn(`[i18n] no "${missingIn}" message for "${key}"`)
    })

  const listeners = new Set<LocaleListener>()

  return {
    get locale() {
      return locale
    },
    get format() {
      return createFormatter(locale)
    },
    t(key: string, second?: MessageValues | number, third?: number): string {
      const values = typeof second === 'object' ? second : undefined
      const plural = typeof second === 'number' ? second : third
      let message = messageFor(locale, key)
      if (message === undefined) {
        onMissing(key, locale)
        message = locale === fallbackLocale ? undefined : messageFor(fallbackLocale, key)
      }
      return message === undefined ? key : renderMessage(message, values, plural)
    },
    has(key) {
      return messageFor(locale, key) !== undefined || messageFor(fallbackLocale, key) !== undefined
    },
    setLocale(next) {
      if (next === locale) return
      const previous = locale
      locale = next
      for (const listener of [...listeners]) {
        try {
          listener(next, previous)
        } catch (error) {
          console.error('[i18n] a locale listener threw', error)
        }
      }
    },
    onLocaleChange(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
