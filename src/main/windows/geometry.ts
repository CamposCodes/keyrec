import type { Point, Rectangle, Size } from 'electron'
import type { PillEdge } from '../../shared/settingsSchema'
import { PILL_TOP_GAP, type PillGrowth } from './sizes'

// The geometry of the pop-up (UI-05): where it goes, and how a place is remembered. Pure functions
// over rectangles and points in DIPs, so every rule is tested with made-up displays and nothing here
// needs Electron at run time.
//
// The pop-up is placed by its anchor, the point at the middle of its top edge. A window's bounds are
// always worked out from an anchor and a size, inside the work area of its display, which is the part
// of the display that is not under the menu bar, the Dock or the taskbar.
//
// A panel is centred in the work area, both ways (`centreAnchor`). The pill hangs from the middle of
// the top edge of the work area, 12px down, or sits 12px above its bottom edge, as the setting
// `window.pillEdge` says (`pillAnchor`), or it is where a person dragged it. That place is remembered
// with the size of the work area and the scale of the display, and it is used again only while both
// are the same and the whole pill still fits in the work area (`validStoredAnchor`). A pill in the
// upper half of its work area grows down for its menu and toasts, one in the lower half grows up
// (`pillGrowth`). `clampInto` is the last safety net, for a pill whose window grew past the work area
// all the same (a short work area, or a pill right at the middle).

/**
 * A remembered place: the anchor, as an offset from the top left of the work area of its display, and
 * the size of that work area and the display's scale when it was saved. Older entries have no size or
 * scale, and are not used.
 */
export interface Position {
  readonly x: number
  readonly y: number
  readonly areaWidth?: number | undefined
  readonly areaHeight?: number | undefined
  readonly scale?: number | undefined
}

/** The anchor of a window: the middle of its top edge. */
export function anchorOf(bounds: Rectangle): Point {
  return { x: bounds.x + bounds.width / 2, y: bounds.y }
}

/** The window of `size` that hangs from `anchor`, in whole pixels. */
export function boundsFor(anchor: Point, size: Size): Rectangle {
  return {
    x: Math.round(anchor.x - size.width / 2),
    y: Math.round(anchor.y),
    width: size.width,
    height: size.height,
  }
}

function clampAxis(start: number, length: number, areaStart: number, areaLength: number): number {
  // A window longer than the area cannot fit. Its start goes to the start of the area, which keeps
  // the top edge and the left edge (where the header and the drag region are) on screen.
  if (length >= areaLength) return areaStart
  return Math.min(Math.max(start, areaStart), areaStart + areaLength - length)
}

/** `bounds`, moved (never resized) to lie inside `area` as far as its size allows. */
export function clampInto(bounds: Rectangle, area: Rectangle): Rectangle {
  return {
    x: clampAxis(bounds.x, bounds.width, area.x, area.width),
    y: clampAxis(bounds.y, bounds.height, area.y, area.height),
    width: bounds.width,
    height: bounds.height,
  }
}

export function containsPoint(rectangle: Rectangle, point: Point): boolean {
  return (
    point.x >= rectangle.x &&
    point.x < rectangle.x + rectangle.width &&
    point.y >= rectangle.y &&
    point.y < rectangle.y + rectangle.height
  )
}

/** Whether two rectangles differ by at most `tolerance` pixels in every number. */
export function nearlyEqual(a: Rectangle, b: Rectangle, tolerance = 1): boolean {
  return (
    Math.abs(a.x - b.x) <= tolerance &&
    Math.abs(a.y - b.y) <= tolerance &&
    Math.abs(a.width - b.width) <= tolerance &&
    Math.abs(a.height - b.height) <= tolerance
  )
}

/** A rectangle that has an area. A tray icon that the system cannot place reports 0 by 0. */
export function hasArea(rectangle: Rectangle): boolean {
  return rectangle.width > 0 && rectangle.height > 0
}

// ---------------------------------------------------------------------------------------------
// Where a window opens
// ---------------------------------------------------------------------------------------------

/** The anchor of a window of `size` centred in `area`, both ways. */
export function centreAnchor(area: Rectangle, size: Size): Point {
  return { x: area.x + area.width / 2, y: area.y + Math.round((area.height - size.height) / 2) }
}

/** The edge of the work area that the pill sits at by default: the setting `window.pillEdge`. */
export type { PillEdge }

const PILL_EDGE_Y: Readonly<Record<PillEdge, (area: Rectangle, size: Size) => number>> = {
  top: (area) => area.y + PILL_TOP_GAP,
  // The anchor is the top of the pill, so the pill's own height goes above the gap.
  bottom: (area, size) => area.y + area.height - PILL_TOP_GAP - size.height,
}

/**
 * The pill's default: the horizontal centre of the work area, at `edge`. At the top it hangs 12px
 * below the top of the work area; at the bottom its lower edge is 12px above the bottom of the work
 * area, which is the top of the taskbar. `size` is the pill's own size, without the room for its menu
 * or its toasts.
 */
export function pillAnchor(area: Rectangle, size: Size, edge: PillEdge = 'top'): Point {
  return { x: area.x + area.width / 2, y: PILL_EDGE_Y[edge](area, size) }
}

/**
 * Which way the window of the pill at `pill` (its own bounds, without any room) grows for its menu
 * and its toasts: `down` while the pill's centre is in the upper half of `area`, `up` once it is in
 * the lower half, so that what opens has the larger half of the work area to open into. A pill right
 * at the middle grows down, as the design draws it.
 */
export function pillGrowth(pill: Rectangle, area: Rectangle): PillGrowth {
  return pill.y + pill.height / 2 > area.y + area.height / 2 ? 'up' : 'down'
}

/** Whether `inner` lies entirely inside `outer`. */
export function containsRectangle(outer: Rectangle, inner: Rectangle): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  )
}

// ---------------------------------------------------------------------------------------------
// What the settings remember
// ---------------------------------------------------------------------------------------------

/**
 * The settings schema keeps a position as two whole numbers between these. A real desktop never gets
 * near them, so a value that would exceed them is a window that is lost, and is pulled back.
 */
export const STORED_LIMIT = 100_000

function limited(value: number): number {
  return Math.max(-STORED_LIMIT, Math.min(STORED_LIMIT, Math.round(value)))
}

/** The part of a display that a remembered position is checked against. */
export interface DisplayMetrics {
  readonly workArea: Rectangle
  readonly scaleFactor: number
}

/**
 * An anchor as a remembered position: relative to the work area, so a rearranged desktop is fine,
 * with the size of the work area and the scale of the display at that moment.
 */
export function toStored(anchor: Point, display: DisplayMetrics): Position {
  const area = display.workArea
  return {
    x: limited(anchor.x - area.x),
    y: limited(anchor.y - area.y),
    areaWidth: area.width,
    areaHeight: area.height,
    scale: display.scaleFactor,
  }
}

/** The anchor that a remembered position stands for, on the work area it is read against. */
export function fromStored(position: Position, area: Rectangle): Point {
  return { x: area.x + position.x, y: area.y + position.y }
}

/**
 * The anchor of a remembered position, if it still holds on `display`: it says the size of the work
 * area and the scale it was saved with, both are the same now, and a window of `size` hung from it
 * lies entirely inside the work area. Otherwise `undefined`, and the caller uses its default.
 */
export function validStoredAnchor(
  position: Position | undefined,
  display: DisplayMetrics,
  size: Size,
): Point | undefined {
  if (position === undefined) return undefined
  const { areaWidth, areaHeight, scale } = position
  if (areaWidth === undefined || areaHeight === undefined || scale === undefined) return undefined
  const area = display.workArea
  if (areaWidth !== area.width || areaHeight !== area.height) return undefined
  if (Math.abs(scale - display.scaleFactor) > 1e-6) return undefined
  const anchor = fromStored(position, area)
  return containsRectangle(area, boundsFor(anchor, size)) ? anchor : undefined
}

/**
 * `positions` with `position` set for `displayId`, kept to `max` displays. Positions of displays
 * that are not connected are what goes first, so that a laptop that is undocked keeps the place it
 * had on the monitor at the desk, until the list really is full. The display being written is never
 * the one that goes.
 *
 * (Object keys that look like whole numbers are ordered by value, not by when they were added, so
 * there is no "oldest" to drop.)
 */
export function rememberPosition(
  positions: Readonly<Record<string, Position>>,
  displayId: string,
  position: Position,
  connected: ReadonlySet<string>,
  max: number,
): Record<string, Position> {
  const next: Record<string, Position> = { ...positions, [displayId]: position }
  let excess = Object.keys(next).length - max
  for (const key of Object.keys(next)) {
    if (excess <= 0) break
    if (key === displayId || connected.has(key)) continue
    Reflect.deleteProperty(next, key)
    excess -= 1
  }
  for (const key of Object.keys(next)) {
    if (excess <= 0) break
    if (key === displayId) continue
    Reflect.deleteProperty(next, key)
    excess -= 1
  }
  return next
}
