import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  IDLE_HEIGHT,
  isPopupState,
  layoutFor,
  MAX_PILL_TOAST_SPACE,
  PANEL_WIDTH,
  PILL_HEIGHT,
  PILL_TOAST_GAP,
  PILL_TOP_GAP,
  PILL_WIDTH,
  POPUP_LAYOUTS,
  POPUP_STATES,
  RESIZE_DURATION_MS,
  SCREEN_GAP,
  TOAST_WIDTH,
  TRAY_GAP,
  withToastSpace,
  type PopupState,
} from './sizes'

// The table "Window sizes" of docs/plan/BACKLOG.md, row by row. A number here that is changed in
// sizes.ts without the plan changing, or the other way round, fails one of these.

// [state, form, width, height, level, hideOnBlur]
const TABLE: readonly (readonly [
  PopupState,
  'panel' | 'pill',
  number,
  number,
  'floating' | 'screen-saver',
  boolean,
])[] = [
  ['idle', 'panel', 360, 236, 'floating', true],
  ['sourceSelect', 'panel', 360, 400, 'floating', true],
  ['countdown', 'panel', 360, 220, 'floating', true],
  ['recording', 'pill', 248, 48, 'screen-saver', false],
  ['paused', 'pill', 248, 48, 'screen-saver', false],
  ['transcribing', 'panel', 360, 200, 'floating', false],
  ['done', 'panel', 360, 480, 'floating', false],
  ['settings', 'panel', 360, 520, 'floating', false],
  ['permissions', 'panel', 360, 440, 'floating', false],
]

describe('the window sizes of the plan', () => {
  it.each(TABLE)(
    '%s is a %s of %d×%d at level %s (hides on blur: %s)',
    (state, form, w, h, level, blur) => {
      expect(layoutFor(state)).toMatchObject({
        form,
        width: w,
        height: h,
        level,
        hideOnBlur: blur,
      })
    },
  )

  it('has the constants of the design spec', () => {
    expect(PANEL_WIDTH).toBe(360)
    expect([PILL_WIDTH, PILL_HEIGHT]).toEqual([248, 48])
    expect(IDLE_HEIGHT).toBe(236)
    expect(TRAY_GAP).toBe(8)
    expect(PILL_TOP_GAP).toBe(12)
    expect(RESIZE_DURATION_MS).toBe(360)
    expect(SCREEN_GAP).toBeGreaterThan(0)
  })

  it('keeps the idle height in step with --size-idle-height of tokens.css', () => {
    const tokens = readFileSync(
      resolve(import.meta.dirname, '../../renderer/styles/tokens.css'),
      'utf8',
    )
    const match = /--size-idle-height:\s*(\d+)px/.exec(tokens)
    expect(Number(match?.[1])).toBe(IDLE_HEIGHT)
  })

  it('gives every panel the same width, and every size a multiple of 4', () => {
    // Multiples of 4 stay whole pixels at 125% and 175% scaling on Windows.
    for (const [state, layout] of Object.entries(POPUP_LAYOUTS)) {
      expect(layout.width % 4, `${state} width`).toBe(0)
      expect(layout.height % 4, `${state} height`).toBe(0)
      if (layout.form === 'panel') expect(layout.width, state).toBe(PANEL_WIDTH)
      else expect([layout.width, layout.height], state).toEqual([PILL_WIDTH, PILL_HEIGHT])
    }
  })

  it('never hides the pill on blur, nor settings, processing, done, permissions or an error', () => {
    for (const state of [
      'recording',
      'paused',
      'settings',
      'transcribing',
      'stopping',
      'finalizing',
      'done',
      'permissions',
      'error',
    ] as const) {
      expect(layoutFor(state).hideOnBlur, state).toBe(false)
    }
  })

  it('stacks the pill above everything and the panels at the floating level', () => {
    const levels = Object.entries(POPUP_LAYOUTS).map(([state, layout]) => [state, layout.level])
    expect(levels.filter(([, level]) => level === 'screen-saver')).toEqual([
      ['recording', 'screen-saver'],
      ['paused', 'screen-saver'],
    ])
  })
})

describe('every state of the machine', () => {
  it('has a layout, and nothing else has', () => {
    expect(Object.keys(POPUP_LAYOUTS).sort()).toEqual([...POPUP_STATES].sort())
    expect(new Set(POPUP_STATES).size).toBe(POPUP_STATES.length)
  })

  it('is the set of states of docs/plan/BACKLOG.md rule 2', () => {
    expect([...POPUP_STATES].sort()).toEqual(
      [
        'boot',
        'permissions',
        'idle',
        'sourceSelect',
        'regionSelect',
        'countdown',
        'recording',
        'paused',
        'stopping',
        'finalizing',
        'transcribing',
        'done',
        'error',
        'settings',
      ].sort(),
    )
  })

  it('hides the pop-up only while the region overlays have the screen', () => {
    const hidden = POPUP_STATES.filter((state) => !layoutFor(state).visible)
    expect(hidden).toEqual(['regionSelect'])
  })

  it('does not bring a hidden window back for boot, idle or the overlay, and does for the rest', () => {
    const quiet = POPUP_STATES.filter((state) => !layoutFor(state).revealOnEnter)
    expect([...quiet].sort()).toEqual(['boot', 'idle', 'regionSelect'])
  })

  it('keeps the window out of the capture from the countdown to the end of the flush', () => {
    const capturing = POPUP_STATES.filter((state) => layoutFor(state).capturing)
    expect([...capturing].sort()).toEqual(['countdown', 'paused', 'recording', 'stopping'])
  })

  it('borrows the processing size for the states the plan does not draw', () => {
    for (const state of ['stopping', 'finalizing', 'error'] as const) {
      expect(layoutFor(state), state).toMatchObject({
        form: 'panel',
        width: 360,
        height: layoutFor('transcribing').height,
      })
    }
    expect(layoutFor('boot').height).toBe(layoutFor('idle').height)
  })

  it('is frozen, the table and every layout in it, so that no caller can edit it', () => {
    expect(Object.isFrozen(POPUP_LAYOUTS)).toBe(true)
    for (const [state, layout] of Object.entries(POPUP_LAYOUTS)) {
      expect(Object.isFrozen(layout), state).toBe(true)
    }
  })
})

describe('the toasts under the pill (Jornada 12)', () => {
  it('has the numbers of the journey: a 280px toast, 12px under the 248x48 pill', () => {
    expect(TOAST_WIDTH).toBe(280)
    expect(PILL_TOAST_GAP).toBe(12)
  })

  it('leaves the pill alone while no toast shows', () => {
    expect(withToastSpace(layoutFor('recording'), 0)).toBe(layoutFor('recording'))
    expect(withToastSpace(layoutFor('paused'), Number.NaN)).toBe(layoutFor('paused'))
    expect(withToastSpace(layoutFor('paused'), -5)).toBe(layoutFor('paused'))
  })

  it('grows the pill to the toast width, and down by the gap and the toasts, in multiples of 4', () => {
    const grown = withToastSpace(layoutFor('recording'), 61.5)

    expect(grown).toMatchObject({ form: 'pill', width: 280, height: 48 + 12 + 64 })
    expect(grown.width % 4).toBe(0)
    expect(grown.height % 4).toBe(0)
    // Everything else of the pill stays: its level, its capture exclusion, its blur rule.
    expect({ ...grown, width: 248, height: 48 }).toEqual(layoutFor('recording'))
    expect(Object.isFrozen(grown)).toBe(true)
  })

  it('does not let the toasts take more than the most it allows', () => {
    expect(withToastSpace(layoutFor('recording'), 5000).height).toBe(48 + 12 + MAX_PILL_TOAST_SPACE)
    expect(MAX_PILL_TOAST_SPACE % 4).toBe(0)
  })

  it('never changes a panel, which draws its toasts inside itself', () => {
    expect(withToastSpace(layoutFor('idle'), 80)).toBe(layoutFor('idle'))
    expect(withToastSpace(layoutFor('stopping'), 80)).toBe(layoutFor('stopping'))
  })
})

describe('isPopupState', () => {
  it.each(POPUP_STATES)('knows %s', (state) => {
    expect(isPopupState(state)).toBe(true)
  })

  it.each([['Idle'], [''], ['recording '], [undefined], [null], [3], ['toString']])(
    'does not know %j',
    (value) => {
      expect(isPopupState(value)).toBe(false)
    },
  )
})
