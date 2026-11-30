import type { Rectangle } from 'electron'
import { describe, expect, it } from 'vitest'
import {
  anchorOf,
  boundsFor,
  clampInto,
  containsPoint,
  cornerAnchor,
  fromStored,
  hasArea,
  nearlyEqual,
  pillAnchor,
  rememberPosition,
  STORED_LIMIT,
  toStored,
  trayAnchor,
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

describe('where a window opens with nothing to point at', () => {
  it('goes to the bottom right on Windows, above the taskbar, 8px from the edges', () => {
    const anchor = cornerAnchor('win32', WORK, PANEL)
    expect(boundsFor(anchor, PANEL)).toEqual({
      x: 1920 - 8 - 360,
      y: 1040 - 8 - 236,
      width: 360,
      height: 236,
    })
  })

  it.each(['darwin', 'linux'])(
    'goes to the top right on %s, under the menu bar or panel',
    (platform) => {
      const anchor = cornerAnchor(platform, { x: 0, y: 25, width: 1440, height: 875 }, PANEL)
      expect(boundsFor(anchor, PANEL)).toEqual({
        x: 1440 - 8 - 360,
        y: 25 + 8,
        width: 360,
        height: 236,
      })
    },
  )

  it('puts the pill at the top centre, 12px below the top of the work area', () => {
    expect(pillAnchor(WORK)).toEqual({ x: 960, y: 12 })
    expect(boundsFor(pillAnchor({ x: 0, y: 25, width: 1440, height: 875 }), PILL)).toEqual({
      x: 596,
      y: 37,
      width: 248,
      height: 48,
    })
  })

  it('follows a work area that is not at the origin', () => {
    const area: Rectangle = { x: 1920, y: 0, width: 1280, height: 1024 }
    expect(pillAnchor(area)).toEqual({ x: 2560, y: 12 })
    expect(cornerAnchor('win32', area, PANEL).x).toBe(1920 + 1280 - 8 - 180)
  })
})

describe('trayAnchor', () => {
  it('opens under an icon in the top half of the display (the menu bar), 8px away', () => {
    const icon: Rectangle = { x: 1300, y: 0, width: 24, height: 24 }
    const anchor = trayAnchor(icon, { x: 0, y: 25, width: 1440, height: 875 }, PANEL)
    expect(anchor).toEqual({ x: 1312, y: 32 })
  })

  it('opens above an icon in the bottom half (the taskbar), 8px away', () => {
    const icon: Rectangle = { x: 1700, y: 1048, width: 32, height: 32 }
    const anchor = trayAnchor(icon, WORK, PANEL)
    expect(anchor).toEqual({ x: 1716, y: 1048 - 8 - 236 })
    expect(boundsFor(anchor, PANEL).y + PANEL.height).toBe(1048 - 8)
  })

  it('centres on the icon, and the caller pushes the result inside the work area', () => {
    const icon: Rectangle = { x: 1890, y: 1048, width: 30, height: 32 }
    const bounds = boundsFor(trayAnchor(icon, WORK, PANEL), PANEL)
    expect(bounds.x + 180).toBe(1905)
    expect(clampInto(bounds, WORK).x).toBe(1920 - 360)
  })

  it('puts a window of another height at the same distance from the icon', () => {
    const icon: Rectangle = { x: 1700, y: 1048, width: 32, height: 32 }
    const tall = trayAnchor(icon, WORK, { width: 360, height: 480 })
    expect(tall.y + 480).toBe(1048 - 8)
  })

  it('treats an icon in the middle of the display as the bottom half', () => {
    const icon: Rectangle = { x: 100, y: 520, width: 20, height: 20 }
    expect(trayAnchor(icon, WORK, PANEL).y).toBe(520 - 8 - 236)
  })
})

describe('what the settings remember', () => {
  it('keeps an anchor relative to the work area, and gives it back on a moved one', () => {
    const area: Rectangle = { x: 1920, y: 24, width: 1280, height: 1000 }
    const stored = toStored({ x: 2400.4, y: 100 }, area)
    expect(stored).toEqual({ x: 480, y: 76 })
    expect(fromStored(stored, area)).toEqual({ x: 2400, y: 100 })
    // The same display, rearranged to another place on the desktop: the window follows it.
    const moved: Rectangle = { x: -1280, y: 0, width: 1280, height: 1000 }
    expect(fromStored(stored, moved)).toEqual({ x: -800, y: 76 })
  })

  it('keeps negative offsets of a window that was dragged partly off its display', () => {
    expect(toStored({ x: -20, y: -4 }, WORK)).toEqual({ x: -20, y: -4 })
  })

  it('pulls a lost window back inside the limits that the settings schema accepts', () => {
    expect(STORED_LIMIT).toBe(100_000)
    expect(toStored({ x: 1e9, y: -1e9 }, WORK)).toEqual({ x: 100_000, y: -100_000 })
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
