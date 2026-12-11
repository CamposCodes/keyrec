import { describe, expect, it } from 'vitest'
import {
  PARTICLE_COUNTS,
  beatParticles,
  particleFrame,
  particleKeyframes,
} from './countdownParticles'

// Values taken from docs/design/revisao-telas/contagem.py: its JS (PF) run as is, 2026-12-10.
const REFERENCE = [
  {
    beat: 0,
    i: 0,
    c: -0.5458508323524389,
    s: -0.8378823717086723,
    r0: 34,
    d: 23.484628319740295,
    g: 5.232628273777664,
    dur: 0.6179445770103484,
    del: 0.00990327110281214,
    sz: 3.710274860728532,
    sq: true,
    rot: -19.83400815166533,
    color: '--meter-high',
  },
  {
    beat: 0,
    i: 5,
    c: 0.9525701331990546,
    s: 0.30431914388867376,
    r0: 30.443952617544426,
    d: 32.45928979292512,
    g: 5.991331926546991,
    dur: 0.5329130145255476,
    del: 0.02679048375925049,
    sz: 3.421347322873771,
    sq: false,
    rot: -54.754272401332855,
    color: '--focus',
  },
  {
    beat: 1,
    i: 11,
    c: 0.9415798081953922,
    s: -0.3367899416531444,
    r0: 30.79930107632688,
    d: 21.899975441396236,
    g: 5.73216434661299,
    dur: 0.6422883599065244,
    del: 0.0013555616280063985,
    sz: 3.138223789166659,
    sq: false,
    rot: -3.0356119852513075,
    color: '--meter-mid',
  },
  {
    beat: 2,
    i: 15,
    c: 0.6123197338406395,
    s: -0.7906102349130881,
    r0: 34,
    d: 28.038816515356302,
    g: 3.0536145577207208,
    dur: 0.5375908488407731,
    del: 0.022699188112746925,
    sz: 3.5201221988536417,
    sq: false,
    rot: -58.37107406929135,
    color: '--rec-dot',
  },
]

describe('countdown particles', () => {
  it('match the approved page, particle by particle', () => {
    for (const { beat, i, ...want } of REFERENCE) {
      const got = beatParticles(beat)[i]
      expect(got).toBeDefined()
      for (const [key, value] of Object.entries(want)) {
        const actual = (got as unknown as Record<string, unknown>)[key]
        if (typeof value === 'number') expect(actual).toBeCloseTo(value, 12)
        else expect(actual).toBe(value)
      }
    }
  })

  it('are 12, 12 and 16', () => {
    expect([0, 1, 2].map((b) => beatParticles(b).length)).toEqual([12, 12, 16])
    expect(PARTICLE_COUNTS).toEqual([12, 12, 16])
  })

  it('are all --rec-dot on the 1, and field colours on 3 and 2', () => {
    expect(beatParticles(2).every((p) => p.color === '--rec-dot')).toBe(true)
    const field = new Set([...beatParticles(0), ...beatParticles(1)].map((p) => p.color))
    expect(field.has('--rec-dot')).toBe(false)
  })

  it('start at the edge, fully opaque, and fade out at the end', () => {
    const [q] = beatParticles(0)
    if (q === undefined) throw new Error('no particle')
    expect(particleFrame(q, 0)).toEqual({
      transform: 'translate(-18.56px, -28.49px) rotate(-6.0deg) scale(1.237)',
      opacity: 1,
    })
    expect(particleFrame(q, 1).opacity).toBe(0)
    const frames = particleKeyframes(q)
    expect(frames).toHaveLength(Math.round(q.dur * 120) + 1)
    expect(frames.every((f) => Object.keys(f).sort().join() === 'offset,opacity,transform')).toBe(
      true,
    )
  })
})
