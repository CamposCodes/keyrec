import fs from 'node:fs'
import { KeyrecError } from '../../shared/errors'
import { createLogger } from '../log/logger'

// The disk guard of the capture (CAP-11, docs/plan/02-capture.md section 8):
//
//   at start         below 500 MiB free the recording does not start (`CAP_E_DISK_LOW`)
//   while recording  statfs every 10 s and an estimate of the bytes the recording writes a second:
//                    when less than 10 min of recording remain, `warn(minutesLeft)` once (SM-27,
//                    "warning toast first"); below 200 MiB free, `stop()` and the caller finalizes
//
// The time left counts down to the 200 MiB stop, not to a full disk: it is the time the person still
// has. The rate is what the recording itself wrote between two polls (`writtenBytes`), smoothed, and
// an interval in which nothing was written (a pause) does not count. Until a rate is known there is no
// warning. A warning is given again only after the time left has gone back above 15 min (space freed).

const MIB = 1024 * 1024
const log = createLogger('capture.disk')

/** Below this much free space a recording does not start. */
export const START_MIN_BYTES = 500 * MIB
/** Below this much free space a recording that runs stops and is finalized. */
export const STOP_BELOW_BYTES = 200 * MIB
/** Less than this many minutes of recording left: the low-disk warning. */
export const WARN_MINUTES = 10
/** The warning comes back only after the time left has been above this many minutes. */
const REARM_MINUTES = 15
/** How often the volume is asked while recording. */
export const POLL_MS = 10_000

async function availableBytes(directory: string): Promise<number> {
  const { bavail, bsize } = await fs.promises.statfs(directory)
  return bavail * bsize
}

export async function checkRecordingSpace(directory: string): Promise<void> {
  if ((await availableBytes(directory)) < START_MIN_BYTES) throw new KeyrecError('CAP_E_DISK_LOW')
}

export interface SpaceMonitorOptions {
  /** Free space is under STOP_BELOW_BYTES: finalize the recording. Called once. */
  readonly stop: () => void
  /** Less than WARN_MINUTES of recording left: about this many whole minutes (1..WARN_MINUTES). */
  readonly warn?: (minutesLeft: number) => void
  /** Bytes the recording has written (or queued) so far: the source of the rate. */
  readonly writtenBytes?: () => number
  /** Wall clock in ms. Default `Date.now`. */
  readonly now?: () => number
  /** Default POLL_MS. */
  readonly intervalMs?: number
}

/** Whole minutes of recording left, at least 1, from the free bytes and the rate (bytes/s). */
export function minutesLeft(freeBytes: number, bytesPerSecond: number): number {
  const seconds = Math.max(0, freeBytes - STOP_BELOW_BYTES) / bytesPerSecond
  return Math.max(1, Math.min(WARN_MINUTES, Math.round(seconds / 60)))
}

export function monitorRecordingSpace(directory: string, options: SpaceMonitorOptions): () => void {
  const { stop, warn, writtenBytes } = options
  const now = options.now ?? Date.now
  const intervalMs = options.intervalMs ?? POLL_MS
  let active = true
  let timer: NodeJS.Timeout
  let lastAt = now()
  let lastBytes = writtenBytes?.() ?? 0
  let rate: number | undefined
  let warned = false

  const measure = (): void => {
    if (!writtenBytes) return
    const at = now()
    const bytes = writtenBytes()
    const seconds = (at - lastAt) / 1000
    if (bytes > lastBytes && seconds > 0) {
      const sample = (bytes - lastBytes) / seconds
      rate = rate === undefined ? sample : (rate + sample) / 2
    }
    lastAt = at
    lastBytes = bytes
  }

  const schedule = () => {
    timer = setTimeout(() => {
      void check()
    }, intervalMs)
  }
  const check = async () => {
    try {
      const free = await availableBytes(directory)
      if (!active) return
      if (free < STOP_BELOW_BYTES) {
        log.warn('Recording volume is almost full: stopping', { free })
        active = false
        stop()
        return
      }
      measure()
      if (rate !== undefined && warn) {
        const seconds = (free - STOP_BELOW_BYTES) / rate
        if (!warned && seconds < WARN_MINUTES * 60) {
          warned = true
          log.warn('Recording volume is running out', { free, bytesPerSecond: rate })
          warn(minutesLeft(free, rate))
        } else if (warned && seconds > REARM_MINUTES * 60) {
          warned = false
        }
      }
    } catch (err) {
      if (active) log.warn('Could not read recording volume space', { err })
    }
    if (active) schedule()
  }
  schedule()
  return () => {
    active = false
    clearTimeout(timer)
  }
}
