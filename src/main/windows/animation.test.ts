import type { Rectangle } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cubicBezier,
  EASE_OUT,
  FRAME_MS,
  lerpBounds,
  systemClock,
  tweenBounds,
  type Ease,
} from './animation'
import { ManualClock } from './windows.testkit'

describe('cubicBezier', () => {
  it('starts at 0 and ends at 1', () => {
    for (const ease of [EASE_OUT, cubicBezier(0.42, 0, 0.58, 1), cubicBezier(0.3, 0, 0.5, 1)]) {
      expect(ease(0)).toBe(0)
      expect(ease(1)).toBe(1)
      expect(ease(-0.5)).toBe(0)
      expect(ease(3)).toBe(1)
    }
  })

  it('is the identity for a straight line', () => {
    const linear = cubicBezier(0, 0, 1, 1)
    for (const progress of [0.1, 0.25, 0.5, 0.9]) expect(linear(progress)).toBeCloseTo(progress, 5)
  })

  it('gives the values that a browser gives for cubic-bezier(0.25, 0.1, 0.25, 1), the CSS ease', () => {
    const ease = cubicBezier(0.25, 0.1, 0.25, 1)
    expect(ease(0.25)).toBeCloseTo(0.4085, 3)
    expect(ease(0.5)).toBeCloseTo(0.8024, 3)
    expect(ease(0.75)).toBeCloseTo(0.9604, 3)
  })

  it('is the easing.out of the design spec: quick at the start, then it settles', () => {
    // cubic-bezier(0.22, 1, 0.36, 1): most of the distance is covered in the first quarter.
    expect(EASE_OUT(0.25)).toBeGreaterThan(0.6)
    expect(EASE_OUT(0.5)).toBeGreaterThan(0.9)
    expect(EASE_OUT(0.9)).toBeGreaterThan(0.99)
  })

  it('never goes back: every ease of the plan rises with the progress', () => {
    // (The spring curve of the keycaps overshoots on purpose, so it is not one of them.)
    const eases: Ease[] = [EASE_OUT, cubicBezier(0.3, 0, 0.5, 1), cubicBezier(0.25, 0.1, 0.25, 1)]
    for (const ease of eases) {
      let last = 0
      for (let step = 1; step <= 100; step += 1) {
        const value = ease(step / 100)
        expect(value).toBeGreaterThanOrEqual(last)
        last = value
      }
    }
  })

  it('solves a curve that is flat at its start by bisection', () => {
    // x1 = x2 = 0 makes the slope zero at t = 0, which Newton's method cannot divide by.
    const ease = cubicBezier(0, 0, 0, 1)
    expect(ease(0.001)).toBeGreaterThan(0)
    expect(ease(0.5)).toBeGreaterThan(0.5)
    expect(ease(0.999)).toBeLessThanOrEqual(1)
  })
})

describe('lerpBounds', () => {
  const from: Rectangle = { x: 100, y: 50, width: 360, height: 236 }
  const to: Rectangle = { x: 156, y: 50, width: 248, height: 48 }

  it('is the first rectangle at 0 and the second at 1', () => {
    expect(lerpBounds(from, to, 0)).toEqual(from)
    expect(lerpBounds(from, to, 1)).toEqual(to)
  })

  it('moves every number in whole pixels', () => {
    expect(lerpBounds(from, to, 0.5)).toEqual({ x: 128, y: 50, width: 304, height: 142 })
    expect(lerpBounds(from, to, 0.333)).toEqual({ x: 119, y: 50, width: 323, height: 173 })
  })

  it('keeps the centre of a window that keeps its centre, to within a pixel', () => {
    // Both rectangles are centred on 280.
    for (const amount of [0.1, 0.2, 0.37, 0.5, 0.81, 0.99]) {
      const step = lerpBounds(from, to, amount)
      expect(Math.abs(step.x + step.width / 2 - 280)).toBeLessThanOrEqual(1)
    }
  })
})

describe('tweenBounds', () => {
  const from: Rectangle = { x: 100, y: 50, width: 360, height: 236 }
  const to: Rectangle = { x: 100, y: 50, width: 360, height: 400 }

  function run(extra: Partial<Parameters<typeof tweenBounds>[0]> = {}): {
    clock: ManualClock
    steps: Rectangle[]
    finished: number[]
    tween: ReturnType<typeof tweenBounds>
  } {
    const clock = new ManualClock()
    const steps: Rectangle[] = []
    const finished: number[] = []
    const tween = tweenBounds({
      from,
      to,
      durationMs: 360,
      clock,
      apply: (bounds) => steps.push(bounds),
      onFinish: () => finished.push(clock.now()),
      ...extra,
    })
    return { clock, steps, finished, tween }
  }

  it('takes the whole duration, and says so once, at the end', () => {
    const { clock, steps, finished } = run()
    clock.advance(359)
    expect(finished).toEqual([])
    clock.advance(30)
    expect(finished).toHaveLength(1)
    expect(finished[0]).toBeGreaterThanOrEqual(360)
    expect(finished[0]).toBeLessThan(360 + FRAME_MS)
    expect(steps.length).toBeGreaterThan(15)
    clock.advance(1000)
    expect(finished).toHaveLength(1)
  })

  it('steps about 60 times a second', () => {
    const { clock, steps } = run()
    clock.advance(400)
    expect(steps.length).toBeGreaterThanOrEqual(20)
    expect(steps.length).toBeLessThanOrEqual(23)
  })

  it('stays between the two rectangles, and is a pixel or two short of the end at its last step', () => {
    const { clock, steps } = run()
    clock.advance(500)
    for (const step of steps) {
      expect(step.height).toBeGreaterThanOrEqual(236)
      expect(step.height).toBeLessThanOrEqual(400)
    }
    expect(steps.at(-1)?.height).toBeGreaterThan(395)
  })

  it('leaves the end to onFinish: it is never called once the time is up', () => {
    const { clock, steps, finished } = run()
    clock.advance(360 + FRAME_MS)
    const atTheEnd = steps.length
    expect(finished).toHaveLength(1)
    clock.advance(500)
    expect(steps).toHaveLength(atTheEnd)
  })

  it('rises from the start to the end, never back, and keeps x, y and width of a growing window', () => {
    const { clock, steps } = run()
    clock.advance(400)
    let last = from.height
    for (const step of steps) {
      expect(step.height).toBeGreaterThanOrEqual(last)
      last = step.height
      expect([step.x, step.y, step.width]).toEqual([100, 50, 360])
    }
  })

  it('follows the easing it is given', () => {
    const { clock, steps } = run({ ease: () => 0.5 })
    clock.advance(100)
    expect(steps.every((step) => step.height === 318)).toBe(true)
  })

  it('measures progress by the clock, so a slow window still arrives on time', () => {
    const clock = new ManualClock()
    const finished: number[] = []
    const steps: Rectangle[] = []
    tweenBounds({
      from,
      to,
      durationMs: 360,
      clock,
      apply: (bounds) => {
        steps.push(bounds)
        // Each setBounds takes 50 ms of the clock instead of the 16 that a frame has.
        clock.advance(50)
      },
      onFinish: () => finished.push(clock.now()),
    })
    clock.advance(1000)
    expect(finished).toHaveLength(1)
    expect(finished[0]).toBeLessThan(360 + FRAME_MS + 50)
    expect(steps.length).toBeLessThan(10)
  })

  it('stops where it is on cancel, without calling onFinish', () => {
    const { clock, steps, finished, tween } = run()
    clock.advance(100)
    const seen = steps.length
    tween.cancel()
    expect(clock.pending).toBe(0)
    clock.advance(1000)
    expect(steps).toHaveLength(seen)
    expect(finished).toEqual([])
  })

  it('is safe to cancel twice, and after the end', () => {
    const { clock, tween } = run()
    clock.advance(500)
    expect(() => {
      tween.cancel()
      tween.cancel()
    }).not.toThrow()
  })

  it('uses a duration and a frame interval of its own', () => {
    const { clock, steps, finished } = run({ durationMs: 100, frameMs: 10 })
    clock.advance(100)
    expect(finished).toHaveLength(1)
    expect(steps.length).toBeGreaterThanOrEqual(8)
    expect(steps.length).toBeLessThanOrEqual(10)
  })
})

describe('systemClock', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('runs on the timers of the process, and cancels them', () => {
    vi.useFakeTimers()
    const callback = vi.fn<() => void>()
    const handle = systemClock.setTimeout(callback, 50)
    vi.advanceTimersByTime(49)
    expect(callback).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(callback).toHaveBeenCalledOnce()

    const cancelled = vi.fn<() => void>()
    systemClock.clearTimeout(systemClock.setTimeout(cancelled, 50))
    vi.advanceTimersByTime(100)
    expect(cancelled).not.toHaveBeenCalled()
    expect(handle).toBeDefined()
  })

  it('reads a clock that does not go back', () => {
    const first = systemClock.now()
    expect(systemClock.now()).toBeGreaterThanOrEqual(first)
  })
})
