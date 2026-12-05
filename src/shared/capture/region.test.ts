import { describe, expect, it } from 'vitest'
import {
  containFit,
  contentRectToViewportRect,
  displayPixelSize,
  displayRectToCaptureRegion,
  evenFloor,
  evenRound,
  FRAME_CLEARANCE_PX,
  FRAME_LINE_DIP,
  frameOutline,
  isRecordable,
  MIN_REGION_PX,
  regionToDipRect,
  snapToEvenPixels,
  stillRectToCaptureRegion,
  viewportRectToContentRect,
  type CaptureRegion,
  type DisplayMetrics,
  type Fit,
  type Rect,
} from './region'

// CAP-08, "Unit tests for DIP to px and even-dimension rounding over mixed-DPI display fixtures".
// The fixtures are real desks: what Electron reports for a display is its `bounds` in DIP and its
// `scaleFactor`, and the physical resolution is what the capture of that display measures. The
// expected numbers below are worked out by hand from the rule in the header of region.ts (each edge
// to the nearest even pixel, halfway going up), and not by calling the function again.

interface Fixture {
  readonly name: string
  readonly display: DisplayMetrics
  /** What a full capture of the display measures: the real resolution of the panel. */
  readonly resolution: { readonly width: number; readonly height: number }
}

const FIXTURES: readonly Fixture[] = [
  {
    name: '1920x1080 at 100%',
    display: { id: 1, width: 1920, height: 1080, scaleFactor: 1 },
    resolution: { width: 1920, height: 1080 },
  },
  {
    name: '2560x1440 at 125% (a Windows laptop: 2048x1152 DIP)',
    display: { id: 2, width: 2048, height: 1152, scaleFactor: 1.25 },
    resolution: { width: 2560, height: 1440 },
  },
  {
    name: '3840x2160 at 150% (2560x1440 DIP)',
    display: { id: 3, width: 2560, height: 1440, scaleFactor: 1.5 },
    resolution: { width: 3840, height: 2160 },
  },
  {
    // 3840 / 1.75 = 2194.29 and 2160 / 1.75 = 1234.29. Windows reports the DIP size rounded up to
    // enclose the display, so the product is a pixel over: 3841.25 and 2161.25.
    name: '3840x2160 at 175% (2195x1235 DIP, rounded up)',
    display: { id: 4, width: 2195, height: 1235, scaleFactor: 1.75 },
    resolution: { width: 3840, height: 2160 },
  },
  {
    name: '3024x1964 at 200% (a MacBook Pro 14", 1512x982 points)',
    display: { id: 5, width: 1512, height: 982, scaleFactor: 2 },
    resolution: { width: 3024, height: 1964 },
  },
  {
    name: '2736x1824 at 200% (a Surface, 1368x912 DIP)',
    display: { id: 6, width: 1368, height: 912, scaleFactor: 2 },
    resolution: { width: 2736, height: 1824 },
  },
  {
    name: '1080x1920 at 100% (a portrait monitor)',
    display: { id: 7, width: 1080, height: 1920, scaleFactor: 1 },
    resolution: { width: 1080, height: 1920 },
  },
]

/** One display of the fixtures, by the number that its name starts with in the list above (1 to 7). */
function displayOf(id: number): DisplayMetrics {
  const found = FIXTURES.find((fixture) => fixture.display.id === id)
  if (found === undefined) throw new Error(`there is no fixture display ${id}`)
  return found.display
}

// A small deterministic generator (mulberry32), so that the sweeps below are the same on every run.
function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const isEvenInteger = (value: number): boolean => Number.isInteger(value) && value % 2 === 0

function expectEvenRegion(region: Pick<CaptureRegion, 'x' | 'y' | 'width' | 'height'>): void {
  for (const [name, value] of Object.entries({
    x: region.x,
    y: region.y,
    width: region.width,
    height: region.height,
  })) {
    expect(isEvenInteger(value), `${name} = ${value} is an even whole number`).toBe(true)
    // `Object.is(-0, 0)` is false, and a -0 fails a deep equal against a plain 0.
    expect(Object.is(value, -0), `${name} is not a negative zero`).toBe(false)
  }
}

function expectFit(actual: Fit, expected: Fit): void {
  expect(actual.x).toBeCloseTo(expected.x, 9)
  expect(actual.y).toBeCloseTo(expected.y, 9)
  expect(actual.width).toBeCloseTo(expected.width, 9)
  expect(actual.height).toBeCloseTo(expected.height, 9)
  expect(actual.scale).toBeCloseTo(expected.scale, 12)
}

describe('evenFloor and evenRound', () => {
  it.each([
    [0, 0, 0],
    [1, 0, 2],
    [2, 2, 2],
    [3, 2, 4],
    [3.99, 2, 4],
    [4.01, 4, 4],
    [100.4, 100, 100],
    [101, 100, 102],
    [-1, -2, 0],
  ])('%s goes down to %s and to the nearest even number %s', (value, down, nearest) => {
    expect(evenFloor(value)).toBe(down)
    // A value halfway between two even numbers (an odd one) goes up: 1 is 2, 3 is 4, and -1 is 0.
    expect(evenRound(value) + 0).toBe(nearest)
  })
})

describe('the physical size of a display', () => {
  it.each(FIXTURES)('$name: DIP times scale, rounded', ({ display, resolution }) => {
    const size = displayPixelSize(display)
    // Within a pixel of the real resolution, which is the most that the rounding of the DIP size costs.
    expect(Math.abs(size.width - resolution.width)).toBeLessThanOrEqual(1)
    expect(Math.abs(size.height - resolution.height)).toBeLessThanOrEqual(1)
  })

  it('is exactly the resolution where the scale divides it, and a pixel over where Windows rounded up', () => {
    expect(displayPixelSize({ width: 2048, height: 1152, scaleFactor: 1.25 })).toEqual({
      width: 2560,
      height: 1440,
    })
    expect(displayPixelSize({ width: 2195, height: 1235, scaleFactor: 1.75 })).toEqual({
      width: 3841,
      height: 2161,
    })
  })
})

describe('putting a rectangle of pixels on even pixels', () => {
  const bounds = { width: 1920, height: 1080 }

  it('moves each edge to the nearest even pixel, so all four numbers come out even', () => {
    expect(snapToEvenPixels({ x: 100.4, y: 200.6, width: 640, height: 360 }, bounds)).toEqual({
      x: 100,
      y: 200,
      width: 640,
      height: 360,
    })
    // 101 to 902 is 801 wide and 51 to 502 is 451 tall: odd sizes on odd edges. 101 goes up to 102,
    // 902 stays, 51 goes up to 52 and 502 stays.
    expect(snapToEvenPixels({ x: 101, y: 51, width: 801, height: 451 }, bounds)).toEqual({
      x: 102,
      y: 52,
      width: 800,
      height: 450,
    })
  })

  it('does not move an edge by more than one pixel', () => {
    const rect = { x: 33.9, y: 77.2, width: 500.1, height: 301.7 }
    const snapped = snapToEvenPixels(rect, bounds)
    expect(Math.abs(snapped.x - rect.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(snapped.y - rect.y)).toBeLessThanOrEqual(1)
    expect(Math.abs(snapped.x + snapped.width - (rect.x + rect.width))).toBeLessThanOrEqual(1)
    expect(Math.abs(snapped.y + snapped.height - (rect.y + rect.height))).toBeLessThanOrEqual(1)
  })

  it('cuts what is outside the bounds off, on every side', () => {
    expect(snapToEvenPixels({ x: -50, y: -20, width: 3000, height: 2000 }, bounds)).toEqual({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
    })
    expect(snapToEvenPixels({ x: 1800, y: 1000, width: 400, height: 400 }, bounds)).toEqual({
      x: 1800,
      y: 1000,
      width: 120,
      height: 80,
    })
  })

  it('keeps inside the even part of an odd display: the last odd column and row are not recorded', () => {
    expect(
      snapToEvenPixels({ x: 0, y: 0, width: 1365, height: 767 }, { width: 1365, height: 767 }),
    ).toEqual({ x: 0, y: 0, width: 1364, height: 766 })
  })

  it('is empty where the rectangle is outside the bounds, and for bounds that are empty', () => {
    expect(snapToEvenPixels({ x: 2000, y: 50, width: 100, height: 100 }, bounds)).toEqual({
      x: 1920,
      y: 50,
      width: 0,
      height: 100,
    })
    expect(snapToEvenPixels({ x: -300, y: 10, width: 100, height: 100 }, bounds).width).toBe(0)
    expect(
      snapToEvenPixels({ x: 10, y: 10, width: 100, height: 100 }, { width: 0, height: 0 }),
    ).toEqual({ x: 0, y: 0, width: 0, height: 0 })
  })

  it('reads a number that is not finite as zero, and never returns a negative zero', () => {
    const snapped = snapToEvenPixels(
      { x: Number.NaN, y: -0.2, width: Number.POSITIVE_INFINITY, height: 51 },
      bounds,
    )
    // y = -0.2 rounds to a negative zero (-0), and the bottom edge, -0.2 + 51 = 50.8, rounds to 50.
    expect(snapped).toEqual({ x: 0, y: 0, width: 0, height: 50 })
    expectEvenRegion(snapped)
    expect(
      snapToEvenPixels({ x: 1, y: 1, width: 1, height: 1 }, { width: Number.NaN, height: -4 }),
    ).toEqual({ x: 0, y: 0, width: 0, height: 0 })
  })

  it('gives even whole numbers inside the bounds for any rectangle (a sweep of 3000)', () => {
    const next = random(0xc0ffee)
    for (let index = 0; index < 3000; index += 1) {
      const size = {
        width: Math.floor(next() * 4000) + 1,
        height: Math.floor(next() * 2400) + 1,
      }
      const rect = {
        x: next() * 5000 - 500,
        y: next() * 3000 - 300,
        width: next() * 3000,
        height: next() * 2000,
      }
      const snapped = snapToEvenPixels(rect, size)
      const where = JSON.stringify({ rect, size, snapped })
      expectEvenRegion(snapped)
      expect(snapped.x, where).toBeGreaterThanOrEqual(0)
      expect(snapped.y, where).toBeGreaterThanOrEqual(0)
      expect(snapped.width, where).toBeGreaterThanOrEqual(0)
      expect(snapped.height, where).toBeGreaterThanOrEqual(0)
      expect(snapped.x + snapped.width, where).toBeLessThanOrEqual(evenFloor(size.width))
      expect(snapped.y + snapped.height, where).toBeLessThanOrEqual(evenFloor(size.height))
    }
  })
})

describe('a selection in DIP becomes a region in physical pixels', () => {
  it('is the DIP rectangle on a display at 100%, with the edges put on even pixels', () => {
    expect(
      displayRectToCaptureRegion(displayOf(1), { x: 100.4, y: 200.6, width: 640, height: 360 }),
    ).toEqual({
      displayId: 1,
      x: 100,
      y: 200,
      width: 640,
      height: 360,
      displayWidth: 1920,
      displayHeight: 1080,
      scaleFactor: 1,
    })
  })

  it('scales by 1.25 and rounds the edges: 101,51 801x451 DIP is 126,64 1002x564 px', () => {
    // Edges: 101*1.25 = 126.25 (126), 51*1.25 = 63.75 (64), (101+801)*1.25 = 1127.5 (1128, halfway
    // goes up) and (51+451)*1.25 = 627.5 (628).
    expect(
      displayRectToCaptureRegion(displayOf(2), { x: 101, y: 51, width: 801, height: 451 }),
    ).toEqual({
      displayId: 2,
      x: 126,
      y: 64,
      width: 1002,
      height: 564,
      displayWidth: 2560,
      displayHeight: 1440,
      scaleFactor: 1.25,
    })
  })

  it('scales by 1.5: a box of 400x300 DIP is 600x450 px, with the left edge rounded up to 16', () => {
    // 10*1.5 = 15 goes up to 16, 20*1.5 = 30 stays, (10+400)*1.5 = 615 goes up to 616, and
    // (20+300)*1.5 = 480 stays.
    expect(
      displayRectToCaptureRegion(displayOf(3), { x: 10, y: 20, width: 400, height: 300 }),
    ).toMatchObject({ x: 16, y: 30, width: 600, height: 450 })
  })

  it('scales by 1.75: odd products land on even pixels', () => {
    // 51.2*1.75 = 89.6 (90), 33*1.75 = 57.75 (58), 351.2*1.75 = 614.6 (614) and 233*1.75 = 407.75 (408)
    expect(
      displayRectToCaptureRegion(displayOf(4), { x: 51.2, y: 33, width: 300, height: 200 }),
    ).toMatchObject({ x: 90, y: 58, width: 524, height: 350 })
  })

  it('scales by 2: whole DIP are even pixels, and a half DIP is an odd pixel that is moved to an even one', () => {
    expect(
      displayRectToCaptureRegion(displayOf(5), { x: 100, y: 80, width: 640, height: 360 }),
    ).toMatchObject({ x: 200, y: 160, width: 1280, height: 720 })
    // 100.5*2 = 201 is odd: it goes up to 202, and so does the right edge, 1481 to 1482.
    expect(
      displayRectToCaptureRegion(displayOf(5), { x: 100.5, y: 80, width: 640, height: 360 }),
    ).toMatchObject({ x: 202, y: 160, width: 1280, height: 720 })
  })

  it('selects the whole of a display as its resolution, also where Windows rounded the DIP size up', () => {
    for (const { name, display, resolution } of FIXTURES) {
      const region = displayRectToCaptureRegion(display, {
        x: 0,
        y: 0,
        width: display.width,
        height: display.height,
      })
      expect(region, name).toMatchObject({ x: 0, y: 0 })
      // The odd extra pixel of 2195x1235 at 175% (3841x2161) is dropped by the even floor, so the
      // region is the real resolution, and the crop does not ask a 3840x2160 frame for a column
      // that it has not got.
      expect(region.width, name).toBeLessThanOrEqual(resolution.width)
      expect(region.height, name).toBeLessThanOrEqual(resolution.height)
      expect(resolution.width - region.width, name).toBeLessThanOrEqual(1)
      expect(resolution.height - region.height, name).toBeLessThanOrEqual(1)
      expectEvenRegion(region)
    }
    const uhd = displayOf(4)
    expect(
      displayRectToCaptureRegion(uhd, { x: 0, y: 0, width: uhd.width, height: uhd.height }),
    ).toMatchObject({ width: 3840, height: 2160, displayWidth: 3841, displayHeight: 2161 })
  })

  it('cuts a selection that overhangs the display at the edge of the display', () => {
    // 1900*1.25 = 2375 goes up to 2376, 1000*1.25 = 1250 stays, and the far edges are past 2560 x 1440.
    expect(
      displayRectToCaptureRegion(displayOf(2), { x: 1900, y: 1000, width: 500, height: 500 }),
    ).toMatchObject({ x: 2376, y: 1250, width: 184, height: 190 })
  })

  it('has the same selection give different regions on displays of different scales', () => {
    // 300x200 DIP at (100, 100), on each display of the fixtures. At 125% the left edge 125 goes
    // up to 126, so the width is 500 - 126 = 374, and at 175% 175 goes up to 176: 700 - 176 = 524.
    const rect = { x: 100, y: 100, width: 300, height: 200 }
    const made = FIXTURES.map(({ display }) => displayRectToCaptureRegion(display, rect))
    expect(made.map((region) => region.width)).toEqual([300, 374, 450, 524, 600, 600, 300])
    // and each region names the display that the selection was made on.
    expect(made.map((region) => region.displayId)).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it('works on a portrait display', () => {
    expect(
      displayRectToCaptureRegion(displayOf(7), { x: 40, y: 600, width: 1000, height: 1000 }),
    ).toMatchObject({ x: 40, y: 600, width: 1000, height: 1000, displayWidth: 1080 })
  })

  it('gives even whole numbers inside the display, for any selection on any fixture (a sweep)', () => {
    const next = random(0xdecade)
    for (const { name, display } of FIXTURES) {
      const pixels = displayPixelSize(display)
      const scale = display.scaleFactor
      for (let index = 0; index < 400; index += 1) {
        const rect: Rect = {
          x: next() * display.width * 1.2 - display.width * 0.1,
          y: next() * display.height * 1.2 - display.height * 0.1,
          width: next() * display.width,
          height: next() * display.height,
        }
        const region = displayRectToCaptureRegion(display, rect)
        const where = `${name} ${JSON.stringify(rect)} -> ${JSON.stringify(region)}`
        expectEvenRegion(region)
        expect(region.x, where).toBeGreaterThanOrEqual(0)
        expect(region.y, where).toBeGreaterThanOrEqual(0)
        expect(region.x + region.width, where).toBeLessThanOrEqual(pixels.width)
        expect(region.y + region.height, where).toBeLessThanOrEqual(pixels.height)
        expect(region.displayId).toBe(display.id)
        // A selection that is inside the display is within a pixel of where it was put, on each
        // edge, unless the even floor of the display cut it (the last odd row and column).
        const inside =
          rect.x >= 0 &&
          rect.y >= 0 &&
          rect.x + rect.width <= display.width &&
          rect.y + rect.height <= display.height
        if (inside) {
          // An edge moves by a pixel at most, or by as much as the even floor of the display cut off
          // (3841.25 pixels on a 3841-pixel display have 3840 to go on).
          const allowance = (edge: number, extent: number): number =>
            Math.max(1, edge - evenFloor(extent))
          const left = rect.x * scale
          const top = rect.y * scale
          const right = (rect.x + rect.width) * scale
          const bottom = (rect.y + rect.height) * scale
          expect(Math.abs(region.x - left), where).toBeLessThanOrEqual(
            allowance(left, pixels.width),
          )
          expect(Math.abs(region.y - top), where).toBeLessThanOrEqual(allowance(top, pixels.height))
          expect(Math.abs(region.x + region.width - right), where).toBeLessThanOrEqual(
            allowance(right, pixels.width),
          )
          expect(Math.abs(region.y + region.height - bottom), where).toBeLessThanOrEqual(
            allowance(bottom, pixels.height),
          )
        }
      }
    }
  })

  it('turns a region back into the DIP rectangle that the person sees, and that is the same region again', () => {
    const next = random(0xfeed)
    for (const { name, display } of FIXTURES) {
      for (let index = 0; index < 100; index += 1) {
        const region = displayRectToCaptureRegion(display, {
          x: next() * display.width * 0.6,
          y: next() * display.height * 0.6,
          width: next() * display.width * 0.4,
          height: next() * display.height * 0.4,
        })
        const dip = regionToDipRect(region)
        expect(dip.x * region.scaleFactor, name).toBeCloseTo(region.x, 6)
        expect(dip.width * region.scaleFactor, name).toBeCloseTo(region.width, 6)
        // Selecting what is already a region changes nothing: the frame that is drawn from the
        // region, and the region that the next selection would make of it, are the same.
        expect(displayRectToCaptureRegion(display, dip), name).toEqual(region)
      }
    }
  })

  it('draws a region at the scale a display has now, which may not be the one it was made at', () => {
    const region: CaptureRegion = {
      displayId: 2,
      x: 200,
      y: 100,
      width: 1000,
      height: 500,
      displayWidth: 2560,
      displayHeight: 1440,
      scaleFactor: 1.25,
    }
    expect(regionToDipRect(region)).toEqual({ x: 160, y: 80, width: 800, height: 400 })
    // The person changed that display to 200%: the same pixels are fewer DIP.
    expect(regionToDipRect(region, 2)).toEqual({ x: 100, y: 50, width: 500, height: 250 })
  })
})

describe('a region of a still frame', () => {
  it('is on the pixels of the frame, with no display and no scale', () => {
    // 301 goes up to 302, 1001 goes up to 1002 (700 wide), 100.4 stays 100 and 433.4 goes to 434.
    expect(
      stillRectToCaptureRegion(
        { width: 1920, height: 1080 },
        { x: 301, y: 100.4, width: 700, height: 333 },
      ),
    ).toEqual({
      displayId: null,
      x: 302,
      y: 100,
      width: 700,
      height: 334,
      displayWidth: 1920,
      displayHeight: 1080,
      scaleFactor: 1,
    })
  })

  it('cuts at the frame like a display', () => {
    expect(
      stillRectToCaptureRegion(
        { width: 1280, height: 720 },
        { x: -10, y: 700, width: 5000, height: 500 },
      ),
    ).toMatchObject({ x: 0, y: 700, width: 1280, height: 20 })
  })
})

describe('whether a region can be recorded', () => {
  it('needs the minimum on each side', () => {
    expect(MIN_REGION_PX).toBe(32)
    expect(isRecordable({ width: 32, height: 32 })).toBe(true)
    expect(isRecordable({ width: 31, height: 400 })).toBe(false)
    expect(isRecordable({ width: 400, height: 30 })).toBe(false)
    expect(isRecordable({ width: 0, height: 0 })).toBe(false)
  })
})

describe('the line drawn around a recording', () => {
  it('is outside the region by FRAME_CLEARANCE_PX real pixels on every display', () => {
    const next = random(0xbeef)
    for (const { name, display } of FIXTURES) {
      for (let index = 0; index < 100; index += 1) {
        const region = displayRectToCaptureRegion(display, {
          x: next() * display.width * 0.7,
          y: next() * display.height * 0.7,
          width: 40 + next() * display.width * 0.3,
          height: 40 + next() * display.height * 0.3,
        })
        const outline = frameOutline(region)
        const scale = region.scaleFactor
        // Where the inner edge of the line is, in physical pixels of the display.
        const innerLeft = (outline.x + FRAME_LINE_DIP) * scale
        const innerTop = (outline.y + FRAME_LINE_DIP) * scale
        const innerRight = (outline.x + outline.width - FRAME_LINE_DIP) * scale
        const innerBottom = (outline.y + outline.height - FRAME_LINE_DIP) * scale
        const where = `${name} ${JSON.stringify(region)}`
        expect(region.x - innerLeft, where).toBeCloseTo(FRAME_CLEARANCE_PX, 6)
        expect(region.y - innerTop, where).toBeCloseTo(FRAME_CLEARANCE_PX, 6)
        expect(innerRight - (region.x + region.width), where).toBeCloseTo(FRAME_CLEARANCE_PX, 6)
        expect(innerBottom - (region.y + region.height), where).toBeCloseTo(FRAME_CLEARANCE_PX, 6)
        // So the cropped video, which is exactly the region, has none of the line in it.
        expect(innerLeft, where).toBeLessThan(region.x)
        expect(innerTop, where).toBeLessThan(region.y)
        expect(innerRight, where).toBeGreaterThan(region.x + region.width)
        expect(innerBottom, where).toBeGreaterThan(region.y + region.height)
      }
    }
  })

  it('keeps the gap the same in real pixels on a display that is not at 100%: 2 pixels are 1.6 DIP at 125%', () => {
    const region: CaptureRegion = {
      displayId: 2,
      x: 200,
      y: 100,
      width: 1000,
      height: 500,
      displayWidth: 2560,
      displayHeight: 1440,
      scaleFactor: 1.25,
    }
    const outline = frameOutline(region)
    // The region is 160,80 800x400 DIP. The line grows it by 1.6 + 1 = 2.6 DIP on each side.
    expect(outline.x).toBeCloseTo(157.4, 9)
    expect(outline.y).toBeCloseTo(77.4, 9)
    expect(outline.width).toBeCloseTo(805.2, 9)
    expect(outline.height).toBeCloseTo(405.2, 9)
  })

  it('is drawn at the scale a display has now, when that is given', () => {
    const region: CaptureRegion = {
      displayId: 2,
      x: 200,
      y: 100,
      width: 1000,
      height: 500,
      displayWidth: 2560,
      displayHeight: 1440,
      scaleFactor: 1.25,
    }
    // At 200% the region is 100,50 500x250 DIP, and the line grows it by 1 + 1 = 2 DIP.
    const outline = frameOutline(region, 2)
    expect(outline.x).toBeCloseTo(98, 9)
    expect(outline.width).toBeCloseTo(504, 9)
  })
})

describe('a still frame in a window of another shape', () => {
  it('is the biggest copy that fits, centred', () => {
    // 16:9 in 16:10: the window is taller, so the picture fills the width and leaves bars above and below.
    expectFit(containFit({ width: 1280, height: 800 }, { width: 1920, height: 1080 }), {
      x: 0,
      y: 40,
      width: 1280,
      height: 720,
      scale: 1280 / 1920,
    })
    // 4:3 in 16:9: bars at the sides.
    expectFit(containFit({ width: 1600, height: 900 }, { width: 1024, height: 768 }), {
      x: 200,
      y: 0,
      width: 1200,
      height: 900,
      scale: 900 / 768,
    })
  })

  it('can enlarge a small picture, and fills the window exactly when the shapes agree', () => {
    expect(containFit({ width: 1920, height: 1080 }, { width: 960, height: 540 })).toEqual({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
      scale: 2,
    })
  })

  it('lays out an empty picture as the whole window, so nothing divides by zero', () => {
    const whole = { x: 0, y: 0, width: 800, height: 600, scale: 1 }
    expect(containFit({ width: 800, height: 600 }, { width: 0, height: 0 })).toEqual(whole)
    expect(containFit({ width: 800, height: 600 }, { width: 100, height: 0 })).toEqual(whole)
    expect(containFit({ width: 800, height: 600 }, { width: Number.NaN, height: 50 })).toEqual(
      whole,
    )
  })

  it('maps a rectangle of the window onto the picture and back', () => {
    const fit = containFit({ width: 1280, height: 800 }, { width: 1920, height: 1080 })
    const inWindow = { x: 128, y: 40 + 72, width: 640, height: 360 }
    const onPicture = viewportRectToContentRect(inWindow, fit)
    expect(onPicture.x).toBeCloseTo(192, 9)
    expect(onPicture.y).toBeCloseTo(108, 9)
    expect(onPicture.width).toBeCloseTo(960, 9)
    expect(onPicture.height).toBeCloseTo(540, 9)
    const back = contentRectToViewportRect(onPicture, fit)
    expect(back.x).toBeCloseTo(inWindow.x, 9)
    expect(back.y).toBeCloseTo(inWindow.y, 9)
    expect(back.width).toBeCloseTo(inWindow.width, 9)
    expect(back.height).toBeCloseTo(inWindow.height, 9)
  })

  it('has a selection that is made on the window come out on the right pixels of the picture', () => {
    // A 3840x2160 still in a 1920x1080 window: one DIP is two pixels of the picture. 100.5 DIP is
    // pixel 201, which is odd and goes up to 202.
    const still = { width: 3840, height: 2160 }
    const fit = containFit({ width: 1920, height: 1080 }, still)
    const region = stillRectToCaptureRegion(
      still,
      viewportRectToContentRect({ x: 100.5, y: 50, width: 640, height: 360 }, fit),
    )
    expect(region).toMatchObject({ x: 202, y: 100, width: 1280, height: 720, displayId: null })
    expectEvenRegion(region)
  })

  it('leaves out the bars: a selection on a bar is outside the picture and is cut off', () => {
    const still = { width: 1920, height: 1080 }
    // 16:9 in a 1280x800 window has a 40 DIP bar at the top: y 0 to 40 is not the picture.
    const fit = containFit({ width: 1280, height: 800 }, still)
    const region = stillRectToCaptureRegion(
      still,
      viewportRectToContentRect({ x: 0, y: 0, width: 1280, height: 400 }, fit),
    )
    // The rectangle starts 40 DIP above the picture, which is -60 pixels of it, and ends at 360 DIP.
    expect(region).toMatchObject({ x: 0, y: 0, width: 1920, height: 540 })
  })
})
