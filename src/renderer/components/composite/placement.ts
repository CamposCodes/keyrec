/**
 * Where a pop-up (a menu, the list of a select) goes against the element that opened it (UI-12).
 * Plain functions over rectangles, no DOM: usePopup.ts measures and applies, this decides, and the
 * tests feed it fixtures.
 *
 * The window of the app is small (360px wide, 236 to 520px tall) and cannot show anything outside
 * itself, so a pop-up has to fit inside it: it opens below its anchor and flips above when there is
 * not room below (and more above), it lines up with the start of the anchor and moves to its end
 * when the start would run out of the window, and it never ends closer than `margin` to an edge.
 * When it is taller than the room that is left, `maxHeight` says how tall it may be: it scrolls.
 */

/** A rectangle in viewport coordinates, which is what `getBoundingClientRect()` gives. */
export interface Box {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

export interface Size {
  readonly width: number
  readonly height: number
}

/** The side of the anchor the pop-up opens on. */
export type PopupSide = 'bottom' | 'top'

/** The edge of the anchor that the pop-up lines up with: `start` is the left one in a left-to-right page. */
export type PopupAlign = 'start' | 'end'

export interface PlaceOptions {
  /** The element that opened the pop-up. */
  readonly anchor: Box
  /** The pop-up at its natural size (its content, not the size that an earlier placement cut it to). */
  readonly popup: Size
  /** The part of the window that the page occupies. */
  readonly viewport: Size
  /** The side to try first. Default `bottom`. */
  readonly side?: PopupSide
  /** The edge to line up with first. Default `start`. */
  readonly align?: PopupAlign
  /** Space between the anchor and the pop-up. Default 4. */
  readonly gap?: number
  /** Space to keep between the pop-up and the edges of the viewport. Default 8. */
  readonly margin?: number
}

export interface Placement {
  /** Position of the pop-up's top-left corner in viewport coordinates. */
  readonly left: number
  readonly top: number
  /** The side and the edge that were used, which differ from the ones asked for after a flip. */
  readonly side: PopupSide
  readonly align: PopupAlign
  /** The tallest the pop-up may be here: the room on its side. It scrolls beyond that. */
  readonly maxHeight: number
}

export const DEFAULT_GAP = 4
export const DEFAULT_MARGIN = 8

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high))
}

export function placePopup(options: PlaceOptions): Placement {
  const { anchor, popup, viewport } = options
  const gap = options.gap ?? DEFAULT_GAP
  const margin = options.margin ?? DEFAULT_MARGIN
  const preferredSide = options.side ?? 'bottom'
  const preferredAlign = options.align ?? 'start'

  // Vertical. The room on a side is what lies between the anchor and the edge, less the gap and the
  // margin. The preferred side wins when the pop-up fits there; otherwise the side with more room.
  const roomBelow = viewport.height - (anchor.top + anchor.height) - gap - margin
  const roomAbove = anchor.top - gap - margin
  const room = { bottom: roomBelow, top: roomAbove } as const
  const other: PopupSide = preferredSide === 'bottom' ? 'top' : 'bottom'
  const side =
    popup.height > room[preferredSide] && room[other] > room[preferredSide] ? other : preferredSide
  const maxHeight = Math.max(0, room[side])
  const height = Math.min(popup.height, maxHeight)
  const top = side === 'bottom' ? anchor.top + anchor.height + gap : anchor.top - gap - height

  // Horizontal. Lined up with the start of the anchor, or with its end; the other one when this one
  // runs out of the window and the other fits. A pop-up wider than the window stays at the margin.
  const anchorEnd = anchor.left + anchor.width
  const fitsAtStart = anchor.left + popup.width <= viewport.width - margin
  const fitsAtEnd = anchorEnd - popup.width >= margin
  let align = preferredAlign
  if (preferredAlign === 'start' && !fitsAtStart && fitsAtEnd) align = 'end'
  else if (preferredAlign === 'end' && !fitsAtEnd && fitsAtStart) align = 'start'
  const wanted = align === 'start' ? anchor.left : anchorEnd - popup.width
  const left = clamp(wanted, margin, viewport.width - margin - popup.width)

  return { left, top, side, align, maxHeight }
}
