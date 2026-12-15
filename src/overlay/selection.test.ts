import { describe, expect, it } from 'vitest'
import type { Rect } from '../shared/capture/region'
import {
  ARROW_KEYS,
  BAR_GAP,
  BAR_HEIGHT,
  BAR_WIDTH,
  barAnchor,
  barPlacement,
  beginDrag,
  HINT_ROOM,
  clampInside,
  clampPoint,
  CLICK_SIZE,
  cursorFor,
  defaultBox,
  dragTo,
  fromCorners,
  GRAB_DIP,
  HANDLES,
  INITIAL_SIZE,
  isArrowKey,
  isClick,
  nudge,
  targetAt,
  type Handle,
} from './selection'

// The geometry of a selection on the overlay page (CAP-08): where a pointer lands, what each drag does,
// what the arrow keys do, and where the bar of the box goes. Pure functions over DIP, so no DOM is needed.

const SCREEN: Rect = { x: 0, y: 0, width: 1920, height: 1080 }
const BOX: Rect = { x: 400, y: 300, width: 600, height: 400 }

describe('where a pointer is on a box', () => {
  it('is on a handle within the grab distance of an edge, and on a corner within it of two', () => {
    expect(targetAt(BOX, { x: 400, y: 300 })).toBe('nw')
    expect(targetAt(BOX, { x: 1000, y: 300 })).toBe('ne')
    expect(targetAt(BOX, { x: 1000, y: 700 })).toBe('se')
    expect(targetAt(BOX, { x: 400, y: 700 })).toBe('sw')
    expect(targetAt(BOX, { x: 700, y: 300 })).toBe('n')
    expect(targetAt(BOX, { x: 1000, y: 500 })).toBe('e')
    expect(targetAt(BOX, { x: 700, y: 700 })).toBe('s')
    expect(targetAt(BOX, { x: 400, y: 500 })).toBe('w')
  })

  it('has the grab zone straddle the edge: a few DIP outside it still takes the handle', () => {
    expect(targetAt(BOX, { x: 400 - GRAB_DIP, y: 500 })).toBe('w')
    expect(targetAt(BOX, { x: 400 + GRAB_DIP, y: 500 })).toBe('w')
    expect(targetAt(BOX, { x: 400 + GRAB_DIP + 1, y: 500 })).toBe('inside')
    expect(targetAt(BOX, { x: 400 - GRAB_DIP - 1, y: 500 })).toBe('outside')
  })

  it('is inside in the middle of the box, and outside beyond the grab zone', () => {
    expect(targetAt(BOX, { x: 700, y: 500 })).toBe('inside')
    expect(targetAt(BOX, { x: 100, y: 100 })).toBe('outside')
    expect(targetAt(BOX, { x: 700, y: 900 })).toBe('outside')
    expect(targetAt(BOX, { x: 1100, y: 500 })).toBe('outside')
  })

  it('keeps the middle third of a small box for moving it, so that it is not all handle', () => {
    const small: Rect = { x: 100, y: 100, width: 24, height: 24 }
    expect(targetAt(small, { x: 112, y: 112 })).toBe('inside')
    expect(targetAt(small, { x: 100, y: 100 })).toBe('nw')
    expect(targetAt(small, { x: 124, y: 124 })).toBe('se')
  })

  it('takes the nearer edge of a box that is thin', () => {
    const thin: Rect = { x: 100, y: 100, width: 600, height: 3 }
    // Both edges are within the grab distance of the middle of a 3 DIP high box: the nearer one wins.
    expect(targetAt(thin, { x: 400, y: 100.4 })).toBe('n')
    expect(targetAt(thin, { x: 400, y: 102.6 })).toBe('s')
  })

  it('has a name of a cursor for every target', () => {
    expect(cursorFor('inside')).toBe('move')
    expect(cursorFor('outside')).toBe('crosshair')
    expect(cursorFor('n')).toBe('ns')
    expect(cursorFor('s')).toBe('ns')
    expect(cursorFor('e')).toBe('ew')
    expect(cursorFor('w')).toBe('ew')
    expect(cursorFor('nw')).toBe('nwse')
    expect(cursorFor('se')).toBe('nwse')
    expect(cursorFor('ne')).toBe('nesw')
    expect(cursorFor('sw')).toBe('nesw')
    expect(HANDLES).toHaveLength(8)
  })
})

describe('a new box', () => {
  it('is dragged out from where the pointer went down to where it is, whichever way round', () => {
    const drag = beginDrag(null, { x: 500, y: 400 }, SCREEN)
    expect(drag.kind).toBe('create')
    expect(dragTo(drag, { x: 800, y: 700 }, SCREEN)).toEqual({
      x: 500,
      y: 400,
      width: 300,
      height: 300,
    })
    expect(dragTo(drag, { x: 300, y: 250 }, SCREEN)).toEqual({
      x: 300,
      y: 250,
      width: 200,
      height: 150,
    })
  })

  it('starts as a speck at the point, so that there is something to see at once', () => {
    const drag = beginDrag(null, { x: 500, y: 400 }, SCREEN)
    expect(dragTo(drag, { x: 500, y: 400 }, SCREEN)).toEqual({
      x: 500,
      y: 400,
      width: 1,
      height: 1,
    })
  })

  it('stays inside the window, also when the pointer goes outside it', () => {
    const drag = beginDrag(null, { x: 1800, y: 1000 }, SCREEN)
    expect(dragTo(drag, { x: 5000, y: 5000 }, SCREEN)).toEqual({
      x: 1800,
      y: 1000,
      width: 120,
      height: 80,
    })
    const away = beginDrag(null, { x: -50, y: -50 }, SCREEN)
    expect(dragTo(away, { x: 100, y: 100 }, SCREEN)).toEqual({
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    })
  })

  it('is what a pointer that goes down outside an existing box starts', () => {
    expect(beginDrag(BOX, { x: 100, y: 100 }, SCREEN).kind).toBe('create')
  })

  it('stays inside the picture of a still frame, whose bounds are not the window', () => {
    const picture: Rect = { x: 0, y: 40, width: 1280, height: 720 }
    const drag = beginDrag(null, { x: 100, y: 10 }, picture)
    // The pointer went down on the bar above the picture: the box starts at its edge.
    expect(dragTo(drag, { x: 300, y: 200 }, picture)).toEqual({
      x: 100,
      y: 40,
      width: 200,
      height: 160,
    })
  })
})

describe('moving the box', () => {
  it('keeps its size and follows the pointer by what the pointer has moved', () => {
    const drag = beginDrag(BOX, { x: 700, y: 500 }, SCREEN)
    expect(drag.kind).toBe('move')
    expect(dragTo(drag, { x: 750, y: 480 }, SCREEN)).toEqual({
      x: 450,
      y: 280,
      width: 600,
      height: 400,
    })
  })

  it('does not leave the window: the box stops at its edges and keeps its size', () => {
    const drag = beginDrag(BOX, { x: 700, y: 500 }, SCREEN)
    expect(dragTo(drag, { x: 5000, y: 5000 }, SCREEN)).toEqual({
      x: 1320,
      y: 680,
      width: 600,
      height: 400,
    })
    expect(dragTo(drag, { x: -5000, y: -5000 }, SCREEN)).toEqual({
      x: 0,
      y: 0,
      width: 600,
      height: 400,
    })
  })
})

describe('resizing the box', () => {
  const handles: readonly [Handle, { x: number; y: number }, Rect][] = [
    ['e', { x: 1000, y: 500 }, { x: 400, y: 300, width: 700, height: 400 }],
    ['w', { x: 400, y: 500 }, { x: 500, y: 300, width: 500, height: 400 }],
    ['s', { x: 700, y: 700 }, { x: 400, y: 300, width: 600, height: 500 }],
    ['n', { x: 700, y: 300 }, { x: 400, y: 400, width: 600, height: 300 }],
    ['se', { x: 1000, y: 700 }, { x: 400, y: 300, width: 700, height: 500 }],
    ['nw', { x: 400, y: 300 }, { x: 500, y: 400, width: 500, height: 300 }],
    ['ne', { x: 1000, y: 300 }, { x: 400, y: 400, width: 700, height: 300 }],
    ['sw', { x: 400, y: 700 }, { x: 500, y: 300, width: 500, height: 500 }],
  ]

  it.each(handles)(
    'moves the edges of the %s handle and keeps the opposite ones',
    (handle, from, expected) => {
      const drag = beginDrag(BOX, from, SCREEN)
      expect(drag).toMatchObject({ kind: 'resize', handle })
      // Every handle is pulled by (100, 100) DIP.
      expect(dragTo(drag, { x: from.x + 100, y: from.y + 100 }, SCREEN)).toEqual(expected)
    },
  )

  it('turns the box over when a handle goes past the opposite edge', () => {
    const drag = beginDrag(BOX, { x: 1000, y: 500 }, SCREEN)
    expect(dragTo(drag, { x: 200, y: 500 }, SCREEN)).toEqual({
      x: 200,
      y: 300,
      width: 200,
      height: 400,
    })
  })

  it('leaves the other axis alone when an edge handle is dragged diagonally', () => {
    const drag = beginDrag(BOX, { x: 1000, y: 500 }, SCREEN)
    expect(dragTo(drag, { x: 1100, y: 900 }, SCREEN)).toEqual({
      x: 400,
      y: 300,
      width: 700,
      height: 400,
    })
  })

  it('stops at the edge of the window', () => {
    const drag = beginDrag(BOX, { x: 1000, y: 700 }, SCREEN)
    expect(dragTo(drag, { x: 9000, y: 9000 }, SCREEN)).toEqual({
      x: 400,
      y: 300,
      width: 1520,
      height: 780,
    })
  })
})

describe('a click', () => {
  it('is a box that has not grown past a speck', () => {
    expect(isClick({ x: 5, y: 5, width: 1, height: 1 })).toBe(true)
    expect(isClick({ x: 5, y: 5, width: 3, height: 3 })).toBe(true)
    expect(isClick({ x: 5, y: 5, width: 4, height: 1 })).toBe(false)
    expect(isClick({ x: 5, y: 5, width: 1, height: 40 })).toBe(false)
  })
})

describe('the box that a new selection starts with', () => {
  it('is 640x360 in the middle of the window', () => {
    expect(defaultBox(SCREEN, INITIAL_SIZE)).toEqual({ x: 640, y: 360, width: 640, height: 360 })
  })

  it('is smaller on a window that is small, and never more than most of it', () => {
    expect(defaultBox({ x: 0, y: 0, width: 600, height: 400 }, INITIAL_SIZE)).toEqual({
      x: 60,
      y: 40,
      width: 480,
      height: 320,
    })
  })

  it('has its top-left where it is put, and is moved back inside the window when it would stick out', () => {
    expect(defaultBox(SCREEN, CLICK_SIZE, { x: 100, y: 200 })).toEqual({
      x: 100,
      y: 200,
      width: 320,
      height: 180,
    })
    expect(defaultBox(SCREEN, CLICK_SIZE, { x: 1900, y: 1070 })).toEqual({
      x: 1600,
      y: 900,
      width: 320,
      height: 180,
    })
  })

  it('is placed in the picture of a still frame, whose bounds are not the window', () => {
    const picture: Rect = { x: 0, y: 40, width: 1280, height: 720 }
    expect(defaultBox(picture, INITIAL_SIZE)).toEqual({ x: 320, y: 220, width: 640, height: 360 })
  })
})

describe('the arrow keys', () => {
  it('names the four of them', () => {
    expect([...ARROW_KEYS]).toEqual(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'])
    expect(isArrowKey('ArrowUp')).toBe(true)
    expect(isArrowKey('Enter')).toBe(false)
    expect(isArrowKey('a')).toBe(false)
  })

  it('move the box by one DIP, or ten with Shift', () => {
    const none = { shift: false, alt: false }
    expect(nudge(BOX, 'ArrowRight', none, SCREEN)).toMatchObject({ x: 401, y: 300 })
    expect(nudge(BOX, 'ArrowLeft', none, SCREEN)).toMatchObject({ x: 399, y: 300 })
    expect(nudge(BOX, 'ArrowUp', none, SCREEN)).toMatchObject({ x: 400, y: 299 })
    expect(nudge(BOX, 'ArrowDown', { shift: true, alt: false }, SCREEN)).toMatchObject({
      x: 400,
      y: 310,
    })
    expect(nudge(BOX, 'ArrowDown', none, SCREEN)).toMatchObject({ width: 600, height: 400 })
  })

  it('resize the box on its right and bottom edges with Alt, and keep its corner', () => {
    expect(nudge(BOX, 'ArrowRight', { shift: false, alt: true }, SCREEN)).toEqual({
      x: 400,
      y: 300,
      width: 601,
      height: 400,
    })
    expect(nudge(BOX, 'ArrowUp', { shift: true, alt: true }, SCREEN)).toEqual({
      x: 400,
      y: 300,
      width: 600,
      height: 390,
    })
  })

  it('keep the box inside the window, and a resize keeps at least a DIP', () => {
    const corner: Rect = { x: 0, y: 0, width: 100, height: 100 }
    expect(nudge(corner, 'ArrowLeft', { shift: true, alt: false }, SCREEN)).toEqual(corner)
    expect(
      nudge(
        { x: 1820, y: 980, width: 100, height: 100 },
        'ArrowRight',
        { shift: true, alt: false },
        SCREEN,
      ),
    ).toEqual({ x: 1820, y: 980, width: 100, height: 100 })
    expect(
      nudge(
        { x: 1820, y: 980, width: 100, height: 100 },
        'ArrowDown',
        { shift: true, alt: true },
        SCREEN,
      ),
    ).toEqual({ x: 1820, y: 980, width: 100, height: 100 })
    expect(
      nudge({ x: 10, y: 10, width: 4, height: 4 }, 'ArrowLeft', { shift: true, alt: true }, SCREEN),
    ).toEqual({ x: 10, y: 10, width: 1, height: 4 })
  })
})

describe('the bar of the box', () => {
  const ROOM = BAR_HEIGHT + 2 * BAR_GAP

  it('hangs under the bottom-right corner of the box when there is room', () => {
    const placement = barPlacement(BOX, SCREEN)
    expect(placement).toEqual({ vertical: 'below', horizontal: 'end' })
    expect(barAnchor(BOX, placement)).toEqual({
      x: 1000,
      y: 700 + BAR_GAP,
      fromEnd: true,
      fromBottom: false,
    })
  })

  it('goes above the box when there is no room under it, and leaves the top to the hint', () => {
    const low = { ...BOX, y: 1080 - 400 - ROOM + 1 }
    expect(barPlacement(low, SCREEN).vertical).toBe('above')
    expect(barPlacement({ ...BOX, y: 1080 - 400 - ROOM }, SCREEN).vertical).toBe('below')
    const anchor = barAnchor(low, barPlacement(low, SCREEN))
    expect(anchor.y).toBe(low.y - BAR_GAP)
    expect(anchor.fromBottom).toBe(true)
  })

  it('goes inside the box, at its bottom edge, when there is no room above it either', () => {
    const tall = {
      x: 400,
      y: HINT_ROOM + ROOM - 1,
      width: 600,
      height: 1080 - (HINT_ROOM + ROOM - 1),
    }
    expect(barPlacement(tall, SCREEN).vertical).toBe('inside')
    const anchor = barAnchor(tall, barPlacement(tall, SCREEN))
    expect(anchor).toEqual({
      x: 1000 - BAR_GAP,
      y: 1080 - BAR_GAP,
      fromEnd: true,
      fromBottom: true,
    })
    // The whole screen: inside too.
    expect(barPlacement(SCREEN, SCREEN).vertical).toBe('inside')
  })

  it('starts at the left edge of the box when ending at its right edge would run off the left', () => {
    expect(barPlacement({ ...BOX, x: 0, width: BAR_WIDTH - 1 }, SCREEN).horizontal).toBe('start')
    expect(barPlacement({ ...BOX, x: 0, width: BAR_WIDTH }, SCREEN).horizontal).toBe('end')
    const narrow = { ...BOX, x: 10, width: 50 }
    expect(barAnchor(narrow, barPlacement(narrow, SCREEN))).toMatchObject({ x: 10, fromEnd: false })
  })

  it('measures from the edges of a picture that does not fill the window', () => {
    const picture: Rect = { x: 0, y: 40, width: 1280, height: 720 }
    expect(
      barPlacement({ x: 10, y: 100, width: 300, height: 660 - ROOM + 1 }, picture).vertical,
    ).toBe('inside')
    expect(barPlacement({ x: 10, y: 100, width: 300, height: 660 - ROOM }, picture).vertical).toBe(
      'below',
    )
  })
})

describe('the little helpers', () => {
  it('pulls a point inside a rectangle', () => {
    expect(clampPoint({ x: -5, y: 5000 }, SCREEN)).toEqual({ x: 0, y: 1080 })
    expect(clampPoint({ x: 10, y: 20 }, SCREEN)).toEqual({ x: 10, y: 20 })
  })

  it('makes a rectangle of two corners, whichever way round', () => {
    expect(fromCorners({ x: 30, y: 40 }, { x: 10, y: 90 })).toEqual({
      x: 10,
      y: 40,
      width: 20,
      height: 50,
    })
  })

  it('moves a rectangle inside another, and makes it smaller if it is bigger', () => {
    expect(clampInside({ x: -10, y: 2000, width: 100, height: 100 }, SCREEN)).toEqual({
      x: 0,
      y: 980,
      width: 100,
      height: 100,
    })
    expect(clampInside({ x: 5, y: 5, width: 5000, height: 5000 }, SCREEN)).toEqual(SCREEN)
  })
})
