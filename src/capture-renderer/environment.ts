import { attachMeters } from './audio/meter'

// What the capture page needs from the browser, in one object, so that the recording code never
// reaches for a global and a unit test hands it fakes (jsdom has no MediaRecorder, no AudioContext
// and no media devices). `browserEnvironment()` is the real one. Nothing else in this folder touches
// `navigator.mediaDevices`, `AudioContext` or `MediaRecorder`.

/** Sample rate of the mixer. Opus is made at 48 kHz, so no resampling is needed after the mix. */
export const AUDIO_SAMPLE_RATE = 48_000

export interface CaptureEnvironment {
  getDisplayMedia(constraints: DisplayMediaStreamOptions): Promise<MediaStream>
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>
  /** A context for mixing: running, at `AUDIO_SAMPLE_RATE`, and rendering to no device. */
  createAudioContext(): AudioContext
  createStream(tracks: readonly MediaStreamTrack[]): MediaStream
  createRecorder(stream: MediaStream, options: MediaRecorderOptions): MediaRecorder
  isTypeSupported(mimeType: string): boolean
  attachMeters: typeof attachMeters
  /** Wall clock in milliseconds since the epoch. */
  now(): number
}

// `sinkId` of an AudioContext is not in TypeScript's DOM lib yet.
interface AudioContextOptionsWithSink extends AudioContextOptions {
  sinkId?: { readonly type: 'none' }
}

/**
 * The context that mixes the microphone and the system audio for the recorders.
 *
 * It renders to no output device (`sinkId: { type: 'none' }`, Chromium 110 and later; seen working
 * in the Electron 45.5.0 that this app runs). The mix goes to a MediaStreamAudioDestinationNode and
 * the meters, never to a speaker, so there is no reason to open an output device: the context then
 * works on a machine that has none (a CI runner, a headless Linux box), it does not wake the
 * speakers, and its clock does not depend on a device that the recording has nothing to do with.
 * `latencyHint: 'playback'` lets the browser use bigger buffers: nobody listens, so latency costs
 * only CPU.
 *
 * If the browser refuses the option the context is made without it, which then renders to the
 * default device but still plays nothing, because nothing is connected to its destination.
 */
export function createMixingContext(): AudioContext {
  const options: AudioContextOptionsWithSink = {
    sampleRate: AUDIO_SAMPLE_RATE,
    latencyHint: 'playback',
    sinkId: { type: 'none' },
  }
  try {
    return new AudioContext(options)
  } catch {
    return new AudioContext({ sampleRate: AUDIO_SAMPLE_RATE, latencyHint: 'playback' })
  }
}

export function browserEnvironment(): CaptureEnvironment {
  return {
    getDisplayMedia: (constraints) => navigator.mediaDevices.getDisplayMedia(constraints),
    getUserMedia: (constraints) => navigator.mediaDevices.getUserMedia(constraints),
    createAudioContext: createMixingContext,
    createStream: (tracks) => new MediaStream([...tracks]),
    createRecorder: (stream, options) => new MediaRecorder(stream, options),
    isTypeSupported: (mimeType) => MediaRecorder.isTypeSupported(mimeType),
    attachMeters,
    now: () => Date.now(),
  }
}
