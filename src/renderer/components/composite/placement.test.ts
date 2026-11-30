import { describe, expect, it } from 'vitest'
import { placePopup, type Box } from './placement.ts'

// UI-12: where a pop-up goes against its anchor. Plain rectangles in, a position out. The window of
// the app is 360px wide, so the fixtures use that.

const VIEWPORT = { width: 360, height: 400 }
const MENU = { width: 180, height: 121 }

const anchorAt = (left: number, top: number, width = 28, height = 28): Box => ({
  left,
  top,
  width,
  height,
})

describe('placePopup: below or above', () => {
  it('opens below the anchor, 4px under it, when there is room', () => {
    const placement = placePopup({
      anchor: anchorAt(16, 100),
      popup: MENU,
      viewport: VIEWPORT,
    })

    expect(placement.side).toBe('bottom')
    expect(placement.top).toBe(100 + 28 + 4)
  })

  it('flips above when the pop-up does not fit below and there is more room above', () => {
    const placement = placePopup({
      anchor: anchorAt(16, 330),
      popup: MENU,
      viewport: VIEWPORT,
    })

    expect(placement.side).toBe('top')
    // Its bottom edge is 4px over the anchor.
    expect(placement.top + MENU.height).toBe(330 - 4)
  })

  it('stays below when it does not fit anywhere but there is more room below', () => {
    const placement = placePopup({
      anchor: anchorAt(16, 20),
      popup: { width: 180, height: 600 },
      viewport: VIEWPORT,
    })

    expect(placement.side).toBe('bottom')
  })

  it('opens above first when asked to, and flips below when there is no room above', () => {
    const high = placePopup({
      anchor: anchorAt(16, 300),
      popup: MENU,
      viewport: VIEWPORT,
      side: 'top',
    })
    const low = placePopup({
      anchor: anchorAt(16, 20),
      popup: MENU,
      viewport: VIEWPORT,
      side: 'top',
    })

    expect(high.side).toBe('top')
    expect(high.top).toBe(300 - 4 - MENU.height)
    expect(low.side).toBe('bottom')
    expect(low.top).toBe(20 + 28 + 4)
  })

  it('says how tall the pop-up may be here: the room on its side less the gap and the margin', () => {
    const below = placePopup({ anchor: anchorAt(16, 100), popup: MENU, viewport: VIEWPORT })
    const above = placePopup({ anchor: anchorAt(16, 330), popup: MENU, viewport: VIEWPORT })

    // 400 - 128 - 4 - 8
    expect(below.maxHeight).toBe(260)
    // 330 - 4 - 8
    expect(above.maxHeight).toBe(318)
  })

  it('puts a pop-up that is taller than its room at the margin, so that it can scroll', () => {
    const placement = placePopup({
      anchor: anchorAt(16, 300),
      popup: { width: 180, height: 900 },
      viewport: VIEWPORT,
    })

    expect(placement.side).toBe('top')
    expect(placement.maxHeight).toBe(300 - 4 - 8)
    expect(placement.top).toBe(8)
  })

  it('never reports a negative height, even when there is no room on either side', () => {
    const placement = placePopup({
      anchor: anchorAt(16, 0),
      popup: MENU,
      viewport: { width: 360, height: 10 },
    })

    expect(placement.maxHeight).toBe(0)
  })
})

describe('placePopup: start or end', () => {
  it('lines up with the start of the anchor', () => {
    const placement = placePopup({ anchor: anchorAt(24, 100), popup: MENU, viewport: VIEWPORT })

    expect(placement.align).toBe('start')
    expect(placement.left).toBe(24)
  })

  it('lines up with the end of the anchor when asked to', () => {
    const placement = placePopup({
      anchor: anchorAt(200, 100),
      popup: MENU,
      viewport: VIEWPORT,
      align: 'end',
    })

    expect(placement.align).toBe('end')
    expect(placement.left + MENU.width).toBe(200 + 28)
  })

  it('moves to the end of the anchor when its start would run out of the window', () => {
    const placement = placePopup({ anchor: anchorAt(300, 100), popup: MENU, viewport: VIEWPORT })

    expect(placement.align).toBe('end')
    expect(placement.left).toBe(300 + 28 - MENU.width)
  })

  it('moves to the start of the anchor when its end would run out of the window', () => {
    const placement = placePopup({
      anchor: anchorAt(20, 100),
      popup: MENU,
      viewport: VIEWPORT,
      align: 'end',
    })

    expect(placement.align).toBe('start')
    expect(placement.left).toBe(20)
  })

  it('keeps the margin from the edges when neither edge fits', () => {
    const wide = { width: 340, height: 100 }
    const placement = placePopup({ anchor: anchorAt(150, 100), popup: wide, viewport: VIEWPORT })

    // Its right edge is at the margin.
    expect(placement.left).toBe(360 - 8 - 340)
    // And a pop-up wider than the window simply stays at the left margin.
    const wider = { width: 500, height: 50 }
    expect(placePopup({ anchor: anchorAt(150, 100), popup: wider, viewport: VIEWPORT }).left).toBe(
      8,
    )
  })

  it('keeps the right margin too', () => {
    const placement = placePopup({
      anchor: anchorAt(330, 100),
      popup: { width: 150, height: 50 },
      viewport: VIEWPORT,
      align: 'end',
    })

    expect(placement.left + 150).toBeLessThanOrEqual(360 - 8)
    expect(placement.left).toBeGreaterThanOrEqual(8)
  })
})

describe('placePopup: the options', () => {
  it('takes the gap and the margin that it is given', () => {
    const placement = placePopup({
      anchor: anchorAt(16, 100),
      popup: MENU,
      viewport: VIEWPORT,
      gap: 10,
      margin: 20,
    })

    expect(placement.top).toBe(100 + 28 + 10)
    expect(placement.left).toBe(20)
    expect(placement.maxHeight).toBe(400 - 128 - 10 - 20)
  })
})
