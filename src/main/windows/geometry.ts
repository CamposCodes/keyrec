import type { Point, Rectangle, Size } from 'electron'
import { PILL_TOP_GAP, SCREEN_GAP, TRAY_GAP } from './sizes'

// The geometry of the pop-up (UI-05): where it goes, and how a place is remembered. Pure functions
// over rectangles and points in DIPs, so every rule is tested with made-up displays and nothing here
// needs Electron at run time.
//
// The pop-up is placed by its anchor, the point at the middle of its top edge. A change of size
// keeps the anchor (DESIGN_SPEC 5: "keeping the top-center anchor"), and an anchor is what the
// settings remember. A window's bounds are always worked out from an anchor and a size, then pushed
// back inside the work area of its display, which is the part of the display that is not under the
// menu bar, the Dock or the taskbar.

/** A remembered place: the anchor, as an offset from the top left of the work area of its display. */
export interface Position {
  readonly x: number
  readonly y: number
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
// Where a window opens when nobody has put it anywhere
// ---------------------------------------------------------------------------------------------

/**
 * The corner of the work area where the tray usually is, for a pop-up that was opened without a tray
 * icon to point at (a hotkey, or the first start). On Windows the notification area is at the bottom
 * right, so the window sits above the taskbar. On macOS and Linux the menu bar or the top panel is
 * at the top, and its status icons are at the right.
 */
export function cornerAnchor(platform: string, area: Rectangle, size: Size): Point {
  const x = area.x + area.width - SCREEN_GAP - size.width / 2
  const y =
    platform === 'win32' ? area.y + area.height - SCREEN_GAP - size.height : area.y + SCREEN_GAP
  return { x, y }
}

/** The pill's own default: the top centre of the work area, a little below the menu bar. */
export function pillAnchor(area: Rectangle): Point {
  return { x: area.x + area.width / 2, y: area.y + PILL_TOP_GAP }
}

/**
 * Under the tray icon when the icon is in the top half of its display (the macOS menu bar), above it
 * when it is in the bottom half (the Windows taskbar), 8px apart either way and centred on the icon.
 * Pushing the result inside the work area is the caller's job (`clampInto`).
 */
export function trayAnchor(tray: Rectangle, area: Rectangle, size: Size): Point {
  const iconMiddle = tray.y + tray.height / 2
  const inTopHalf = iconMiddle < area.y + area.height / 2
  return {
    x: tray.x + tray.width / 2,
    y: inTopHalf ? tray.y + tray.height + TRAY_GAP : tray.y - TRAY_GAP - size.height,
  }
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

/** An anchor as a remembered position: relative to the work area, so a rearranged desktop is fine. */
export function toStored(anchor: Point, area: Rectangle): Position {
  return { x: limited(anchor.x - area.x), y: limited(anchor.y - area.y) }
}

/** The anchor that a remembered position stands for, on the work area it is read against. */
export function fromStored(position: Position, area: Rectangle): Point {
  return { x: area.x + position.x, y: area.y + position.y }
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
