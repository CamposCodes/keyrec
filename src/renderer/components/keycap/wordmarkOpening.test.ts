import { describe, expect, it } from 'vitest'
import { OPENING_MS, beatKeyframes, cKeyframes } from './wordmarkOpening'

// The numbers of docs/design/revisao-telas/propostas_abertura3.py, mkSlow(), at
// the real size of the header (the prototype's stage is ×6).

interface Pose {
  x: number
  y: number
  sx: number
  sy: number
  blur: number
}

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`no ${what}`)
  return value
}

function parse(frame: Keyframe | undefined): Pose {
  const t = String(must(frame, 'keyframe').transform)
  const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+), ([\d.]+)\)/u.exec(t)
  if (!m) throw new Error(`unexpected transform ${t}`)
  const [, x, y, sx, sy] = m.map(Number)
  const blur = /blur\(([\d.]+)px\)/u.exec(String(frame?.filter ?? ''))
  return {
    x: must(x, 'x'),
    y: must(y, 'y'),
    sx: must(sx, 'sx'),
    sy: must(sy, 'sy'),
    blur: blur ? Number(blur[1]) : 0,
  }
}

const ms = (frame: Keyframe): number => Number(frame.offset) * OPENING_MS.total

const at = (frames: Keyframe[], time: number): Keyframe | undefined =>
  frames.find((frame) => Math.abs(ms(frame) - time) < 0.01)

const REST: Pose = { x: 0, y: 0, sx: 1, sy: 1, blur: 0 }

describe('the opening keyframes', () => {
  it('pushes each of K E Y R E 2.5px, 90ms after the one before, and brings it back', () => {
    for (let i = 0; i < 5; i++) {
      const frames = beatKeyframes(i)
      const poses = frames.map(parse)
      expect(Math.max(...poses.map((f) => f.x))).toBeCloseTo(2.5, 2)
      expect(Math.min(...poses.map((f) => f.y))).toBe(0)
      expect(parse(at(frames, 90 * i + 100)).x).toBeCloseTo(2.5, 2)
      expect(parse(frames.at(-1))).toEqual(REST)
      // Nothing before its beat.
      for (const frame of frames.filter((f) => ms(f) < 90 * i)) expect(parse(frame).x).toBe(0)
      // No squash: the scale never leaves 1.
      for (const pose of poses) expect(pose).toMatchObject({ sx: 1, sy: 1 })
    }
  })

  it('moves the C 4px from 450ms, sinks it 2px, and blurs the sprite cut at 550ms by 0.67px', () => {
    const frames = cKeyframes()
    const poses = frames.map(parse)
    expect(Math.max(...poses.map((f) => f.x))).toBeCloseTo(4, 2)
    expect(Math.max(...poses.map((f) => f.y))).toBeCloseTo(2, 2)
    expect(Math.max(...poses.map((f) => f.blur))).toBeCloseTo(4 / 6, 3)
    expect(parse(at(frames, OPENING_MS.cBottom - 30)).blur).toBe(0)
    expect(parse(at(frames, OPENING_MS.cBottom + 30)).blur).toBe(0)
    // Bottom of the press: 2px down, scaled to 97%, under the peak of the blur.
    const bottom = parse(at(frames, OPENING_MS.cBottom))
    expect(bottom.blur).toBeCloseTo(4 / 6, 3)
    expect(bottom.y).toBeCloseTo(2, 2)
    expect(bottom.sx).toBeCloseTo(0.97, 3)
    for (const frame of frames.filter((f) => ms(f) < OPENING_MS.cHit)) {
      expect(parse(frame)).toMatchObject({ x: 0, y: 0 })
    }
    expect(parse(at(frames, OPENING_MS.cHit + 100)).x).toBeCloseTo(4, 2)
    expect(parse(frames.at(-1))).toEqual(REST)
  })

  it('comes back on springs with bounce 0: no keyframe of the way back passes the rest', () => {
    const backs = [
      ...[0, 1, 2, 3, 4].map((i) => ({ frames: beatKeyframes(i), peak: 90 * i + 100 })),
      { frames: cKeyframes(), peak: OPENING_MS.cHit + 100 },
    ]
    for (const { frames, peak } of backs) {
      const back = frames.filter((f) => ms(f) >= peak).map(parse)
      for (const pose of back) {
        expect(pose.x).toBeGreaterThanOrEqual(0)
        expect(pose.y).toBeGreaterThanOrEqual(0)
        expect(pose.sx).toBeLessThanOrEqual(1)
      }
      // Monotonic: every frame is at least as close to rest as the one before.
      back.slice(1).forEach((pose, i) => {
        expect(pose.x).toBeLessThanOrEqual(must(back[i], 'pose').x + 1e-9)
        expect(pose.y).toBeLessThanOrEqual(must(back[i], 'pose').y + 1e-9)
      })
    }
  })

  it('places the moments of the slower opening', () => {
    expect(OPENING_MS).toMatchObject({
      beatStep: 90,
      cHit: 450,
      cBottom: 550,
      lit: 740,
      breathe: 860,
    })
  })

  it('has its offsets in order, from 0 to 1', () => {
    for (const frames of [cKeyframes(), ...[0, 1, 2, 3, 4].map(beatKeyframes)]) {
      const offsets = frames.map((f) => Number(f.offset))
      expect(offsets[0]).toBe(0)
      expect(offsets.at(-1)).toBe(1)
      offsets.slice(1).forEach((offset, i) => {
        expect(offset).toBeGreaterThan(must(offsets[i], 'offset'))
      })
    }
  })
})
