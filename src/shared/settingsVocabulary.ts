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
export const HOTKEY_ACTIONS = ['startStop', 'pause', 'marker', 'micMute', 'showHide'] as const
export type HotkeyAction = (typeof HOTKEY_ACTIONS)[number]

/**
 * The hotkeys the operating system registers for the whole desktop (every one of HOTKEY_ACTIONS):
 * Mute mic (DESIGN_SPEC 4.4 and 4.8, 2026-12-06) is one of them, like the others.
 */
export const GLOBAL_HOTKEY_ACTIONS: readonly HotkeyAction[] = HOTKEY_ACTIONS

/**
 * How the pill shows its secondary controls (DESIGN_SPEC 4.4, `pill.controls`, 2026-12-06):
 * `compact` keeps them in the ⋯ menu, `expanded` ("Keep controls open") puts them in the pill's row.
 * `expanded` is the default since 2026-12-14 (point 18).
 */
export const PILL_CONTROLS = ['compact', 'expanded'] as const
export type PillControls = (typeof PILL_CONTROLS)[number]
