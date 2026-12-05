import type { Levels } from '../../shared/ipc/recorder'

// The capture meters, passed on to the pop-up (`recording.levels`). The capture window reports what
// its meters read (`recorder.levels`, src/capture-renderer/session.ts), and this relay hands the
// newest reading to `send` at most once per `intervalMs` (50 ms: 20 Hz, DESIGN_SPEC 3.3): a reading
// that comes sooner waits, and only the newest one of those is sent when the interval is over, so a
// meter never shows a level that is older than one interval and never floods the IPC channel.

export interface LevelsSource {
  onLevels(listener: (levels: Levels) => void): () => void
}

export interface LevelsRelayOptions {
  /** The shortest time between two sends. Default 50 ms (20 Hz). */
  readonly intervalMs?: number
  readonly now?: () => number
  readonly setTimer?: (callback: () => void, ms: number) => unknown
  readonly clearTimer?: (handle: unknown) => void
}

export const LEVELS_INTERVAL_MS = 50

/** Starts the relay. Returns the function that stops it (a reading that waits is dropped). */
export function relayLevels(
  source: LevelsSource,
  send: (levels: Levels) => void,
  options: LevelsRelayOptions = {},
): () => void {
  const intervalMs = options.intervalMs ?? LEVELS_INTERVAL_MS
  const now = options.now ?? Date.now
  const setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms))
  const clearTimer =
    options.clearTimer ??
    ((handle) => {
      clearTimeout(handle as ReturnType<typeof setTimeout>)
    })
  let lastSent = Number.NEGATIVE_INFINITY
  let waiting: Levels | undefined
  let timer: unknown

  const flush = (): void => {
    timer = undefined
    if (waiting === undefined) return
    const levels = waiting
    waiting = undefined
    lastSent = now()
    send(levels)
  }

  const stop = source.onLevels((levels) => {
    waiting = levels
    if (timer !== undefined) return
    const wait = lastSent + intervalMs - now()
    if (wait <= 0) flush()
    else timer = setTimer(flush, wait)
  })

  return () => {
    stop()
    if (timer !== undefined) clearTimer(timer)
    timer = undefined
    waiting = undefined
  }
}
