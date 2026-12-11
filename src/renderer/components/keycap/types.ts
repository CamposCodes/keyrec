// Vocabulary of the keycap family (UI-03, DESIGN_SPEC 3.1 and 3.4). It lives in a .ts file, not in
// the single-file components, so that tests, the gallery and other views can import the types and
// the lists without going through the `*.vue` stand-in of env.d.ts.

/**
 * The cap colors of DESIGN_SPEC 2.3. `amber` is for status display only. `green-glass` (2026-12-08)
 * is the OK cap: a state, not an action (a downloaded model in Settings), so it is drawn decorative.
 */
export const KEYCAP_VARIANTS = [
  'neutral',
  'red-rec',
  'blue-glass',
  'orange',
  'green',
  'amber',
  'green-glass',
] as const
export type KeycapVariant = (typeof KEYCAP_VARIANTS)[number]

/**
 * Heights of DESIGN_SPEC 3.1: `sm` 32, `act` 36 (footer actions and the Sources mode caps, v1.6),
 * `md` 40, `lg` 56 (the main REC cap). `wide` is the 40px
 * cap whose width follows its legend (min 64, padding 14); the `wide` prop of `Keycap` gives the
 * other heights the same width rule (the `[GET]` cap of a model row is an `sm` wide cap).
 */
export const KEYCAP_SIZES = ['sm', 'act', 'md', 'lg', 'wide'] as const
export type KeycapSize = (typeof KEYCAP_SIZES)[number]

/**
 * The states of DESIGN_SPEC 3.1. `rest`, `pressed`, `active` and `disabled` are drawn by the cap
 * itself; `hover` and `focus` come from the pointer and the keyboard, which is how the gallery
 * and the visual tests reach them.
 */
export const KEYCAP_STATES = ['rest', 'hover', 'pressed', 'active', 'disabled', 'focus'] as const
export type KeycapState = (typeof KEYCAP_STATES)[number]

/** What `SegmentedSource` chooses between (DESIGN_SPEC 3.4, row "CAPTURE"). */
export const SOURCE_KINDS = ['screen', 'window', 'region'] as const
export type SourceKind = (typeof SOURCE_KINDS)[number]
