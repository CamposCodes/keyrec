import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachMeters } from './audio/meter'
import { AUDIO_SAMPLE_RATE, browserEnvironment, createMixingContext } from './environment'

// The one file of the page that touches the browser's globals, tested against stand-ins for them: jsdom
// has no AudioContext, no MediaStream, no MediaRecorder and no media devices. What is checked here is
// what the page asks of the browser (the options of the context above all, which are what keeps the mix
// off the speakers and at the sample rate of Opus), and that every function of the environment is the
// call that it says it is. That the browser then does it is for the run in a real Electron
// (tests/integration/capture/capture-window.electron.test.ts).

class StubAudioContext {
  static readonly made: StubAudioContext[] = []
  /** Makes the browser refuse `sinkId`, as one that does not know the option does. */
  static refuseSink = false
  readonly options: AudioContextOptions

  constructor(options: AudioContextOptions) {
    if (StubAudioContext.refuseSink && 'sinkId' in options) {
      throw new TypeError('AudioContext: sinkId is not supported')
    }
    this.options = options
    StubAudioContext.made.push(this)
  }
}

class StubMediaStream {
  readonly tracks: readonly unknown[]

  constructor(tracks: readonly unknown[]) {
    this.tracks = tracks
  }
}

class StubMediaRecorder {
  static readonly isTypeSupported = vi.fn(
    (mimeType: string) => mimeType === 'audio/webm;codecs=opus',
  )
  readonly stream: unknown
  readonly options: unknown

  constructor(stream: unknown, options: unknown) {
    this.stream = stream
    this.options = options
  }
}

const mediaDevices = {
  getDisplayMedia: vi.fn<(constraints?: DisplayMediaStreamOptions) => Promise<string>>(() =>
    Promise.resolve('screen'),
  ),
  getUserMedia: vi.fn<(constraints?: MediaStreamConstraints) => Promise<string>>(() =>
    Promise.resolve('microphone'),
  ),
}

beforeEach(() => {
  StubAudioContext.made.length = 0
  StubAudioContext.refuseSink = false
  mediaDevices.getDisplayMedia.mockClear()
  mediaDevices.getUserMedia.mockClear()
  vi.stubGlobal('AudioContext', StubAudioContext)
  vi.stubGlobal('MediaStream', StubMediaStream)
  vi.stubGlobal('MediaRecorder', StubMediaRecorder)
  vi.stubGlobal('navigator', { mediaDevices })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the context that mixes', () => {
  it('runs at the sample rate of Opus, with big buffers, and renders to no device', () => {
    const context = createMixingContext() as unknown as StubAudioContext
    expect(context).toBeInstanceOf(StubAudioContext)
    expect(context.options).toEqual({
      sampleRate: 48_000,
      latencyHint: 'playback',
      sinkId: { type: 'none' },
    })
    expect(AUDIO_SAMPLE_RATE).toBe(48_000)
    expect(StubAudioContext.made).toHaveLength(1)
  })

  it('is made again without the sink when the browser does not know that option', () => {
    StubAudioContext.refuseSink = true
    const context = createMixingContext() as unknown as StubAudioContext
    expect(context.options).toEqual({ sampleRate: 48_000, latencyHint: 'playback' })
    // The refused attempt made nothing: one context, and it is this one.
    expect(StubAudioContext.made).toEqual([context])
  })
})

describe('the real environment', () => {
  it('asks the media devices for the screen and for the microphone, with the constraints it is given', async () => {
    const env = browserEnvironment()
    const screen: DisplayMediaStreamOptions = { video: { frameRate: 30 }, audio: true }
    const microphone: MediaStreamConstraints = { audio: { echoCancellation: false } }
    await expect(env.getDisplayMedia(screen)).resolves.toBe('screen')
    await expect(env.getUserMedia(microphone)).resolves.toBe('microphone')
    expect(mediaDevices.getDisplayMedia).toHaveBeenCalledExactlyOnceWith(screen)
    expect(mediaDevices.getUserMedia).toHaveBeenCalledExactlyOnceWith(microphone)
  })

  it('makes the context with the mixing options', () => {
    const context = browserEnvironment().createAudioContext() as unknown as StubAudioContext
    expect(context.options).toMatchObject({ sampleRate: 48_000, sinkId: { type: 'none' } })
  })

  it('makes a stream of the tracks that it is given, and a recorder of a stream with its options', () => {
    const env = browserEnvironment()
    const tracks = [{ kind: 'video' }, { kind: 'audio' }] as unknown as MediaStreamTrack[]
    const stream = env.createStream(tracks) as unknown as StubMediaStream
    expect(stream).toBeInstanceOf(StubMediaStream)
    expect(stream.tracks).toEqual(tracks)

    const options: MediaRecorderOptions = { mimeType: 'video/webm;codecs=vp9,opus' }
    const recorder = env.createRecorder(stream as unknown as MediaStream, options)
    expect(recorder).toBeInstanceOf(StubMediaRecorder)
    expect((recorder as unknown as StubMediaRecorder).stream).toBe(stream)
    expect((recorder as unknown as StubMediaRecorder).options).toBe(options)
  })

  it('asks the browser which types the recorder can make', () => {
    const env = browserEnvironment()
    expect(env.isTypeSupported('audio/webm;codecs=opus')).toBe(true)
    expect(env.isTypeSupported('video/mp4')).toBe(false)
    expect(StubMediaRecorder.isTypeSupported).toHaveBeenCalledWith('video/mp4')
  })

  it('meters with the meters of the audio folder, and tells the time by the wall clock', () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_764_000_000_000)
    const env = browserEnvironment()
    expect(env.attachMeters).toBe(attachMeters)
    expect(env.now()).toBe(1_764_000_000_000)
  })
})
