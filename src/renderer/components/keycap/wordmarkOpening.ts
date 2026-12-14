// The opening of the Idle header (chosen on 2026-12-09, slowed down on 2026-12-10): once per
// launch, the first time Idle shows, a beat runs along K E Y R E and lands on the C, which sinks
// like a pressed key, turns red at the bottom of the press and lights up. Then it stays lit and
// still (point 15, 2026-12-14): the breathing of the recording light is the pill's, not Idle's.
//
// The motion is copied from the source of truth, docs/design/revisao-telas/propostas_abertura3.py,
// `mkSlow()`. The stage there is the compact header ×6 (`ZF`), so every distance here is the
// stage's divided by 6: the keys push 15 → 2.5px, the C pushes 24 → 4px and sinks 12 → 2px, the
// blur bridge is 4 → 0.67px. Every spring has bounce 0 (critical damping): nothing passes its rest.
//
//   0.000 + 90ms × i   K E Y R E: push 2.5px (rise 100ms, ease-out-strong), back on a spring
//                      (0.42s, bounce 0). No squash.
//   0.450              the C: push 4px (rise 100ms, spring 0.45s, bounce 0) and the press, 2px
//                      down at scale .97 in 100ms (ease-out-strong), back on a spring (0.36s)
//   0.550              bottom of the press: the white sprite is cut to the red one under a blur
//                      that peaks at 0.67px, 30ms either side
//   0.740              the C lights up: the lit state of the Keycap, 120ms
//   0.860              the light is up: the C stays lit and still for as long as Idle is on
//                      screen (no breathing, no blink)
//
// Only transform and filter move, through the Web Animations API on the outer element of each cap
// (the inner one belongs to Keycap's own press and hover transitions). The curves are springs, so
// they are sampled into linear keyframes, the way the prototype draws them frame by frame.

/** The moments of the opening, in milliseconds from its start. */
export const OPENING_MS = {
  /** Delay between one cap of K E Y R E and the next. */
  beatStep: 90,
  /** The beat reaches the C: its push and its press start. */
  cHit: 450,
  /** Bottom of the press: the C turns red, under the blur. */
  cBottom: 550,
  /** The C lights up. */
  lit: 740,
  /** The light is up: the C stays lit and still from here on. */
  settled: 860,
  /** Length of the sampled keyframes; every spring has settled by then. */
  total: 1400,
} as const

const BEAT_STEP = OPENING_MS.beatStep / 1000
const C_HIT = OPENING_MS.cHit / 1000
const C_BOTTOM = OPENING_MS.cBottom / 1000
const TOTAL = OPENING_MS.total / 1000

/** Stage zoom of the prototype (`ZF`): the stage draws the 20px header caps at 120px. */
const ZOOM = 6
const KEY_PUSH_PX = 15 / ZOOM
const C_PUSH_PX = 24 / ZOOM
const C_PRESS_PX = 12 / ZOOM
const C_BLUR_PX = 4 / ZOOM
const BLUR_HALF_WIDTH = 0.03
/** Rise of every push and the way down of the press. */
const RISE = 0.1
const KEY_SPRING = 0.42
const C_PUSH_SPRING = 0.45
const C_PRESS_SPRING = 0.36

/** Keyframe step: 120 per second. */
const STEP = 1 / 120

function clamp(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x
}

/** cubic-bezier(x1, y1, x2, y2) as a function of x, solved by Newton's method (prototype `bez`). */
function bezier(x1: number, y1: number, x2: number, y2: number): (x: number) => number {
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

/** The ease-out-strong of the press (--ease-out-strong). */
const OUT = bezier(0.23, 1, 0.32, 1)

/** A critically damped spring by duration (bounce 0): ω = 2π / duration. Never passes 1. */
function spring(u: number, duration: number): number {
  if (u <= 0) return 0
  const w = (2 * Math.PI) / duration
  return 1 - (1 + w * u) * Math.exp(-w * u)
}

/** A push or a press, 0 to `a`: out in ease-out-strong over `rise`, back on a spring. */
function push(u: number, rise: number, a: number, duration: number): number {
  if (u <= 0) return 0
  if (u < rise) return a * OUT(u / rise)
  return a * (1 - spring(u - rise, duration))
}

function transform(x: number, y: number, s: number): string {
  return `translate(${x.toFixed(3)}px, ${y.toFixed(3)}px) scale(${s.toFixed(4)}, ${s.toFixed(4)})`
}

const REST = transform(0, 0, 1)

/** The sample times, with `extra` moments added so that a peak is never skipped. */
function times(extra: readonly number[] = []): number[] {
  const out = new Set<number>()
  for (let t = 0; t < TOTAL; t += STEP) out.add(Number(t.toFixed(5)))
  for (const t of extra) out.add(t)
  out.add(TOTAL)
  return [...out].sort((a, b) => a - b)
}

/** Keyframes of cap `index` of K E Y R E (0 to 4). Transform origin: 100% 55%. */
export function beatKeyframes(index: number): Keyframe[] {
  const start = BEAT_STEP * index
  return times([start + RISE]).map((t) => {
    if (t >= TOTAL) return { offset: 1, transform: REST }
    const dx = push(t - start, RISE, KEY_PUSH_PX, KEY_SPRING)
    return { offset: t / TOTAL, transform: transform(dx, 0, 1) }
  })
}

/** Keyframes of the C: push, press and the blur bridge. Transform origin: 50% 70%. */
export function cKeyframes(): Keyframe[] {
  const peaks = [C_BOTTOM - BLUR_HALF_WIDTH, C_BOTTOM, C_BOTTOM + BLUR_HALF_WIDTH]
  return times(peaks).map((t) => {
    if (t >= TOTAL) return { offset: 1, transform: REST, filter: 'blur(0px)' }
    const u = t - C_HIT
    const dx = push(u, RISE, C_PUSH_PX, C_PUSH_SPRING)
    const p = push(u, RISE, 1, C_PRESS_SPRING)
    const blur = C_BLUR_PX * Math.max(0, 1 - Math.abs(t - C_BOTTOM) / BLUR_HALF_WIDTH)
    return {
      offset: t / TOTAL,
      transform: transform(dx, C_PRESS_PX * p, 1 - 0.03 * p),
      filter: `blur(${blur.toFixed(3)}px)`,
    }
  })
}

// Once per launch: the flag lives in the renderer's memory, never on disk. The pop-up window is
// hidden and shown again, not reloaded, so going back to Idle after a recording or opening the
// pop-up again from the tray finds it set. A new launch starts a new renderer, with the flag clear.
let played = false

/** True the first time it is called in this renderer, false after. */
export function claimOpening(): boolean {
  if (played) return false
  played = true
  return true
}

/** Whether the opening has played, or has been skipped for reduced motion, in this launch. */
export function openingPlayed(): boolean {
  return played
}

/** Tests only: a new launch. */
export function resetOpeningForTests(): void {
  played = false
}

/** What `(prefers-reduced-motion: reduce)` answers; false where there is no matchMedia. */
export function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false
}
