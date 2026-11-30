import { afterEach, describe, expect, it, vi } from 'vitest'
import { stubTokens } from './hardware.testkit'
import {
  KNOB_MOTION_DEFAULTS,
  PIN_MOTION_DEFAULTS,
  readKnobMotion,
  readPinMotion,
} from './tokens.ts'

// UI-03b. The controls read their motion constants from the custom properties of tokens.css. Where
// there is no stylesheet (jsdom, a page without tokens.css) they take the defaults, which the unit
// test tests/unit/hardware-styles.test.ts holds equal to the tokens.

afterEach(() => {
  vi.restoreAllMocks()
})

const element = document.createElement('div')

describe('the PinSwitch constants', () => {
  it('are 30ms and 10px without a stylesheet', () => {
    expect(readPinMotion(element)).toEqual({ frameStepMs: 30, flickPx: 10 })
    expect(PIN_MOTION_DEFAULTS).toEqual({ frameStepMs: 30, flickPx: 10 })
  })

  it('come from --pin-frame-step and --pin-flick-threshold', () => {
    stubTokens({ '--pin-frame-step': '45ms', '--pin-flick-threshold': ' 14px ' })

    expect(readPinMotion(element)).toEqual({ frameStepMs: 45, flickPx: 14 })
  })

  it('read a time in seconds, too', () => {
    stubTokens({ '--pin-frame-step': '0.05s' })

    expect(readPinMotion(element).frameStepMs).toBe(50)
  })

  it('fall back on a value that is not a time or a length, or not positive', () => {
    for (const bad of ['', 'fast', '30', '30px', '-5ms', '0ms']) {
      stubTokens({ '--pin-frame-step': bad })
      expect(readPinMotion(element).frameStepMs, bad).toBe(30)
    }
    for (const bad of ['', 'far', '10', '10ms', '-4px', '0px']) {
      stubTokens({ '--pin-flick-threshold': bad })
      expect(readPinMotion(element).flickPx, bad).toBe(10)
    }
  })
})

describe('the Knob constants', () => {
  it('are the ones of the design without a stylesheet', () => {
    expect(readKnobMotion(element)).toEqual(KNOB_MOTION_DEFAULTS)
    expect(KNOB_MOTION_DEFAULTS).toEqual({
      frames: 31,
      angleStart: -150,
      angleStep: 10,
      sweep3: 140,
      sweep4: 200,
      dragPerDetentPx: 36,
      springPeriodMs: 300,
      rubberBand: 0.55,
    })
  })

  it('come from the --knob-* tokens', () => {
    stubTokens({
      '--knob-frames': '19',
      '--knob-angle-start': '-90',
      '--knob-angle-step': '10',
      '--knob-sweep-3': '120',
      '--knob-sweep-4': '180',
      '--knob-drag-per-detent': '48px',
      '--knob-spring-period': '0.4s',
      '--knob-rubber-band': '0.4',
    })

    expect(readKnobMotion(element)).toEqual({
      frames: 19,
      angleStart: -90,
      angleStep: 10,
      sweep3: 120,
      sweep4: 180,
      dragPerDetentPx: 48,
      springPeriodMs: 400,
      rubberBand: 0.4,
    })
  })

  it('fall back, token by token, on a value that cannot be right', () => {
    stubTokens({
      '--knob-frames': '1',
      '--knob-angle-start': 'left',
      '--knob-angle-step': '0',
      '--knob-sweep-3': '-140',
      '--knob-sweep-4': '',
      '--knob-drag-per-detent': '36',
      '--knob-spring-period': '0ms',
      '--knob-rubber-band': '-1',
    })

    expect(readKnobMotion(element)).toEqual({
      ...KNOB_MOTION_DEFAULTS,
      // A negative resistance is no resistance.
      rubberBand: 0,
    })
  })

  it('round the number of frames', () => {
    stubTokens({ '--knob-frames': '30.6' })

    expect(readKnobMotion(element).frames).toBe(31)
  })
})
