import type { SystemAudioState } from '../shared/capture/vocabulary'
import type { CaptureRequest } from '../shared/ipc/recorder'
import { SessionCancelledError } from './cancelled'
import type { CaptureEnvironment } from './environment'
import { CaptureError, type PageErrorCode } from './errors'

// Opening the streams (docs/plan/02 sections 1, 3 and 4): the screen, the system audio that rides
// with it, and the microphone. Nothing is recorded here. Everything that was opened is stopped by
// `release()`, and also when opening fails half way, so a failed `prepare` leaves no light on.
//
// The screen comes first, the microphone second. The screen may wait for a picker that the person
// can cancel (Wayland shows the desktop's own), and a cancelled screen must not have turned the
// microphone on.
//
// What the answers mean (what `getDisplayMedia` rejects with was seen on Electron 45.5.0, and is
// written down in the header of src/main/capture/display-media.ts, CAP-05).
//  - A screen that rejects with `NotAllowedError` or `SecurityError` is `CAP_E_PERMISSION_SCREEN`: the
//    permission policy of the session (ARCH-10) or the operating system said no.
//  - A screen that rejects with `AbortError` is not a permission problem. It is how a refusal of main's
//    display-media handler looks (`callback(null)`: no plan was armed, the request came from another
//    window, the plan had expired), and how a Wayland portal that the person cancelled looks. It is
//    `CAP_E_STREAM` with `refused` set, which the recording machine reads: for a cancelled portal it
//    goes back to idle without a word, for the rest it says that the screen could not be opened. (The
//    plan of docs/plan/02 section 8 had this as `NotAllowedError`; it is not.)
//  - A microphone that is refused is `CAP_E_PERMISSION_MIC`. The person may then record without it.
//  - Anything else (no device, a device in use, a stream that has no track, a source that cannot be
//    started: `NotReadableError`) is `CAP_E_STREAM`.
//  - The system audio is never an error. It is `unavailable` when no audio track came with the
//    screen, or when the one that came had ended already or ended within a moment: macOS 14.2 and
//    later give an ended track, with no error, when "System Audio Recording" was refused
//    (docs/plan/CHANGE-REQUESTS.md, "From CAP-01"). The recording goes on without it. There is no
//    fallback to an audio input called "Monitor of ...": Chromium does not list monitor sources.
//
// Display capture applies echo cancellation, noise suppression and automatic gain to its audio unless
// told not to (Chromium 156 reports all three on for a track that has not been asked otherwise). On
// the system audio that mangles what the computer plays, so all three are asked off, as on the
// microphone: the recording keeps the raw signal that whisper does best with (docs/plan/02 section 1).

/** How long a system audio track gets to end by itself before it is taken for a live one. */
export const SYSTEM_AUDIO_SETTLE_MS = 100

const RAW_AUDIO = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
} as const

export interface Acquired {
  /** The screen or window. Missing for an audio-only recording. */
  readonly video: MediaStreamTrack | undefined
  /** The microphone, as a stream of its own. */
  readonly mic: MediaStream | undefined
  /** The system audio that is live, as a stream of its own. */
  readonly system: MediaStream | undefined
  readonly systemAudio: SystemAudioState
  /** Stops every track that was opened. Safe to call more than once. */
  release(): void
}

const PERMISSION_ERRORS: ReadonlySet<string> = new Set([
  'NotAllowedError',
  'SecurityError',
  'PermissionDeniedError',
])

function errorName(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'name' in error) {
    return typeof error.name === 'string' ? error.name : 'Error'
  }
  return 'Error'
}

/** `Name: message`, short, and without anything the person typed. */
function describeError(error: unknown): string {
  const message =
    typeof error === 'object' && error !== null && 'message' in error
      ? String(error.message)
      : String(error)
  return `${errorName(error)}: ${message}`.slice(0, 200)
}

function openingFailed(source: 'screen' | 'microphone', error: unknown): CaptureError {
  const denied = PERMISSION_ERRORS.has(errorName(error))
  // Only the screen has a handler in main that can say no, and a portal that can be cancelled.
  const refused = source === 'screen' && errorName(error) === 'AbortError'
  let code: PageErrorCode = 'CAP_E_STREAM'
  if (denied) code = source === 'screen' ? 'CAP_E_PERMISSION_SCREEN' : 'CAP_E_PERMISSION_MIC'
  let what: string
  if (source === 'microphone') {
    what = denied ? 'The microphone is not allowed' : 'The microphone could not be opened'
  } else if (refused) {
    what = 'The screen was not shared: the request was refused, or the picker was cancelled'
  } else {
    what = denied ? 'The screen was not shared' : 'The screen could not be opened'
  }
  return new CaptureError(code, `${what} (${describeError(error)})`, { cause: error, refused })
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

/** The tracks that are live after a moment's wait. A track that has ended already needs no wait. */
async function liveAfterSettling(
  tracks: readonly MediaStreamTrack[],
  settleMs: number,
): Promise<MediaStreamTrack[]> {
  if (tracks.every((track) => track.readyState === 'ended')) return []
  await delay(settleMs)
  return tracks.filter((track) => track.readyState === 'live')
}

export interface AcquireOptions {
  /** How long a system audio track gets to end by itself. Default `SYSTEM_AUDIO_SETTLE_MS`. */
  readonly settleMs?: number
  /**
   * Asked after every step that waits. When it says yes, the streams that are open are stopped and
   * the call rejects with `SessionCancelledError`, so that a cancel that came during a picker does
   * not go on to turn the microphone on.
   */
  readonly isCancelled?: () => boolean
}

/**
 * Opens what the request asks for. Rejects with a `CaptureError` (see the top of this file), or with
 * `SessionCancelledError`, and leaves nothing open when it does.
 */
export async function acquireStreams(
  request: CaptureRequest,
  env: CaptureEnvironment,
  options: AcquireOptions = {},
): Promise<Acquired> {
  const settleMs = options.settleMs ?? SYSTEM_AUDIO_SETTLE_MS
  const checkCancelled = (): void => {
    if (options.isCancelled?.() === true) throw new SessionCancelledError()
  }
  const opened = new Set<MediaStreamTrack>()
  const release = (): void => {
    for (const track of opened) track.stop()
    opened.clear()
  }
  /** Stops a track now and forgets it. */
  const drop = (track: MediaStreamTrack): void => {
    track.stop()
    opened.delete(track)
  }

  try {
    let video: MediaStreamTrack | undefined
    let system: MediaStream | undefined
    let systemAudio: SystemAudioState = 'off'

    if (request.video !== null || request.systemAudio !== null) {
      let display: MediaStream
      try {
        display = await env.getDisplayMedia({
          // An audio-only recording that wants the system audio still has to ask for a screen: the
          // browser does not give audio alone. Its video track is stopped below.
          video:
            request.video === null
              ? true
              : { frameRate: { ideal: request.video.frameRate, max: request.video.frameRate } },
          audio: request.systemAudio === null ? false : RAW_AUDIO,
        })
      } catch (error) {
        throw openingFailed('screen', error)
      }
      for (const track of display.getTracks()) opened.add(track)
      checkCancelled()

      const videoTracks = display.getVideoTracks()
      if (request.video === null) {
        for (const track of videoTracks) drop(track)
      } else {
        video = videoTracks[0]
        if (video === undefined) {
          throw new CaptureError('CAP_E_STREAM', 'The screen stream came without a video track')
        }
      }

      const audioTracks = display.getAudioTracks()
      if (request.systemAudio === null) {
        // Nobody asked for it, so nobody records it.
        for (const track of audioTracks) drop(track)
      } else {
        const live = await liveAfterSettling(audioTracks, settleMs)
        checkCancelled()
        for (const track of audioTracks) if (!live.includes(track)) drop(track)
        if (live.length > 0) {
          system = env.createStream(live)
          systemAudio = 'active'
        } else {
          systemAudio = 'unavailable'
        }
      }
    }

    let mic: MediaStream | undefined
    if (request.mic !== null) {
      try {
        mic = await env.getUserMedia({
          audio: {
            // A preference, not a demand: with a device that is gone, the default one answers.
            ...(request.mic.deviceId === undefined
              ? {}
              : { deviceId: { ideal: request.mic.deviceId } }),
            echoCancellation: request.mic.echoCancellation,
            noiseSuppression: false,
            autoGainControl: false,
          },
        })
      } catch (error) {
        throw openingFailed('microphone', error)
      }
      for (const track of mic.getTracks()) opened.add(track)
      if (mic.getAudioTracks().length === 0) {
        throw new CaptureError('CAP_E_STREAM', 'The microphone stream came without an audio track')
      }
    }

    return { video, mic, system, systemAudio, release }
  } catch (error) {
    release()
    throw error
  }
}
