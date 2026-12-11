// The countdown's particles (approved by Gabriel, 2026-12-10): with every press of the cap, a
// burst of small squares and dots leaves its edges, behind it. A port of the generator of
// docs/design/revisao-telas/contagem.py (PF and particles()): the same mulberry32 seeds and the
// same order of PRNG calls, so every particle has the position, colour, size and timing of the
// approved page. Paths are sampled at 120 Hz into keyframes of transform and opacity only.

/** Particles per beat: 12 on 3 and 2, 16 on the last second. */
export const PARTICLE_COUNTS = [12, 12, 16] as const
/** The particle element is a 3px box; each particle scales it to its own size. */
export const PARTICLE_BOX = 3
const SAMPLE_HZ = 120

export type ParticleColor = '--meter-low' | '--meter-mid' | '--meter-high' | '--focus' | '--rec-dot'
const FIELD: readonly ParticleColor[] = ['--meter-low', '--meter-mid', '--meter-high', '--focus']

export interface Particle {
  /** Direction (cos, sin) of its angle. */
  c: number
  s: number
  /** Start radius: the cap's edge (29px), at most 34px. */
  r0: number
  /** Distance travelled, 18 to 34px. */
  d: number
  /** Gravity arc, 3 to 7px down. */
  g: number
  /** Duration and delay, seconds. */
  dur: number
  del: number
  /** Size, 2 to 4px. */
  sz: number
  /** Square (corner 0.5px, rotated) or round. */
  sq: boolean
  rot: number
  color: ParticleColor
}

export function mulberry32(seed: number): () => number {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function clamp(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x
}

/** cubic-bezier as the page solves it (Newton, 12 steps). */
export function bezier(x1: number, y1: number, x2: number, y2: number): (x: number) => number {
  return (x) => {
    if (x <= 0) return 0
    if (x >= 1) return 1
    let t = x
    for (let i = 0; i < 12; i++) {
      const u = 1 - t
      const cx = 3 * x1 * t * u * u + 3 * x2 * t * t * u + t * t * t - x
      const d = 3 * x1 * u * u + 6 * (x2 - x1) * t * u + 3 * (1 - x2) * t * t
      if (Math.abs(cx) < 1e-5 || Math.abs(d) < 1e-6) break
      t = clamp(t - cx / d)
    }
    const v = 1 - t
    return 3 * y1 * t * v * v + 3 * y2 * t * t * v + t * t * t
  }
}

const OUT = bezier(0.23, 1, 0.32, 1)
const EASE_OUT = bezier(0, 0, 0.58, 1)

/** The particles of a beat: 0 is the 3, 1 the 2, 2 the 1. */
export function beatParticles(beat: number): Particle[] {
  const cnt = beat === 2 ? 16 : 12
  const R = mulberry32(9137 + beat * 7919)
  const off = R() * 6.283
  const list: Particle[] = []
  for (let i = 0; i < cnt; i++) {
    const a = off + ((i + 0.15 + R() * 0.7) / cnt) * 6.283
    const c = Math.cos(a)
    const s = Math.sin(a)
    const edge = 29 / Math.max(Math.abs(c), Math.abs(s))
    // Object literal order is the page's order of R() calls.
    const r0 = Math.min(edge, 34)
    const d = 18 + R() * 16
    const g = 3 + R() * 4
    const dur = 0.45 + R() * 0.2
    const del = R() * 0.03
    const sz = 2 + R() * 2
    const sq = i % 2 === 0
    const rot = (R() - 0.5) * 120
    const color = beat === 2 ? '--rec-dot' : (FIELD[Math.floor(R() * 4)] as ParticleColor)
    list.push({ c, s, r0, d, g, dur, del, sz, sq, rot, color })
  }
  return list
}

/** A particle at k (0 to 1 of its life): what the page writes into its style. */
export function particleFrame(q: Particle, k: number): { transform: string; opacity: number } {
  const m = OUT(k)
  const r = q.r0 + q.d * m
  const x = q.c * r
  const y = q.s * r + q.g * k * k
  const opacity = k < 0.35 ? 1 : 1 - EASE_OUT((k - 0.35) / 0.65)
  const sc = ((1 - 0.4 * m) * q.sz) / PARTICLE_BOX
  const rot = q.sq ? q.rot * (0.3 + m) : 0
  return {
    transform: `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) rotate(${rot.toFixed(1)}deg) scale(${sc.toFixed(3)})`,
    opacity: Number(opacity.toFixed(3)),
  }
}

/** Linear keyframes sampled at 120 Hz over the particle's life. */
export function particleKeyframes(q: Particle): Keyframe[] {
  const steps = Math.max(2, Math.round(q.dur * SAMPLE_HZ))
  const frames: Keyframe[] = []
  for (let i = 0; i <= steps; i++) {
    const k = i / steps
    frames.push({ ...particleFrame(q, k), offset: k })
  }
  return frames
}

/**
 * Fires a beat's burst on the particle elements of `host` (one per particle, made here). Returns
 * the running animations, so a cancel or an unmount can stop them.
 */
export function burst(host: HTMLElement, beat: number): Animation[] {
  host.replaceChildren()
  return beatParticles(beat).map((q) => {
    const el = document.createElement('i')
    el.style.background = `var(${q.color})`
    el.style.borderRadius = q.sq ? '0.5px' : '50%'
    host.append(el)
    return el.animate(particleKeyframes(q), {
      duration: q.dur * 1000,
      delay: q.del * 1000,
      easing: 'linear',
      fill: 'none',
    })
  })
}
