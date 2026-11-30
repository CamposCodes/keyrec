import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CaptureError, isRefusal } from './errors'
import type { CaptureRequest } from '../shared/ipc/recorder'
import { acquireStreams, SYSTEM_AUDIO_SETTLE_MS } from './acquire'
import {
  asStream,
  createFakeEnvironment,
  FakeStream,
  FakeTrack,
  refuses,
  type FakeEnvironment,
} from './session.testkit'

// Opening the streams: what is asked of the browser, what comes back, and what each failure is called.

const SCREEN = { width: 1920, height: 1080, frameRate: 30 }

function request(overrides: Partial<CaptureRequest> = {}): CaptureRequest {
  return {
    video: { frameRate: 30 },
    mic: { echoCancellation: false, gain: 1 },
    systemAudio: { gain: 1 },
    ...overrides,
  }
}

/** A screen stream that comes with a system audio track. */
function displayWithAudio(audio = new FakeTrack('audio')): FakeStream {
  return new FakeStream([new FakeTrack('video', SCREEN), audio])
}

async function acquire(
  fake: FakeEnvironment,
  asked: CaptureRequest,
): ReturnType<typeof acquireStreams> {
  const pending = acquireStreams(asked, fake.env)
  // A rejection that comes before the caller looks is not an unhandled one: the caller awaits it.
  pending.catch(() => undefined)
  // The wait that a system audio track gets to prove it is alive.
  await vi.advanceTimersByTimeAsync(SYSTEM_AUDIO_SETTLE_MS)
  return pending
}

function code(error: unknown): string | undefined {
  return error instanceof CaptureError ? error.code : undefined
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('what is asked of the browser', () => {
  it('asks the screen for the frame rate, and the system audio raw', async () => {
    const fake = createFakeEnvironment({ display: displayWithAudio() })
    await acquire(fake, request({ video: { frameRate: 24 } }))
    expect(fake.getDisplayMedia).toHaveBeenCalledWith({
      video: { frameRate: { ideal: 24, max: 24 } },
      // Display capture applies all three unless it is told not to (Chromium 156).
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    })
  })

  it('asks for no audio from the screen when the system audio is not wanted', async () => {
    const fake = createFakeEnvironment()
    await acquire(fake, request({ systemAudio: null, mic: null }))
    expect(fake.getDisplayMedia).toHaveBeenCalledWith({
      video: { frameRate: { ideal: 30, max: 30 } },
      audio: false,
    })
  })

  it('asks the microphone raw: no echo cancellation unless asked, never noise suppression or gain', async () => {
    const fake = createFakeEnvironment({ display: displayWithAudio() })
    await acquire(fake, request({ mic: { echoCancellation: true, gain: 1 } }))
    expect(fake.getUserMedia).toHaveBeenCalledWith({
      audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false },
    })
  })

  it('prefers the device that was named, and does not insist on it', async () => {
    const fake = createFakeEnvironment({ display: displayWithAudio() })
    await acquire(fake, request({ mic: { deviceId: 'usb-mic', echoCancellation: false, gain: 1 } }))
    expect(fake.getUserMedia).toHaveBeenCalledWith({
      audio: {
        deviceId: { ideal: 'usb-mic' },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    })
  })

  it('opens the screen before the microphone, so that a cancelled picker never turns the mic on', async () => {
    const order: string[] = []
    const fake = createFakeEnvironment({
      display: () => {
        order.push('screen')
        return Promise.resolve(displayWithAudio())
      },
    })
    fake.getUserMedia.mockImplementation(() => {
      order.push('mic')
      return Promise.resolve(asStream(new FakeStream([new FakeTrack('audio')])))
    })
    await acquire(fake, request())
    expect(order).toEqual(['screen', 'mic'])
  })

  it('does not touch the screen for a recording of the microphone alone', async () => {
    const fake = createFakeEnvironment()
    const acquired = await acquire(fake, request({ video: null, systemAudio: null }))
    expect(fake.getDisplayMedia).not.toHaveBeenCalled()
    expect(acquired.video).toBeUndefined()
    expect(acquired.mic).toBeDefined()
    expect(acquired.systemAudio).toBe('off')
  })

  it('does not touch the microphone when it is not wanted', async () => {
    const fake = createFakeEnvironment({ display: displayWithAudio() })
    const acquired = await acquire(fake, request({ mic: null }))
    expect(fake.getUserMedia).not.toHaveBeenCalled()
    expect(acquired.mic).toBeUndefined()
  })
})

describe('what comes back', () => {
  it('returns the screen track, the microphone and the live system audio, each on its own', async () => {
    const audio = new FakeTrack('audio')
    const fake = createFakeEnvironment({ display: displayWithAudio(audio) })
    const acquired = await acquire(fake, request())
    expect(acquired.video?.kind).toBe('video')
    expect(acquired.mic?.getAudioTracks()).toHaveLength(1)
    expect(acquired.system?.getAudioTracks()).toEqual([audio])
    expect(acquired.systemAudio).toBe('active')
  })

  it('answers an audio-only recording of the system audio with a screen that it stops at once', async () => {
    const screen = new FakeTrack('video', SCREEN)
    const audio = new FakeTrack('audio')
    const fake = createFakeEnvironment({ display: new FakeStream([screen, audio]) })
    const acquired = await acquire(fake, request({ video: null, mic: null }))
    // The browser does not give audio alone, so a screen was asked for.
    expect(fake.getDisplayMedia).toHaveBeenCalledWith(expect.objectContaining({ video: true }))
    expect(screen.stop).toHaveBeenCalled()
    expect(acquired.video).toBeUndefined()
    expect(acquired.systemAudio).toBe('active')
    expect(audio.stop).not.toHaveBeenCalled()
  })

  it('stops an audio track that came with the screen when nobody asked for the system audio', async () => {
    const audio = new FakeTrack('audio')
    const fake = createFakeEnvironment({ display: displayWithAudio(audio) })
    const acquired = await acquire(fake, request({ systemAudio: null }))
    expect(audio.stop).toHaveBeenCalled()
    expect(acquired.system).toBeUndefined()
    expect(acquired.systemAudio).toBe('off')
  })
})

describe('the system audio that is not there', () => {
  it('is unavailable when no audio track came with the screen (Linux in v1, a handler that gave none)', async () => {
    const fake = createFakeEnvironment()
    const acquired = await acquire(fake, request())
    expect(acquired.systemAudio).toBe('unavailable')
    expect(acquired.system).toBeUndefined()
    // The screen and the microphone are untouched by it.
    expect(acquired.video).toBeDefined()
    expect(acquired.mic).toBeDefined()
  })

  it('is unavailable when the track had ended already (macOS 14.2 and later, permission refused)', async () => {
    const ended = new FakeTrack('audio', {}, true)
    const fake = createFakeEnvironment({ display: displayWithAudio(ended) })
    const pending = acquireStreams(request(), fake.env)
    // An ended track needs no wait: nothing to see in a moment that has not already been seen.
    const acquired = await pending
    expect(acquired.systemAudio).toBe('unavailable')
    expect(acquired.system).toBeUndefined()
  })

  it('is unavailable when the track ends within the moment that it is given to settle', async () => {
    const audio = new FakeTrack('audio')
    const fake = createFakeEnvironment({ display: displayWithAudio(audio) })
    const pending = acquireStreams(request(), fake.env)
    await vi.advanceTimersByTimeAsync(SYSTEM_AUDIO_SETTLE_MS / 2)
    audio.readyState = 'ended'
    await vi.advanceTimersByTimeAsync(SYSTEM_AUDIO_SETTLE_MS)
    const acquired = await pending
    expect(acquired.systemAudio).toBe('unavailable')
    expect(audio.stop).toHaveBeenCalled()
  })

  it('is never an error, and never reaches for a "Monitor of" input', async () => {
    const fake = createFakeEnvironment()
    await acquire(fake, request())
    // Only the screen and the microphone were opened: there is no third device to fall back to.
    expect(fake.getDisplayMedia).toHaveBeenCalledTimes(1)
    expect(fake.getUserMedia).toHaveBeenCalledTimes(1)
    for (const call of fake.getUserMedia.mock.calls) {
      expect(JSON.stringify(call)).not.toMatch(/monitor/iu)
    }
  })

  it('keeps only the live tracks when some are live and some are not', async () => {
    const live = new FakeTrack('audio')
    const dead = new FakeTrack('audio', {}, true)
    const fake = createFakeEnvironment({
      display: new FakeStream([new FakeTrack('video', SCREEN), dead, live]),
    })
    const acquired = await acquire(fake, request())
    expect(acquired.systemAudio).toBe('active')
    expect(acquired.system?.getAudioTracks()).toEqual([live])
  })
})

describe('what fails', () => {
  function rejection(name: string, message = 'refused'): DOMException {
    return new DOMException(message, name)
  }

  it.each([
    ['NotAllowedError', 'CAP_E_PERMISSION_SCREEN'],
    ['SecurityError', 'CAP_E_PERMISSION_SCREEN'],
    ['NotReadableError', 'CAP_E_STREAM'],
    ['AbortError', 'CAP_E_STREAM'],
    ['TypeError', 'CAP_E_STREAM'],
  ])('names a screen that fails with %s %s', async (name, expected) => {
    const fake = createFakeEnvironment({ display: refuses(rejection(name)) })
    const pending = acquireStreams(request(), fake.env)
    await expect(pending).rejects.toSatisfy((error: unknown) => code(error) === expected)
  })

  it.each([
    ['NotAllowedError', 'CAP_E_PERMISSION_MIC'],
    ['NotFoundError', 'CAP_E_STREAM'],
    ['NotReadableError', 'CAP_E_STREAM'],
    ['OverconstrainedError', 'CAP_E_STREAM'],
  ])('names a microphone that fails with %s %s', async (name, expected) => {
    const fake = createFakeEnvironment({
      display: displayWithAudio(),
      mic: refuses(rejection(name)),
    })
    const pending = acquireStreams(request(), fake.env)
    const settled = expect(pending).rejects.toSatisfy((error: unknown) => code(error) === expected)
    await vi.advanceTimersByTimeAsync(SYSTEM_AUDIO_SETTLE_MS)
    await settled
  })

  it('reads an AbortError of the screen as a refusal, not as a permission: the handler of main said no, or the portal was cancelled', async () => {
    const original = rejection('AbortError', 'Invalid capture constraints')
    const fake = createFakeEnvironment({ display: refuses(original) })
    const error = await acquireStreams(request(), fake.env).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(CaptureError)
    expect((error as CaptureError).code).toBe('CAP_E_STREAM')
    expect((error as CaptureError).refused).toBe(true)
    expect(isRefusal(error)).toBe(true)
    expect((error as CaptureError).message).toContain('refused, or the picker was cancelled')
    expect((error as CaptureError).message).toContain('AbortError: Invalid capture constraints')
    // The microphone was not touched: nothing was shared.
    expect(fake.getUserMedia).not.toHaveBeenCalled()
  })

  it('does not call any other failure of the screen a refusal', async () => {
    for (const name of ['NotAllowedError', 'SecurityError', 'NotReadableError', 'TypeError']) {
      const fake = createFakeEnvironment({ display: refuses(rejection(name)) })
      const error = await acquireStreams(request(), fake.env).catch((caught: unknown) => caught)
      expect((error as CaptureError).refused, name).toBe(false)
      expect(isRefusal(error), name).toBe(false)
    }
  })

  it('does not call an AbortError of the microphone a refusal: only the screen has a handler that can say no', async () => {
    const fake = createFakeEnvironment({
      display: displayWithAudio(),
      mic: refuses(rejection('AbortError')),
    })
    const pending = acquireStreams(request(), fake.env)
    const settled = pending.catch((caught: unknown) => caught)
    await vi.advanceTimersByTimeAsync(SYSTEM_AUDIO_SETTLE_MS)
    const error = await settled
    expect((error as CaptureError).code).toBe('CAP_E_STREAM')
    expect((error as CaptureError).refused).toBe(false)
  })

  it('keeps the reason of the browser for the log, short, and the original as the cause', async () => {
    const original = rejection('NotAllowedError', 'Permission denied by system')
    const fake = createFakeEnvironment({ display: refuses(original) })
    const error = await acquireStreams(request(), fake.env).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(CaptureError)
    expect((error as CaptureError).message).toContain(
      'NotAllowedError: Permission denied by system',
    )
    expect((error as CaptureError).cause).toBe(original)
    expect((error as CaptureError).message.length).toBeLessThan(300)
  })

  it('handles a rejection that is not an Error at all', async () => {
    const fake = createFakeEnvironment()
    fake.getDisplayMedia.mockRejectedValue('nope')
    const error = await acquireStreams(request(), fake.env).catch((caught: unknown) => caught)
    expect(code(error)).toBe('CAP_E_STREAM')
    expect((error as CaptureError).message).toContain('nope')
  })

  it('stops the screen when the microphone fails, so that nothing stays shared', async () => {
    const screen = new FakeTrack('video', SCREEN)
    const audio = new FakeTrack('audio')
    const fake = createFakeEnvironment({
      display: new FakeStream([screen, audio]),
      mic: refuses(rejection('NotAllowedError')),
    })
    const pending = acquireStreams(request(), fake.env)
    const settled = expect(pending).rejects.toBeInstanceOf(CaptureError)
    await vi.advanceTimersByTimeAsync(SYSTEM_AUDIO_SETTLE_MS)
    await settled
    expect(screen.stop).toHaveBeenCalled()
    expect(audio.stop).toHaveBeenCalled()
  })

  it('stops what it opened when the screen came without a video track', async () => {
    const audio = new FakeTrack('audio')
    const fake = createFakeEnvironment({ display: new FakeStream([audio]) })
    const error = await acquireStreams(request(), fake.env).catch((caught: unknown) => caught)
    expect(code(error)).toBe('CAP_E_STREAM')
    expect(audio.stop).toHaveBeenCalled()
    expect(fake.getUserMedia).not.toHaveBeenCalled()
  })

  it('rejects, and stops the screen, when the microphone stream has no audio track', async () => {
    const screen = new FakeTrack('video', SCREEN)
    const fake = createFakeEnvironment({
      display: new FakeStream([screen]),
      mic: new FakeStream([]),
    })
    const error = await acquire(fake, request({ systemAudio: null })).catch(
      (caught: unknown) => caught,
    )
    expect(code(error)).toBe('CAP_E_STREAM')
    expect(screen.stop).toHaveBeenCalled()
  })
})

describe('release', () => {
  it('stops every track that is still open, and only once', async () => {
    const screen = new FakeTrack('video', SCREEN)
    const system = new FakeTrack('audio')
    const micTrack = new FakeTrack('audio')
    const fake = createFakeEnvironment({
      display: new FakeStream([screen, system]),
      mic: new FakeStream([micTrack]),
    })
    const acquired = await acquire(fake, request())
    acquired.release()
    acquired.release()
    for (const track of [screen, system, micTrack]) expect(track.stop).toHaveBeenCalledTimes(1)
  })
})
