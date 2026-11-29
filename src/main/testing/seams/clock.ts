import { promisify } from 'node:util'
import { TEST_SEAM_MARKER } from '../marker'
import type { CallLog } from '../log'
import { Patches } from '../patch'

// The `clock` seam (docs/plan/05-test-strategy.md, section 5.2): the timers of the main process run
// `speed` times faster, so that a countdown of 3 s, a permission poll of 1 s and a toast of 4 s do
// not make a test wait. `setTimeout` and `setInterval` (the globals and `node:timers`) divide their
// delay by `speed`; timers that exist already keep theirs, and `clearTimeout` and `unref` work as
// ever, because the very same Timeout object comes back.
//
// What it does not do. It does not fake the clock: `Date.now()` and `performance.now()` still tell
// the real time, so an elapsed time that the app measures with them is real time (a countdown of 3
// seconds at speed 10 takes 0.3 real seconds but a recording's timer still counts real seconds), and
// the timers of a renderer are its own (Playwright's `page.clock` is the tool there). `setImmediate`
// and `timers/promises` are left alone, and so is `promisify(setTimeout)`, which resolves with the
// real delay. A timer that the app arms for its own safety (the 5 s that `dispose` waits, the 5 s of a
// stop) shrinks as well, which is the point for the stop and harmless for the rest of a test run.

/** The part of a timers module that the seam wraps (`globalThis`, `node:timers`). */
export interface TimerHost {
  setTimeout(handler: unknown, delay?: unknown, ...args: unknown[]): unknown
  setInterval(handler: unknown, delay?: unknown, ...args: unknown[]): unknown
}

export interface ClockHandle {
  readonly tag: string
  speed(): number
  /** Changes the speed for the timers that are armed from now on. */
  setSpeed(speed: number): void
  /** How many timers were armed with a shortened delay. */
  scaled(): number
}

export interface InstalledClock {
  readonly handle: ClockHandle
  dispose(): void
}

type TimerFunction = (handler: unknown, delay?: unknown, ...args: unknown[]) => unknown

export function installClockSeam(
  hosts: readonly TimerHost[],
  initialSpeed: number,
  log: CallLog,
): InstalledClock {
  const patches = new Patches()
  let speed = initialSpeed
  let scaled = 0

  const shorten = (delay: unknown): unknown => {
    if (speed === 1 || typeof delay !== 'number' || !Number.isFinite(delay) || delay <= 1) {
      return delay
    }
    scaled += 1
    return Math.max(1, Math.round(delay / speed))
  }

  const wrap = (original: TimerFunction, host: object): TimerFunction => {
    const wrapper: TimerFunction = (handler, delay, ...args) =>
      Reflect.apply(original, host, [handler, shorten(delay), ...args])
    // `promisify(setTimeout)` finds its own promise version here. Keep it, so that it still works.
    const custom = (original as unknown as Record<symbol, unknown>)[promisify.custom]
    if (custom !== undefined) {
      Object.defineProperty(wrapper, promisify.custom, { value: custom, configurable: true })
    }
    return wrapper
  }

  for (const host of hosts) {
    for (const name of ['setTimeout', 'setInterval'] as const) {
      // eslint-disable-next-line @typescript-eslint/unbound-method -- `wrap` applies it to `host`
      const original: TimerFunction = host[name]
      patches.replace(host, name, wrap(original, host))
    }
  }
  log.record('clock', 'install', { speed })

  return {
    handle: {
      tag: `${TEST_SEAM_MARKER}:clock`,
      speed: () => speed,
      setSpeed(next) {
        if (!Number.isFinite(next) || next <= 0) throw new RangeError('the speed must be above 0')
        speed = next
        log.record('clock', 'setSpeed', { speed })
      },
      scaled: () => scaled,
    },
    dispose() {
      patches.restoreAll()
    },
  }
}
