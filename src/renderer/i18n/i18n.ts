import { watch, type App } from 'vue'
import { createI18n } from 'vue-i18n'
import { loadBundledCatalogs } from '../../shared/i18n/bundled.ts'
import type { Catalogs } from '../../shared/i18n/catalog.ts'
import { resolveLocale, SOURCE_LOCALE, type Locale } from '../../shared/i18n/locales.ts'

export interface AppI18nOptions {
  /** The starting locale. Default: the first language of `navigator.languages` that is supported. */
  readonly locale?: Locale
  /** Default: the bundled locales/*.json. Tests pass their own. */
  readonly catalogs?: Catalogs
}

function systemLanguages(): readonly string[] {
  return navigator.languages.length > 0 ? navigator.languages : [navigator.language]
}

/**
 * Creates the renderer's vue-i18n instance (Composition API, `legacy: false`). `appI18n.i18n` is
 * the plugin to install; `setLocale` switches every mounted component at once and keeps
 * `<html lang>` right, which screen readers use to pick a voice and the browser to hyphenate and
 * to upper-case text.
 *
 * Messages compile at runtime, from an AST and without generating code, so the strict CSP of
 * ARCH-08 needs no script exception for it. Keep this file free of the words the build test of
 * ARCH-08 greps `out/renderer` for: a comment like this one ends up in the bundle.
 */
export function createAppI18n(options: AppI18nOptions = {}) {
  const catalogs = options.catalogs ?? loadBundledCatalogs()
  const i18n = createI18n({
    legacy: false,
    locale: options.locale ?? resolveLocale('system', systemLanguages()),
    fallbackLocale: SOURCE_LOCALE,
    messages: catalogs,
  })

  watch(
    i18n.global.locale,
    (locale) => {
      document.documentElement.lang = locale
    },
    { immediate: true },
  )

  return {
    i18n,
    /** The active locale. Reactive. */
    locale: i18n.global.locale,
    /** Switches the language of every window of this renderer. */
    setLocale(locale: Locale): void {
      i18n.global.locale.value = locale
    },
    /** Installs vue-i18n into an app. */
    install(app: App): void {
      app.use(i18n)
    },
  }
}

export type AppI18n = ReturnType<typeof createAppI18n>

let shared: AppI18n | undefined

/** The renderer's instance, created on first use. The plugin in src/renderer/plugins installs it. */
export function getAppI18n(): AppI18n {
  shared ??= createAppI18n()
  return shared
}
