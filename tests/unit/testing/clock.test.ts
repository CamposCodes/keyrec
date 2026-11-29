import timers from 'node:timers'
import { promisify } from 'node:util'
import { describe, expect, it, vi } from 'vitest'
import { CallLog } from '../../../src/main/testing/log'
import { installClockSeam, type TimerHost } from '../../../src/main/testing/seams/clock'

function fakeHost(): TimerHost & { delays: unknown[] } {
  const delays: unknown[] = []
  return {
    delays,
    setTimeout: vi.fn((_handler: unknown, delay?: unknown) => {
      delays.push(delay)
      return { kind: 'timeout' }
    }),
    setInterval: vi.fn((_handler: unknown, delay?: unknown) => {
      delays.push(delay)
      return { kind: 'interval' }
    }),
  }
}

describe('installClockSeam', () => {
  it('shortens the delay of a timer by the speed', () => {
    const host = fakeHost()
    installClockSeam([host], 10, new CallLog())
    host.setTimeout(() => undefined, 1000)
    host.setInterval(() => undefined, 1000)
    host.setTimeout(() => undefined, 3000)
    expect(host.delays).toEqual([100, 100, 300])
  })

  it('leaves delays of 1 ms or less, and delays that are not numbers, alone', () => {
    const host = fakeHost()
    installClockSeam([host], 10, new CallLog())
    host.setTimeout(() => undefined, 1)
    host.setTimeout(() => undefined, 0)
    host.setTimeout(() => undefined)
    host.setTimeout(() => undefined, '500')
    host.setTimeout(() => undefined, Number.POSITIVE_INFINITY)
    expect(host.delays).toEqual([1, 0, undefined, '500', Number.POSITIVE_INFINITY])
  })

  it('never goes below 1 ms', () => {
    const host = fakeHost()
    installClockSeam([host], 10_000, new CallLog())
    host.setTimeout(() => undefined, 50)
    expect(host.delays).toEqual([1])
  })

  it('passes the handler and the extra arguments on, and gives back the timer it made', () => {
    const host = fakeHost()
    const original = host.setTimeout as ReturnType<typeof vi.fn>
    installClockSeam([host], 2, new CallLog())
    const handler = (): void => undefined
    const timer = host.setTimeout(handler, 100, 'a', 'b')
    expect(timer).toEqual({ kind: 'timeout' })
    expect(original).toHaveBeenCalledWith(handler, 50, 'a', 'b')
  })

  it('runs at the speed of 1 unchanged', () => {
    const host = fakeHost()
    const clock = installClockSeam([host], 1, new CallLog())
    host.setTimeout(() => undefined, 1000)
    expect(host.delays).toEqual([1000])
    expect(clock.handle.scaled()).toBe(0)
  })

  it('changes speed for the timers that are armed from then on, and counts what it shortened', () => {
    const host = fakeHost()
    const clock = installClockSeam([host], 4, new CallLog())
    host.setTimeout(() => undefined, 400)
    clock.handle.setSpeed(8)
    host.setTimeout(() => undefined, 400)
    expect(host.delays).toEqual([100, 50])
    expect(clock.handle.speed()).toBe(8)
    expect(clock.handle.scaled()).toBe(2)
  })

  it('refuses a speed of zero, a negative one and one that is not a number', () => {
    const clock = installClockSeam([fakeHost()], 2, new CallLog())
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => {
        clock.handle.setSpeed(bad)
      }).toThrow(RangeError)
    }
    expect(clock.handle.speed()).toBe(2)
  })

  it('patches every host it is given and puts the originals back', () => {
    const first = fakeHost()
    const second = fakeHost()
    const originals = [first.setTimeout, first.setInterval, second.setTimeout, second.setInterval]
    const clock = installClockSeam([first, second], 5, new CallLog())
    first.setTimeout(() => undefined, 500)
    second.setInterval(() => undefined, 500)
    expect(first.delays.concat(second.delays)).toEqual([100, 100])
    clock.dispose()
    expect([first.setTimeout, first.setInterval, second.setTimeout, second.setInterval]).toEqual(
      originals,
    )
  })

  it('keeps `promisify(setTimeout)` working, with its own promise version', () => {
    const custom = vi.fn()
    const host = fakeHost()
    Object.defineProperty(host.setTimeout, promisify.custom, { value: custom })
    installClockSeam([host], 3, new CallLog())
    expect((host.setTimeout as unknown as Record<symbol, unknown>)[promisify.custom]).toBe(custom)
  })

  it('records what it did', () => {
    const log = new CallLog()
    const clock = installClockSeam([fakeHost()], 3, log)
    clock.handle.setSpeed(6)
    expect(log.list({ seam: 'clock' }).map((entry) => entry.name)).toEqual(['install', 'setSpeed'])
    expect(clock.handle.tag).toContain('__KEYREC_TEST_SEAM__')
  })
})

describe('on the real timers', () => {
  it('makes a timer of the globals and of node:timers fire sooner, and clears like any timer', async () => {
    const clock = installClockSeam([globalThis, timers], 100, new CallLog())
    try {
      const started = performance.now()
      await new Promise<void>((resolve) => {
        globalThis.setTimeout(resolve, 2_000) // 20 ms at this speed
      })
      await new Promise<void>((resolve) => {
        timers.setTimeout(resolve, 2_000)
      })
      expect(performance.now() - started).toBeLessThan(1_500)

      // An interval is shortened too, and `clearInterval` works on what comes back.
      let ticks = 0
      const interval = globalThis.setInterval(() => {
        ticks += 1
      }, 1_000) // 10 ms
      await new Promise<void>((resolve) => {
        globalThis.setTimeout(resolve, 1_000) // 10 ms
      })
      globalThis.clearInterval(interval)
      const at = ticks
      expect(at).toBeGreaterThanOrEqual(1)
      await new Promise<void>((resolve) => {
        globalThis.setTimeout(resolve, 500)
      })
      expect(ticks).toBe(at)
      expect(clock.handle.scaled()).toBeGreaterThanOrEqual(4)
    } finally {
      clock.dispose()
    }
  })

  it('leaves the real functions in place afterwards', () => {
    const before = [
      globalThis.setTimeout,
      globalThis.setInterval,
      timers.setTimeout,
      timers.setInterval,
    ]
    installClockSeam([globalThis, timers], 50, new CallLog()).dispose()
    expect([
      globalThis.setTimeout,
      globalThis.setInterval,
      timers.setTimeout,
      timers.setInterval,
    ]).toEqual(before)
  })
})
