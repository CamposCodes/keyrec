import { describe, expect, it } from 'vitest'
import {
  COAST_SECONDS,
  SETTLE_DISTANCE,
  SETTLE_SPEED,
  angleAt,
  blendAt,
  clamp,
  criticallyDamped,
  detentStyle,
  framePercent,
  hasSettled,
  nextDetent,
  projectDetent,
  releaseVelocity,
  resist,
  rubberBand,
  sweepOf,
} from './knobMath.ts'
import { KNOB_MOTION_DEFAULTS as motion } from './tokens.ts'

// UI-03b. The arithmetic of the Knob (DESIGN_SPEC 3.10), without a DOM. The numbers in the
// expectations come from design-system/gerador-hardware/hwkit.py and from the preview of the Knob in
// the design system (docs/design/design-system/project/components/Knob/preview.html).

describe('clamp', () => {
  it('holds a value between two bounds', () => {
    expect(clamp(5, 0, 3)).toBe(3)
    expect(clamp(-5, 0, 3)).toBe(0)
    expect(clamp(2, 0, 3)).toBe(2)
  })
})

describe('the sweep and the angle of the dial', () => {
  it('sweeps 200 degrees for four values and 140 for three (and for any other count)', () => {
    expect(sweepOf(4, motion)).toBe(200)
    expect(sweepOf(3, motion)).toBe(140)
    expect(sweepOf(2, motion)).toBe(140)
    expect(sweepOf(5, motion)).toBe(140)
  })

  it('puts the first value at -sweep/2, the last at +sweep/2 and the rest in between', () => {
    expect([0, 1, 2].map((index) => angleAt(index, 3, motion))).toEqual([-70, 0, 70])
    const four = [0, 1, 2, 3].map((index) => angleAt(index, 4, motion))
    expect(four[0]).toBe(-100)
    expect(four[1]).toBeCloseTo(-100 / 3, 10)
    expect(four[2]).toBeCloseTo(100 / 3, 10)
    expect(four[3]).toBe(100)
  })

  it('goes on past the ends in proportion, for a dial that is being dragged beyond them', () => {
    expect(angleAt(-1, 3, motion)).toBe(-140)
    expect(angleAt(3, 3, motion)).toBe(140)
  })

  it('does not divide by zero for one value', () => {
    expect(Number.isFinite(angleAt(0, 1, motion))).toBe(true)
    expect(Number.isFinite(angleAt(0, 0, motion))).toBe(true)
  })
})

describe('the two frames that draw the dial', () => {
  it('shows one frame, with nothing of the next, on an angle that a frame was shot at', () => {
    expect(blendAt(-150, motion)).toEqual({ lower: 0, upper: 1, mix: 0 })
    expect(blendAt(-70, motion)).toEqual({ lower: 8, upper: 9, mix: 0 })
    expect(blendAt(0, motion)).toEqual({ lower: 15, upper: 16, mix: 0 })
  })

  it('cross-fades the two nearest frames in between', () => {
    // The Countdown knob at its second value, in the preview of the design system: frames 11 and
    // 12 at 0.667.
    const blend = blendAt(angleAt(1, 4, motion), motion)
    expect(blend.lower).toBe(11)
    expect(blend.upper).toBe(12)
    expect(blend.mix).toBeCloseTo(0.6667, 3)
    expect(blendAt(-145, motion).mix).toBeCloseTo(0.5, 10)
  })

  it('holds an angle outside the sheet to its first or its last frame', () => {
    expect(blendAt(-400, motion)).toEqual({ lower: 0, upper: 1, mix: 0 })
    // The last frame is the upper one of the last pair, shown in full.
    expect(blendAt(150, motion)).toEqual({ lower: 29, upper: 30, mix: 1 })
    expect(blendAt(400, motion)).toEqual({ lower: 29, upper: 30, mix: 1 })
  })

  it('places a frame on the sheet as the percentage that shows it', () => {
    expect(framePercent(0, motion)).toBe(0)
    expect(framePercent(15, motion)).toBe(50)
    expect(framePercent(30, motion)).toBe(100)
    expect(framePercent(11, motion)).toBeCloseTo(36.6667, 3)
  })
})

describe('the rubber band', () => {
  it('is o * k / (1 + k * |o|), and never reaches a whole detent', () => {
    expect(rubberBand(0, 0.55)).toBe(0)
    expect(rubberBand(1, 0.55)).toBeCloseTo(0.55 / 1.55, 10)
    expect(rubberBand(-1, 0.55)).toBeCloseTo(-0.55 / 1.55, 10)
    expect(rubberBand(1000, 0.55)).toBeLessThan(1)
    expect(rubberBand(1000, 0.55)).toBeGreaterThan(0.99)
  })

  it('leaves a position inside the dial alone', () => {
    for (const position of [0, 0.4, 1, 1.9, 2]) expect(resist(position, 3, 0.55)).toBe(position)
  })

  it('resists past the last value and past the first', () => {
    expect(resist(3, 3, 0.55)).toBeCloseTo(2 + 0.55 / 1.55, 10)
    expect(resist(-1, 3, 0.55)).toBeCloseTo(-0.55 / 1.55, 10)
    // Four values: the last is 3.
    expect(resist(5, 4, 0.55)).toBeCloseTo(3 + rubberBand(2, 0.55), 10)
  })

  it('holds one value, or none, to a single place', () => {
    expect(resist(0.5, 1, 0.55)).toBeCloseTo(rubberBand(0.5, 0.55), 10)
    expect(resist(-0.5, 0, 0.55)).toBeCloseTo(rubberBand(-0.5, 0.55), 10)
  })
})

describe('the release', () => {
  it('lands on the nearest detent when it carries no speed', () => {
    expect(projectDetent(0.4, 0, 3)).toBe(0)
    expect(projectDetent(0.6, 0, 3)).toBe(1)
    expect(projectDetent(1.49, 0, 3)).toBe(1)
  })

  it('projects the speed 99ms ahead before it picks', () => {
    expect(COAST_SECONDS).toBe(0.099)
    // 12 detents per second carry the dial 1.19 detents in 99ms.
    expect(projectDetent(0.5, 12, 4)).toBe(2)
    expect(projectDetent(2.5, -12, 4)).toBe(1)
    // A slow drift is not enough to move on.
    expect(projectDetent(1, 2, 4)).toBe(1)
  })

  it('never goes past the first or the last value', () => {
    expect(projectDetent(1, 500, 3)).toBe(2)
    expect(projectDetent(1, -500, 3)).toBe(0)
    expect(projectDetent(7, 0, 3)).toBe(2)
    expect(projectDetent(-7, 0, 3)).toBe(0)
  })

  it('steps to the next value, and from the last back to the first', () => {
    expect(nextDetent(0, 3)).toBe(1)
    expect(nextDetent(1.4, 3)).toBe(2)
    expect(nextDetent(1.6, 3)).toBe(0)
    expect(nextDetent(2, 3)).toBe(0)
    expect(nextDetent(3, 4)).toBe(0)
    // A dial that swung past the last value (a release with momentum) still wraps.
    expect(nextDetent(2.6, 3)).toBe(0)
    expect(nextDetent(-0.6, 3)).toBe(1)
    expect(nextDetent(0, 0)).toBe(0)
  })

  it('reads the speed from the oldest and the newest sample, in detents per second', () => {
    const samples = [
      { at: 100, position: 0 },
      { at: 110, position: 0.2 },
      { at: 120, position: 0.5 },
    ]

    expect(releaseVelocity(samples, 120)).toBeCloseTo(25, 10)
    expect(releaseVelocity(samples, 199)).toBeCloseTo(25, 10)
    expect(
      releaseVelocity(
        [...samples].reverse().map((s, i) => ({ ...s, at: 100 + i * 10 })),
        120,
      ),
    ).toBeCloseTo(-25, 10)
  })

  it('reads no speed from a pointer that had stopped for 80ms, or from no time at all', () => {
    const samples = [
      { at: 100, position: 0 },
      { at: 120, position: 0.5 },
    ]

    expect(releaseVelocity(samples, 200)).toBe(0)
    expect(releaseVelocity(samples, 500)).toBe(0)
    expect(releaseVelocity([{ at: 100, position: 0 }], 100)).toBe(0)
    expect(
      releaseVelocity(
        [
          { at: 100, position: 0 },
          { at: 100, position: 1 },
        ],
        100,
      ),
    ).toBe(0)
    expect(releaseVelocity([], 100)).toBe(0)
  })
})

describe('the spring: critically damped, period 0.3s', () => {
  const period = motion.springPeriodMs
  const omega = (2 * Math.PI) / 0.3

  it('starts where it was, with the speed it had', () => {
    const sample = criticallyDamped(0.25, 3, 1, period)

    expect(sample(0).position).toBeCloseTo(0.25, 12)
    expect(sample(0).velocity).toBeCloseTo(3, 12)
    // A moment before the start is the start.
    expect(sample(-50).position).toBeCloseTo(0.25, 12)
  })

  it('goes to the target without swinging past it, from rest', () => {
    const sample = criticallyDamped(0, 0, 1, period)
    let previous = 0
    for (let ms = 0; ms <= 2000; ms += 8) {
      const { position } = sample(ms)
      expect(position).toBeGreaterThanOrEqual(previous - 1e-12)
      expect(position).toBeLessThanOrEqual(1 + 1e-12)
      previous = position
    }
    expect(sample(2000).position).toBeCloseTo(1, 6)
  })

  it('matches the closed form of a critically damped oscillator', () => {
    const sample = criticallyDamped(0, 0, 1, period)
    for (const seconds of [0.05, 0.1, 0.3, 0.6]) {
      const expected = 1 - (1 + omega * seconds) * Math.exp(-omega * seconds)
      expect(sample(seconds * 1000).position).toBeCloseTo(expected, 10)
    }
  })

  it('is half way after about a tenth of a second and settles in under half a second', () => {
    const sample = criticallyDamped(0, 0, 1, period)

    expect(sample(100).position).toBeGreaterThan(0.5)
    expect(sample(60).position).toBeLessThan(0.5)
    expect(hasSettled(sample(450), 1)).toBe(true)
    expect(hasSettled(sample(250), 1)).toBe(false)
  })

  it('can carry a release past the detent and bring it back', () => {
    // Thrown at the target with more speed than the spring would pick up: one swing past it.
    const sample = criticallyDamped(0.9, 12, 1, period)
    const peak = Math.max(...Array.from({ length: 100 }, (_, i) => sample(i * 10).position))

    expect(peak).toBeGreaterThan(1)
    expect(sample(1500).position).toBeCloseTo(1, 4)
  })

  it('takes a late frame in one step, as it would have been', () => {
    const sample = criticallyDamped(0, 0, 1, period)

    expect(sample(1000).position).toBeCloseTo(1, 6)
    expect(hasSettled(sample(1000), 1)).toBe(true)
  })

  it('has settled only when it is close to the detent and slow', () => {
    expect(hasSettled({ position: 1, velocity: 0 }, 1)).toBe(true)
    expect(hasSettled({ position: 1 + SETTLE_DISTANCE / 2, velocity: SETTLE_SPEED / 2 }, 1)).toBe(
      true,
    )
    expect(hasSettled({ position: 1.003, velocity: 0 }, 1)).toBe(false)
    expect(hasSettled({ position: 0.997, velocity: 0 }, 1)).toBe(false)
    expect(hasSettled({ position: 1, velocity: 0.03 }, 1)).toBe(false)
    expect(hasSettled({ position: 1, velocity: -0.03 }, 1)).toBe(false)
  })
})

describe('where the dots and labels sit around the dial', () => {
  it('matches the preview of the design system for four values', () => {
    // docs/design/design-system/project/components/Knob/preview.html, the Countdown knob at 52px:
    // label 0 at (-36.4, 6.4) with translate(-100%, -50%), label 1 at (-20.3, -30.9) with
    // translate(-100%, -92%), label 2 at (20.3, -30.9) with translate(0, -92%), label 3 at
    // (36.4, 6.4) with translate(0, -50%). The distance of a label is half the dial plus 11px.
    const radius = 52 / 2 + 11
    const places = [0, 1, 2, 3].map((index) => detentStyle(index, 4, motion))

    expect(places.map((place) => place['--tx'])).toEqual(['-100%', '-100%', '0%', '0%'])
    expect(places.map((place) => place['--ty'])).toEqual(['-50%', '-92%', '-92%', '-50%'])
    expect(Number(places[0]?.['--kx']) * radius).toBeCloseTo(-36.4, 1)
    expect(Number(places[0]?.['--ky']) * radius).toBeCloseTo(6.4, 1)
    expect(Number(places[1]?.['--kx']) * radius).toBeCloseTo(-20.3, 1)
    expect(Number(places[1]?.['--ky']) * radius).toBeCloseTo(-30.9, 1)
    expect(Number(places[3]?.['--kx']) * radius).toBeCloseTo(36.4, 1)
    expect(Number(places[3]?.['--ky']) * radius).toBeCloseTo(6.4, 1)
  })

  it('matches the preview for three values: the middle label sits above the dial', () => {
    // The Theme knob: Auto at (-34.8, -12.7) with translate(-100%, -50%), Light at (0, -37) with
    // translate(-50%, -92%), Dark at (34.8, -12.7) with translate(0, -50%).
    const radius = 52 / 2 + 11
    const places = [0, 1, 2].map((index) => detentStyle(index, 3, motion))

    expect(places.map((place) => place['--tx'])).toEqual(['-100%', '-50%', '0%'])
    expect(places.map((place) => place['--ty'])).toEqual(['-50%', '-92%', '-50%'])
    expect(Number(places[0]?.['--kx']) * radius).toBeCloseTo(-34.8, 1)
    expect(Number(places[0]?.['--ky']) * radius).toBeCloseTo(-12.7, 1)
    expect(places[1]?.['--kx']).toBe('0')
    expect(places[1]?.['--ky']).toBe('-1')
    expect(Number(places[2]?.['--kx']) * radius).toBeCloseTo(34.8, 1)
  })

  it('writes plain numbers, never a negative zero or an exponent', () => {
    for (const count of [3, 4]) {
      for (let index = 0; index < count; index += 1) {
        const place = detentStyle(index, count, motion)
        expect(place['--kx']).toMatch(/^-?\d+(\.\d+)?$/)
        expect(place['--ky']).toMatch(/^-?\d+(\.\d+)?$/)
        expect(place['--kx']).not.toBe('-0')
        expect(place['--ky']).not.toBe('-0')
      }
    }
  })

  it('puts a label that lies below the dial under its dot', () => {
    // Four values reach 100 degrees: a little below the horizontal. With a wider sweep the labels
    // at the far ends would lie further below, and their text grows downward from the dot.
    const wide = { ...motion, sweep4: 300 }

    expect(detentStyle(0, 4, wide)['--ty']).toBe('0%')
    expect(detentStyle(3, 4, wide)['--ty']).toBe('0%')
  })
})
