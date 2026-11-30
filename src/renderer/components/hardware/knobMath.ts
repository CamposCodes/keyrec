import type { KnobMotion } from './tokens.ts'

// The arithmetic of the Knob (UI-03b, DESIGN_SPEC 3.10), apart from the component so that it can be
// tested without a DOM. A position is measured in detents: 0 is the first value, `count - 1` the
// last, and a fraction is the dial between two of them. It leaves that range while the user drags
// past the ends (the rubber band) and while the spring settles with some momentum.
//
// The behaviour is the one of design-system/gerador-hardware/hwkit.py, which is the reference of
// the design: the same angles, the same rubber band, the same projection of the release.

/** How far ahead of the release the velocity is projected to pick a detent: 99ms. */
export const COAST_SECONDS = 0.099

/** The spring has settled when it is this close to the detent (in detents)... */
export const SETTLE_DISTANCE = 0.002
/** ...and moves this slowly (detents per second). */
export const SETTLE_SPEED = 0.02

export function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value))
}

/** Degrees swept by `count` values: 200 for four, 140 for three (and for any other count). */
export function sweepOf(count: number, motion: KnobMotion): number {
  return count === 4 ? motion.sweep4 : motion.sweep3
}

/** The angle of the dial at `position`, in degrees: the first value to the left of the top. */
export function angleAt(position: number, count: number, motion: KnobMotion): number {
  const sweep = sweepOf(count, motion)
  return -sweep / 2 + (sweep * position) / Math.max(1, count - 1)
}

/**
 * The two frames of the sprite sheet that a dial at `angle` is drawn from, and how much of the
 * second one to show over the first: the body itself turns, by cross-fading its two nearest frames.
 * An angle outside the sheet shows its first or last frame.
 */
export interface FrameBlend {
  readonly lower: number
  readonly upper: number
  /** 0 to 1: the opacity of the upper frame. */
  readonly mix: number
}

export function blendAt(angle: number, motion: KnobMotion): FrameBlend {
  const last = motion.frames - 1
  const exact = clamp((angle - motion.angleStart) / motion.angleStep, 0, last)
  const lower = Math.min(last - 1, Math.floor(exact))
  return { lower, upper: lower + 1, mix: exact - lower }
}

/** Where frame `frame` sits on the sheet, as the `background-position` percentage that shows it. */
export function framePercent(frame: number, motion: KnobMotion): number {
  return (frame / (motion.frames - 1)) * 100
}

/** The stretch that a drag of `overshoot` detents past an end is allowed: it never reaches one detent. */
export function rubberBand(overshoot: number, resistance: number): number {
  return (overshoot * resistance) / (1 + resistance * Math.abs(overshoot))
}

/** A position that the pointer asked for, with the resistance of the ends applied. */
export function resist(position: number, count: number, resistance: number): number {
  const last = Math.max(0, count - 1)
  if (position < 0) return rubberBand(position, resistance)
  if (position > last) return last + rubberBand(position - last, resistance)
  return position
}

/** A position of the dial during a drag, and when it was taken (a `performance.now()` reading). */
export interface VelocitySample {
  readonly at: number
  readonly position: number
}

/** A release this long after the last movement carries no speed: the pointer had stopped. */
export const VELOCITY_WINDOW_MS = 80

/**
 * The speed of the dial at the release, in detents per second, from the oldest and the newest of
 * the samples kept. Zero when the samples span no time, and when the newest is older than
 * VELOCITY_WINDOW_MS.
 */
export function releaseVelocity(samples: readonly VelocitySample[], now: number): number {
  const first = samples[0]
  const last = samples[samples.length - 1]
  if (first === undefined || last === undefined) return 0
  if (last.at <= first.at || now - last.at >= VELOCITY_WINDOW_MS) return 0
  return (last.position - first.position) / ((last.at - first.at) / 1000)
}

/**
 * The detent a release settles on: the velocity (detents per second) carries the dial on for
 * COAST_SECONDS, and the nearest detent to where it would be wins.
 */
export function projectDetent(position: number, velocity: number, count: number): number {
  return clamp(Math.round(position + velocity * COAST_SECONDS), 0, Math.max(0, count - 1))
}

/** The detent after the one nearest to `position`, back to the first after the last. */
export function nextDetent(position: number, count: number): number {
  if (count < 1) return 0
  return (Math.round(clamp(position, 0, count - 1)) + 1) % count
}

/** What a spring is doing at one moment: where it is (detents) and how fast it moves (per second). */
export interface SpringSample {
  readonly position: number
  readonly velocity: number
}

/**
 * A critically damped spring, in closed form: from `from` with `velocity` to `target`, with the
 * natural period `periodMs`. It reaches the target without swinging back (unless the release
 * carried it past), and it can be sampled at any time, so that a frame that arrives late catches up
 * instead of drifting. Interruptible: a grab simply samples the current position and starts over.
 */
export function criticallyDamped(
  from: number,
  velocity: number,
  target: number,
  periodMs: number,
): (elapsedMs: number) => SpringSample {
  const omega = (2 * Math.PI) / (periodMs / 1000)
  const offset = from - target
  const drive = velocity + omega * offset
  return (elapsedMs) => {
    const seconds = Math.max(0, elapsedMs) / 1000
    const decay = Math.exp(-omega * seconds)
    return {
      position: target + (offset + drive * seconds) * decay,
      velocity: (drive - omega * (offset + drive * seconds)) * decay,
    }
  }
}

/** Whether a spring is close enough to its target, and slow enough, to be put on the detent. */
export function hasSettled(sample: SpringSample, target: number): boolean {
  return (
    Math.abs(sample.position - target) <= SETTLE_DISTANCE &&
    Math.abs(sample.velocity) <= SETTLE_SPEED
  )
}

/**
 * Where the dot and the label of a detent sit around the dial, as the custom properties that
 * Knob.vue reads: `--kx` and `--ky` are the unit vector from the center of the dial to the detent
 * (x to the right, y down), and `--tx` and `--ty` shift the label so that its text grows away from
 * the dial. The distances (half the dial plus 7 for the dot and 11 for the label) are in the CSS,
 * where the size of the dial is.
 */
export function detentStyle(
  index: number,
  count: number,
  motion: KnobMotion,
): Record<'--kx' | '--ky' | '--tx' | '--ty', string> {
  const radians = (angleAt(index, count, motion) * Math.PI) / 180
  const sin = Math.sin(radians)
  const cos = Math.cos(radians)
  const round = (value: number): string => String(Number(value.toFixed(4)))
  return {
    '--kx': round(sin),
    '--ky': round(-cos),
    '--tx': Math.abs(sin) < 0.2 ? '-50%' : sin < 0 ? '-100%' : '0%',
    '--ty': cos > 0.6 ? '-92%' : cos < -0.4 ? '0%' : '-50%',
  }
}
