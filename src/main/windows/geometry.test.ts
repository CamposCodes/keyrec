import type { Rectangle } from 'electron'
import { describe, expect, it } from 'vitest'
import {
  anchorOf,
  boundsFor,
  clampInto,
  centreAnchor,
  containsPoint,
  containsRectangle,
  fromStored,
  hasArea,
  nearlyEqual,
  pillAnchor,
  pillGrowth,
  rememberPosition,
  STORED_LIMIT,
  toStored,
  validStoredAnchor,
  type DisplayMetrics,
} from './geometry'

// The rules of where the pop-up goes, with made-up displays. A work area is the part of a display that
// the menu bar, the Dock and the taskbar leave free.

const WORK: Rectangle = { x: 0, y: 0, width: 1920, height: 1040 }
const PANEL = { width: 360, height: 236 }
const PILL = { width: 248, height: 48 }

describe('anchorOf and boundsFor', () => {
  it('use the middle of the top edge', () => {
    expect(anchorOf({ x: 100, y: 50, width: 360, height: 236 })).toEqual({ x: 280, y: 50 })
  })

  it('hang a window of any size from its anchor, in whole pixels', () => {
    expect(boundsFor({ x: 280, y: 50 }, PANEL)).toEqual({ x: 100, y: 50, width: 360, height: 236 })
    expect(boundsFor({ x: 280, y: 50 }, PILL)).toEqual({ x: 156, y: 50, width: 248, height: 48 })
    expect(boundsFor({ x: 280.5, y: 50.4 }, PILL)).toEqual({
      x: 157,
      y: 50,
      width: 248,
      height: 48,
    })
  })

  it('keep the anchor when the size changes: the centre stays', () => {
    const anchor = { x: 700, y: 80 }
    const panel = boundsFor(anchor, PANEL)
    const pill = boundsFor(anchor, PILL)
    expect(anchorOf(panel)).toEqual(anchor)
    expect(anchorOf(pill)).toEqual(anchor)
    expect(pill.y).toBe(panel.y)
  })
})

describe('clampInto', () => {
  const bounds = (x: number, y: number): Rectangle => ({ x, y, ...PANEL })

  it('leaves a window that fits alone', () => {
    expect(clampInto(bounds(100, 100), WORK)).toEqual(bounds(100, 100))
    expect(clampInto(bounds(0, 0), WORK)).toEqual(bounds(0, 0))
    expect(clampInto(bounds(1560, 804), WORK)).toEqual(bounds(1560, 804))
  })

  it.each([
    ['the left', bounds(-50, 100), bounds(0, 100)],
    ['the right', bounds(1700, 100), bounds(1560, 100)],
    ['the top', bounds(100, -30), bounds(100, 0)],
    ['the bottom', bounds(100, 900), bounds(100, 804)],
    ['the bottom right corner', bounds(5000, 5000), bounds(1560, 804)],
    ['far outside', bounds(-9000, -9000), bounds(0, 0)],
  ])('moves a window that sticks out of %s back in', (_edge, input, expected) => {
    expect(clampInto(input, WORK)).toEqual(expected)
  })

  it('never resizes', () => {
    const clamped = clampInto(bounds(5000, 5000), WORK)
    expect([clamped.width, clamped.height]).toEqual([360, 236])
  })

  it('works on a work area that is not at the origin (a display to the left, negative coordinates)', () => {
    const left: Rectangle = { x: -1280, y: 100, width: 1280, height: 1024 }
    expect(clampInto(bounds(-1500, 50), left)).toEqual(bounds(-1280, 100))
    expect(clampInto(bounds(-100, 1000), left)).toEqual(bounds(-360, 888))
  })

  it('keeps the top left corner on screen when the window is bigger than the area', () => {
    const tall = { x: 10, y: 10, width: 360, height: 520 }
    expect(clampInto(tall, { x: 0, y: 24, width: 1280, height: 400 })).toEqual({
      x: 10,
      y: 24,
      width: 360,
      height: 520,
    })
    expect(
      clampInto({ x: 700, y: 0, width: 360, height: 100 }, { x: 0, y: 0, width: 300, height: 400 })
        .x,
    ).toBe(0)
  })
})

describe('containsPoint', () => {
  it('includes the top left edges and excludes the bottom right ones, as a screen does', () => {
    const rectangle: Rectangle = { x: 10, y: 20, width: 100, height: 50 }
    expect(containsPoint(rectangle, { x: 10, y: 20 })).toBe(true)
    expect(containsPoint(rectangle, { x: 109, y: 69 })).toBe(true)
    expect(containsPoint(rectangle, { x: 110, y: 40 })).toBe(false)
    expect(containsPoint(rectangle, { x: 50, y: 70 })).toBe(false)
    expect(containsPoint(rectangle, { x: 9, y: 40 })).toBe(false)
  })
})

describe('nearlyEqual and hasArea', () => {
  const a: Rectangle = { x: 10, y: 10, width: 100, height: 100 }

  it('compares every number within a tolerance', () => {
    expect(nearlyEqual(a, a, 0)).toBe(true)
    expect(nearlyEqual(a, { ...a, x: 11, height: 99 }, 1)).toBe(true)
    expect(nearlyEqual(a, { ...a, x: 12 }, 1)).toBe(false)
    expect(nearlyEqual(a, { ...a, width: 98 }, 1)).toBe(false)
    expect(nearlyEqual(a, { ...a, y: 8 }, 2)).toBe(true)
  })

  it('defaults to one pixel', () => {
    expect(nearlyEqual(a, { ...a, y: 11 })).toBe(true)
    expect(nearlyEqual(a, { ...a, y: 12 })).toBe(false)
  })

  it('says whether a rectangle has an area', () => {
    expect(hasArea(a)).toBe(true)
    expect(hasArea({ x: 0, y: 0, width: 0, height: 0 })).toBe(false)
    expect(hasArea({ x: 0, y: 0, width: 16, height: 0 })).toBe(false)
  })
})

describe('centreAnchor', () => {
  it('centres a panel in the work area, both ways', () => {
    expect(boundsFor(centreAnchor(WORK, PANEL), PANEL)).toEqual({
      x: 780,
      y: 402,
      width: 360,
      height: 236,
    })
    expect(boundsFor(centreAnchor(WORK, { width: 360, height: 520 }), PANEL).y).toBe(260)
  })

  it('follows a work area that is not at the origin, and one under a menu bar', () => {
    const left: Rectangle = { x: -1280, y: 100, width: 1280, height: 1024 }
    expect(boundsFor(centreAnchor(left, PANEL), PANEL)).toEqual({
      x: -820,
      y: 494,
      width: 360,
      height: 236,
    })
    const mac: Rectangle = { x: 0, y: 25, width: 1440, height: 875 }
    expect(centreAnchor(mac, PANEL)).toEqual({ x: 720, y: 25 + 320 })
  })

  it('gives whole pixels for an odd room', () => {
    const anchor = centreAnchor({ x: 0, y: 0, width: 1000, height: 701 }, PANEL)
    expect(Number.isInteger(boundsFor(anchor, PANEL).y)).toBe(true)
  })
})

describe('pillAnchor', () => {
  it('puts the pill at the top centre, 12px below the top of the work area', () => {
    expect(pillAnchor(WORK, PILL)).toEqual({ x: 960, y: 12 })
    expect(pillAnchor(WORK, PILL, 'top')).toEqual({ x: 960, y: 12 })
    expect(boundsFor(pillAnchor({ x: 0, y: 25, width: 1440, height: 875 }, PILL), PILL)).toEqual({
      x: 596,
      y: 37,
      width: 248,
      height: 48,
    })
  })

  it('follows a work area that is not at the origin', () => {
    expect(pillAnchor({ x: 1920, y: 0, width: 1280, height: 1024 }, PILL)).toEqual({
      x: 2560,
      y: 12,
    })
    expect(pillAnchor({ x: -1280, y: 100, width: 1280, height: 1024 }, PILL)).toEqual({
      x: -640,
      y: 112,
    })
  })

  it('puts the pill at the bottom centre, 12px above the bottom of the work area, for the bottom edge', () => {
    // 1040 - 12 - 48: the pill's bottom edge is 12px above the taskbar.
    expect(pillAnchor(WORK, PILL, 'bottom')).toEqual({ x: 960, y: 980 })
    const placed = boundsFor(pillAnchor(WORK, PILL, 'bottom'), PILL)
    expect(placed).toEqual({ x: 836, y: 980, width: 248, height: 48 })
    expect(WORK.y + WORK.height - (placed.y + placed.height)).toBe(12)
    expect(containsRectangle(WORK, placed)).toBe(true)
  })

  it('puts the bottom pill on a work area that is not at the origin, and above a taskbar at the top', () => {
    expect(pillAnchor({ x: -1280, y: 100, width: 1280, height: 1024 }, PILL, 'bottom')).toEqual({
      x: -640,
      y: 100 + 1024 - 12 - 48,
    })
    // A taskbar at the top of the display: the work area starts at 40, and only its bottom counts.
    expect(pillAnchor({ x: 0, y: 40, width: 1920, height: 1040 }, PILL, 'bottom')).toEqual({
      x: 960,
      y: 1020,
    })
  })
})

describe('pillGrowth', () => {
  const at = (y: number) => ({ x: 836, y, width: 248, height: 48 })

  it('grows down in the upper half of the work area and up in the lower half', () => {
    expect(pillGrowth(at(12), WORK)).toBe('down')
    expect(pillGrowth(at(400), WORK)).toBe('down')
    expect(pillGrowth(at(700), WORK)).toBe('up')
    expect(pillGrowth(at(980), WORK)).toBe('up')
  })

  it('decides by the centre of the pill, and grows down right at the middle', () => {
    // The middle of the 1040px work area is 520: a pill centred there grows down.
    expect(pillGrowth(at(520 - 24), WORK)).toBe('down')
    expect(pillGrowth(at(520 - 23), WORK)).toBe('up')
  })

  it('follows a work area that is not at the origin', () => {
    const left = { x: -1280, y: 100, width: 1280, height: 1024 }
    // The middle is 100 + 512 = 612.
    expect(pillGrowth({ x: -764, y: 500, width: 248, height: 48 }, left)).toBe('down')
    expect(pillGrowth({ x: -764, y: 600, width: 248, height: 48 }, left)).toBe('up')
  })

  it('grows up for the default of the bottom edge and down for the one of the top', () => {
    expect(pillGrowth(boundsFor(pillAnchor(WORK, PILL, 'top'), PILL), WORK)).toBe('down')
    expect(pillGrowth(boundsFor(pillAnchor(WORK, PILL, 'bottom'), PILL), WORK)).toBe('up')
  })
})

describe('containsRectangle', () => {
  it('holds a rectangle that touches the edges, and not one that crosses them', () => {
    const outer: Rectangle = { x: 0, y: 0, width: 100, height: 50 }
    expect(containsRectangle(outer, outer)).toBe(true)
    expect(containsRectangle(outer, { x: 10, y: 10, width: 90, height: 40 })).toBe(true)
    expect(containsRectangle(outer, { x: 11, y: 10, width: 90, height: 40 })).toBe(false)
    expect(containsRectangle(outer, { x: -1, y: 0, width: 10, height: 10 })).toBe(false)
    expect(containsRectangle(outer, { x: 0, y: 45, width: 10, height: 10 })).toBe(false)
  })
})

describe('what the settings remember', () => {
  const PRIMARY: DisplayMetrics = { workArea: WORK, scaleFactor: 1.25 }

  it('keeps an anchor relative to the work area, with its size and the scale of the display', () => {
    const area: Rectangle = { x: 1920, y: 24, width: 1280, height: 1000 }
    const stored = toStored({ x: 2400.4, y: 100 }, { workArea: area, scaleFactor: 1.5 })
    expect(stored).toEqual({ x: 480, y: 76, areaWidth: 1280, areaHeight: 1000, scale: 1.5 })
    expect(fromStored(stored, area)).toEqual({ x: 2400, y: 100 })
    // The same display, rearranged to another place on the desktop: the window follows it.
    const moved: Rectangle = { x: -1280, y: 0, width: 1280, height: 1000 }
    expect(fromStored(stored, moved)).toEqual({ x: -800, y: 76 })
  })

  it('reads an older entry, with only x and y, the same way', () => {
    expect(fromStored({ x: 10, y: 20 }, { x: 100, y: 200, width: 1, height: 1 })).toEqual({
      x: 110,
      y: 220,
    })
  })

  it('keeps negative offsets of a window that was dragged partly off its display', () => {
    expect(toStored({ x: -20, y: -4 }, PRIMARY)).toMatchObject({ x: -20, y: -4 })
  })

  it('pulls a lost window back inside the limits that the settings schema accepts', () => {
    expect(STORED_LIMIT).toBe(100_000)
    expect(toStored({ x: 1e9, y: -1e9 }, PRIMARY)).toMatchObject({ x: 100_000, y: -100_000 })
  })
})

describe('validStoredAnchor', () => {
  const PRIMARY: DisplayMetrics = { workArea: WORK, scaleFactor: 1.25 }
  /** The pill dragged to (400, 300) on the primary display. */
  const SAVED = toStored({ x: 400, y: 300 }, PRIMARY)

  it('gives back the anchor on the same display', () => {
    expect(validStoredAnchor(SAVED, PRIMARY, PILL)).toEqual({ x: 400, y: 300 })
    // A pill that touches the edges of the work area is inside it.
    const corner = toStored({ x: 1920 - 124, y: 1040 - 48 }, PRIMARY)
    expect(validStoredAnchor(corner, PRIMARY, PILL)).toEqual({ x: 1796, y: 992 })
  })

  it('refuses nothing to remember', () => {
    expect(validStoredAnchor(undefined, PRIMARY, PILL)).toBeUndefined()
  })

  it('refuses an older entry, without the size of the work area or the scale', () => {
    expect(validStoredAnchor({ x: 400, y: 300 }, PRIMARY, PILL)).toBeUndefined()
    expect(validStoredAnchor({ ...SAVED, scale: undefined }, PRIMARY, PILL)).toBeUndefined()
    expect(validStoredAnchor({ ...SAVED, areaHeight: undefined }, PRIMARY, PILL)).toBeUndefined()
  })

  it('refuses a work area of another size', () => {
    const wider = { ...PRIMARY, workArea: { ...WORK, width: 2560 } }
    const taller = { ...PRIMARY, workArea: { ...WORK, height: 1080 } }
    expect(validStoredAnchor(SAVED, wider, PILL)).toBeUndefined()
    expect(validStoredAnchor(SAVED, taller, PILL)).toBeUndefined()
  })

  it('refuses a display at another scale', () => {
    expect(validStoredAnchor(SAVED, { ...PRIMARY, scaleFactor: 1 }, PILL)).toBeUndefined()
    expect(validStoredAnchor(SAVED, { ...PRIMARY, scaleFactor: 1.5 }, PILL)).toBeUndefined()
  })

  it('refuses a place off the display', () => {
    const off = toStored({ x: 5000, y: 5000 }, PRIMARY)
    expect(validStoredAnchor(off, PRIMARY, PILL)).toBeUndefined()
    const above = toStored({ x: 400, y: -100 }, PRIMARY)
    expect(validStoredAnchor(above, PRIMARY, PILL)).toBeUndefined()
  })

  it('refuses a place partly outside the work area: under the taskbar, or past an edge', () => {
    // The work area ends at 1040, where the taskbar starts: the pill would cover 20px of it.
    const underTaskbar = toStored({ x: 400, y: 1040 - 28 }, PRIMARY)
    expect(validStoredAnchor(underTaskbar, PRIMARY, PILL)).toBeUndefined()
    const pastLeft = toStored({ x: 100, y: 300 }, PRIMARY)
    expect(validStoredAnchor(pastLeft, PRIMARY, PILL)).toBeUndefined()
    const pastRight = toStored({ x: 1920 - 100, y: 300 }, PRIMARY)
    expect(validStoredAnchor(pastRight, PRIMARY, PILL)).toBeUndefined()
  })

  it('works on a display with a negative origin, a monitor on the left', () => {
    const left: DisplayMetrics = {
      workArea: { x: -1280, y: 100, width: 1280, height: 1024 },
      scaleFactor: 1,
    }
    const saved = toStored({ x: -640, y: 400 }, left)
    expect(saved).toMatchObject({ x: 640, y: 300 })
    expect(validStoredAnchor(saved, left, PILL)).toEqual({ x: -640, y: 400 })
    // Its place read against the primary display, which has another work area: refused.
    expect(validStoredAnchor(saved, PRIMARY, PILL)).toBeUndefined()
    // Hanging off its left edge, or above its top, which is 100px down: refused.
    expect(validStoredAnchor(toStored({ x: -1200, y: 400 }, left), left, PILL)).toBeUndefined()
    expect(validStoredAnchor(toStored({ x: -640, y: 50 }, left), left, PILL)).toBeUndefined()
  })
})

describe('rememberPosition', () => {
  const at = (x: number, y: number): { x: number; y: number } => ({ x, y })

  it('sets the position of a display, replacing the one it had', () => {
    const next = rememberPosition(
      { '1': at(1, 1), '2': at(2, 2) },
      '1',
      at(9, 9),
      new Set(['1', '2']),
      32,
    )
    expect(next).toEqual({ '1': at(9, 9), '2': at(2, 2) })
  })

  it('does not change the object it was given', () => {
    const positions = Object.freeze({ '1': at(1, 1) })
    expect(rememberPosition(positions, '2', at(2, 2), new Set(['1', '2']), 32)).toEqual({
      '1': at(1, 1),
      '2': at(2, 2),
    })
    expect(positions).toEqual({ '1': at(1, 1) })
  })

  it('keeps the places of displays that are not connected, until the list is full', () => {
    const positions = { '10': at(1, 1), '11': at(2, 2) }
    const next = rememberPosition(positions, '1', at(3, 3), new Set(['1']), 32)
    expect(Object.keys(next).sort()).toEqual(['1', '10', '11'])
  })

  it('drops the disconnected ones first when the list would be too long', () => {
    const positions = { '1': at(1, 1), '2': at(2, 2), '3': at(3, 3) }
    const next = rememberPosition(positions, '4', at(4, 4), new Set(['1', '4']), 3)
    // One has to go: display 2, the first of the two that are not connected.
    expect(next).toEqual({ '1': at(1, 1), '3': at(3, 3), '4': at(4, 4) })
  })

  it('drops the others only when every display is connected and the list is still too long', () => {
    const positions = { '1': at(1, 1), '2': at(2, 2), '3': at(3, 3) }
    const next = rememberPosition(positions, '4', at(4, 4), new Set(['1', '2', '3', '4']), 2)
    expect(Object.keys(next)).toHaveLength(2)
    expect(next['4']).toEqual(at(4, 4))
  })

  it('never drops the display that is being written', () => {
    const next = rememberPosition({ '5': at(5, 5), '6': at(6, 6) }, '9', at(9, 9), new Set(), 1)
    expect(Object.keys(next)).toEqual(['9'])
  })
})
