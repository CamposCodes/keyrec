import { computed, ref, type ComputedRef, type Ref } from 'vue'

/**
 * Theme and accessibility state of the pop-up (UI-01).
 *
 * The colors themselves live in styles/tokens.css, which already follows the OS through
 * `prefers-color-scheme` and the accessibility media queries. This composable adds what CSS alone
 * cannot do:
 *
 *   - the user's override (Settings: System, Light, Dark). It is applied as `data-theme` on <html>
 *     and on <body> (docs/plan/05 section 5.4 asks the tests to read it from the body), next to
 *     `data-theme-preference`. tokens.css keys its themes on that attribute, so any element can
 *     carry one;
 *   - the same media queries as reactive flags, for the places that decide in JavaScript (springs
 *     from @vueuse/motion are skipped under reduced motion, for example).
 *
 * The state is shared: every caller gets the same refs. It is not persisted here. The settings
 * service (STO-01) owns the stored choice, and whoever reads it calls `setPreference`. Main should
 * set `nativeTheme.themeSource` from the same setting, so vibrancy and `prefers-color-scheme`
 * follow the override too.
 */

/** What the user chose: follow the OS, or force one theme. */
export type ThemePreference = 'system' | 'light' | 'dark'

/** The theme that is on screen. */
export type ResolvedTheme = 'light' | 'dark'

export const THEME_PREFERENCES: readonly ThemePreference[] = ['system', 'light', 'dark']

/** Type guard for a stored or received value (the settings schema, an IPC payload). */
export function isThemePreference(value: unknown): value is ThemePreference {
  return THEME_PREFERENCES.some((preference) => preference === value)
}

/** The media queries this module follows, spelled exactly as tokens.css spells them. */
export const THEME_QUERIES = {
  dark: '(prefers-color-scheme: dark)',
  reducedMotion: '(prefers-reduced-motion: reduce)',
  reducedTransparency: '(prefers-reduced-transparency: reduce)',
  highContrast: '(prefers-contrast: more)',
  forcedColors: '(forced-colors: active)',
} as const

export interface UseTheme {
  /** The user's choice. */
  readonly preference: Readonly<Ref<ThemePreference>>
  /** The theme on screen: the preference, or the OS setting when the preference is `system`. */
  readonly theme: ComputedRef<ResolvedTheme>
  readonly isDark: ComputedRef<boolean>
  /** `prefers-reduced-motion: reduce` */
  readonly reducedMotion: Readonly<Ref<boolean>>
  /** `prefers-reduced-transparency: reduce` */
  readonly reducedTransparency: Readonly<Ref<boolean>>
  /** `forced-colors: active` (Windows High Contrast) */
  readonly forcedColors: Readonly<Ref<boolean>>
  /** `prefers-contrast: more` */
  readonly highContrast: Readonly<Ref<boolean>>
  setPreference: (preference: ThemePreference) => void
}

interface ThemeController extends UseTheme {
  dispose: () => void
}

const noop = (): void => undefined

/** Mirrors one media query into `target` and calls `onChange` after each change. */
function track(
  win: Window,
  query: string,
  target: Ref<boolean>,
  onChange?: () => void,
): () => void {
  // jsdom has no matchMedia. Every flag stays false there, which is the "no preference" state.
  if (typeof win.matchMedia !== 'function') return noop
  const list = win.matchMedia(query)
  target.value = list.matches
  const listener = (event: MediaQueryListEvent): void => {
    target.value = event.matches
    onChange?.()
  }
  list.addEventListener('change', listener)
  return () => {
    list.removeEventListener('change', listener)
  }
}

function createController(win: Window): ThemeController {
  const preference = ref<ThemePreference>('system')
  const systemDark = ref(false)
  const reducedMotion = ref(false)
  const reducedTransparency = ref(false)
  const forcedColors = ref(false)
  const highContrast = ref(false)

  const theme = computed<ResolvedTheme>(() => {
    if (preference.value !== 'system') return preference.value
    return systemDark.value ? 'dark' : 'light'
  })
  const isDark = computed(() => theme.value === 'dark')

  // <body> can be missing when this runs from a script in <head>; it is typed as always present.
  const targets = (): (HTMLElement | null)[] => [win.document.documentElement, win.document.body]

  const render = (): void => {
    for (const element of targets()) {
      if (element === null) continue
      element.dataset.theme = theme.value
      element.dataset.themePreference = preference.value
    }
  }

  const stops = [
    track(win, THEME_QUERIES.dark, systemDark, render),
    track(win, THEME_QUERIES.reducedMotion, reducedMotion),
    track(win, THEME_QUERIES.reducedTransparency, reducedTransparency),
    track(win, THEME_QUERIES.forcedColors, forcedColors),
    track(win, THEME_QUERIES.highContrast, highContrast),
  ]
  render()

  return {
    preference,
    theme,
    isDark,
    reducedMotion,
    reducedTransparency,
    forcedColors,
    highContrast,
    setPreference(next) {
      preference.value = next
      render()
    },
    dispose() {
      for (const stop of stops) stop()
      for (const element of targets()) {
        if (element === null) continue
        delete element.dataset.theme
        delete element.dataset.themePreference
      }
    },
  }
}

let shared: ThemeController | undefined

/**
 * The shared theme state. The first call reads the OS settings and sets `data-theme` on <html> and
 * <body>, so call it once at boot (before the app mounts) to avoid a frame in the wrong theme.
 */
export function useTheme(): UseTheme {
  shared ??= createController(window)
  return shared
}

/** Detaches the listeners, removes the attributes and forgets the shared state. For tests. */
export function disposeTheme(): void {
  shared?.dispose()
  shared = undefined
}
