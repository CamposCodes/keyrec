// Region geometry (CAP-08): the maths between what a person selects on the screen and what a
// recording crops, and between a recorded region and the line that is drawn around it. Pure
// functions, and this file imports nothing, so that main (src/main/capture/region.ts), the overlay
// page (src/overlay) and the crop pipeline (CAP-10, src/capture-renderer) all load the one copy and
// cannot disagree about a pixel.
//
// Three spaces are in play, and keeping them apart is the whole job:
//
//   DIP     device independent pixels: what the page and the window system count in, one unit being
//           1/scaleFactor of a physical pixel. A display's `bounds` are in DIP, and so is every
//           coordinate of the overlay page. On a mixed-DPI desk one DIP is a different number of
//           physical pixels on each display, which is why a selection is always kept relative to the
//           display it was made on and never in a desktop-wide coordinate.
//   pixels  physical pixels of one display, origin at its top-left. A full capture of a display is
//           this big, and a recorded region is a rectangle of it. This is the unit of
//           `CaptureRegion`, and what CAP-10 crops by.
//   still   the pixels of a still frame, where there is no display to ask (a Wayland session, see
//           `stillRectToCaptureRegion`). Same unit as pixels, with the frame as the "display".
//
// Even sizes. A recording is VP9 (or H.264 for an MP4 export) in 4:2:0, whose chroma planes are half
// the size of the luma plane: the crop reads `VideoFrame` rectangles whose offset has to be aligned to
// that, and the encoders want even sizes. So a region has an even `x`, `y`, `width` and `height`.
// Each EDGE is snapped to the nearest even pixel (and not the size alone), which keeps all four even
// and moves no edge by more than one pixel from where the person put it.
//
// Where the numbers come from. `scaleFactor` is Electron's `Display.scaleFactor`. A display's pixel
// size is its DIP size times that, rounded: Windows reports DIP bounds that are themselves rounded
// (2560 pixels at 175% is 1463 DIP), so the product can be off by a pixel from the real resolution
// of an unusual display. The region carries the size it was made against (`displayWidth`,
// `displayHeight`), so the crop can scale a region to a frame of another size instead of trusting
// that the two agree. The crop also clamps, and a region never goes past the even pixels of its own
// display.

export interface Point {
  readonly x: number
  readonly y: number
}

export interface Size {
  readonly width: number
  readonly height: number
}

export interface Rect extends Point, Size {}

/**
 * The smallest region that is worth recording, in physical pixels, on each side. A smaller one is
 * nearly always a click that moved a little, and the encoders and the hardware H.264 encoders of
 * the MP4 export have limits of their own below this size.
 */
export const MIN_REGION_PX = 32

/**
 * How far clear of the recorded area the border of the recording frame is drawn, in physical
 * pixels: between the area and the inner edge of the line. The border sits OUTSIDE the region, so
 * that the crop leaves it out of the video on every system, including those where a window cannot
 * be kept out of a capture (ScreenCaptureKit does not honour `setContentProtection`, see
 * docs/plan/CHANGE-REQUESTS.md "From UI-05", and Linux has no such call). Content protection stays
 * on where it works, as a second layer.
 */
export const FRAME_CLEARANCE_PX = 2

/** The width of the line of the recording frame, in DIP. It is drawn by CSS, which owns the look. */
export const FRAME_LINE_DIP = 1

// ---------------------------------------------------------------------------------------------
// Even pixels
// ---------------------------------------------------------------------------------------------

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/** The greatest even whole number that is not above `value`. */
export function evenFloor(value: number): number {
  return Math.floor(value / 2) * 2
}

/** The nearest even whole number. A value halfway between two goes up. */
export function evenRound(value: number): number {
  return Math.round(value / 2) * 2
}

// ---------------------------------------------------------------------------------------------
// DIP to pixels
// ---------------------------------------------------------------------------------------------

/** What a display is, as far as this file needs: the size of its `bounds` in DIP, and its scale. */
export interface DisplayMetrics {
  /** Electron's `Display.id`. It is what `desktopCapturer` names as `display_id` (as a string). */
  readonly id: number
  /** The width of the display's `bounds`, in DIP. */
  readonly width: number
  /** The height of the display's `bounds`, in DIP. */
  readonly height: number
  /** Physical pixels per DIP. */
  readonly scaleFactor: number
}

/** The size of a display in physical pixels: its DIP size times its scale, rounded. */
export function displayPixelSize(display: Omit<DisplayMetrics, 'id'>): Size {
  return {
    width: Math.round(display.width * display.scaleFactor),
    height: Math.round(display.height * display.scaleFactor),
  }
}

/**
 * Puts a rectangle of pixels on even pixels, inside `bounds`: each of the four edges goes to the
 * nearest even pixel, and then into the even part of `bounds` (an odd last row or column of a display
 * cannot be part of a region). The result is empty (width or height 0) when `rect` has nothing inside
 * `bounds`. Non-finite numbers count as 0.
 */
export function snapToEvenPixels(rect: Rect, bounds: Size): Rect {
  const maxX = evenFloor(Math.max(0, finiteOr(bounds.width, 0)))
  const maxY = evenFloor(Math.max(0, finiteOr(bounds.height, 0)))
  const left = finiteOr(rect.x, 0)
  const top = finiteOr(rect.y, 0)
  const x0 = clamp(evenRound(left), 0, maxX)
  const y0 = clamp(evenRound(top), 0, maxY)
  const x1 = clamp(evenRound(left + finiteOr(rect.width, 0)), x0, maxX)
  const y1 = clamp(evenRound(top + finiteOr(rect.height, 0)), y0, maxY)
  // `+ 0` turns a negative zero, which `Math.round` can make of -0.2, into a plain zero.
  return { x: x0 + 0, y: y0 + 0, width: x1 - x0, height: y1 - y0 }
}

/**
 * What the recording crops: a rectangle of the physical pixels of one display (or of a still frame),
 * with the numbers that say what it was measured against. Every field of the rectangle is an even
 * whole number, `x` and `y` are counted from the top-left of the display, and the rectangle is inside
 * `displayWidth` by `displayHeight`. CAP-10 crops by it, and the recording frame is drawn from it.
 */
export interface CaptureRegion {
  /**
   * `Display.id` of the display the region is on, or `null` for a region chosen on a still frame
   * (a Wayland session), which has no display to name: the stream that the frame came from is the
   * only thing it refers to.
   */
  readonly displayId: number | null
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  /**
   * The size, in physical pixels, of what `x`, `y`, `width` and `height` are counted in: the display
   * as the selection saw it, or the still frame. A crop of a frame of another size scales by the
   * ratio of the two.
   */
  readonly displayWidth: number
  readonly displayHeight: number
  /** Physical pixels per DIP of the display when the region was made. 1 for a still frame. */
  readonly scaleFactor: number
}

/**
 * The region for a rectangle that is in DIP and relative to the top-left of `display`: the point
 * of the display's `bounds`, not of the desktop. DIP to pixels is the scale factor, and the edges
 * go to even pixels (see the top of this file). Anything outside the display is cut off.
 */
export function displayRectToCaptureRegion(display: DisplayMetrics, rect: Rect): CaptureRegion {
  const scale = display.scaleFactor
  const pixels = displayPixelSize(display)
  const snapped = snapToEvenPixels(
    {
      x: rect.x * scale,
      y: rect.y * scale,
      width: rect.width * scale,
      height: rect.height * scale,
    },
    pixels,
  )
  return {
    displayId: display.id,
    ...snapped,
    displayWidth: pixels.width,
    displayHeight: pixels.height,
    scaleFactor: scale,
  }
}

/**
 * The region for a rectangle that is in the pixels of a still frame `still` big (what a Wayland
 * session selects on, see `containFit`). There is no display and no scale: the frame is the display.
 */
export function stillRectToCaptureRegion(still: Size, rect: Rect): CaptureRegion {
  return {
    displayId: null,
    ...snapToEvenPixels(rect, still),
    displayWidth: still.width,
    displayHeight: still.height,
    scaleFactor: 1,
  }
}

/** Whether a region is big enough to record (`MIN_REGION_PX` on each side). */
export function isRecordable(region: Pick<CaptureRegion, 'width' | 'height'>): boolean {
  return region.width >= MIN_REGION_PX && region.height >= MIN_REGION_PX
}

/**
 * A region as DIP of its display, relative to the display's top-left: where the person sees it on
 * the screen. `scaleFactor` is the display's scale now, which can differ from the one the region was
 * made with if the person changed the scaling of that display since.
 */
export function regionToDipRect(region: CaptureRegion, scaleFactor = region.scaleFactor): Rect {
  return {
    x: region.x / scaleFactor,
    y: region.y / scaleFactor,
    width: region.width / scaleFactor,
    height: region.height / scaleFactor,
  }
}

// ---------------------------------------------------------------------------------------------
// The recording frame
// ---------------------------------------------------------------------------------------------

/**
 * The border box of the line drawn around a recorded region, in DIP and relative to the display:
 * the region, grown by `FRAME_CLEARANCE_PX` on every side (converted to DIP at `scaleFactor`, so
 * that the gap is the same number of real pixels on every display) and by the line's own width, which
 * the line takes from the inside of its box. So the line is outside the region by construction.
 */
export function frameOutline(region: CaptureRegion, scaleFactor = region.scaleFactor): Rect {
  const dip = regionToDipRect(region, scaleFactor)
  const grow = FRAME_CLEARANCE_PX / scaleFactor + FRAME_LINE_DIP
  return {
    x: dip.x - grow,
    y: dip.y - grow,
    width: dip.width + 2 * grow,
    height: dip.height + 2 * grow,
  }
}

// ---------------------------------------------------------------------------------------------
// A still frame in a window
// ---------------------------------------------------------------------------------------------

/**
 * How a picture is laid out in a window that is a different shape: the biggest copy of it that fits,
 * centred (`object-fit: contain`). `x`, `y`, `width` and `height` are where it is, in the window's
 * DIP, and `scale` is DIP per picture pixel.
 */
export interface Fit extends Rect {
  readonly scale: number
}

/** `content` (a picture, in pixels) laid out in `viewport` (a window, in DIP). */
export function containFit(viewport: Size, content: Size): Fit {
  if (!(content.width > 0) || !(content.height > 0)) {
    return { x: 0, y: 0, width: viewport.width, height: viewport.height, scale: 1 }
  }
  const scale = Math.min(viewport.width / content.width, viewport.height / content.height)
  const width = content.width * scale
  const height = content.height * scale
  return {
    x: (viewport.width - width) / 2,
    y: (viewport.height - height) / 2,
    width,
    height,
    scale,
  }
}

/** A rectangle of the window (DIP) as a rectangle of the picture laid out in it (pixels). */
export function viewportRectToContentRect(rect: Rect, fit: Fit): Rect {
  return {
    x: (rect.x - fit.x) / fit.scale,
    y: (rect.y - fit.y) / fit.scale,
    width: rect.width / fit.scale,
    height: rect.height / fit.scale,
  }
}

/** The other way: a rectangle of the picture (pixels) as a rectangle of the window (DIP). */
export function contentRectToViewportRect(rect: Rect, fit: Fit): Rect {
  return {
    x: rect.x * fit.scale + fit.x,
    y: rect.y * fit.scale + fit.y,
    width: rect.width * fit.scale,
    height: rect.height * fit.scale,
  }
}
