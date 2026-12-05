import { describe, expect, it } from 'vitest'
import type { Levels } from '../../shared/ipc/recorder'
import { relayLevels } from './levels-relay'

function harness() {
  let clock = 1_000
  let listener: ((levels: Levels) => void) | undefined
  const timers = new Map<number, { at: number; callback: () => void }>()
  let nextId = 1
  const sent: Levels[] = []
  const stop = relayLevels(
    {
      onLevels: (next) => {
        listener = next
        return () => {
          listener = undefined
        }
      },
    },
    (levels) => sent.push(levels),
    {
      now: () => clock,
      setTimer: (callback, ms) => {
        const id = nextId++
        timers.set(id, { at: clock + ms, callback })
        return id
      },
      clearTimer: (handle) => {
        timers.delete(handle as number)
      },
    },
  )
  const advance = (ms: number): void => {
    clock += ms
    for (const [id, timer] of [...timers]) {
      if (timer.at <= clock) {
        timers.delete(id)
        timer.callback()
      }
    }
  }
  const read = (rms: number): void => {
    listener?.({ mic: { rms, peak: rms + 6 } })
  }
  return { sent, read, advance, stop, timers, listening: () => listener !== undefined }
}

describe('relayLevels: the capture meters to the pop-up, at most 20 times a second', () => {
  it('sends the first reading at once', () => {
    const { sent, read } = harness()
    read(-20)
    expect(sent).toEqual([{ mic: { rms: -20, peak: -14 } }])
  })

  it('holds readings that come sooner than 50 ms and sends only the newest when the interval ends', () => {
    const { sent, read, advance } = harness()
    read(-20)
    advance(10)
    read(-30)
    advance(10)
    read(-40)
    expect(sent).toHaveLength(1)
    advance(30)
    expect(sent.map((levels) => levels.mic?.rms)).toEqual([-20, -40])
  })

  it('never sends more than 20 readings in a second, whatever comes in', () => {
    const { sent, read, advance } = harness()
    for (let ms = 0; ms < 1_000; ms += 5) {
      read(-ms / 20)
      advance(5)
    }
    expect(sent.length).toBeLessThanOrEqual(21)
    expect(sent.length).toBeGreaterThanOrEqual(19)
  })

  it('stops listening and drops a waiting reading when stopped', () => {
    const { sent, read, advance, stop, timers, listening } = harness()
    read(-20)
    read(-30)
    stop()
    expect(listening()).toBe(false)
    expect(timers.size).toBe(0)
    advance(100)
    expect(sent).toHaveLength(1)
  })
})
