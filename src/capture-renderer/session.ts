import { cropVideo } from './video/crop'
import type {
  AudioSource,
  RecorderTrack,
  SourceTrack,
  VideoQuality,
} from '../shared/capture/vocabulary'
import type { KeyrecApi } from '../shared/ipc/core'
import type { CaptureRequest, Levels, Notification, PreparedCapture } from '../shared/ipc/recorder'
import { acquireStreams, SYSTEM_AUDIO_SETTLE_MS, type Acquired } from './acquire'
import type { MeterHandle } from './audio/meter'
import { SessionCancelledError } from './cancelled'
import { ChunkPipeline } from './chunks'
import {
  AUDIO_BITS_PER_SECOND,
  negotiateMimeTypes,
  videoBitsPerSecond,
  type MimeTypePlan,
} from './codecs'
import type { CaptureEnvironment } from './environment'
import { CaptureError, type PageErrorCode } from './errors'
import { createMixer, type Mixer } from './mixer'
import { TrackRecorder } from './recorders'

// The capture session (CAP-06): everything that a recording is made of, in the hidden window. One
// session holds the opened streams, the mixer, the meters and the two recorders, and runs them
// through the steps that main asks for (src/main/capture/capture-window.ts sends the commands):
//
//   prepare   open the streams, mix the audio, start the meters, make the recorders (not started)
//   start     start the recorders: a chunk about every second goes to main
//   pause, resume
//   stop      flush the recorders, send the last chunks, release everything
//   cancel    release everything, in any step, also while a prepare is still waiting
//
// Everything that touches the browser goes through the `CaptureEnvironment`, and everything that goes
// to main through the `bridge`, so a unit test runs the whole session with fakes.
//
// What is released, and in what order, whenever a session ends (a stop, a cancel, a prepare that
// failed half way): the listeners on the tracks, the meters (before the context that they live in
// closes: docs/plan/CHANGE-REQUESTS.md, "From CAP-04"), the recorders, the mixer and its context, and
// last the streams themselves, whose tracks are stopped, so that the screen is not shared and the
// microphone is not in use a moment longer than the recording.
//
/** A chunk about every second (docs/plan/02 section 1). */
export const TIMESLICE_MS = 1000

/** How long a recorder has to say that it has stopped (docs/plan/02 section 4). */
export const RECORDER_STOP_TIMEOUT_MS = 5000

export { SessionCancelledError }

export type SessionState = 'idle' | 'preparing' | 'prepared' | 'recording' | 'paused' | 'stopping'

/** The part of `window.keyrec.recorder` that the session uses. */
export type SessionBridge = Pick<KeyrecApi['recorder'], 'chunk' | 'levels' | 'notify'>

export interface CaptureSessionOptions {
  readonly env: CaptureEnvironment
  readonly bridge: SessionBridge
  /**
   * A problem that does not stop the recording and has nobody else to tell: a meter that could not
   * start, a meter whose processor failed. The page sends it to the log through the error forwarder.
   */
  readonly report?: (error: unknown) => void
  /** Default `TIMESLICE_MS`. */
  readonly timesliceMs?: number
  /** Default `RECORDER_STOP_TIMEOUT_MS`. */
  readonly stopTimeoutMs?: number
  /** Default `SYSTEM_AUDIO_SETTLE_MS`. */
  readonly settleMs?: number
}

/** What a session holds while it is prepared, recording or paused. */
interface Held {
  cropSettings?: MediaTrackSettings
  /** The Quality of the request: the bit rate of the video recorder. */
  quality: VideoQuality
  acquired: Acquired | undefined
  mixer: Mixer | undefined
  meters: MeterHandle | undefined
  readonly recorders: TrackRecorder[]
  /** Removes the listeners that were put on the tracks. */
  readonly cleanups: (() => void)[]
  /** A recorder failed or a chunk could not be sent: the recording is not whole. */
  failed: boolean
  /** The session has let go of it: nothing it reports is news any more. */
  released: boolean
}

function ignore(): void {
  // Deliberately empty: a failed report has nowhere left to be reported.
}

function messageOf(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  return text.slice(0, 200)
}

function positive(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined
}

/** Runs one step of a release. A step that fails must not keep the others from running. */
async function attempt(step: () => unknown): Promise<void> {
  try {
    await step()
  } catch {
    // The session is being thrown away: there is nothing to do about a part that will not let go.
  }
}

async function releaseHeld(held: Held): Promise<void> {
  held.released = true
  for (const cleanup of held.cleanups.splice(0)) await attempt(cleanup)
  // Before the context closes.
  const { meters } = held
  if (meters !== undefined)
    await attempt(() => {
      meters.dispose()
    })
  for (const recorder of held.recorders)
    await attempt(() => {
      recorder.abort()
    })
  const { mixer } = held
  if (mixer !== undefined) await attempt(() => mixer.dispose())
  const { acquired } = held
  if (acquired !== undefined)
    await attempt(() => {
      acquired.release()
    })
}

export class CaptureSession {
  private readonly env: CaptureEnvironment
  private readonly bridge: SessionBridge
  private readonly report: (error: unknown) => void
  private readonly timesliceMs: number
  private readonly stopTimeoutMs: number
  private readonly settleMs: number

  private current: SessionState = 'idle'
  private held: Held | undefined
  /** Changes whenever a prepare is overtaken by a cancel, so that it can tell. */
  private runs = 0

  constructor(options: CaptureSessionOptions) {
    this.env = options.env
    this.bridge = options.bridge
    this.report = options.report ?? ignore
    this.timesliceMs = options.timesliceMs ?? TIMESLICE_MS
    this.stopTimeoutMs = options.stopTimeoutMs ?? RECORDER_STOP_TIMEOUT_MS
    this.settleMs = options.settleMs ?? SYSTEM_AUDIO_SETTLE_MS
  }

  get state(): SessionState {
    return this.current
  }

  /**
   * Opens what the request asks for and gets everything ready to record, without recording. Rejects
   * with a `CaptureError` that carries the code of what went wrong, or with `SessionCancelledError`
   * when `cancel()` came first. Nothing stays open after a rejection.
   */
  async prepare(request: CaptureRequest): Promise<PreparedCapture> {
    if (this.current !== 'idle') {
      throw new Error(`prepare() needs an idle session, and it is ${this.current}`)
    }
    this.current = 'preparing'
    this.runs += 1
    const run = this.runs
    const overtaken = (): boolean => this.runs !== run
    const held: Held = {
      quality: request.video?.quality ?? 'high',
      acquired: undefined,
      mixer: undefined,
      meters: undefined,
      recorders: [],
      cleanups: [],
      failed: false,
      released: false,
    }

    try {
      const acquired = await acquireStreams(request, this.env, {
        settleMs: this.settleMs,
        isCancelled: overtaken,
      })
      held.acquired = acquired
      if (overtaken()) throw new SessionCancelledError()
      if (
        acquired.video === undefined &&
        acquired.mic === undefined &&
        acquired.system === undefined
      ) {
        // The only thing asked for was the system audio, and there is none.
        throw new CaptureError('CAP_E_STREAM', 'There is nothing to record: no source is available')
      }
      this.watchEnding(held, acquired)
      if (request.video?.region && acquired.video) {
        const crop = cropVideo(
          acquired.video,
          request.video.region,
          request.video.frameRate,
          (cause) => {
            this.fail(held, 'CAP_E_STREAM', messageOf(cause))
          },
        )
        held.cleanups.push(crop.dispose)
        // A silent source may wait indefinitely for its first frame. Let cancel release it.
        this.held = held
        try {
          await crop.ready
        } finally {
          if (this.held === held) this.held = undefined
        }
        if (overtaken()) throw new SessionCancelledError()
        held.cropSettings = {
          width: request.video.region.width,
          height: request.video.region.height,
          frameRate: acquired.video.getSettings().frameRate ?? request.video.frameRate,
        }
        held.acquired = { ...acquired, video: crop.track }
      }

      if (acquired.mic !== undefined || acquired.system !== undefined) {
        const mixer = await createMixer(this.env, {
          mic: acquired.mic,
          system: acquired.system,
          gains: { mic: request.mic?.gain ?? 1, system: request.systemAudio?.gain ?? 1 },
        })
        held.mixer = mixer
        if (overtaken()) throw new SessionCancelledError()
        held.meters = await this.openMeters(mixer)
        if (overtaken()) throw new SessionCancelledError()
      }

      const plan = negotiateMimeTypes(
        { video: acquired.video !== undefined, audio: held.mixer !== undefined },
        (mimeType) => this.env.isTypeSupported(mimeType),
      )
      this.makeRecorders(held, plan)

      this.held = held
      this.current = 'prepared'
      return this.describe(held)
    } catch (error) {
      await releaseHeld(held)
      if (!overtaken()) this.current = 'idle'
      throw error
    }
  }

  /** Starts the recorders. Resolves with the wall clock of the start. */
  async start(): Promise<{ at: number }> {
    const held = this.requireHeld('start', ['prepared'])
    try {
      for (const recorder of held.recorders) recorder.start(this.timesliceMs)
    } catch (error) {
      await this.release()
      throw new CaptureError(
        'CAP_E_ENCODER',
        `The recorder could not start (${messageOf(error)})`,
        {
          cause: error,
        },
      )
    }
    this.current = 'recording'
    return { at: this.env.now() }
  }

  /** Pauses both recorders. The meters keep running. Resolves with the wall clock of the pause. */
  pause(): { at: number } {
    const held = this.requireHeld('pause', ['recording'])
    this.changeRecorders(held, (recorder) => {
      recorder.pause()
    })
    this.current = 'paused'
    return { at: this.env.now() }
  }

  resume(): { at: number } {
    const held = this.requireHeld('resume', ['paused'])
    this.changeRecorders(held, (recorder) => {
      recorder.resume()
    })
    this.current = 'recording'
    return { at: this.env.now() }
  }

  /**
   * Flushes both recorders, waits until their last chunks have been sent, and releases everything.
   * `complete` is false when a recorder did not finish in time or a chunk could not be sent.
   */
  async stop(): Promise<{ at: number; complete: boolean }> {
    const held = this.requireHeld('stop', ['recording', 'paused'])
    this.current = 'stopping'
    const outcomes = await Promise.all(
      held.recorders.map((recorder) => recorder.stopAndDrain(this.stopTimeoutMs)),
    )
    const complete = outcomes.every(Boolean) && !held.failed
    const at = this.env.now()
    await this.release()
    return { at, complete }
  }

  /** Releases whatever is open. Safe in every state. A prepare that is waiting is rejected. */
  async cancel(): Promise<void> {
    this.runs += 1
    await this.release()
  }

  /** Changes the level of a source while it is open. */
  setGain(source: AudioSource, gain: number): void {
    const mixer = this.held?.mixer
    if (mixer === undefined) throw new Error('setGain() needs a prepared session with audio')
    mixer.setGain(source, gain)
  }

  // -------------------------------------------------------------------------------------------
  // Inside
  // -------------------------------------------------------------------------------------------

  private requireHeld(what: string, states: readonly SessionState[]): Held {
    const { held } = this
    if (held === undefined || !states.includes(this.current)) {
      throw new Error(
        `${what}() needs a session that is ${states.join(' or ')}, and it is ${this.current}`,
      )
    }
    return held
  }

  private async release(): Promise<void> {
    const { held } = this
    this.held = undefined
    this.current = 'idle'
    if (held !== undefined) await releaseHeld(held)
  }

  private changeRecorders(held: Held, change: (recorder: TrackRecorder) => void): void {
    try {
      for (const recorder of held.recorders) change(recorder)
    } catch (error) {
      throw new CaptureError(
        'CAP_E_ENCODER',
        `A recorder refused the change (${messageOf(error)})`,
        {
          cause: error,
        },
      )
    }
  }

  private notify(notification: Notification): void {
    this.bridge.notify(notification).catch(ignore)
  }

  /** A source that ends by itself is news for main. One that the session stops is not: that listener is off by then. */
  private watchEnding(held: Held, acquired: Acquired): void {
    const watch = (track: MediaStreamTrack, source: SourceTrack): void => {
      const onEnded = (): void => {
        if (!held.released) this.notify({ type: 'trackEnded', track: source })
      }
      track.addEventListener('ended', onEnded)
      held.cleanups.push(() => {
        track.removeEventListener('ended', onEnded)
      })
    }
    if (acquired.video !== undefined) watch(acquired.video, 'video')
    for (const track of acquired.mic?.getAudioTracks() ?? []) watch(track, 'mic')
    for (const track of acquired.system?.getAudioTracks() ?? []) watch(track, 'system')
  }

  /** Starts the meters. They are not needed to record, so a failure is reported and the rest goes on. */
  private async openMeters(mixer: Mixer): Promise<MeterHandle | undefined> {
    const sources: Record<string, AudioNode> = {}
    for (const [source, node] of Object.entries(mixer.taps)) sources[source] = node
    try {
      return await this.env.attachMeters(
        mixer.context,
        sources,
        (levels) => {
          this.sendLevels(levels)
        },
        {
          onError: (error) => {
            this.report(error)
          },
        },
      )
    } catch (error) {
      this.report(error)
      return undefined
    }
  }

  private sendLevels(levels: Readonly<Record<string, { rms: number; peak: number }>>): void {
    const payload: { mic?: Levels['mic']; system?: Levels['system'] } = {}
    const { mic, system } = levels
    if (mic !== undefined) payload.mic = { rms: mic.rms, peak: mic.peak }
    if (system !== undefined) payload.system = { rms: system.rms, peak: system.peak }
    this.bridge.levels(payload).catch(ignore)
  }

  private fail(held: Held, code: PageErrorCode | undefined, message: string): void {
    held.failed = true
    if (held.released) return
    this.notify(
      code === undefined ? { type: 'failed', message } : { type: 'failed', code, message },
    )
  }

  private makeRecorders(held: Held, plan: MimeTypePlan): void {
    const { acquired, mixer } = held
    const mixed = mixer?.output.getAudioTracks() ?? []

    const add = (
      track: RecorderTrack,
      stream: MediaStream,
      mimeType: string,
      options: MediaRecorderOptions,
    ): void => {
      let recorder: MediaRecorder
      try {
        recorder = this.env.createRecorder(stream, { ...options, mimeType })
      } catch (error) {
        throw new CaptureError(
          'CAP_E_ENCODER',
          `The ${track} recorder could not be made (${messageOf(error)})`,
          {
            cause: error,
          },
        )
      }
      const pipeline = new ChunkPipeline({
        track,
        send: (sentTrack, bytes) => this.bridge.chunk({ track: sentTrack, bytes }),
        onFailure: (error) => {
          this.fail(held, undefined, `A ${track} chunk could not be sent (${messageOf(error)})`)
        },
      })
      held.recorders.push(
        new TrackRecorder({
          track,
          recorder,
          mimeType: recorder.mimeType === '' ? mimeType : recorder.mimeType,
          pipeline,
          onError: (error) => {
            this.fail(held, 'CAP_E_ENCODER', `The ${track} recorder failed (${messageOf(error)})`)
          },
        }),
      )
    }

    if (plan.video !== undefined && acquired?.video !== undefined) {
      const settings = held.cropSettings ?? acquired.video.getSettings()
      add('video', this.env.createStream([acquired.video, ...mixed]), plan.video, {
        videoBitsPerSecond: videoBitsPerSecond(
          settings.width,
          settings.height,
          settings.frameRate,
          held.quality,
        ),
        ...(mixed.length > 0 ? { audioBitsPerSecond: AUDIO_BITS_PER_SECOND } : {}),
      })
    }
    if (plan.audio !== undefined) {
      add('audio', this.env.createStream(mixed), plan.audio, {
        audioBitsPerSecond: AUDIO_BITS_PER_SECOND,
      })
    }
  }

  private describe(held: Held): PreparedCapture {
    const { acquired } = held
    const settings = held.cropSettings ?? acquired?.video?.getSettings()
    const width = positive(settings?.width)
    const height = positive(settings?.height)
    const frameRate = positive(settings?.frameRate)
    const tracks: PreparedCapture['tracks'] = {}
    for (const recorder of held.recorders) tracks[recorder.track] = { mimeType: recorder.mimeType }
    return {
      video:
        acquired?.video === undefined
          ? null
          : {
              ...(width === undefined ? {} : { width: Math.round(width) }),
              ...(height === undefined ? {} : { height: Math.round(height) }),
              ...(frameRate === undefined ? {} : { frameRate }),
            },
      mic: acquired?.mic !== undefined,
      systemAudio: acquired?.systemAudio ?? 'off',
      tracks,
    }
  }
}
