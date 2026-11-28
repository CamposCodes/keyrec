// The catalogs that ship with the app: every locales/<locale>/<namespace>.json, bundled at build
// time. Main and the renderer both load them through here, so there is one loader and a new
// namespace file needs no edit.
//
// Vite-only (`import.meta.glob`): do not import this from scripts/check-i18n.ts, which Node runs
// directly, and do not re-export it from ./index.ts, which Node-run code imports.

import { isValidKey, type Catalogs, type MessageTree } from './catalog.ts'
import { isLocale, SUPPORTED_LOCALES, type Locale } from './locales.ts'

const files = import.meta.glob<MessageTree>('../../../locales/*/*.json', {
  eager: true,
  import: 'default',
})

const FILE_PATH = /\/locales\/([^/]+)\/([^/]+)\.json$/

/**
 * Sorts the files of a glob (`path -> parsed JSON`) into locale and namespace, the namespace being
 * the file name without `.json`. A folder that is not a supported locale, and a file name that is
 * not a valid namespace, are left out here; `npm run check:i18n` is what reports them.
 */
export function groupCatalogs(files: Readonly<Record<string, MessageTree>>): Catalogs {
  const catalogs = Object.fromEntries(SUPPORTED_LOCALES.map((locale) => [locale, {}])) as Record<
    Locale,
    Record<string, MessageTree>
  >
  for (const [path, tree] of Object.entries(files)) {
    const [, locale, namespace] = FILE_PATH.exec(path) ?? []
    if (isLocale(locale) && namespace !== undefined && isValidKey(namespace)) {
      catalogs[locale][namespace] = tree
    }
  }
  return catalogs
}

/** The messages bundled into this build, by locale and namespace. */
export function loadBundledCatalogs(): Catalogs {
  return groupCatalogs(files)
}
