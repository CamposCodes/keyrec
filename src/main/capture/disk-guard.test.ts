import fs from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  POLL_MS,
  STOP_BELOW_BYTES,
  START_MIN_BYTES,
  checkRecordingSpace,
  minutesLeft,
  monitorRecordingSpace,
} from './disk-guard'

vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => '.' } }))

// CAP-11 / SM-27: the disk guard warns while there are minutes left, then stops under 200 MiB.

const MIB = 1024 * 1024
let free = 0
let statfsFails = false

beforeEach(() => {
  vi.useFakeTimers()
  free = 10_000 * MIB
  statfsFails = false
  const statfs = (): Promise<{ bavail: number; bsize: number }> =>
    statfsFails
      ? Promise.reject(new Error('EIO'))
      : Promise.resolve({ bavail: free / 4096, bsize: 4096 })
  vi.spyOn(fs.promises, 'statfs').mockImplementation(statfs as unknown as typeof fs.promises.statfs)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

/** A recording that writes `rate` bytes a second while it is not paused. */
function recording(rate: number) {
  let clock = 0
  let written = 0
  let paused = false
  const warn = vi.fn<(minutes: number) => void>()
  const stop = vi.fn<() => void>()
  const off = monitorRecordingSpace('C:/out', {
    warn,
    stop,
    now: () => clock,
    writtenBytes: () => written,
  })
  return {
    warn,
    stop,
    off,
    pause: (value: boolean) => {
      paused = value
    },
    /** One poll later: the clock and the bytes move, then the guard looks at the disk. */
    async tick(times = 1) {
      for (let i = 0; i < times; i++) {
        clock += POLL_MS
        if (!paused) written += (rate * POLL_MS) / 1000
        await vi.advanceTimersByTimeAsync(POLL_MS)
      }
    },
  }
}

describe('checkRecordingSpace', () => {
  it('refuses to start below 500 MiB and starts at 500 MiB', async () => {
    free = START_MIN_BYTES - 1
    await expect(checkRecordingSpace('C:/out')).rejects.toMatchObject({ code: 'CAP_E_DISK_LOW' })
    free = START_MIN_BYTES
    await expect(checkRecordingSpace('C:/out')).resolves.toBeUndefined()
  })
})

describe('minutesLeft', () => {
  it('counts to the 200 MiB stop, rounds, and stays within 1..10', () => {
    expect(minutesLeft(STOP_BELOW_BYTES + 8 * 60 * MIB, MIB)).toBe(8)
    expect(minutesLeft(STOP_BELOW_BYTES + 10, MIB)).toBe(1)
    expect(minutesLeft(STOP_BELOW_BYTES - MIB, MIB)).toBe(1)
    expect(minutesLeft(STOP_BELOW_BYTES + 60 * 60 * MIB, MIB)).toBe(10)
  })
})

describe('monitorRecordingSpace', () => {
  it('warns once when less than 10 min are left, before it stops (SM-27)', async () => {
    const r = recording(MIB)
    await r.tick()
    expect(r.warn).not.toHaveBeenCalled()
    // 8 min at 1 MiB/s above the stop.
    free = STOP_BELOW_BYTES + 8 * 60 * MIB
    await r.tick()
    expect(r.warn).toHaveBeenCalledExactlyOnceWith(8)
    free -= 30 * MIB
    await r.tick(3)
    expect(r.warn).toHaveBeenCalledOnce()
    expect(r.stop).not.toHaveBeenCalled()
    free = STOP_BELOW_BYTES - 1
    await r.tick()
    expect(r.stop).toHaveBeenCalledOnce()
    expect(r.warn.mock.invocationCallOrder[0]).toBeLessThan(r.stop.mock.invocationCallOrder[0] ?? 0)
    // Stopped: no more polls.
    await r.tick(3)
    expect(r.stop).toHaveBeenCalledOnce()
  })

  it('does not warn while plenty of time is left', async () => {
    const r = recording(MIB)
    free = STOP_BELOW_BYTES + 60 * 60 * MIB
    await r.tick(5)
    expect(r.warn).not.toHaveBeenCalled()
    r.off()
  })

  it('warns again after space was freed and runs low once more', async () => {
    const r = recording(MIB)
    free = STOP_BELOW_BYTES + 5 * 60 * MIB
    await r.tick()
    expect(r.warn).toHaveBeenCalledTimes(1)
    free = STOP_BELOW_BYTES + 20 * 60 * MIB
    await r.tick()
    free = STOP_BELOW_BYTES + 5 * 60 * MIB
    await r.tick()
    expect(r.warn).toHaveBeenCalledTimes(2)
    r.off()
  })

  it('leaves out a pause, which writes nothing, from the rate', async () => {
    const r = recording(MIB)
    await r.tick()
    r.pause(true)
    await r.tick(4)
    r.pause(false)
    free = STOP_BELOW_BYTES + 9 * 60 * MIB
    await r.tick()
    expect(r.warn).toHaveBeenCalledExactlyOnceWith(9)
    r.off()
  })

  it('has no warning before a rate is known, nor without one', async () => {
    free = STOP_BELOW_BYTES + MIB
    const stop = vi.fn()
    const off = monitorRecordingSpace('C:/out', { stop })
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(stop).not.toHaveBeenCalled()
    off()
    const r = recording(0)
    await r.tick(2)
    expect(r.warn).not.toHaveBeenCalled()
    r.off()
  })

  it('keeps polling when the volume cannot be read, and stops polling once unsubscribed', async () => {
    const r = recording(MIB)
    statfsFails = true
    await r.tick(2)
    expect(r.stop).not.toHaveBeenCalled()
    statfsFails = false
    free = STOP_BELOW_BYTES - 1
    r.off()
    await r.tick(2)
    expect(r.stop).not.toHaveBeenCalled()
  })
})
