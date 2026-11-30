import { AUDIO_SOURCES, MAX_GAIN, MIN_GAIN, type AudioSource } from '../shared/capture/vocabulary'
import type { CaptureEnvironment } from './environment'
import { CaptureError } from './errors'

// The mixer (docs/plan/02 section 1): one AudioContext in which the microphone and the system audio
// each pass through a GainNode of their own and then meet in a MediaStreamAudioDestinationNode. The
// recorders record that node's stream, so both recorders get the same mix. The meters listen at the
// two GainNodes (`taps`), after the gain, so that what they show is what is recorded.
//
//   mic stream ----> source ----> gain ----+----> destination ----> recorders
//                                          '----> meter
//   system stream -> source ----> gain ----+
//                                          '----> meter
//
// Nothing is connected to the context's destination: the sound goes to the recorders and the
// meters and to no loudspeaker. A MediaStreamAudioDestinationNode and an AudioWorkletNode that has no
// output are both processed without it (checked on Electron 45.5.0, with a context that has no
// output device at all).
//
// Close it in this order: the meters (`MeterHandle.dispose()`, src/capture-renderer/audio/meter.ts),
// then `Mixer.dispose()`, which takes the graph apart and closes the context.

export interface MixerInput {
  readonly mic: MediaStream | undefined
  readonly system: MediaStream | undefined
  /** Linear gain of each source. */
  readonly gains: Readonly<Record<AudioSource, number>>
}

export interface Mixer {
  readonly context: AudioContext
  /** The mix: a stream with one audio track. */
  readonly output: MediaStream
  /** Where the meters listen: one node for each source that is open. */
  readonly taps: Readonly<Partial<Record<AudioSource, AudioNode>>>
  /** Changes a source's level at once. Throws if that source is not open. */
  setGain(source: AudioSource, gain: number): void
  /** Takes the graph apart and closes the context. Safe to call more than once. */
  dispose(): Promise<void>
}

/** A gain the browser can use: finite and inside the range of the contract. */
export function clampGain(gain: number): number {
  if (Number.isNaN(gain)) return 1
  return Math.min(MAX_GAIN, Math.max(MIN_GAIN, gain))
}

/**
 * Builds the graph and starts the context. Rejects with `CAP_E_STREAM` if the context will not run:
 * a suspended context renders no audio, so every recording would be silent without a word.
 */
export async function createMixer(env: CaptureEnvironment, input: MixerInput): Promise<Mixer> {
  const context = env.createAudioContext()
  const nodes: AudioNode[] = []
  const taps: Partial<Record<AudioSource, GainNode>> = {}

  const dispose = async (): Promise<void> => {
    for (const node of nodes.splice(0)) {
      try {
        node.disconnect()
      } catch {
        // Already disconnected: the graph is coming down anyway.
      }
    }
    if (context.state !== 'closed') {
      try {
        await context.close()
      } catch {
        // Closed by someone else between the check and the call.
      }
    }
  }

  try {
    // Electron's default autoplay policy starts a context as running, and the factory pins
    // `no-user-gesture-required` for this window, so this is a no-op in practice. It stays because a
    // suspended context is silent without any error.
    if (context.state !== 'running') await context.resume()
    if (context.state !== 'running') {
      throw new CaptureError('CAP_E_STREAM', 'The audio mixer could not be started')
    }

    const destination = context.createMediaStreamDestination()
    nodes.push(destination)
    for (const source of AUDIO_SOURCES) {
      const stream = input[source]
      if (stream === undefined) continue
      const node = context.createMediaStreamSource(stream)
      const gain = context.createGain()
      gain.gain.value = clampGain(input.gains[source])
      node.connect(gain)
      gain.connect(destination)
      nodes.push(node, gain)
      taps[source] = gain
    }

    return {
      context,
      output: destination.stream,
      taps,
      setGain(source, value) {
        const gain = taps[source]
        if (gain === undefined) throw new Error(`The ${source} is not open`)
        gain.gain.value = clampGain(value)
      },
      dispose,
    }
  } catch (error) {
    await dispose()
    throw error
  }
}
