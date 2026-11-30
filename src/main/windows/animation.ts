import type { Rectangle } from 'electron'

// The animated resize of the pop-up (UI-05). `BrowserWindow.setBounds(bounds, true)` animates on
// macOS only, and with the system's own duration. DESIGN_SPEC 5 wants every platform to take 360 ms
// with `easing.out`, so the window is moved here, a step at a time, between two rectangles. Nothing
// in this file imports Electron at run time: the window is reached through the `apply` callback and
// time through a `Clock`, so the whole animation is tested with a clock that a test advances.

/** Maps the progress of a transition, 0 to 1, to how far along it looks, 0 to 1. */
export type Ease = (progress: number) => number

const NEWTON_STEPS = 8
const PRECISION = 1e-6

/**
 * The CSS `cubic-bezier(x1, y1, x2, y2)` timing function, solved the way browsers do it: a few
 * Newton steps for the curve parameter at a given x, and bisection when the slope is too flat for
 * them. `x1` and `x2` are inside [0, 1], as CSS requires, so the curve is a function of x.
 */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): Ease {
  const cx = 3 * x1
  const bx = 3 * (x2 - x1) - cx
  const ax = 1 - cx - bx
  const cy = 3 * y1
  const by = 3 * (y2 - y1) - cy
  const ay = 1 - cy - by

  const sampleX = (t: number): number => ((ax * t + bx) * t + cx) * t
  const sampleY = (t: number): number => ((ay * t + by) * t + cy) * t
  const slopeX = (t: number): number => (3 * ax * t + 2 * bx) * t + cx

  function solve(x: number): number {
    let t = x
    for (let step = 0; step < NEWTON_STEPS; step += 1) {
      const error = sampleX(t) - x
      if (Math.abs(error) < PRECISION) return t
      const slope = slopeX(t)
      if (Math.abs(slope) < PRECISION) break
      t -= error / slope
    }
    let low = 0
    let high = 1
    t = x
    while (high - low > PRECISION) {
      if (sampleX(t) < x) low = t
      else high = t
      t = (high + low) / 2
    }
    return t
  }

  return (progress) => {
    if (progress <= 0) return 0
    if (progress >= 1) return 1
    return sampleY(solve(progress))
  }
}

/** `easing.out` of DESIGN_SPEC 2.8, the curve that every change of the window's size follows. */
export const EASE_OUT: Ease = cubicBezier(0.22, 1, 0.36, 1)

/** Time and timers, so that a test decides when a step runs. */
export interface Clock {
  /** Milliseconds from a fixed point, never going back. */
  now(): number
  setTimeout(callback: () => void, delayMs: number): unknown
  clearTimeout(handle: unknown): void
}

export const systemClock: Clock = {
  now: () => performance.now(),
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>)
  },
}

/** A step every 16 ms is about 60 a second. A slow `setBounds` only makes steps late, never longer. */
export const FRAME_MS = 16

function lerp(from: number, to: number, amount: number): number {
  return Math.round(from + (to - from) * amount)
}

/** The rectangle `amount` of the way from one to the other, in whole pixels. */
export function lerpBounds(from: Rectangle, to: Rectangle, amount: number): Rectangle {
  return {
    x: lerp(from.x, to.x, amount),
    y: lerp(from.y, to.y, amount),
    width: lerp(from.width, to.width, amount),
    height: lerp(from.height, to.height, amount),
  }
}

export interface TweenOptions {
  readonly from: Rectangle
  readonly to: Rectangle
  readonly durationMs: number
  readonly ease?: Ease
  /**
   * Puts the window at an in-between rectangle, about every `frameMs`. It is never called for the end
   * of the time, so its last rectangle may still be a pixel short of `to`.
   */
  readonly apply: (bounds: Rectangle) => void
  /** Called once, when the time is up and not after `cancel`. Putting the window at `to` is its job. */
  readonly onFinish: () => void
  readonly clock?: Clock
  readonly frameMs?: number
}

export interface Tween {
  /** Stops where it is. `onFinish` is not called. Safe to call again, and after the end. */
  cancel(): void
}

/**
 * Moves from one rectangle to another over `durationMs`. Progress is measured against the clock,
 * not counted in steps, so a window that takes 30 ms to move still arrives on time. The steps in
 * between use the rectangle that the elapsed time asks for, rounded to whole pixels. The width and
 * the x of the rectangle move together, so the centre of a window that keeps its centre stays put.
 */
export function tweenBounds(options: TweenOptions): Tween {
  const { from, to, durationMs, apply, onFinish } = options
  const ease = options.ease ?? EASE_OUT
  const clock = options.clock ?? systemClock
  const frameMs = options.frameMs ?? FRAME_MS
  const startedAt = clock.now()
  let handle: unknown

  function step(): void {
    handle = undefined
    const elapsed = clock.now() - startedAt
    if (elapsed >= durationMs) {
      onFinish()
      return
    }
    apply(lerpBounds(from, to, ease(elapsed / durationMs)))
    handle = clock.setTimeout(step, frameMs)
  }

  handle = clock.setTimeout(step, frameMs)
  return {
    cancel() {
      if (handle !== undefined) clock.clearTimeout(handle)
      handle = undefined
    },
  }
}
