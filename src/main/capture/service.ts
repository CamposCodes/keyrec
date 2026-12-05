import { stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { ActorRefFrom } from 'xstate'
import { errorCodeOf, KeyrecError } from '../../shared/errors'
import type { recordingMachine } from '../../shared/machine/recordingMachine'
import { createLogger } from '../log'
import { getFfmpegService, type FfmpegService } from '../ffmpeg/service'
import type { CaptureWindow } from './capture-window'
import type { ChunkWriter } from './chunk-writer'
import { getLibrary, type LibraryService } from '../services/library'
import { getSettingsService } from '../services/settings'
import { patchManifest, writeManifest, type Manifest } from './manifest'

export interface CaptureServiceOptions {
  /** The library the finished recording is added to. Default: the active one, if it is open. */
  readonly library?: () => LibraryService | undefined
  /** Whether a recording is transcribed when the stop did not ask. Default: `transcription.enabled`. */
  readonly transcribeByDefault?: () => boolean
}

function defaultTranscribe(): boolean {
  try {
    return getSettingsService().get().transcription.enabled
  } catch {
    return false
  }
}

/**
 * Adds a finished (or recovered) session to the library and returns its id, or `null` when there is
 * no library or the file cannot be added: recording works without a library (CAP-09/CAP-12).
 */
export async function registerRecording(
  library: LibraryService | undefined,
  input: {
    readonly dir: string
    readonly manifest: Manifest
    readonly filePath: string
    readonly durationMs: number
  },
): Promise<string | null> {
  if (library === undefined) return null
  try {
    const existing = library.findRecordingByPath(input.filePath)
    if (existing) return existing.id
    const { manifest } = input
    const fileSize = await stat(input.filePath).then(
      (info) => info.size,
      () => 0,
    )
    const extension = /\.([a-z0-9]+)$/i.exec(input.filePath)?.[1]?.toLowerCase() ?? null
    const audioTracks: ('mic' | 'system')[] = [
      ...(manifest.sources.mic ? (['mic'] as const) : []),
      ...(manifest.sources.systemAudio ? (['system'] as const) : []),
    ]
    const video = manifest.sources.video
    const recording = library.createRecording({
      title: basename(input.dir),
      createdAt: manifest.startedAt,
      durationMs: Math.max(0, Math.round(input.durationMs)),
      filePath: input.filePath,
      fileSize,
      container: extension,
      audioTracks,
      sourceKind: video ? video.kind : 'audio',
      sourceLabel: video?.label ?? null,
      status: 'finalized',
    })
    return recording.id
  } catch (error) {
    createLogger('capture.session').error('The recording could not be added to the library', {
      err: error,
    })
    return null
  }
}

/** Starts a prepared recorder after countdown and owns its writer through the final flush. */
export class CaptureService {
  private starting?: Promise<void>
  private stopping?: Promise<void>

  constructor(
    private readonly actor: ActorRefFrom<typeof recordingMachine>,
    private readonly capture: Pick<CaptureWindow, 'start' | 'stop' | 'cancel' | 'pause' | 'resume'>,
    private readonly writer: Pick<ChunkWriter, 'dir' | 'write' | 'update' | 'close'>,
    private readonly ffmpeg: Pick<FfmpegService, 'remux' | 'wav16k'> = getFfmpegService(),
    private readonly options: CaptureServiceOptions = {},
  ) {}

  async togglePause(): Promise<void> {
    const snapshot = this.actor.getSnapshot()
    if (snapshot.matches('recording')) {
      this.actor.send({ type: 'paused', at: await this.capture.pause() })
    } else if (snapshot.matches('paused')) {
      this.actor.send({ type: 'resumed', at: await this.capture.resume() })
    } else return
    const next = this.actor.getSnapshot()
    await this.writer.update({
      state: next.matches('paused') ? 'paused' : 'recording',
      pauses: next.context.pauses,
    })
  }

  start(): Promise<void> {
    if (this.starting) return this.starting
    if (!this.actor.getSnapshot().matches('countdown')) {
      return Promise.reject(new Error('Starting requires a prepared session'))
    }
    this.starting = this.startRecorder()
    return this.starting
  }

  private async startRecorder(): Promise<void> {
    try {
      const { startedAt } = await this.capture.start(this.writer)
      this.actor.send({ type: 'started', at: startedAt })
    } catch (cause) {
      try {
        await this.capture.cancel()
        await this.writer.close({ state: 'error' })
      } finally {
        this.actor.send({ type: 'failed', code: errorCodeOf(cause) ?? 'CAP_E_STREAM' })
      }
      throw cause
    }
  }

  stop(transcribe: boolean): Promise<void> {
    if (this.stopping) return this.stopping
    const snapshot = this.actor.getSnapshot()
    if (!snapshot.matches('paused') && !snapshot.matches('recording')) {
      return Promise.reject(new Error('Stopping requires an active recording'))
    }
    // Reserve the operation before notifying subscribers, which can synchronously request stop again.
    this.stopping = Promise.resolve().then(() => this.finish(transcribe))
    this.actor.send({ type: 'stop', at: Date.now() })
    return this.stopping
  }

  private async finish(transcribe: boolean): Promise<void> {
    try {
      const { stoppedAt, complete } = await this.capture.stop()
      const { startedAt, pauses } = this.actor.getSnapshot().context
      await this.writer.update({ state: 'stopping', pauses })
      const summary = await this.writer.close({ state: 'finalizing' })
      if (summary.error) throw summary.error
      if (!summary.manifestWritten) throw new KeyrecError('CAP_E_DISK')
      this.actor.send({ type: 'flushed', complete })
      const { manifest } = summary
      const pausedMs = pauses.reduce(
        (total, pause) => total + ((pause.wallEnd ?? stoppedAt) - pause.wallStart),
        0,
      )
      const durationHintMs = Math.max(0, stoppedAt - startedAt - pausedMs)
      const dir = this.writer.dir
      const video = manifest.tracks.video
      const audio = manifest.tracks.audio
      let videoPath: string | null = null
      let wavPath: string | null = null
      if (video) {
        const name = /h264|avc1/i.test(video.mimeType) ? 'video.mkv' : 'video.webm'
        const result = await this.ffmpeg.remux({
          input: join(dir, video.file),
          output: join(dir, name),
          durationHintMs,
        })
        videoPath = result.output
      }
      if (audio) {
        const result = await this.ffmpeg.wav16k({
          input: join(dir, audio.file),
          output: join(dir, 'audio-16k.wav'),
          durationHintMs,
        })
        if (result.durationMs !== 0) wavPath = result.output
      }
      await writeManifest(dir, patchManifest(manifest, { state: 'finalized' })).catch(
        (cause: unknown) => {
          throw new KeyrecError('CAP_E_DISK', undefined, { cause })
        },
      )
      const filePath = videoPath ?? wavPath ?? (audio ? join(dir, audio.file) : null)
      const recordingId =
        filePath === null
          ? null
          : await registerRecording((this.options.library ?? getLibrary)(), {
              dir,
              manifest,
              filePath,
              durationMs: durationHintMs,
            })
      const wanted = transcribe || (this.options.transcribeByDefault ?? defaultTranscribe)()
      this.actor.send({
        type: 'finalized',
        recordingId,
        videoPath,
        wavPath,
        transcribe: wanted,
      })
    } catch (cause) {
      let failure = cause
      let code =
        errorCodeOf(cause) ??
        (this.actor.getSnapshot().matches('finalizing') ? 'CAP_E_FFMPEG_FAILED' : 'CAP_E_STREAM')
      try {
        try {
          await this.capture.cancel()
        } catch (err) {
          createLogger('capture.session').warn('Could not cancel the recorder after a failure', {
            err,
          })
        }
        const summary = await this.writer.close({ state: 'error' })
        if (summary.error) {
          // The writer owns the recoverable error_disk manifest and the surviving chunks.
          failure = summary.error
          code = summary.error.code
        } else {
          await writeManifest(
            this.writer.dir,
            patchManifest(summary.manifest, { state: 'error', error: { code, at: Date.now() } }),
          )
        }
      } finally {
        this.actor.send({ type: 'failed', code })
      }
      throw failure
    }
  }
}
