import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import type { LevelReading } from '../../capture-renderer/audio/meter'
import type { OpenMicMeter } from './micMeter'
import { LEVELS_STALE_MS } from './useLevels'
import { useMicMonitor } from './useMicMonitor'

// The live MIC meter of Sources (point 6): when it opens the microphone, when it lets it go, and what
// it reads in between. The microphone itself is faked (micMeter.test.ts covers the real opener).

interface OpenedMeter {
  readonly deviceId: string | null
  readonly emit: (reading: LevelReading) => void
  readonly stop: ReturnType<typeof vi.fn>
}

function fakeOpener() {
  const opened: OpenedMeter[] = []
  let pending: (() => void) | undefined
  let hold = false
  const open = vi.fn<OpenMicMeter>((deviceId, onReading) => {
    const meter = { deviceId, emit: onReading, stop: vi.fn() }
    opened.push(meter)
    if (!hold) return Promise.resolve({ stop: meter.stop })
    return new Promise((resolve) => {
      pending = () => {
        resolve({ stop: meter.stop })
      }
    })
  })
  return {
    open,
    opened,
    /** The next opens wait for `release()`, as a slow permission prompt would. */
    holdOpens: () => {
      hold = true
    },
    release: () => pending?.(),
  }
}

let visibility: DocumentVisibilityState = 'visible'

function setVisibility(state: DocumentVisibilityState): void {
  visibility = state
  document.dispatchEvent(new Event('visibilitychange'))
}

function monitor(options: { active?: boolean; deviceId?: string | null } = {}) {
  const fake = fakeOpener()
  const active = ref(options.active ?? true)
  const deviceId = ref<string | null>(options.deviceId ?? null)
  const scope = effectScope()
  const reading = scope.run(() => useMicMonitor({ active, deviceId, open: fake.open }))
  if (reading === undefined) throw new Error('no scope')
  return { ...fake, active, deviceId, scope, reading }
}

beforeEach(() => {
  visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('useMicMonitor', () => {
  it('opens the chosen microphone while active, and reads what it measures', async () => {
    const { opened, reading } = monitor({ deviceId: 'usb-1' })
    await nextTick()

    expect(opened.map((meter) => meter.deviceId)).toEqual(['usb-1'])
    expect(reading.value).toBeNull()
    opened[0]?.emit({ rms: -24, peak: -12 })
    expect(reading.value).toEqual({ rms: -24, peak: -12 })
  })

  it('opens nothing while the channel is off, and stops when it goes off', async () => {
    const { open, opened, active, reading } = monitor({ active: false })
    expect(open).not.toHaveBeenCalled()

    active.value = true
    await nextTick()
    await Promise.resolve()
    opened[0]?.emit({ rms: -30, peak: -20 })
    active.value = false
    await nextTick()

    expect(opened[0]?.stop).toHaveBeenCalledTimes(1)
    expect(reading.value).toBeNull()
  })

  it('opens the new device when the choice changes, and closes the old one', async () => {
    const { opened, deviceId } = monitor({ deviceId: 'usb-1' })
    await Promise.resolve()

    deviceId.value = 'usb-2'
    await nextTick()
    await Promise.resolve()

    expect(opened.map((meter) => meter.deviceId)).toEqual(['usb-1', 'usb-2'])
    expect(opened[0]?.stop).toHaveBeenCalledTimes(1)
    expect(opened[1]?.stop).not.toHaveBeenCalled()
  })

  it('measures nothing while the pop-up is hidden, and starts again when it shows', async () => {
    const { opened, reading } = monitor()
    await Promise.resolve()

    setVisibility('hidden')
    await nextTick()
    expect(opened[0]?.stop).toHaveBeenCalledTimes(1)
    expect(reading.value).toBeNull()

    setVisibility('visible')
    await nextTick()
    expect(opened).toHaveLength(2)
  })

  it('does not start in a pop-up that is hidden already', () => {
    visibility = 'hidden'
    const { open } = monitor()

    expect(open).not.toHaveBeenCalled()
  })

  it('closes a microphone that opens after it was given up, and drops its readings', async () => {
    const fake = monitor({ active: false })
    fake.holdOpens()
    fake.active.value = true
    await nextTick()

    fake.active.value = false
    await nextTick()
    fake.opened[0]?.emit({ rms: -10, peak: -3 })
    fake.release()
    await Promise.resolve()
    await Promise.resolve()

    expect(fake.opened[0]?.stop).toHaveBeenCalledTimes(1)
    expect(fake.reading.value).toBeNull()
  })

  it('stays at zero when the microphone cannot be opened', async () => {
    const fake = monitor({ active: false })
    fake.open.mockRejectedValueOnce(new DOMException('', 'NotAllowedError'))

    fake.active.value = true
    await nextTick()
    await Promise.resolve()

    expect(fake.reading.value).toBeNull()
  })

  it('falls back to zero when the readings stop, as the capture meters do', async () => {
    vi.useFakeTimers()
    const { opened, reading } = monitor()
    await Promise.resolve()

    opened[0]?.emit({ rms: -24, peak: -12 })
    vi.advanceTimersByTime(LEVELS_STALE_MS - 1)
    expect(reading.value).not.toBeNull()
    vi.advanceTimersByTime(1)
    expect(reading.value).toBeNull()
  })

  it('stops the microphone and stops listening when its scope ends', async () => {
    const { opened, scope } = monitor()
    await Promise.resolve()
    const remove = vi.spyOn(document, 'removeEventListener')

    scope.stop()

    expect(opened[0]?.stop).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
  })
})
