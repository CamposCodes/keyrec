import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'
import { dbfsToLevel } from '../primitives/meterScale.ts'
import type { AudioReading } from './types.ts'
import {
  CLIP_HOLD_MS,
  CLIP_THRESHOLD_DBFS,
  NO_SIGNAL_AFTER_MS,
  NO_SIGNAL_DBFS,
  useChannelSignal,
  type ChannelSignal,
} from './useChannelSignal.ts'

// UI-12: what a channel of the source picker makes of the capture meter's readings: the bars, the
// clip LED above -1 dBFS and the "no signal" hint after 5 s below -55 dBFS (docs/plan/02-capture.md
// section 7, and "From CAP-04" in CHANGE-REQUESTS). Fake timers drive the seconds.

interface Setup {
  reading?: AudioReading | null
  active?: boolean
}

function setup(initial: Setup = {}) {
  const reading = ref<AudioReading | null | undefined>(initial.reading ?? null)
  const active = ref(initial.active ?? true)
  const made: { signal?: ChannelSignal } = {}
  const wrapper = mount(
    defineComponent({
      setup() {
        made.signal = useChannelSignal({ reading, active })
        return () => null
      },
    }),
  )
  if (made.signal === undefined) throw new Error('the composable did not run')
  return { reading, active, signal: made.signal, wrapper }
}

const loud: AudioReading = { rms: -9, peak: -0.4 }
const normal: AudioReading = { rms: -24, peak: -12 }
const quiet: AudioReading = { rms: -80, peak: -72 }

const tick = async (ms: number): Promise<void> => {
  vi.advanceTimersByTime(ms)
  await nextTick()
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('the numbers of the plan', () => {
  it('has the thresholds of docs/plan/02-capture.md section 7', () => {
    expect(CLIP_THRESHOLD_DBFS).toBe(-1)
    expect(NO_SIGNAL_DBFS).toBe(-55)
    expect(NO_SIGNAL_AFTER_MS).toBe(5000)
  })
})

describe('useChannelSignal: the bars', () => {
  it('turns the rms and the peak into levels of the meter scale (-60 to 0 dBFS)', () => {
    const { signal } = setup({ reading: normal })

    expect(signal.level.value).toBeCloseTo(dbfsToLevel(-24), 6)
    expect(signal.peak.value).toBeCloseTo(dbfsToLevel(-12), 6)
    expect(signal.level.value).toBeCloseTo(0.6, 6)
    expect(signal.peak.value).toBeCloseTo(0.8, 6)
  })

  it('follows the readings as they come', async () => {
    const { signal, reading } = setup({ reading: quiet })
    expect(signal.level.value).toBe(0)

    reading.value = normal
    await nextTick()

    expect(signal.level.value).toBeGreaterThan(0.5)
  })

  it('is silence for no reading', () => {
    expect(setup({ reading: null }).signal.level.value).toBe(0)
    expect(setup({ reading: null }).signal.peak.value).toBe(0)
  })

  it('treats an undefined reading as no reading', async () => {
    const { signal, reading } = setup({ reading: normal })

    reading.value = undefined
    await nextTick()

    expect(signal.level.value).toBe(0)
  })
})

describe('useChannelSignal: the clip LED', () => {
  it('lights as soon as a peak goes above -1 dBFS', async () => {
    const { signal, reading } = setup({ reading: normal })
    expect(signal.clipping.value).toBe(false)

    reading.value = loud
    await nextTick()

    expect(signal.clipping.value).toBe(true)
  })

  it('does not light for -1 dBFS itself, nor for anything quieter', async () => {
    const { signal, reading } = setup()

    reading.value = { rms: -3, peak: CLIP_THRESHOLD_DBFS }
    await nextTick()

    expect(signal.clipping.value).toBe(false)
  })

  it('stays lit for 1.5 s after the last clipping reading, so that a single sample can be seen', async () => {
    const { signal, reading } = setup()
    reading.value = loud
    await nextTick()

    reading.value = normal
    await nextTick()
    await tick(CLIP_HOLD_MS - 1)
    expect(signal.clipping.value).toBe(true)
    await tick(1)
    expect(signal.clipping.value).toBe(false)
  })

  it('holds from the last clipping reading, not from the first', async () => {
    const { signal, reading } = setup()
    reading.value = loud
    await nextTick()
    await tick(1000)

    reading.value = { rms: -8, peak: -0.2 }
    await nextTick()
    await tick(1000)
    expect(signal.clipping.value).toBe(true)
    await tick(500)
    expect(signal.clipping.value).toBe(false)
  })

  it('goes out at once when the channel is switched off, and does not come on for a channel that is off', async () => {
    const { signal, reading, active } = setup()
    reading.value = loud
    await nextTick()

    active.value = false
    await nextTick()
    expect(signal.clipping.value).toBe(false)

    reading.value = { rms: -5, peak: -0.1 }
    await nextTick()
    expect(signal.clipping.value).toBe(false)
  })

  it('goes out when the readings stop', async () => {
    const { signal, reading } = setup()
    reading.value = loud
    await nextTick()

    reading.value = null
    await nextTick()

    expect(signal.clipping.value).toBe(false)
  })
})

describe('useChannelSignal: the "no signal" hint', () => {
  it('shows after 5 s of readings below -55 dBFS, and not before', async () => {
    const { signal, reading } = setup()

    reading.value = quiet
    await nextTick()
    await tick(NO_SIGNAL_AFTER_MS - 1)
    expect(signal.noSignal.value).toBe(false)
    await tick(1)
    expect(signal.noSignal.value).toBe(true)
  })

  it('counts from the first quiet reading: the next ones do not start it again', async () => {
    const { signal, reading } = setup({ reading: quiet })
    await tick(3000)

    reading.value = { rms: -81, peak: -73 }
    await nextTick()
    await tick(2000)

    expect(signal.noSignal.value).toBe(true)
  })

  it('does not show for a reading at -55 dBFS itself, which is signal', async () => {
    const { signal } = setup({ reading: { rms: -60, peak: NO_SIGNAL_DBFS } })

    await tick(NO_SIGNAL_AFTER_MS * 2)

    expect(signal.noSignal.value).toBe(false)
  })

  it('is cancelled by a reading above the floor before the 5 s are up', async () => {
    const { signal, reading } = setup({ reading: quiet })
    await tick(4000)

    reading.value = normal
    await nextTick()
    await tick(NO_SIGNAL_AFTER_MS * 2)

    expect(signal.noSignal.value).toBe(false)
  })

  it('goes away when the signal comes back, and a new silence has to last 5 s again', async () => {
    const { signal, reading } = setup({ reading: quiet })
    await tick(NO_SIGNAL_AFTER_MS)
    expect(signal.noSignal.value).toBe(true)

    reading.value = normal
    await nextTick()
    expect(signal.noSignal.value).toBe(false)

    reading.value = quiet
    await nextTick()
    await tick(NO_SIGNAL_AFTER_MS - 1)
    expect(signal.noSignal.value).toBe(false)
    await tick(1)
    expect(signal.noSignal.value).toBe(true)
  })

  it('says nothing for a channel that is off, and counts from the moment it is switched on', async () => {
    const { signal, active } = setup({ reading: quiet, active: false })
    await tick(NO_SIGNAL_AFTER_MS * 2)
    expect(signal.noSignal.value).toBe(false)

    active.value = true
    await nextTick()
    await tick(NO_SIGNAL_AFTER_MS - 1)
    expect(signal.noSignal.value).toBe(false)
    await tick(1)
    expect(signal.noSignal.value).toBe(true)
  })

  it('is cancelled when the channel is switched off, and by readings that stop', async () => {
    const off = setup({ reading: quiet })
    await tick(4000)
    off.active.value = false
    await nextTick()
    await tick(NO_SIGNAL_AFTER_MS)
    expect(off.signal.noSignal.value).toBe(false)

    const stopped = setup({ reading: quiet })
    await tick(NO_SIGNAL_AFTER_MS)
    expect(stopped.signal.noSignal.value).toBe(true)
    stopped.reading.value = null
    await nextTick()
    expect(stopped.signal.noSignal.value).toBe(false)
  })

  it('does not wait for the hint of a channel with no readings at all', async () => {
    const { signal } = setup({ reading: null })

    await tick(NO_SIGNAL_AFTER_MS * 2)

    expect(signal.noSignal.value).toBe(false)
  })
})

describe('useChannelSignal: leaving', () => {
  it('stops its timers when the component goes away', async () => {
    const { wrapper, reading } = setup()
    reading.value = loud
    await nextTick()
    reading.value = quiet
    await nextTick()
    expect(vi.getTimerCount()).toBeGreaterThan(0)

    wrapper.unmount()

    expect(vi.getTimerCount()).toBe(0)
  })
})
