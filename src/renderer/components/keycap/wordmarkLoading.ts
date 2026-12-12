// The Loading loop of the compact Wordmark (DESIGN_SPEC 2.8, MARCA.md §6): while a model downloads
// on the first-run model screen, or Whisper warms up, a calmer beat of the opening runs along the
// six caps every 1.4s. The C is red and flat: it never lights, because loading must not look like
// recording.
//
// Copied from the source of truth, docs/design/motion/abertura/abertura-idle.html (`T.load` and
// `load()`), in real header pixels (the page multiplies them by its stage zoom):
//
//   every 1.4s, cap i starts 80ms after cap i - 1
//   push 2px (the C 1.5px) out in 90ms (cubic ease-out), back on a 0.5s spring with bounce 0.10
//   a light squash at the bottom of the push: scale(1 - 0.015q, 1 + 0.005q), q a half sine
//   between 80 and 140ms
//   reduced motion: nothing moves; the five white caps dip to 65% opacity in a 450ms wave
//
// Only transform and opacity change, through the Web Animations API on the outer element of each
// cap, sampled 120 times per second into linear keyframes (the spring has no CSS curve).

/** The loop, in milliseconds. */
export const LOADING_MS = {
  period: 1400,
  step: 80,
} as const

const PERIOD = LOADING_MS.period / 1000
const STEP_S = LOADING_MS.step / 1000
const RISE = 0.09
const SPRING = 0.5
const BOUNCE = 0.1
const KEY_PUSH_PX = 2
const C_PUSH_PX = 1.5
const DIM = 0.35
const DIM_LEN = 0.45
const SAMPLE = 1 / 120

function clamp(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x
}

function easeOutCubic(u: number): number {
  return 1 - Math.pow(1 - clamp(u), 3)
}

/** Spring by duration and bounce (damping ratio 1 − bounce, ω = 2π / duration), 0 → 1. */
function spring(u: number, duration: number, bounce: number): number {
  if (u <= 0) return 0
  const w = (2 * Math.PI) / duration
  const z = 1 - bounce
  if (z >= 1) return 1 - (1 + w * u) * Math.exp(-w * u)
  const wd = w * Math.sqrt(1 - z * z)
  return 1 - Math.exp(-z * w * u) * (Math.cos(wd * u) + ((z * w) / wd) * Math.sin(wd * u))
}

function push(u: number, a: number): number {
  if (u <= 0) return 0
  if (u < RISE) return a * easeOutCubic(u / RISE)
  return a * (1 - spring(u - RISE, SPRING, BOUNCE))
}

/** Phase of cap `index` at loop time `t` (seconds), wrapped so the loop has no seam. */
function local(t: number, index: number): number {
  const u = t - STEP_S * index
  return u < 0 ? u + PERIOD : u
}

function sampleTimes(): number[] {
  const out: number[] = []
  for (let t = 0; t < PERIOD - 1e-9; t += SAMPLE) out.push(Number(t.toFixed(5)))
  out.push(PERIOD)
  return out
}

/** One period of cap `index` (0 to 5, the C is 5), to play with `iterations: Infinity`. */
export function loadingKeyframes(index: number): Keyframe[] {
  const amp = index === 5 ? C_PUSH_PX : KEY_PUSH_PX
  return sampleTimes().map((t) => {
    const u = local(t % PERIOD, index)
    const dx = push(u, amp)
    const q = u >= 0.08 && u < 0.14 ? Math.sin((Math.PI * (u - 0.08)) / 0.06) : 0
    return {
      offset: t / PERIOD,
      transform: `translate(${dx.toFixed(3)}px, 0px) scale(${(1 - 0.015 * q).toFixed(4)}, ${(1 + 0.005 * q).toFixed(4)})`,
    }
  })
}

/** Reduced motion: the opacity wave of a white cap (0 to 4); the C keeps opacity 1. */
export function loadingDimKeyframes(index: number): Keyframe[] {
  return sampleTimes().map((t) => {
    const u = local(t % PERIOD, index)
    const dim = index < 5 && u > 0 && u < DIM_LEN ? DIM * Math.sin((Math.PI * u) / DIM_LEN) : 0
    return { offset: t / PERIOD, opacity: Number((1 - dim).toFixed(3)) }
  })
}
