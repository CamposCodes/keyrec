import { stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { ActorRefFrom } from 'xstate'
import { errorCodeOf, KeyrecError } from '../../shared/errors'
import type { recordingMachine } from '../../shared/machine/recordingMachine'
import { createLogger } from '../log'
import { getFfmpegService, type FfmpegService } from '../ffmpeg/service'
import type { OutputFormat, VideoQuality } from '../../shared/capture/vocabulary'
import { CaptureTimeoutError, type CaptureWindow } from './capture-window'
import type { ChunkWriter } from './chunk-writer'
import { getLibrary, type LibraryService } from '../services/library'
import { getSettingsService } from '../services/settings'
import { getPathsService } from '../services/paths'
import { patchManifest, sessionFiles, writeManifest, type Manifest, type Marker } from './manifest'

export interface CaptureServiceOptions {
  /** The library the finished recording is added to. Default: the active one, if it is open. */
  readonly library?: () => LibraryService | undefined
  /** Whether a recording is transcribed when the stop did not ask. Default: `transcription.enabled`. */
  readonly transcribeByDefault?: () => boolean
  /** Whether the recording has a microphone, which `setMicMuted` acts on. Default: true. */
  readonly hasMic?: boolean
  /** Whether the recording has system audio, which `setSystemMuted` acts on. Default: true. */
  readonly hasSystemAudio?: boolean
  /** Moves files to the OS trash, for `discard`. Default: PathsService `trashFiles`. */
  readonly trashFiles?: (paths: readonly string[]) => Promise<unknown>
  /** Milliseconds since the epoch, for the markers. Default: the clock. */
  readonly now?: () => number
  /**
   * The Format and Quality of Settings, read when the recording was prepared. Default: `webm`, which
   * is the remux alone. `mp4` exports the remux to H.264 and AAC (ffmpeg `exportMp4`) at `quality`.
   */
  readonly output?: { readonly format: OutputFormat; readonly quality: VideoQuality }
}

/** The gain of a microphone that is not muted: the one `prepare` gives it (capture-window.ts). */
const MIC_GAIN = 1
/** The gain of system audio that is not muted, also the one `prepare` gives it. */
const SYSTEM_GAIN = 1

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
  private readonly markers: Marker[] = []

  constructor(
    private readonly actor: ActorRefFrom<typeof recordingMachine>,
    private readonly capture: Pick<
      CaptureWindow,
      'start' | 'stop' | 'cancel' | 'pause' | 'resume' | 'setGain'
    >,
    private readonly writer: Pick<ChunkWriter, 'dir' | 'write' | 'update' | 'close'>,
    private readonly ffmpeg: Pick<FfmpegService, 'remux' | 'wav16k'> &
      Partial<Pick<FfmpegService, 'exportMp4'>> = getFfmpegService(),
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

  private isActive(): boolean {
    const snapshot = this.actor.getSnapshot()
    return snapshot.matches('recording') || snapshot.matches('paused')
  }

  /**
   * The mute of the ⋯ menu: the microphone's gain goes to 0, or back, and the machine knows it. The
   * other tracks go on. Nothing happens without a microphone, or once the recording is stopping.
   */
  async setMicMuted(muted: boolean): Promise<void> {
    if (this.options.hasMic === false || this.stopping || !this.isActive()) return
    if (this.actor.getSnapshot().context.micMuted === muted) return
    await this.capture.setGain('mic', muted ? 0 : MIC_GAIN)
    this.actor.send({ type: 'micMuted', muted })
  }

  /**
   * Mute system of the pill (DESIGN_SPEC 4.4): the system audio's gain goes to 0, or back, like the
   * mic's in `setMicMuted`. Nothing happens without system audio, or once the recording is stopping.
   */
  async setSystemMuted(muted: boolean): Promise<void> {
    if (this.options.hasSystemAudio === false || this.stopping || !this.isActive()) return
    if (this.actor.getSnapshot().context.systemMuted === muted) return
    await this.capture.setGain('system', muted ? 0 : SYSTEM_GAIN)
    this.actor.send({ type: 'systemMuted', muted })
  }

  /**
   * Add marker of the ⋯ menu: the time of the media now (what was recorded, pauses left out) goes
   * into the manifest. Answers it, or `null` when nothing records.
   */
  async addMarker(): Promise<{ atMs: number } | null> {
    if (this.stopping || !this.isActive()) return null
    const now = (this.options.now ?? Date.now)()
    const { startedAt, pauses } = this.actor.getSnapshot().context
    const pausedMs = pauses.reduce(
      (total, pause) => total + Math.max(0, (pause.wallEnd ?? now) - pause.wallStart),
      0,
    )
    const atMs = Math.max(0, Math.round(now - startedAt - pausedMs))
    this.markers.push({ atMs, wallAt: now })
    await this.writer.update({ markers: [...this.markers] })
    return { atMs }
  }

  /**
   * Discard of the ⋯ menu: the recorders are cancelled, nothing is finalized or added to the library,
   * the files of the session go to the OS trash, and the machine goes back to Idle (`discarded`). If
   * the trash refuses, the machine fails with that code and the files stay, so that the next start
   * recovers them: nothing is ever deleted for good.
   */
  discard(): Promise<void> {
    if (this.stopping) return this.stopping
    if (!this.isActive()) return Promise.resolve()
    this.stopping = this.throwAway()
    return this.stopping
  }

  private async throwAway(): Promise<void> {
    const log = createLogger('capture.session')
    try {
      try {
        await this.capture.cancel()
      } catch (err) {
        log.warn('Could not cancel the recorder of a discarded recording', { err })
      }
      await this.writer.close({ state: 'error' })
      const trash = this.options.trashFiles ?? ((paths) => getPathsService().trashFiles(paths))
      await trash(sessionFiles(this.writer.dir))
      log.info('A recording was discarded')
      this.actor.send({ type: 'discarded' })
    } catch (cause) {
      this.actor.send({ type: 'failed', code: errorCodeOf(cause) ?? 'STO_E_TRASH_FAILED' })
      throw cause
    }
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

  /**
   * Stops the recorders. A page that does not answer in time (SM-18) still leaves its chunks in the
   * writer: the recording is finalized from them and marked partial, as a stop that was not complete.
   */
  private async stopCapture(): Promise<{ stoppedAt: number; complete: boolean }> {
    try {
      return await this.capture.stop()
    } catch (error) {
      if (!(error instanceof CaptureTimeoutError)) throw error
      createLogger('capture.session').warn(
        'The capture did not answer the stop: finalizing what was written, as partial',
        { err: error },
      )
      return { stoppedAt: Date.now(), complete: false }
    }
  }

  /**
   * The video as Settings asks for it: the remux itself, or for `mp4` its export next to it. An
   * export that fails leaves the remux as the recording (it is whole and seekable), so the
   * recording is never lost to the export.
   */
  private async exportIfAsked(remuxed: string, durationHintMs: number): Promise<string> {
    const output = this.options.output
    if (output?.format !== 'mp4' || this.ffmpeg.exportMp4 === undefined) return remuxed
    try {
      const result = await this.ffmpeg.exportMp4({
        input: remuxed,
        output: join(this.writer.dir, 'video.mp4'),
        quality: output.quality,
        durationHintMs,
      })
      return result.output
    } catch (error) {
      createLogger('capture.session').warn('The MP4 export failed: the recording stays WebM', {
        err: error,
      })
      return remuxed
    }
  }

  private async finish(transcribe: boolean): Promise<void> {
    try {
      const { stoppedAt, complete } = await this.stopCapture()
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
        videoPath = await this.exportIfAsked(result.output, durationHintMs)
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
