import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  IDLE_HEIGHT,
  isPopupState,
  layoutFor,
  MAX_PILL_SPACE,
  NO_PILL_SPACE,
  PANEL_WIDTH,
  PILL_HEIGHT,
  PILL_MENU_GAP,
  PILL_MENU_LEFT,
  PILL_MENU_WIDTH,
  PILL_TOAST_GAP,
  PILL_TOP_GAP,
  PILL_WIDTH,
  POPUP_LAYOUTS,
  POPUP_STATES,
  RESIZE_DURATION_MS,
  TOAST_WIDTH,
  PILL_OPEN_WIDTH,
  withPillControls,
  pillOffset,
  pillShape,
  roundPillSpace,
  withPillSpace,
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
  ['sourceSelect', 'panel', 360, 428, 'floating', true],
  ['countdown', 'panel', 360, 220, 'floating', true],
  ['recording', 'pill', 280, 48, 'screen-saver', false],
  ['paused', 'pill', 280, 48, 'screen-saver', false],
  ['transcribing', 'panel', 360, 200, 'floating', false],
  ['importing', 'panel', 360, 200, 'floating', false],
  ['compressing', 'panel', 360, 200, 'floating', false],
  ['done', 'panel', 360, 480, 'floating', false],
  ['settings', 'panel', 360, 520, 'floating', false],
  ['permissions', 'panel', 360, 368, 'floating', false],
  ['firstModel', 'panel', 360, 368, 'floating', false],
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
    // 280×48 since DESIGN_SPEC v1.6.7 (248 + 24 for the mic mute + 8 for the 16px end padding), and
    // 392×48 with the controls kept open.
    expect([PILL_WIDTH, PILL_HEIGHT]).toEqual([280, 48])
    expect(PILL_OPEN_WIDTH).toBe(392)
    expect(IDLE_HEIGHT).toBe(236)
    expect(PILL_TOP_GAP).toBe(12)
    expect(RESIZE_DURATION_MS).toBe(360)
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
      'firstModel',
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
        'firstModel',
        'idle',
        'sourceSelect',
        'regionSelect',
        'countdown',
        'recording',
        'paused',
        'stopping',
        'finalizing',
        'importing',
        'transcribing',
        'compressing',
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

describe('the room under the pill: the ⋯ menu and the toasts (Jornadas 10 and 12)', () => {
  const pill = layoutFor('recording')
  const space = (menu: number, toasts: number) => ({ menu, toasts })

  it('has the numbers of the journeys: an alert as wide as the 280x48 pill (v1.6.7, 16px end padding) 12px under it, a 224px menu (the Windows hint does not fit in 200) 8px under it and 44px in', () => {
    // DESIGN_SPEC 3.7: the alert takes the width of its host.
    expect(TOAST_WIDTH).toBe(PILL_WIDTH)
    expect(PILL_TOAST_GAP).toBe(12)
    expect(PILL_MENU_WIDTH).toBe(224)
    expect(PILL_MENU_GAP).toBe(8)
    expect(PILL_MENU_LEFT).toBe(44)
    // The menu fits inside the pill's width: the window only grows down for it.
    expect(PILL_MENU_LEFT + PILL_MENU_WIDTH).toBeLessThanOrEqual(PILL_WIDTH)
  })

  it('leaves the pill alone while nothing shows under it', () => {
    expect(withPillSpace(pill, NO_PILL_SPACE)).toBe(pill)
    expect(withPillSpace(layoutFor('paused'), space(Number.NaN, Number.NaN))).toBe(
      layoutFor('paused'),
    )
    expect(withPillSpace(layoutFor('paused'), space(-5, -5))).toBe(layoutFor('paused'))
    expect(pillShape(pill, NO_PILL_SPACE)).toEqual([])
  })

  it('grows the pill down by the gap and the toasts, in multiples of 4, and no wider', () => {
    const grown = withPillSpace(pill, space(0, 61.5))

    expect(grown).toMatchObject({ form: 'pill', width: 280, height: 48 + 12 + 64 })
    expect(grown.width % 4).toBe(0)
    expect(grown.height % 4).toBe(0)
    // Everything else of the pill stays: its level, its capture exclusion, its blur rule.
    expect({ ...grown, width: 280, height: 48 }).toEqual(pill)
    expect(Object.isFrozen(grown)).toBe(true)
    expect(pillShape(pill, space(0, 61.5))).toEqual([
      { x: 0, y: 0, width: 280, height: 48 },
      { x: 0, y: 60, width: 280, height: 64 },
    ])
  })

  it('grows the pill down only for the menu: the gap and the menu, under the ⋯', () => {
    const grown = withPillSpace(pill, space(94.5, 0))

    expect(grown).toMatchObject({ form: 'pill', width: 280, height: 48 + 8 + 96 })
    expect(grown.height % 4).toBe(0)
    expect(pillShape(pill, space(94.5, 0))).toEqual([
      { x: 0, y: 0, width: 280, height: 48 },
      { x: 44, y: 56, width: 224, height: 96 },
    ])
  })

  it('holds the taller of the two when the menu and the toasts show at once', () => {
    expect(withPillSpace(pill, space(96, 40))).toMatchObject({ width: 280, height: 48 + 8 + 96 })
    expect(withPillSpace(pill, space(20, 72))).toMatchObject({ width: 280, height: 48 + 12 + 72 })
    expect(pillShape(pill, space(96, 40))).toEqual([
      { x: 0, y: 0, width: 280, height: 48 },
      { x: 44, y: 56, width: 224, height: 96 },
      { x: 0, y: 60, width: 280, height: 40 },
    ])
  })

  it('does not let the menu or the toasts take more than the most it allows', () => {
    expect(withPillSpace(pill, space(0, 5000)).height).toBe(48 + 12 + MAX_PILL_SPACE)
    expect(withPillSpace(pill, space(5000, 0)).height).toBe(48 + 8 + MAX_PILL_SPACE)
    expect(MAX_PILL_SPACE % 4).toBe(0)
    expect(roundPillSpace(5000)).toBe(MAX_PILL_SPACE)
    expect(roundPillSpace(0.5)).toBe(4)
  })

  it('grows a panel down for its alerts only, 12px under it and 328 wide (DESIGN_SPEC 3.7)', () => {
    expect(withPillSpace(layoutFor('idle'), space(96, 0))).toBe(layoutFor('idle'))
    expect(withPillSpace(layoutFor('idle'), space(96, 80))).toEqual({
      ...layoutFor('idle'),
      height: 236 + 12 + 80,
    })
    expect(pillShape(layoutFor('idle'), space(96, 80))).toEqual([
      { x: 0, y: 0, width: 360, height: 236 },
      { x: 16, y: 248, width: 328, height: 80 },
    ])
    expect(pillShape(layoutFor('idle'), space(96, 80), 'up')).toEqual(
      pillShape(layoutFor('idle'), space(96, 80)),
    )
    expect(pillOffset(layoutFor('idle'), space(96, 80), 'up')).toBe(0)
  })
})

describe('the controls kept open (DESIGN_SPEC 4.4, direction C)', () => {
  const pill = layoutFor('recording')
  const space = (menu: number, toasts: number) => ({ menu, toasts })

  it('widens the pill to 392 at the same height, and leaves a compact pill and a panel alone', () => {
    const open = withPillControls(pill, 'expanded')
    expect(open).toMatchObject({ form: 'pill', width: 392, height: 48, level: 'screen-saver' })
    expect(Object.isFrozen(open)).toBe(true)
    expect(withPillControls(pill, 'compact')).toBe(pill)
    expect(withPillControls(layoutFor('paused'), 'expanded').width).toBe(392)
    expect(withPillControls(layoutFor('idle'), 'expanded')).toBe(layoutFor('idle'))
  })

  it('gives the toasts the open pill width (392), and keeps the menu 224 wide, 44px in', () => {
    const open = withPillControls(pill, 'expanded')
    expect(withPillSpace(open, space(0, 61.5))).toMatchObject({ width: 392, height: 48 + 12 + 64 })
    expect(pillShape(open, space(96, 40))).toEqual([
      { x: 0, y: 0, width: 392, height: 48 },
      { x: 44, y: 56, width: 224, height: 96 },
      { x: 0, y: 60, width: 392, height: 40 },
    ])
  })
})

describe('the room above a pill that grows up (a pill in the lower half of its work area)', () => {
  const pill = layoutFor('recording')
  const space = (menu: number, toasts: number) => ({ menu, toasts })

  it('is the room under it upside down: the same rectangles, filling the same window', () => {
    for (const room of [space(94.5, 0), space(0, 61.5), space(96, 40)]) {
      const grown = withPillSpace(pill, room)
      const up = pillShape(pill, room, 'up')
      const down = pillShape(pill, room)
      // Each rectangle mirrored top to bottom in the grown window is the one of the room under it.
      expect(up.map((rect) => ({ ...rect, y: grown.height - rect.y - rect.height }))).toEqual(down)
    }
    expect(pillShape(pill, NO_PILL_SPACE, 'up')).toEqual([])
  })

  it('puts the pill at the bottom of the window, as far down as the window grew', () => {
    expect(pillOffset(pill, NO_PILL_SPACE, 'up')).toBe(0)
    expect(pillOffset(pill, space(94.5, 0), 'up')).toBe(8 + 96)
    expect(pillOffset(pill, space(0, 61.5), 'up')).toBe(12 + 64)
    expect(pillOffset(pill, space(96, 40), 'up')).toBe(8 + 96)
    // Growing down, the pill is always at the top.
    expect(pillOffset(pill, space(96, 40), 'down')).toBe(0)
  })

  it('opens the menu 8px above the pill, still 44px in, under the ⋯', () => {
    expect(pillShape(pill, space(94.5, 0), 'up')).toEqual([
      { x: 0, y: 104, width: 280, height: 48 },
      { x: 44, y: 0, width: 224, height: 96 },
    ])
  })

  it('opens the toasts 12px above the pill, as wide as the pill', () => {
    expect(pillShape(pill, space(0, 61.5), 'up')).toEqual([
      { x: 0, y: 76, width: 280, height: 48 },
      { x: 0, y: 0, width: 280, height: 64 },
    ])
  })

  it('ends the shorter of the two at its own gap above the pill when both show', () => {
    // The menu is taller (8 + 96 > 12 + 40): it starts at the top, the toasts lower down.
    expect(pillShape(pill, space(96, 40), 'up')).toEqual([
      { x: 0, y: 104, width: 280, height: 48 },
      { x: 44, y: 0, width: 224, height: 96 },
      { x: 0, y: 52, width: 280, height: 40 },
    ])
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
