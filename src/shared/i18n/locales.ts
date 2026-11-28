// The UI languages KEYREC ships, and how one is chosen. Plain TypeScript with no import from
// Electron, Vue or Vite: the main process, the renderers, tests and scripts/check-i18n.ts (which
// Node runs with native type stripping, so erasable syntax only and `.ts` extensions on relative
// imports) all load this file.

/** UI languages with a folder in `locales/`. A new language is a new folder plus an entry here. */
export const SUPPORTED_LOCALES = ['en', 'pt-BR'] as const
export type Locale = (typeof SUPPORTED_LOCALES)[number]

/** The authoring language. Every other catalog is checked against it, and it is the last fallback. */
export const SOURCE_LOCALE: Locale = 'en'

/** What the language picker offers: a fixed language, or `system` to follow the OS. */
export const LANGUAGE_SETTINGS = ['system', ...SUPPORTED_LOCALES] as const
export type LanguageSetting = (typeof LANGUAGE_SETTINGS)[number]
export const DEFAULT_LANGUAGE_SETTING: LanguageSetting = 'system'

/** Each language written in itself, as a language picker shows it. Never translated. */
export const LOCALE_NAMES: Readonly<Record<Locale, string>> = {
  en: 'English',
  'pt-BR': 'Português (Brasil)',
}

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value)
}

export function isLanguageSetting(value: unknown): value is LanguageSetting {
  return typeof value === 'string' && (LANGUAGE_SETTINGS as readonly string[]).includes(value)
}

/**
 * Maps one language tag from the OS to a supported locale, or `undefined`. Accepts BCP 47 tags
 * (`pt-BR`, what Windows, macOS and `app.getPreferredSystemLanguages()` give) and POSIX names
 * (`pt_BR.UTF-8`, `en_US@euro`, what a Linux environment can give). An exact match wins, then
 * the language alone: `pt`, `pt-PT` and `pt-AO` get Brazilian Portuguese, the only Portuguese
 * KEYREC ships, and `en-GB` gets `en`. `C` and `POSIX` match nothing.
 */
export function matchLocale(tag: string): Locale | undefined {
  const normalized = (tag.split(/[.@]/, 1)[0] ?? '').replaceAll('_', '-').toLowerCase()
  if (normalized === '') return undefined
  const exact = SUPPORTED_LOCALES.find((locale) => locale.toLowerCase() === normalized)
  if (exact !== undefined) return exact
  const language = normalized.split('-', 1)[0]
  return SUPPORTED_LOCALES.find((locale) => locale.toLowerCase().split('-', 1)[0] === language)
}

/**
 * Picks the UI locale: the user's setting when it names a supported locale, otherwise the first
 * language of the OS list that matches one, otherwise English. `setting` is deliberately not
 * narrowed to `LanguageSetting`: `'system'`, `undefined` and a value that no longer exists (an
 * old settings file) all mean "follow the system". Use this for every untrusted language value.
 */
export function resolveLocale(
  setting: string | undefined,
  systemLanguages: readonly string[],
): Locale {
  if (isLocale(setting)) return setting
  for (const tag of systemLanguages) {
    const match = matchLocale(tag)
    if (match !== undefined) return match
  }
  return SOURCE_LOCALE
}
