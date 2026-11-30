import type { RecorderTrack } from '../shared/capture/vocabulary'
import type { ChunkPipeline } from './chunks'

// One MediaRecorder with the pipeline that carries its chunks to main. The session
// (./session.ts) holds one for the screen with the mixed audio and one for the audio-only sidecar,
// and treats them the same way: start together, pause together, stop together.
//
// How a stop goes (docs/plan/02 section 4): `requestData()` asks for what the recorder holds, then
// `stop()` ends it; both end in `dataavailable` events, and then the `stop` event. The wait is for
// that event, which comes after the last chunk, and it has a limit: a recorder that never says it has
// stopped must not keep the recording from ending. Then the pipeline is drained, so that when
// `stopAndDrain` returns every chunk that the recorder made has been sent.
//
// `abort()` is the other way out, for a recording that is thrown away (a cancel, a failed prepare):
// the listeners come off first, so a late chunk goes nowhere, and the recorder is stopped.

export interface TrackRecorderOptions {
  readonly track: RecorderTrack
  readonly recorder: MediaRecorder
  /** The mime type that the manifest will name for this track. */
  readonly mimeType: string
  readonly pipeline: ChunkPipeline
  /** The recorder reported an error (an encoder failure). It has stopped by itself. */
  readonly onError: (error: unknown) => void
}

export class TrackRecorder {
  readonly track: RecorderTrack
  readonly mimeType: string
  private readonly recorder: MediaRecorder
  private readonly pipeline: ChunkPipeline
  private readonly stopped: Promise<void>
  private detached = false

  constructor(options: TrackRecorderOptions) {
    this.track = options.track
    this.mimeType = options.mimeType
    this.recorder = options.recorder
    this.pipeline = options.pipeline

    // Before anything starts, so that no event is missed.
    this.stopped = new Promise<void>((resolve) => {
      this.recorder.onstop = () => {
        resolve()
      }
    })
    this.recorder.ondataavailable = (event: BlobEvent) => {
      this.pipeline.push(event.data)
    }
    this.recorder.onerror = (event: Event) => {
      // `MediaRecorderErrorEvent.error` is a DOMException. Fall back to the event itself.
      const error: unknown = 'error' in event ? event.error : event
      options.onError(error)
    }
  }

  get state(): RecordingState {
    return this.recorder.state
  }

  /** Starts recording, with a chunk every `timesliceMs`. */
  start(timesliceMs: number): void {
    this.recorder.start(timesliceMs)
  }

  pause(): void {
    this.recorder.pause()
  }

  resume(): void {
    this.recorder.resume()
  }

  /**
   * Flushes the recorder and waits until its last chunk has been sent. Resolves true when the
   * recorder said it had stopped and every chunk went out, false when it did not say so within
   * `timeoutMs` or a chunk could not be sent. Never rejects.
   */
  async stopAndDrain(timeoutMs: number): Promise<boolean> {
    let finished = true
    if (this.recorder.state !== 'inactive') {
      try {
        // Whatever the recorder holds comes out now, ahead of the last chunk that `stop` makes.
        this.recorder.requestData()
      } catch {
        // `stop` below does the same, and says whether the recorder is beyond help.
      }
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        this.recorder.stop()
        finished = await Promise.race([
          this.stopped.then(() => true),
          new Promise<boolean>((resolve) => {
            timer = setTimeout(() => {
              resolve(false)
            }, timeoutMs)
          }),
        ])
      } catch {
        finished = false
      } finally {
        clearTimeout(timer)
      }
    }
    await this.pipeline.idle()
    return finished && !this.pipeline.hasFailed
  }

  /** Drops the listeners and stops the recorder, sending nothing more. Safe to call twice. */
  abort(): void {
    if (this.detached) return
    this.detached = true
    this.recorder.ondataavailable = null
    this.recorder.onerror = null
    this.recorder.onstop = null
    if (this.recorder.state !== 'inactive') {
      try {
        this.recorder.stop()
      } catch {
        // Already stopping. Nothing is kept from it anyway.
      }
    }
  }
}
