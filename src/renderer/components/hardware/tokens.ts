// The motion constants of the hardware controls (UI-03b, DESIGN_SPEC 3.5 and 3.10).
//
// tokens.css holds them (`--pin-frame-step`, `--pin-flick-threshold` and the `--knob-*` group), so
// that the design has one source, and a script reads them with getComputedStyle, as the comment of
// tokens.css says: the counts and angles are unitless, the lengths and times keep their unit. A
// page that did not load tokens.css, and jsdom, answer with an empty string, so every constant also
// has a default, which is the value of its token. tests/unit/hardware-styles.test.ts fails when a
// default and its token drift apart.

export interface PinMotion {
  /** How long each frame of a walk stays up: `--pin-frame-step`. */
  readonly frameStepMs: number
  /** How far the pointer travels vertically to count as a flick: `--pin-flick-threshold`. */
  readonly flickPx: number
}

export interface KnobMotion {
  /** Frames of the sprite sheet, side by side: `--knob-frames`. */
  readonly frames: number
  /** Angle of the first frame, in degrees: `--knob-angle-start`. */
  readonly angleStart: number
  /** Degrees between two frames: `--knob-angle-step`. */
  readonly angleStep: number
  /** Degrees swept by three values: `--knob-sweep-3`. */
  readonly sweep3: number
  /** Degrees swept by four values: `--knob-sweep-4`. */
  readonly sweep4: number
  /** Pointer travel that turns the dial by one value: `--knob-drag-per-detent`. */
  readonly dragPerDetentPx: number
  /** Period of the critically damped spring that settles on a detent: `--knob-spring-period`. */
  readonly springPeriodMs: number
  /** Resistance past the first and the last value: `--knob-rubber-band`. */
  readonly rubberBand: number
}

export const PIN_MOTION_DEFAULTS: PinMotion = { frameStepMs: 30, flickPx: 10 }

export const KNOB_MOTION_DEFAULTS: KnobMotion = {
  frames: 31,
  angleStart: -150,
  angleStep: 10,
  sweep3: 140,
  sweep4: 200,
  dragPerDetentPx: 36,
  springPeriodMs: 300,
  rubberBand: 0.55,
}

function read(element: Element, name: string): string {
  return getComputedStyle(element).getPropertyValue(name).trim()
}

function plain(text: string, fallback: number): number {
  const value = Number(text)
  return text !== '' && Number.isFinite(value) ? value : fallback
}

function milliseconds(text: string, fallback: number): number {
  const match = /^(-?\d*\.?\d+)(ms|s)$/.exec(text)
  if (match === null) return fallback
  return Number(match[1]) * (match[2] === 's' ? 1000 : 1)
}

function pixels(text: string, fallback: number): number {
  const match = /^(-?\d*\.?\d+)px$/.exec(text)
  return match === null ? fallback : Number(match[1])
}

// A constant that has to be positive (a duration, a distance, a count) falls back when the token is
// zero or negative: such a value could only be a typo, and zero would divide by itself later.
const positive = (value: number, fallback: number): number => (value > 0 ? value : fallback)

/** The constants of the PinSwitch as `element` sees them. */
export function readPinMotion(element: Element): PinMotion {
  return {
    frameStepMs: positive(
      milliseconds(read(element, '--pin-frame-step'), PIN_MOTION_DEFAULTS.frameStepMs),
      PIN_MOTION_DEFAULTS.frameStepMs,
    ),
    flickPx: positive(
      pixels(read(element, '--pin-flick-threshold'), PIN_MOTION_DEFAULTS.flickPx),
      PIN_MOTION_DEFAULTS.flickPx,
    ),
  }
}

/** The constants of the Knob as `element` sees them. */
export function readKnobMotion(element: Element): KnobMotion {
  const defaults = KNOB_MOTION_DEFAULTS
  const frames = Math.round(plain(read(element, '--knob-frames'), defaults.frames))
  return {
    // A sheet of fewer than two frames has nothing to cross-fade.
    frames: frames >= 2 ? frames : defaults.frames,
    angleStart: plain(read(element, '--knob-angle-start'), defaults.angleStart),
    angleStep: positive(
      plain(read(element, '--knob-angle-step'), defaults.angleStep),
      defaults.angleStep,
    ),
    sweep3: positive(plain(read(element, '--knob-sweep-3'), defaults.sweep3), defaults.sweep3),
    sweep4: positive(plain(read(element, '--knob-sweep-4'), defaults.sweep4), defaults.sweep4),
    dragPerDetentPx: positive(
      pixels(read(element, '--knob-drag-per-detent'), defaults.dragPerDetentPx),
      defaults.dragPerDetentPx,
    ),
    springPeriodMs: positive(
      milliseconds(read(element, '--knob-spring-period'), defaults.springPeriodMs),
      defaults.springPeriodMs,
    ),
    rubberBand: Math.max(0, plain(read(element, '--knob-rubber-band'), defaults.rubberBand)),
  }
}
