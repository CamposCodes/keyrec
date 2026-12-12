import { app } from 'electron'

// The languages of the OS, in order, for the `system` setting of the app language (PKG-03): what
// `app.getPreferredSystemLanguages()` says. Main uses them for its own translator (the tray and the
// dialogs, src/main/modules/settings.ts); a page reads `navigator.languages`, which `--lang` sets.
//
// A test run can fix them (src/main/testing, `systemLanguages`), so that main speaks the language
// that the test gives Chromium with `--lang`: on Windows and macOS the OS list does not follow it.

let forced: readonly string[] | undefined

/** Tests only: the list that `systemLanguages()` returns, or `undefined` to ask the OS again. */
export function setSystemLanguagesOverride(languages: readonly string[] | undefined): void {
  forced = languages
}

export function systemLanguages(): readonly string[] {
  return forced ?? app.getPreferredSystemLanguages()
}
