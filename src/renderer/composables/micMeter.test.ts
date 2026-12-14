import { describe, expect, it, vi } from 'vitest'
import type { LevelReading } from '../../capture-renderer/audio/meter'
import { micTestConstraints, openMicMeter, type MicMeterEnvironment } from './micMeter'

// The microphone test of Sources (point 6): what it asks the browser for, and that it lets go of
// everything it opened. jsdom has no media devices and no AudioContext, so the environment is faked.

function fakeEnvironment(options: { state?: AudioContextState; attachFails?: boolean } = {}) {
  const track = { stop: vi.fn() }
  const stream = { getTracks: () => [track] } as unknown as MediaStream
  const source = { kind: 'source' } as unknown as MediaStreamAudioSourceNode
  const context = {
    state: options.state ?? 'running',
    resume: vi.fn(() => Promise.resolve()),
    close: vi.fn(() => Promise.resolve()),
    createMediaStreamSource: vi.fn(() => source),
  }
  const meters = { dispose: vi.fn() }
  let emit: ((levels: Readonly<Record<'mic', LevelReading>>) => void) | undefined
  const env: MicMeterEnvironment = {
    getUserMedia: vi.fn(() => Promise.resolve(stream)),
    createAudioContext: vi.fn(() => context as unknown as AudioContext),
    attachMeters: vi.fn((_context, _sources, onLevels) => {
      if (options.attachFails === true) return Promise.reject(new Error('no worklet'))
      emit = onLevels as typeof emit
      return Promise.resolve(meters)
    }),
  }
  return {
    env,
    track,
    stream,
    source,
    context,
    meters,
    emit: (reading: LevelReading) => emit?.({ mic: reading }),
  }
}

describe('micTestConstraints', () => {
  it('asks for the raw microphone, as the capture does: no echo cancellation, noise suppression or gain', () => {
    expect(micTestConstraints(null)).toEqual({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      video: false,
    })
  })

  it('prefers the chosen device without demanding it', () => {
    expect(micTestConstraints('usb-1').audio).toMatchObject({ deviceId: { ideal: 'usb-1' } })
  })
})

describe('openMicMeter', () => {
  it('opens the microphone, taps it with the capture meter and hands on its readings', async () => {
    const fake = fakeEnvironment()
    const readings: LevelReading[] = []

    await openMicMeter('usb-1', (reading) => readings.push(reading), fake.env)
    fake.emit({ rms: -24, peak: -12 })

    expect(fake.env.getUserMedia).toHaveBeenCalledWith(micTestConstraints('usb-1'))
    expect(fake.context.createMediaStreamSource).toHaveBeenCalledWith(fake.stream)
    expect(fake.env.attachMeters).toHaveBeenCalledWith(
      fake.context,
      { mic: fake.source },
      expect.any(Function),
    )
    expect(readings).toEqual([{ rms: -24, peak: -12 }])
  })

  it('resumes a context that starts suspended', async () => {
    const fake = fakeEnvironment({ state: 'suspended' })

    await openMicMeter(null, () => undefined, fake.env)

    expect(fake.context.resume).toHaveBeenCalled()
  })

  it('stops the meter, the microphone and the context, once', async () => {
    const fake = fakeEnvironment()
    const meter = await openMicMeter(null, () => undefined, fake.env)

    meter.stop()
    meter.stop()

    expect(fake.meters.dispose).toHaveBeenCalledTimes(1)
    expect(fake.track.stop).toHaveBeenCalledTimes(1)
    expect(fake.context.close).toHaveBeenCalledTimes(1)
  })

  it('leaves nothing open when the meter cannot be made', async () => {
    const fake = fakeEnvironment({ attachFails: true })

    await expect(openMicMeter(null, () => undefined, fake.env)).rejects.toThrow('no worklet')

    expect(fake.track.stop).toHaveBeenCalledTimes(1)
    expect(fake.context.close).toHaveBeenCalledTimes(1)
  })

  it('rejects, with nothing to stop, when the microphone is refused', async () => {
    const fake = fakeEnvironment()
    vi.mocked(fake.env.getUserMedia).mockRejectedValueOnce(new DOMException('', 'NotAllowedError'))

    await expect(openMicMeter(null, () => undefined, fake.env)).rejects.toThrow()

    expect(fake.env.createAudioContext).not.toHaveBeenCalled()
  })
})
