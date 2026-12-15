import type { Point, Rect, Size } from '../shared/capture/region'

// The geometry of a selection on the overlay page (CAP-08): where a pointer lands on a box (a handle,
// the inside, or the outside), what a drag of each kind does to the box, what the arrow keys do, and
// where the bar of the box (its size, cancel and done) goes. Pure functions over DIP of the window, so the page's component is a thin
// layer over them and every rule is tested without a DOM. What a rectangle in DIP means in physical
// pixels is src/shared/capture/region.ts, which main also uses.

/** The eight handles of a box, by the compass point of the edge or corner they are on. */
export const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const

export type Handle = (typeof HANDLES)[number]

/** What a pointer is over: a handle, the inside of the box (to move it), or the rest of the window. */
export type Target = Handle | 'inside' | 'outside'

/** How close to an edge a pointer has to be to take the handle that is on it, in DIP. */
export const GRAB_DIP = 8

/** The box that the first display starts with (DESIGN_SPEC 4.2: the prototype opens on 640x360). */
export const INITIAL_SIZE: Size = { width: 640, height: 360 }

/** The box that a click without a drag makes. */
export const CLICK_SIZE: Size = { width: 320, height: 180 }

/** A box is never made bigger than this share of the window by default. */
const DEFAULT_SHARE = 0.8

/** What an arrow key moves by, in DIP, and what it moves by with Shift held. */
export const ARROW_STEP = 1
export const ARROW_STEP_FAST = 10

/** A box as it is while it is dragged out of nothing: it has a size of at least this. */
const MIN_DRAG_DIP = 1

// ---------------------------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------------------------

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/** The point, pulled inside `bounds`. */
export function clampPoint(point: Point, bounds: Rect): Point {
  return {
    x: clamp(point.x, bounds.x, bounds.x + bounds.width),
    y: clamp(point.y, bounds.y, bounds.y + bounds.height),
  }
}

/** The rectangle that two opposite corners make, whichever way round they are. */
export function fromCorners(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  }
}

/** `rect` moved inside `bounds`, and made smaller if it is bigger than `bounds`. */
export function clampInside(rect: Rect, bounds: Rect): Rect {
  const width = Math.min(rect.width, bounds.width)
  const height = Math.min(rect.height, bounds.height)
  return {
    x: clamp(rect.x, bounds.x, bounds.x + bounds.width - width),
    y: clamp(rect.y, bounds.y, bounds.y + bounds.height - height),
    width,
    height,
  }
}

/** The box that a new selection starts with: `size`, or less, and `at` its top-left or the middle of `bounds`. */
export function defaultBox(bounds: Rect, size: Size, at?: Point): Rect {
  const width = Math.min(size.width, Math.round(bounds.width * DEFAULT_SHARE))
  const height = Math.min(size.height, Math.round(bounds.height * DEFAULT_SHARE))
  const x = at?.x ?? bounds.x + Math.round((bounds.width - width) / 2)
  const y = at?.y ?? bounds.y + Math.round((bounds.height - height) / 2)
  return clampInside({ x, y, width, height }, bounds)
}

// ---------------------------------------------------------------------------------------------
// Where a pointer is
// ---------------------------------------------------------------------------------------------

type Side = 'start' | 'end'

/** The end of `start..end` that `value` is within `grab` of (the nearer one), or none. */
function sideOf(value: number, start: number, end: number, grab: number): Side | undefined {
  const toStart = Math.abs(value - start)
  const toEnd = Math.abs(value - end)
  if (toStart > grab && toEnd > grab) return undefined
  return toStart <= toEnd ? 'start' : 'end'
}

/**
 * What `point` is over. A handle is within `grab` DIP of an edge (a corner is within it of two), but a
 * box that is small keeps the middle third of each side for moving it, so a small box is not all handle.
 */
export function targetAt(rect: Rect, point: Point, grab = GRAB_DIP): Target {
  const grabX = Math.min(grab, rect.width / 3)
  const grabY = Math.min(grab, rect.height / 3)
  const right = rect.x + rect.width
  const bottom = rect.y + rect.height
  const within =
    point.x >= rect.x - grabX &&
    point.x <= right + grabX &&
    point.y >= rect.y - grabY &&
    point.y <= bottom + grabY
  if (!within) return 'outside'

  const horizontal = sideOf(point.x, rect.x, right, grabX)
  const vertical = sideOf(point.y, rect.y, bottom, grabY)
  if (horizontal !== undefined && vertical !== undefined) {
    return `${vertical === 'start' ? 'n' : 's'}${horizontal === 'start' ? 'w' : 'e'}`
  }
  if (horizontal !== undefined) return horizontal === 'start' ? 'w' : 'e'
  if (vertical !== undefined) return vertical === 'start' ? 'n' : 's'
  return 'inside'
}

/** The CSS cursor for a target, as the name of the `cursor` of the stylesheet. */
export type CursorKind = 'crosshair' | 'move' | 'ns' | 'ew' | 'nwse' | 'nesw'

export function cursorFor(target: Target): CursorKind {
  switch (target) {
    case 'inside':
      return 'move'
    case 'n':
    case 's':
      return 'ns'
    case 'e':
    case 'w':
      return 'ew'
    case 'nw':
    case 'se':
      return 'nwse'
    case 'ne':
    case 'sw':
      return 'nesw'
    case 'outside':
      return 'crosshair'
  }
}

// ---------------------------------------------------------------------------------------------
// Dragging
// ---------------------------------------------------------------------------------------------

/** What a pointer that is down is doing to the box. */
export type Drag =
  | { readonly kind: 'create'; readonly origin: Point }
  | { readonly kind: 'move'; readonly grab: Point; readonly start: Rect }
  | { readonly kind: 'resize'; readonly handle: Handle; readonly start: Rect }

/** What a pointer that goes down at `point` starts: a new box, moving the box, or resizing it. */
export function beginDrag(rect: Rect | null, point: Point, bounds: Rect, grab = GRAB_DIP): Drag {
  if (rect !== null) {
    const target = targetAt(rect, point, grab)
    if (target === 'inside') return { kind: 'move', grab: point, start: rect }
    if (target !== 'outside') return { kind: 'resize', handle: target, start: rect }
  }
  return { kind: 'create', origin: clampPoint(point, bounds) }
}

/** The box after the pointer has moved to `point`, inside `bounds`. */
export function dragTo(drag: Drag, point: Point, bounds: Rect): Rect {
  switch (drag.kind) {
    case 'create': {
      const box = fromCorners(drag.origin, clampPoint(point, bounds))
      return {
        ...box,
        width: Math.max(box.width, MIN_DRAG_DIP),
        height: Math.max(box.height, MIN_DRAG_DIP),
      }
    }
    case 'move':
      return clampInside(
        {
          ...drag.start,
          x: drag.start.x + point.x - drag.grab.x,
          y: drag.start.y + point.y - drag.grab.y,
        },
        bounds,
      )
    case 'resize': {
      const { handle, start } = drag
      const at = clampPoint(point, bounds)
      // The edge that the handle is on follows the pointer, and the opposite one stays. Dragging past
      // the opposite edge turns the box over, as it does in every tool.
      const left = handle.includes('w') ? at.x : start.x
      const right = handle.includes('e') ? at.x : start.x + start.width
      const top = handle.includes('n') ? at.y : start.y
      const bottom = handle.includes('s') ? at.y : start.y + start.height
      return fromCorners({ x: left, y: top }, { x: right, y: bottom })
    }
  }
}

/** Whether a drag that has just ended was a click: the box has not grown past a speck. */
export function isClick(box: Rect, slop = 3): boolean {
  return box.width <= slop && box.height <= slop
}

// ---------------------------------------------------------------------------------------------
// The keyboard
// ---------------------------------------------------------------------------------------------

export const ARROW_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] as const

export type ArrowKey = (typeof ARROW_KEYS)[number]

export function isArrowKey(key: string): key is ArrowKey {
  return (ARROW_KEYS as readonly string[]).includes(key)
}

export interface Modifiers {
  /** Ten at a time. */
  readonly shift: boolean
  /** Resize instead of move: the right and bottom edges are the ones that move. */
  readonly alt: boolean
}

/**
 * The box after an arrow key: moved by a DIP (ten with Shift), or, with Alt, made wider or taller on the
 * right and bottom edges. It stays inside `bounds`, and a resize keeps at least one DIP.
 */
export function nudge(rect: Rect, key: ArrowKey, modifiers: Modifiers, bounds: Rect): Rect {
  const step = modifiers.shift ? ARROW_STEP_FAST : ARROW_STEP
  const dx = key === 'ArrowRight' ? step : key === 'ArrowLeft' ? -step : 0
  const dy = key === 'ArrowDown' ? step : key === 'ArrowUp' ? -step : 0
  if (modifiers.alt) {
    return clampInside(
      {
        ...rect,
        width: clamp(rect.width + dx, MIN_DRAG_DIP, bounds.x + bounds.width - rect.x),
        height: clamp(rect.height + dy, MIN_DRAG_DIP, bounds.y + bounds.height - rect.y),
      },
      bounds,
    )
  }
  return clampInside({ ...rect, x: rect.x + dx, y: rect.y + dy }, bounds)
}

// ---------------------------------------------------------------------------------------------
// The bar of the box
// ---------------------------------------------------------------------------------------------

// The bar (DESIGN_SPEC 4.2, point 10, 2026-12-14) is the pill of the app on the box: the size in
// DM Mono, the esc cap and the DONE cap. It hangs under the bottom-right corner of the box, the way
// the primary action of a footer sits at the right edge; with no room under the box it goes above
// it (below the hint at the top of the window), and with no room there either, inside the box.

/** The height of the bar: the pill's 48. */
export const BAR_HEIGHT = 48
/** How wide the bar can be, in DIP: the widest size (9999 × 9999) and both caps, in either language. */
export const BAR_WIDTH = 260
/** Space between the box and the bar, and between the bar and the edge of the window. */
export const BAR_GAP = 8
/** The top of the window that the hint keeps: 16 above it, 32 for it, 16 under it. */
export const HINT_ROOM = 64

export interface BarPlacement {
  /** Under the box, above it, or inside it at its bottom edge when there is no room outside. */
  readonly vertical: 'below' | 'above' | 'inside'
  /** Ending at the right edge of the box, or starting at its left edge when that would run off. */
  readonly horizontal: 'end' | 'start'
}

/** Where the bar goes, so that it is on screen whatever the box. */
export function barPlacement(rect: Rect, bounds: Rect): BarPlacement {
  const room = BAR_HEIGHT + 2 * BAR_GAP
  const roomBelow = bounds.y + bounds.height - (rect.y + rect.height)
  const roomAbove = rect.y - bounds.y - HINT_ROOM
  const vertical = roomBelow >= room ? 'below' : roomAbove >= room ? 'above' : 'inside'
  const horizontal = rect.x + rect.width - BAR_WIDTH >= bounds.x ? 'end' : 'start'
  return { vertical, horizontal }
}

/** The corner of the box that the bar hangs from, and which way it is pulled from there. */
export interface BarAnchor extends Point {
  /** The bar is moved left by its own width (it ends at x). */
  readonly fromEnd: boolean
  /** The bar is moved up by its own height (it ends at y). */
  readonly fromBottom: boolean
}

export function barAnchor(rect: Rect, placement: BarPlacement): BarAnchor {
  const fromEnd = placement.horizontal === 'end'
  const bottom = rect.y + rect.height
  const y =
    placement.vertical === 'below'
      ? bottom + BAR_GAP
      : placement.vertical === 'above'
        ? rect.y - BAR_GAP
        : bottom - BAR_GAP
  // Inside the box the bar keeps BAR_GAP from its edges, as it does outside.
  const inset = placement.vertical === 'inside' ? BAR_GAP : 0
  return {
    x: fromEnd ? rect.x + rect.width - inset : rect.x + inset,
    y,
    fromEnd,
    fromBottom: placement.vertical !== 'below',
  }
}
