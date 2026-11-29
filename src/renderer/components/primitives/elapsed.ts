import { onScopeDispose, readonly, ref, watch, type Ref } from 'vue'

/**
 * The clock behind the Timer (UI-04): elapsed recording time that stays right across a pause.
 *
 * The owner says how much time has gone by (`elapsedMs`, for example from the snapshot of the
 * recording machine in main) and whether time is passing now (`running`). Between two updates the
 * clock counts on its own from a monotonic source. Three rules keep it honest:
 *
 *   - Pausing freezes the reading where it is, even if the owner never sends a new `elapsedMs`.
 *   - Resuming continues from the frozen reading. The time spent paused is never added.
 *   - A new `elapsedMs` always wins: it re-bases the clock, running or not.
 *
 * The Timer shows whole seconds, so the clock wakes up once per second, right after each boundary
 * of its own reading, and not at all while paused. A window that was hidden gets its reading
 * refreshed when it becomes visible again, because Chromium throttles the timers of hidden pages.
 */
export interface ElapsedClockOptions {
  /** Elapsed time in milliseconds, as of the moment this value last changed. */
  elapsedMs: () => number
  /** Whether time is passing. While it is false the clock stands still. */
  running: () => boolean
  /** A monotonic clock in milliseconds. `performance.now()` unless a test passes its own. */
  now?: () => number
}

/** Anything that is not a finite number of milliseconds, or is negative, reads as zero. */
function clean(milliseconds: number): number {
  return Number.isFinite(milliseconds) ? Math.max(0, milliseconds) : 0
}

/**
 * The elapsed time in milliseconds. The value is refreshed at each whole second while the clock
 * runs, and on every change of the two options, so a template that shows whole seconds renders once
 * per second. Call it from `setup()` or inside an effect scope: it cleans up with the scope.
 */
export function useElapsedClock(options: ElapsedClockOptions): Readonly<Ref<number>> {
  const now = options.now ?? ((): number => performance.now())

  // The reading is `base` at the moment `origin` (on the monotonic clock) and grows from there
  // while the clock runs.
  let base = clean(options.elapsedMs())
  let origin = now()
  let timer: ReturnType<typeof setTimeout> | undefined

  const elapsed = ref(base)

  const read = (running: boolean): number => (running ? base + (now() - origin) : base)

  function cancel(): void {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  }

  function publish(): void {
    const running = options.running()
    elapsed.value = read(running)
    cancel()
    if (running) {
      // The next whole second of the reading itself, plus a millisecond so that the timer cannot
      // land just before the boundary and show the old second again.
      timer = setTimeout(publish, 1000 - (elapsed.value % 1000) + 1)
    }
  }

  watch(
    [() => clean(options.elapsedMs()), options.running],
    ([elapsedMs, running], [previousElapsedMs, wasRunning]) => {
      if (elapsedMs !== previousElapsedMs) {
        base = elapsedMs
      } else if (wasRunning && !running) {
        base += now() - origin
      }
      origin = now()
      publish()
    },
  )

  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'visible') publish()
  }
  document.addEventListener('visibilitychange', onVisibilityChange)
  onScopeDispose(() => {
    cancel()
    document.removeEventListener('visibilitychange', onVisibilityChange)
  })

  publish()
  return readonly(elapsed)
}
