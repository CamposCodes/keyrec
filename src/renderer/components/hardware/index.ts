// The hardware controls of UI-03b: the PinSwitch (on/off) and the Knob (a choice of 3 or 4 values).
// A view can import from here or from the single files.

export { default as Knob } from './Knob.vue'
export { default as PinSwitch } from './PinSwitch.vue'
export { KNOB_SIZES, PIN_SIZES, type KnobOption, type KnobSize, type PinSize } from './types.ts'
