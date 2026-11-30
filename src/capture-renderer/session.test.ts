import { describe, expect, it, vi } from 'vitest'
import { CaptureError } from './errors'
import type { CaptureRequest } from '../shared/ipc/recorder'
import { CaptureSession, SessionCancelledError } from './session'
import {
  containing,
  createFakeBridge,
  createFakeEnvironment,
  FakeRecorder,
  FakeStream,
  FakeTrack,
  refuses,
  type FakeBridge,
  type FakeEnvironment,
  type FakeEnvironmentOptions,
} from './session.testkit'

// The capture session: prepare, start, pause, resume, stop and cancel, with the browser and main
// replaced by fakes (./session.testkit.ts). What is checked is what main relies on: what a prepare
// answers, that nothing is recorded before `start`, that a stop leaves nothing behind, in what order
// things are let go, and what the page tells main when a source ends or a recorder fails.

const SCREEN = { width: 1920, height: 1080, frameRate: 30 }

function request(overrides: Partial<CaptureRequest> = {}): CaptureRequest {
  return {
    video: { frameRate: 30 },
    mic: { echoCancellation: false, gain: 1 },
    systemAudio: { gain: 1 },
    ...overrides,
  }
}

interface Rig {
  readonly fake: FakeEnvironment
  readonly bridge: FakeBridge
  readonly session: CaptureSession
  readonly reports: unknown[]
  readonly screen: FakeTrack
  readonly system: FakeTrack
  readonly mic: FakeTrack
}

function rig(options: FakeEnvironmentOptions & { stopTimeoutMs?: number } = {}): Rig {
  const screen = new FakeTrack('video', SCREEN)
  const system = new FakeTrack('audio')
  const mic = new FakeTrack('audio')
  const fake = createFakeEnvironment({
    display: new FakeStream([screen, system]),
    mic: new FakeStream([mic]),
    ...options,
  })
  const bridge = createFakeBridge()
  const reports: unknown[] = []
  const session = new CaptureSession({
    env: fake.env,
    bridge: bridge.bridge,
    report: (error) => reports.push(error),
    settleMs: 0,
    stopTimeoutMs: options.stopTimeoutMs ?? 5000,
  })
  return { fake, bridge, session, reports, screen, system, mic }
}

function code(error: unknown): string | undefined {
  return error instanceof CaptureError ? error.code : undefined
}

function recorderOf(fake: FakeEnvironment, index: number): FakeRecorder {
  const recorder = fake.recorders[index]
  if (recorder === undefined) throw new Error(`there is no recorder ${index}`)
  return recorder
}

/** A promise that a test settles by hand. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function settle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0)
  })
}

describe('prepare', () => {
  it('opens everything and says what it got, and records nothing', async () => {
    const { fake, session } = rig()

    const prepared = await session.prepare(request())

    expect(prepared).toEqual({
      video: { width: 1920, height: 1080, frameRate: 30 },
      mic: true,
      systemAudio: 'active',
      tracks: {
        video: { mimeType: 'video/webm;codecs=vp9,opus' },
        audio: { mimeType: 'audio/webm;codecs=opus' },
      },
    })
    expect(session.state).toBe('prepared')
    // The part that runs before the countdown: the streams are open and the recorders exist, but
    // none of them has been started.
    expect(fake.recorders).toHaveLength(2)
    expect(fake.recorders.every((recorder) => recorder.calls.length === 0)).toBe(true)
    expect(fake.attachMeters).toHaveBeenCalledTimes(1)
  })

  it('gives the screen recorder the screen with the mix, and the sidecar the mix alone', async () => {
    const { fake, session, screen } = rig()
    await session.prepare(request())
    const [video, audio] = fake.recorders
    const mixed = fake.contexts[0]?.destinations[0]?.stream?.getAudioTracks()[0]
    expect(mixed).toBeDefined()
    expect(video?.stream.tracks).toEqual([screen, mixed])
    expect(audio?.stream.tracks).toEqual([mixed])
    expect(video?.options).toMatchObject({
      mimeType: 'video/webm;codecs=vp9,opus',
      videoBitsPerSecond: 2_488_320,
      audioBitsPerSecond: 128_000,
    })
    expect(audio?.options).toMatchObject({
      mimeType: 'audio/webm;codecs=opus',
      audioBitsPerSecond: 128_000,
    })
    expect(audio?.options.videoBitsPerSecond).toBeUndefined()
  })

  it('records the screen without sound, with no mixer, no meters and no sidecar, when no audio is asked for', async () => {
    const { fake, session } = rig()
    const prepared = await session.prepare(request({ mic: null, systemAudio: null }))
    expect(prepared.tracks).toEqual({ video: { mimeType: 'video/webm;codecs=vp9' } })
    expect(prepared).toMatchObject({ mic: false, systemAudio: 'off' })
    expect(fake.contexts).toHaveLength(0)
    expect(fake.attachMeters).not.toHaveBeenCalled()
    expect(fake.recorders).toHaveLength(1)
    expect(fake.recorders[0]?.options.audioBitsPerSecond).toBeUndefined()
  })

  it('records the sound alone, with the sidecar only, when no screen is asked for', async () => {
    const { fake, session } = rig()
    const prepared = await session.prepare(request({ video: null, systemAudio: null }))
    expect(prepared.video).toBeNull()
    expect(prepared.tracks).toEqual({ audio: { mimeType: 'audio/webm;codecs=opus' } })
    expect(fake.recorders).toHaveLength(1)
    expect(fake.getDisplayMedia).not.toHaveBeenCalled()
  })

  it('goes on without the system audio when it turns out to be unavailable, and does not meter it', async () => {
    const { fake, session } = rig({ display: new FakeStream([new FakeTrack('video', SCREEN)]) })
    const prepared = await session.prepare(request())
    expect(prepared).toMatchObject({ mic: true, systemAudio: 'unavailable' })
    expect(prepared.tracks.audio).toBeDefined()
    expect(Object.keys(fake.meters[0]?.sources ?? {})).toEqual(['mic'])
  })

  it('rejects with CAP_E_STREAM, leaving nothing open, when the system audio was the only thing asked for and is not there', async () => {
    const screen = new FakeTrack('video', SCREEN)
    const { fake, session } = rig({ display: new FakeStream([screen]) })
    const error = await session
      .prepare(request({ video: null, mic: null }))
      .catch((caught: unknown) => caught)
    expect(code(error)).toBe('CAP_E_STREAM')
    expect(screen.stop).toHaveBeenCalled()
    expect(fake.contexts).toHaveLength(0)
    expect(session.state).toBe('idle')
  })

  it('starts each source at the gain it was asked for', async () => {
    const { fake, session } = rig()
    await session.prepare(
      request({ mic: { echoCancellation: false, gain: 0.5 }, systemAudio: { gain: 2 } }),
    )
    const context = fake.contexts[0]
    expect(context?.gains.map((node) => node.gain.value)).toEqual([0.5, 2])
  })

  it('meters each source that is open, after its gain', async () => {
    const { fake, session } = rig()
    await session.prepare(request())
    const meters = fake.meters[0]
    const context = fake.contexts[0]
    expect(meters?.context).toBe(context)
    expect(meters?.sources).toEqual({ mic: context?.gains[0], system: context?.gains[1] })
  })

  it('carries on without meters when they cannot start, and says so', async () => {
    const failure = new Error('the worklet module could not be loaded')
    const { fake, session, reports } = rig({ metersFail: failure })
    const prepared = await session.prepare(request())
    expect(prepared.tracks.video).toBeDefined()
    expect(session.state).toBe('prepared')
    expect(reports).toEqual([failure])
    expect(fake.meters).toHaveLength(0)
    // And a stop later has no meters to dispose of, and no trouble with it.
    await session.start()
    expect(await session.stop()).toMatchObject({ complete: true })
  })

  it('reports a meter that fails while it runs', async () => {
    const { fake, session, reports } = rig()
    await session.prepare(request())
    const failure = new Error('meter "mic" failed')
    fake.meters[0]?.onError?.(failure)
    expect(reports).toEqual([failure])
  })

  it('leaves the size of the screen out of the answer when the browser did not report it', async () => {
    const bare = new FakeTrack('video', {})
    const { session } = rig({ display: new FakeStream([bare]) })
    const prepared = await session.prepare(request({ mic: null, systemAudio: null }))
    expect(prepared.video).toEqual({})
  })

  it('rounds a size that is not whole, and keeps a rate that is not', async () => {
    const odd = new FakeTrack('video', { width: 1920.4, height: 1079.6, frameRate: 29.97 })
    const { session } = rig({ display: new FakeStream([odd]) })
    const prepared = await session.prepare(request({ mic: null, systemAudio: null }))
    expect(prepared.video).toEqual({ width: 1920, height: 1080, frameRate: 29.97 })
  })

  it('takes the name of the mime type from the recorder when it has one', async () => {
    const { fake, session } = rig()
    const make = fake.env.createRecorder
    fake.env.createRecorder = (stream, options) => {
      const recorder = make(stream, options)
      ;(recorder as unknown as FakeRecorder).mimeType = 'video/webm;codecs=vp9,opus;x'
      return recorder
    }
    const prepared = await session.prepare(request())
    expect(prepared.tracks.video?.mimeType).toBe('video/webm;codecs=vp9,opus;x')
  })

  it('refuses a second prepare while one is open', async () => {
    const { session } = rig()
    await session.prepare(request())
    await expect(session.prepare(request())).rejects.toThrow(/idle session, and it is prepared/u)
  })
})

describe('when a prepare fails', () => {
  it('names a refused screen, and leaves nothing open', async () => {
    const { fake, session } = rig({ display: refuses(new DOMException('no', 'NotAllowedError')) })
    const error = await session.prepare(request()).catch((caught: unknown) => caught)
    expect(code(error)).toBe('CAP_E_PERMISSION_SCREEN')
    expect(session.state).toBe('idle')
    expect(fake.contexts).toHaveLength(0)
  })

  it('names a refused microphone, and stops the screen that was already open', async () => {
    const { session, screen, system } = rig({
      mic: refuses(new DOMException('no', 'NotAllowedError')),
    })
    const error = await session.prepare(request()).catch((caught: unknown) => caught)
    expect(code(error)).toBe('CAP_E_PERMISSION_MIC')
    expect(screen.stop).toHaveBeenCalled()
    expect(system.stop).toHaveBeenCalled()
    expect(session.state).toBe('idle')
  })

  it('names a browser that cannot encode, and lets go of the mixer and the streams', async () => {
    const { fake, session, screen, mic } = rig({ supported: [] })
    const error = await session.prepare(request()).catch((caught: unknown) => caught)
    expect(code(error)).toBe('CAP_E_ENCODER')
    expect(fake.contexts[0]?.state).toBe('closed')
    // The meters are let go of before the context is closed.
    expect(fake.events).toEqual(['meters.dispose', 'context.close'])
    expect(screen.stop).toHaveBeenCalled()
    expect(mic.stop).toHaveBeenCalled()
    expect(session.state).toBe('idle')
  })

  it('names a recorder that cannot be made', async () => {
    const { fake, session } = rig()
    fake.env.createRecorder = () => {
      throw new DOMException('not supported', 'NotSupportedError')
    }
    const error = await session.prepare(request()).catch((caught: unknown) => caught)
    expect(code(error)).toBe('CAP_E_ENCODER')
    expect(session.state).toBe('idle')
    // A new try is not blocked by the one that failed.
    fake.env.createRecorder = (stream, options) =>
      new FakeRecorder(stream as unknown as FakeStream, options) as unknown as MediaRecorder
    await expect(session.prepare(request())).resolves.toBeDefined()
  })

  it('names a mixer that will not run', async () => {
    const { fake, session } = rig()
    const make = fake.env.createAudioContext
    fake.env.createAudioContext = () => {
      const context = make() as unknown as { state: string; stubbornlySuspended: boolean }
      context.state = 'suspended'
      context.stubbornlySuspended = true
      return context as unknown as AudioContext
    }
    const error = await session.prepare(request()).catch((caught: unknown) => caught)
    expect(code(error)).toBe('CAP_E_STREAM')
    expect(session.state).toBe('idle')
  })
})

describe('recording', () => {
  it('starts both recorders with a slice of a second, and says when', async () => {
    const { fake, session } = rig()
    await session.prepare(request())
    fake.clock.now = 1_764_000_005_000

    const started = await session.start()

    expect(started).toEqual({ at: 1_764_000_005_000 })
    expect(fake.recorders.map((recorder) => recorder.state)).toEqual(['recording', 'recording'])
    expect(fake.recorders.map((recorder) => recorder.timeslice)).toEqual([1000, 1000])
    expect(session.state).toBe('recording')
  })

  it('lets go of everything, and says CAP_E_ENCODER, when a recorder will not start', async () => {
    const { fake, session, screen } = rig()
    await session.prepare(request())
    recorderOf(fake, 1).startThrows = new DOMException('no', 'NotSupportedError')
    const error = await session.start().catch((caught: unknown) => caught)
    expect(code(error)).toBe('CAP_E_ENCODER')
    expect(session.state).toBe('idle')
    expect(screen.stop).toHaveBeenCalled()
    expect(fake.contexts[0]?.state).toBe('closed')
  })

  it('sends the chunks of each recorder to main, in order, tagged with the track', async () => {
    const { fake, bridge, session } = rig()
    await session.prepare(request())
    await session.start()
    const [video, audio] = [recorderOf(fake, 0), recorderOf(fake, 1)]
    video.emit(Uint8Array.of(1))
    audio.emit(Uint8Array.of(10))
    video.emit(Uint8Array.of(2, 2))
    audio.emit(Uint8Array.of(11))
    await settle()
    const byTrack = (track: string): number[][] =>
      bridge.chunks.filter((chunk) => chunk.track === track).map((chunk) => [...chunk.bytes])
    expect(byTrack('video')).toEqual([[1], [2, 2]])
    expect(byTrack('audio')).toEqual([[10], [11]])
  })

  it('pauses and resumes both recorders, and says when; the meters keep running', async () => {
    const { fake, session } = rig()
    await session.prepare(request())
    await session.start()
    fake.clock.now += 1000
    expect(session.pause()).toEqual({ at: fake.clock.now })
    expect(fake.recorders.map((recorder) => recorder.state)).toEqual(['paused', 'paused'])
    expect(session.state).toBe('paused')
    fake.clock.now += 2000
    expect(session.resume()).toEqual({ at: fake.clock.now })
    expect(fake.recorders.map((recorder) => recorder.state)).toEqual(['recording', 'recording'])
    expect(session.state).toBe('recording')
    // Nothing about a pause touches the meters.
    expect(fake.meters[0]?.handle.dispose).not.toHaveBeenCalled()
  })

  it('says CAP_E_ENCODER when a recorder refuses to pause', async () => {
    const { fake, session } = rig()
    await session.prepare(request())
    await session.start()
    recorderOf(fake, 0).pause = () => {
      throw new DOMException('no', 'InvalidStateError')
    }
    expect(() => session.pause()).toThrow(CaptureError)
    expect(session.state).toBe('recording')
  })

  it('refuses a step that does not fit where the session is', async () => {
    const { session } = rig()
    expect(() => session.pause()).toThrow(/pause\(\) needs a session that is recording/u)
    await expect(session.start()).rejects.toThrow(/start\(\) needs a session that is prepared/u)
    await expect(session.stop()).rejects.toThrow(/stop\(\) needs/u)
    await session.prepare(request())
    expect(() => session.resume()).toThrow(/resume\(\) needs a session that is paused/u)
    expect(() => session.pause()).toThrow(/needs a session that is recording, and it is prepared/u)
    await session.start()
    await expect(session.start()).rejects.toThrow(/and it is recording/u)
  })
})

describe('stopping', () => {
  it('flushes both recorders, sends their last chunks, and has let go of everything when it returns', async () => {
    const { fake, bridge, session, screen, system, mic } = rig()
    await session.prepare(request())
    await session.start()
    recorderOf(fake, 0).emit(Uint8Array.of(1))
    recorderOf(fake, 0).finalChunk = Uint8Array.of(2)
    recorderOf(fake, 1).finalChunk = Uint8Array.of(20)
    fake.clock.now += 5000

    const stopped = await session.stop()

    expect(stopped).toEqual({ at: fake.clock.now, complete: true })
    // Every chunk, the last ones included, is with main before the answer. The two recorders stop
    // side by side, so only the order within a track is fixed.
    const byTrack = (track: string): number[][] =>
      bridge.chunks.filter((chunk) => chunk.track === track).map((chunk) => [...chunk.bytes])
    expect(byTrack('video')).toEqual([[1], [2]])
    expect(byTrack('audio')).toEqual([[20]])
    expect(bridge.chunks).toHaveLength(3)
    expect(session.state).toBe('idle')
    for (const track of [screen, system, mic]) expect(track.stop).toHaveBeenCalled()
    expect(fake.contexts[0]?.state).toBe('closed')
  })

  it('lets go of the meters before the context they live in closes', async () => {
    const { fake, session } = rig()
    await session.prepare(request())
    await session.start()
    await session.stop()
    expect(fake.events).toEqual(['meters.dispose', 'context.close'])
  })

  it('stops a paused recording', async () => {
    const { fake, session } = rig()
    await session.prepare(request())
    await session.start()
    session.pause()
    recorderOf(fake, 0).finalChunk = Uint8Array.of(3)
    expect(await session.stop()).toMatchObject({ complete: true })
  })

  it('says the recording is not complete when a recorder does not say it stopped in time', async () => {
    const { fake, session } = rig({ stopTimeoutMs: 30 })
    await session.prepare(request())
    await session.start()
    recorderOf(fake, 1).stopMode = 'silent'
    const stopped = await session.stop()
    expect(stopped.complete).toBe(false)
    // It still let go of everything.
    expect(session.state).toBe('idle')
    expect(fake.contexts[0]?.state).toBe('closed')
  })

  it('says it is not complete when a chunk could not be sent, and tells main so', async () => {
    const { fake, bridge, session } = rig()
    await session.prepare(request())
    await session.start()
    bridge.failNextChunk(new Error('IPC_E_HANDLER: the handler failed'))
    recorderOf(fake, 0).emit(Uint8Array.of(1))
    recorderOf(fake, 0).emit(Uint8Array.of(2))
    const stopped = await session.stop()
    expect(stopped.complete).toBe(false)
    expect(bridge.notifications).toEqual([
      { type: 'failed', message: containing('A video chunk could not be sent') },
    ])
    // The failure is said once, and nothing was sent after the chunk that failed.
    expect(bridge.chunks).toEqual([])
  })

  it('tells main about an encoder error with its code, and ends the recording as not complete', async () => {
    const { fake, bridge, session } = rig()
    await session.prepare(request())
    await session.start()
    recorderOf(fake, 0).fail(new DOMException('encoder failed', 'EncodingError'))
    expect(bridge.notifications).toEqual([
      {
        type: 'failed',
        code: 'CAP_E_ENCODER',
        message: containing('The video recorder failed'),
      },
    ])
    // The other recorder goes on until main decides, and the stop that follows still works.
    expect(recorderOf(fake, 1).state).toBe('recording')
    expect((await session.stop()).complete).toBe(false)
  })

  it('does not say a failure after everything has been let go', async () => {
    const { fake, bridge, session } = rig()
    await session.prepare(request())
    await session.start()
    const video = recorderOf(fake, 0)
    await session.stop()
    video.onerror?.({ error: new Error('late') })
    expect(bridge.notifications).toEqual([])
  })
})

describe('sources that end', () => {
  it.each([
    ['video', (rigged: Rig) => rigged.screen],
    ['mic', (rigged: Rig) => rigged.mic],
    ['system', (rigged: Rig) => rigged.system],
  ] as const)('tells main when the %s ends by itself', async (name, pick) => {
    const rigged = rig()
    await rigged.session.prepare(request())
    await rigged.session.start()
    pick(rigged).end()
    expect(rigged.bridge.notifications).toEqual([{ type: 'trackEnded', track: name }])
    // The recording goes on: it is main that decides what an ended source means.
    expect(rigged.session.state).toBe('recording')
    expect(rigged.fake.recorders.map((recorder) => recorder.state)).toEqual([
      'recording',
      'recording',
    ])
  })

  it('tells main about a source that ends during the countdown, before the recording starts', async () => {
    const rigged = rig()
    await rigged.session.prepare(request())
    rigged.screen.end()
    expect(rigged.bridge.notifications).toEqual([{ type: 'trackEnded', track: 'video' }])
  })

  it('says nothing about a track that the session itself lets go of, and takes its listeners off', async () => {
    const rigged = rig()
    await rigged.session.prepare(request())
    await rigged.session.start()
    await rigged.session.stop()
    expect(rigged.screen.listenerCount).toBe(0)
    expect(rigged.mic.listenerCount).toBe(0)
    rigged.screen.end()
    expect(rigged.bridge.notifications).toEqual([])
  })
})

describe('cancel', () => {
  it('releases a prepared session, the meters before the context', async () => {
    const { fake, session, screen, system, mic } = rig()
    await session.prepare(request())
    await session.cancel()
    expect(session.state).toBe('idle')
    expect(fake.events).toEqual(['meters.dispose', 'context.close'])
    for (const track of [screen, system, mic]) expect(track.stop).toHaveBeenCalled()
    // And the session can be used again.
    await expect(session.prepare(request())).resolves.toBeDefined()
  })

  it('drops a recording that is under way, and sends nothing more', async () => {
    const { fake, bridge, session } = rig()
    await session.prepare(request())
    await session.start()
    await session.cancel()
    expect(session.state).toBe('idle')
    recorderOf(fake, 0).emit(Uint8Array.of(1))
    await settle()
    expect(bridge.chunks).toEqual([])
    expect(fake.recorders.map((recorder) => recorder.state)).toEqual(['inactive', 'inactive'])
  })

  it('is harmless when there is nothing open', async () => {
    const { session } = rig()
    await expect(session.cancel()).resolves.toBeUndefined()
    expect(session.state).toBe('idle')
  })

  it('ends a prepare that waits for a picker: the stream that arrives late is stopped, and the prepare rejects', async () => {
    const screen = new FakeTrack('video', SCREEN)
    const late = deferred<FakeStream>()
    const { fake, session, mic } = rig({ display: () => late.promise })
    const preparing = session.prepare(request())
    const rejected = expect(preparing).rejects.toBeInstanceOf(SessionCancelledError)
    await settle()
    expect(session.state).toBe('preparing')

    await session.cancel()
    expect(session.state).toBe('idle')

    // The person picks a screen after all, long after the cancel.
    late.resolve(new FakeStream([screen]))
    await rejected
    expect(screen.stop).toHaveBeenCalled()
    // Nothing was built on it, and the microphone was never touched.
    expect(fake.getUserMedia).not.toHaveBeenCalled()
    expect(mic.stop).not.toHaveBeenCalled()
    expect(fake.contexts).toHaveLength(0)
    expect(session.state).toBe('idle')
  })

  it('does not let a prepare that was cancelled clobber the one that came after it', async () => {
    const oldScreen = new FakeTrack('video', SCREEN)
    const newScreen = new FakeTrack('video', SCREEN)
    const late = deferred<FakeStream>()
    let calls = 0
    const { session, fake } = rig({
      display: () => {
        calls += 1
        return calls === 1 ? late.promise : Promise.resolve(new FakeStream([newScreen]))
      },
    })

    const first = session.prepare(request({ mic: null, systemAudio: null }))
    const firstRejected = expect(first).rejects.toBeInstanceOf(SessionCancelledError)
    await settle()
    await session.cancel()

    const second = await session.prepare(request({ mic: null, systemAudio: null }))
    expect(second.tracks.video).toBeDefined()
    expect(session.state).toBe('prepared')

    late.resolve(new FakeStream([oldScreen]))
    await firstRejected

    // The old prepare let go of its own screen only. The new one is still prepared and still open.
    expect(oldScreen.stop).toHaveBeenCalled()
    expect(newScreen.stop).not.toHaveBeenCalled()
    expect(session.state).toBe('prepared')
    await session.start()
    expect(fake.recorders.filter((recorder) => recorder.state === 'recording')).toHaveLength(1)
  })

  it('ends a prepare that is already building the mixer, and releases what it built', async () => {
    const slowMeters = deferred<undefined>()
    const { fake, session, screen, mic } = rig()
    const attach = fake.attachMeters.getMockImplementation()
    if (attach === undefined) throw new Error('the fake environment has no meters')
    fake.attachMeters.mockImplementationOnce(async (context, sources, onLevels, options) => {
      await slowMeters.promise
      return attach(context, sources, onLevels, options)
    })
    const preparing = session.prepare(request())
    const rejected = expect(preparing).rejects.toBeInstanceOf(SessionCancelledError)
    // Until the meters are asked for, the streams are open and the mixer is built.
    await vi.waitFor(() => {
      expect(fake.attachMeters).toHaveBeenCalled()
    })

    await session.cancel()
    slowMeters.resolve(undefined)
    await rejected

    expect(fake.contexts[0]?.state).toBe('closed')
    // The meters that came up late were let go of too, before their context closed.
    expect(fake.events).toEqual(['meters.dispose', 'context.close'])
    expect(screen.stop).toHaveBeenCalled()
    expect(mic.stop).toHaveBeenCalled()
  })
})

describe('the level of a source', () => {
  it('changes while the session is prepared or recording', async () => {
    const { fake, session } = rig()
    await session.prepare(request())
    session.setGain('mic', 0.25)
    expect(fake.contexts[0]?.gains[0]?.gain.value).toBe(0.25)
    await session.start()
    session.setGain('system', 3)
    expect(fake.contexts[0]?.gains[1]?.gain.value).toBe(3)
  })

  it('needs a session that has audio', async () => {
    const { session } = rig()
    expect(() => {
      session.setGain('mic', 1)
    }).toThrow(/prepared session with audio/u)
    await session.prepare(request({ mic: null, systemAudio: null }))
    expect(() => {
      session.setGain('mic', 1)
    }).toThrow(/prepared session with audio/u)
  })

  it('refuses a source that is not open', async () => {
    const { session } = rig({ display: new FakeStream([new FakeTrack('video', SCREEN)]) })
    await session.prepare(request())
    expect(() => {
      session.setGain('system', 1)
    }).toThrow(/system is not open/u)
  })
})

describe('the meters', () => {
  it('send what they read to main, for the sources that are open', async () => {
    const { fake, bridge, session } = rig()
    await session.prepare(request())
    fake.meters[0]?.onLevels({ mic: { rms: -20, peak: -19.5 }, system: { rms: -30, peak: -25 } })
    expect(bridge.levels).toEqual([
      { mic: { rms: -20, peak: -19.5 }, system: { rms: -30, peak: -25 } },
    ])
  })

  it('send only the key of the source that is open', async () => {
    const { fake, bridge, session } = rig({
      display: new FakeStream([new FakeTrack('video', SCREEN)]),
    })
    await session.prepare(request())
    fake.meters[0]?.onLevels({ mic: { rms: -20, peak: -20 } })
    expect(bridge.levels).toEqual([{ mic: { rms: -20, peak: -20 } }])
  })

  it('are not a reason to fail when main cannot be reached', async () => {
    const { fake, bridge, session } = rig()
    bridge.failLevels(new Error('the window is closing'))
    await session.prepare(request())
    expect(() => {
      fake.meters[0]?.onLevels({ mic: { rms: -20, peak: -20 } })
    }).not.toThrow()
    await settle()
  })

  it('report from the moment of the prepare, before anything records: it is a mic test as it stands', async () => {
    const { fake, bridge, session } = rig({
      display: new FakeStream([new FakeTrack('video', SCREEN)]),
    })
    await session.prepare(request({ video: null, systemAudio: null }))
    expect(session.state).toBe('prepared')
    fake.meters[0]?.onLevels({ mic: { rms: -42, peak: -40 } })
    expect(bridge.levels).toHaveLength(1)
    expect(fake.recorders.every((recorder) => recorder.state === 'inactive')).toBe(true)
  })
})
