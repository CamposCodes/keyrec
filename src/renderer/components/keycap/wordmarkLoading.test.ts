import { describe, expect, it } from 'vitest'
import { LOADING_MS, loadingDimKeyframes, loadingKeyframes } from './wordmarkLoading'

// The Loading loop of the compact Wordmark (DESIGN_SPEC 2.8), from
// docs/design/motion/abertura/abertura-idle.html (`T.load`, `load()`).

function dx(frame: Keyframe): number {
  const match = /translate\((-?[\d.]+)px/u.exec(String(frame.transform))
  if (match?.[1] === undefined) throw new Error(`no translate in ${String(frame.transform)}`)
  return Number(match[1])
}

function at(frames: Keyframe[], ms: number): Keyframe {
  const offset = ms / LOADING_MS.period
  return frames.reduce((best, frame) =>
    Math.abs(Number(frame.offset) - offset) < Math.abs(Number(best.offset) - offset) ? frame : best,
  )
}

describe('the Loading loop', () => {
  it('is one seamless period of 1.4 s, sampled 120 times a second', () => {
    const frames = loadingKeyframes(0)
    expect(frames[0]?.offset).toBe(0)
    expect(frames.at(-1)?.offset).toBe(1)
    expect(frames.length).toBeGreaterThanOrEqual(168)
    for (let i = 0; i < 6; i++) {
      const loop = loadingKeyframes(i)
      expect(loop[0]?.transform).toBe(loop.at(-1)?.transform)
    }
  })

  it('pushes each white cap 2 px and the C 1.5 px, 80 ms after the one before', () => {
    const peak = (index: number): number => Math.max(...loadingKeyframes(index).map(dx))
    for (let i = 0; i < 5; i++) expect(peak(i)).toBeCloseTo(2.1, 0)
    expect(peak(5)).toBeGreaterThan(1.4)
    expect(peak(5)).toBeLessThan(1.7)
    // The push is out in 90 ms: cap 2 is still at rest at 150 ms and pushed out at 250 ms.
    const two = loadingKeyframes(2)
    expect(dx(at(two, 150))).toBe(0)
    expect(dx(at(two, 250))).toBeCloseTo(2, 0)
    // Back on the 0.5 s spring, settled before the loop comes round.
    expect(Math.abs(dx(at(two, 1300)))).toBeLessThan(0.05)
  })

  it('overshoots a little on the way back (bounce 0.10) and squashes at the bottom of the push', () => {
    const one = loadingKeyframes(1)
    expect(Math.min(...one.map(dx))).toBeLessThan(0)
    expect(Math.min(...one.map(dx))).toBeGreaterThan(-0.3)
    expect(String(at(one, 80 + 110).transform)).toMatch(/scale\(0\.98/u)
  })

  it('under reduced motion dips the white caps to 65 % in a 450 ms wave and keeps the C at 1', () => {
    const zero = loadingDimKeyframes(0)
    expect(Math.min(...zero.map((frame) => Number(frame.opacity)))).toBeCloseTo(0.65, 2)
    expect(Number(at(zero, 600).opacity)).toBe(1)
    expect(loadingDimKeyframes(5).every((frame) => frame.opacity === 1)).toBe(true)
  })
})
