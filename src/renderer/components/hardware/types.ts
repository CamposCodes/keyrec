// Vocabulary of the hardware controls (UI-03b, DESIGN_SPEC 3.5 and 3.10). It lives in a .ts file,
// not in the single-file components, so that tests, the gallery and the views can import the types
// and the lists without going through the `*.vue` stand-in of env.d.ts.

/**
 * Sizes of the `PinSwitch` (DESIGN_SPEC 3.5): `sm` is `--size-pin-sm` (44, the rows of Idle and
 * Settings), `md` is `--size-pin-md` (64, the channel columns of Sources). The sprite carries
 * transparent padding, which negative margins trim: the layout box is about 24x28 and 40x52.
 */
export const PIN_SIZES = ['sm', 'md'] as const
export type PinSize = (typeof PIN_SIZES)[number]

/**
 * Sizes of the `Knob` (DESIGN_SPEC 3.10): `md` is `--size-knob` (52, the two knobs of Settings),
 * `lg` is `--size-knob-lg` (56, the export format of Done). The control box is the size plus 56px
 * tall, which holds the detent dots and the value labels.
 */
export const KNOB_SIZES = ['md', 'lg'] as const
export type KnobSize = (typeof KNOB_SIZES)[number]

/**
 * One value of a knob: what the model holds, and the label printed beside its detent (and read out
 * as `aria-valuetext`). The label comes from the caller, so that it is translated where the view is.
 */
export interface KnobOption<T extends string | number = string | number> {
  readonly value: T
  readonly label: string
}
