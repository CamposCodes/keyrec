import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, type EffectScope, type Ref } from 'vue'
import { useElapsedClock } from './elapsed'

// The clock behind the Timer, on its own: no component, fake timers. `performance.now` is faked
// together with the timers, so advancing them moves the monotonic clock as well.

let scope: EffectScope

interface Harness {
  elapsedMs: Ref<number>
  running: Ref<boolean>
  clock: Readonly<Ref<number>>
}

function start(initial: { elapsedMs?: number; running?: boolean } = {}): Harness {
  scope = effectScope()
  const elapsedMs = ref(initial.elapsedMs ?? 0)
  const running = ref(initial.running ?? true)
  const clock = scope.run(() =>
    useElapsedClock({ elapsedMs: () => elapsedMs.value, running: () => running.value }),
  )
  if (clock === undefined) throw new Error('the scope did not run')
  return { elapsedMs, running, clock }
}

/** Lets a change of the options reach the clock (its watcher runs before the next render). */
async function settle(): Promise<void> {
  await nextTick()
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  scope.stop()
  vi.useRealTimers()
})

describe('useElapsedClock', () => {
  it('starts at the given time and counts on from there while it runs', () => {
    const { clock } = start({ elapsedMs: 5_300 })
    expect(clock.value).toBe(5_300)

    // The reading is refreshed at the whole seconds, so it moves 701 ms from now (5.3 s + 0.7 s
    // is 6 s, and the timer lands 1 ms after the boundary).
    vi.advanceTimersByTime(701)
    expect(clock.value).toBeGreaterThanOrEqual(6_000)
    expect(clock.value).toBeLessThan(6_010)

    vi.advanceTimersByTime(60_000)
    expect(Math.floor(clock.value / 1000)).toBe(66)
  })

  it('wakes up once per second, just after each whole second of its own reading', () => {
    const { clock } = start({ elapsedMs: 5_300 })
    expect(vi.getTimerCount()).toBe(1)

    vi.advanceTimersByTime(700) // 6.0 s of the reading: the timer is due 1 ms later
    expect(clock.value).toBe(5_300)
    vi.advanceTimersByTime(1)
    expect(Math.floor(clock.value / 1000)).toBe(6)

    // The next wake-up is a whole second away, not a fixed interval from the last one.
    vi.advanceTimersByTime(998)
    expect(Math.floor(clock.value / 1000)).toBe(6)
    vi.advanceTimersByTime(2)
    expect(Math.floor(clock.value / 1000)).toBe(7)
    expect(vi.getTimerCount()).toBe(1)
  })

  it('stands still while paused, and holds no timer at all', async () => {
    const { clock, running } = start({ elapsedMs: 0 })
    vi.advanceTimersByTime(5_300)
    expect(Math.floor(clock.value / 1000)).toBe(5)

    running.value = false
    await settle()

    expect(vi.getTimerCount()).toBe(0)
    const frozen = clock.value
    expect(frozen).toBeGreaterThanOrEqual(5_300)
    expect(frozen).toBeLessThan(5_310)
    vi.advanceTimersByTime(10 * 60_000)
    expect(clock.value).toBe(frozen)
  })

  it('does not add the time spent paused when it resumes', async () => {
    const { clock, running } = start({ elapsedMs: 0 })
    vi.advanceTimersByTime(5_300)
    running.value = false
    await settle()
    const frozen = clock.value

    vi.advanceTimersByTime(10_000)
    running.value = true
    await settle()
    expect(clock.value).toBe(frozen)
    expect(vi.getTimerCount()).toBe(1)

    // 5.3 s before the pause plus 10 s after the resume. The 10 s of the pause are not in it.
    vi.advanceTimersByTime(10_000)
    expect(clock.value).toBeGreaterThanOrEqual(15_000)
    expect(clock.value).toBeLessThanOrEqual(15_300)
  })

  it('keeps counting through several pauses', async () => {
    const { clock, running } = start({ elapsedMs: 0 })
    for (let round = 0; round < 3; round += 1) {
      vi.advanceTimersByTime(2_000)
      running.value = false
      await settle()
      vi.advanceTimersByTime(30_000)
      running.value = true
      await settle()
    }
    vi.advanceTimersByTime(2_500)
    // Three runs of 2 s, and 2.5 s after the last resume. No pause counted.
    expect(clock.value).toBeGreaterThanOrEqual(8_000)
    expect(clock.value).toBeLessThanOrEqual(8_500)
  })

  it('takes a new elapsed time from the owner at once, running or paused', async () => {
    const { clock, elapsedMs, running } = start({ elapsedMs: 0 })
    vi.advanceTimersByTime(2_500)

    elapsedMs.value = 60_000
    await settle()
    expect(clock.value).toBe(60_000)
    vi.advanceTimersByTime(1_500)
    expect(Math.floor(clock.value / 1000)).toBe(61)

    running.value = false
    await settle()
    elapsedMs.value = 90_000
    await settle()
    expect(clock.value).toBe(90_000)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('lets a new elapsed time win over a pause that arrives with it', async () => {
    const { clock, elapsedMs, running } = start({ elapsedMs: 0 })
    vi.advanceTimersByTime(3_000)

    // One snapshot of the machine: paused, at 12.0 s.
    elapsedMs.value = 12_000
    running.value = false
    await settle()

    expect(clock.value).toBe(12_000)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('starts paused when asked to', () => {
    const { clock } = start({ elapsedMs: 90_000, running: false })
    expect(clock.value).toBe(90_000)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reads anything that is not a finite, positive time as zero', async () => {
    const { clock, elapsedMs } = start({ elapsedMs: -5 })
    expect(clock.value).toBe(0)

    elapsedMs.value = Number.NaN
    await settle()
    expect(clock.value).toBe(0)

    elapsedMs.value = Infinity
    await settle()
    expect(clock.value).toBe(0)

    elapsedMs.value = 2_000
    await settle()
    expect(clock.value).toBe(2_000)
  })

  it('refreshes when the window becomes visible again, after its timers were throttled', () => {
    const { clock } = start({ elapsedMs: 0 })
    // A hidden page: Chromium delays its timers. Here they are dropped and time passes.
    vi.clearAllTimers()
    vi.advanceTimersByTime(5_000)
    expect(clock.value).toBe(0)

    const show = (state: DocumentVisibilityState): void => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
      document.dispatchEvent(new Event('visibilitychange'))
    }
    try {
      // Still hidden: nothing happens.
      show('hidden')
      expect(clock.value).toBe(0)

      show('visible')
      expect(clock.value).toBe(5_000)
      expect(vi.getTimerCount()).toBe(1)
    } finally {
      Reflect.deleteProperty(document, 'visibilityState')
    }
  })

  it('cleans up with its scope: no timer, no listener', () => {
    const remove = vi.spyOn(document, 'removeEventListener')
    const { clock } = start({ elapsedMs: 0 })
    expect(vi.getTimerCount()).toBe(1)

    scope.stop()

    expect(vi.getTimerCount()).toBe(0)
    expect(remove).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
    const stale = clock.value
    vi.advanceTimersByTime(5_000)
    expect(clock.value).toBe(stale)
    remove.mockRestore()
  })

  it('can be given its own monotonic clock', async () => {
    let time = 1_000_000 // far from zero on purpose: only differences count
    scope = effectScope()
    const running = ref(true)
    const clock = scope.run(() =>
      useElapsedClock({ elapsedMs: () => 0, running: () => running.value, now: () => time }),
    )
    if (clock === undefined) throw new Error('the scope did not run')

    time += 4_200
    running.value = false
    await settle()
    expect(clock.value).toBe(4_200)

    time += 99_000
    running.value = true
    await settle()
    expect(clock.value).toBe(4_200)
  })
})
