// The words of the settings (STO-01), without zod. src/shared/settingsSchema.ts re-exports them with
// its schemas. A renderer imports this file: zod brings its run-time code-generation probe into a
// bundle, which the production CSP forbids (src/main/security/renderer-build.test.ts).

/** What the theme knob offers: follow the OS, or force one. The same words as UI-01's `ThemePreference`. */
export const THEME_SETTINGS = ['system', 'light', 'dark'] as const
export type ThemeSetting = (typeof THEME_SETTINGS)[number]

/** The countdown knob of the settings screen (docs/design/DESIGN_SPEC.md 4.8): off, 3, 5 or 10 s. */
export const COUNTDOWN_SECONDS = [0, 3, 5, 10] as const
export type CountdownSeconds = (typeof COUNTDOWN_SECONDS)[number]

export const UPDATE_CHANNELS = ['stable', 'beta'] as const
export type UpdateChannel = (typeof UPDATE_CHANNELS)[number]

/** The actions that have a global hotkey, in the order the settings screen lists them. */
export const HOTKEY_ACTIONS = ['startStop', 'pause', 'marker', 'showHide'] as const
export type HotkeyAction = (typeof HOTKEY_ACTIONS)[number]
