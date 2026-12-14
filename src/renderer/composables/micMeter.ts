import {
  attachMeters,
  type LevelReading,
  type MeterHandle,
} from '../../capture-renderer/audio/meter'
import { createMixingContext } from '../../capture-renderer/environment'

// The microphone test of Sources (DESIGN_SPEC 4.2, 2026-12-14, point 6): the pop-up opens the
// microphone the settings choose and measures it with the meter of the capture (the AudioWorklet of
// src/capture-renderer/audio/meter.ts, `{ rms, peak }` in dBFS, at most 20 times a second), so the
// MIC meter moves before anything records. Nothing is recorded and nothing is written: there is no
// MediaRecorder and no IPC, the readings stay in this page. The context renders to no output device
// and nothing is connected to its destination, so nothing is played either.
//
// The microphone is asked for as the capture asks for it (src/capture-renderer/acquire.ts): the
// device as a preference, and echo cancellation, noise suppression and automatic gain off. The last
// one matters most: Chromium's gain control can move the volume of the input in the OS, which would
// change what a recording that starts next gets. The session permission policy (ARCH-10,
// src/main/security/permissions.ts) lets the app's own pages use `media`; the pop-up is one of them.
//
// The system audio is not measured here: it only comes with a screen capture (`getDisplayMedia` with
// loopback), which main grants to the capture window alone, from a plan armed for one recording
// (src/main/capture/display-media.ts).

export interface MicMeterEnvironment {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>
  /** A running context that renders to no device: the one the capture mixes in. */
  createAudioContext(): AudioContext
  attachMeters: typeof attachMeters
}

export function browserMicMeterEnvironment(): MicMeterEnvironment {
  return {
    getUserMedia: (constraints) => navigator.mediaDevices.getUserMedia(constraints),
    createAudioContext: createMixingContext,
    attachMeters,
  }
}

export interface MicMeter {
  /** Stops the meter, the microphone and the context. Safe to call more than once. */
  stop(): void
}

/** Opens a microphone meter: `deviceId` null is the default device. */
export type OpenMicMeter = (
  deviceId: string | null,
  onReading: (reading: LevelReading) => void,
) => Promise<MicMeter>

/** The constraints of the test: the capture's own (acquire.ts), so the two hear the same signal. */
export function micTestConstraints(deviceId: string | null): MediaStreamConstraints {
  return {
    audio: {
      // A preference, not a demand: with a device that is gone, the default one answers.
      ...(deviceId === null ? {} : { deviceId: { ideal: deviceId } }),
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
    video: false,
  }
}

/**
 * Opens the microphone and its meter. Rejects when the microphone is refused or missing, or the
 * meter cannot be made; nothing stays open then.
 */
export async function openMicMeter(
  deviceId: string | null,
  onReading: (reading: LevelReading) => void,
  env: MicMeterEnvironment = browserMicMeterEnvironment(),
): Promise<MicMeter> {
  const stream = await env.getUserMedia(micTestConstraints(deviceId))
  let context: AudioContext | undefined
  let meters: MeterHandle | undefined
  let stopped = false
  const stop = (): void => {
    if (stopped) return
    stopped = true
    meters?.dispose()
    for (const track of stream.getTracks()) track.stop()
    context?.close().catch(() => undefined)
  }
  try {
    context = env.createAudioContext()
    if (context.state !== 'running') await context.resume()
    const source = context.createMediaStreamSource(stream)
    meters = await env.attachMeters(context, { mic: source }, (levels) => {
      onReading(levels.mic)
    })
  } catch (error) {
    stop()
    throw error
  }
  return { stop }
}
