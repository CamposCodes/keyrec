import type { ActorRefFrom } from 'xstate'
import { errorCodeOf, isKeyrecError, KeyrecError, type ErrorCode } from '../../shared/errors'
import type { ImportEnded, ImportProgressInfo } from '../../shared/ipc/video-import'
import type { recordingMachine } from '../../shared/machine/recordingMachine'
import type { RECORDING_STATES } from '../../shared/machine/states'
import { createLogger, type Logger } from '../log'
import { isImportCancelled, type ImportProgress, type VideoImportService } from './service'

// The import of a video and the recording session (src/shared/machine/recordingMachine.ts). `start`
// checks the chosen file (`VideoImportService.prepare`) while the machine stays where it is, so that a
// refusal changes nothing on screen but a toast; an accepted file sends `importStarted`, and the copy
// and the audio extraction run in `importing`. Their end goes back to the machine: `imported` (then
// the transcription bridge transcribes it, as a recording), `importFailed` or `importCancelled`. When
// the machine enters `compressing` for this import, the compact copy is made and `compressionEnded`
// sent. Every end is told once with `videoImport.ended`, for the toasts, also when the tray started it.
//
// Only one import at a time, and never while something records: IMP_E_BUSY. `cancel` stops the copy,
// the audio extraction or the compact copy (a CANCEL of the transcription is `trx.cancel`, which ends
// the import there: the machine drops the compact copy). `dispose` cancels what runs and waits for it
// to clean up, so that a quit leaves no half-made folder.

/** The states from which an import can start (the Import video entries are on there). */
export const IMPORT_FROM: ReadonlySet<RecordingState> = new Set([
  'idle',
  'done',
  'settings',
  'error',
])

export type ChooseFileResult = 'cancelled' | 'refused' | 'started'

export interface VideoImportControllerDeps {
  readonly actor: ActorRefFrom<typeof recordingMachine>
  readonly service: Pick<VideoImportService, 'prepare' | 'run' | 'compress'>
  readonly emitProgress: (progress: ImportProgressInfo) => void
  readonly emitEnded: (ended: ImportEnded) => void
  readonly log?: Logger
}

interface ActiveImport {
  readonly importId: string
  readonly fileName: string
  recordingId: string | null
  controller: AbortController
  /** The compact copy has started: its end tells how the import ended. */
  compressStarted: boolean
  /** The copy and audio extraction, then the compact copy: what `dispose` waits for. */
  work: Promise<void>
  progress: ImportProgressInfo | null
}

type RecordingState = (typeof RECORDING_STATES)[number]

const defaultLog = createLogger('import.controller')

function detailNumber(error: unknown, key: string): number | undefined {
  if (!isKeyrecError(error)) return undefined
  const value = error.details?.[key]
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined
}

export class VideoImportController {
  private active: ActiveImport | undefined
  private preparing: AbortController | undefined
  private wasCompressing = false
  private readonly unsubscribe: () => void
  private readonly log: Logger
  private disposed = false

  constructor(private readonly deps: VideoImportControllerDeps) {
    this.log = deps.log ?? defaultLog
    const subscription = deps.actor.subscribe((snapshot) => {
      const compressing = snapshot.matches('compressing')
      if (compressing && !this.wasCompressing) this.compressActive()
      this.wasCompressing = compressing
      this.settleAfterTranscription(snapshot.value)
    })
    this.unsubscribe = () => {
      subscription.unsubscribe()
    }
  }

  /** The progress of the import that runs, or null. */
  current(): ImportProgressInfo | null {
    return this.active?.progress ?? null
  }

  /** Whether an import is checked or runs (the copy, the audio, the transcription, the compact copy). */
  busy(): boolean {
    return this.preparing !== undefined || this.active !== undefined
  }

  /** Called by the service with each step of the copy, the audio and the compact copy. */
  progress(progress: ImportProgress): void {
    const active = this.active
    if (active?.importId !== progress.importId) return
    const info: ImportProgressInfo = {
      importId: progress.importId,
      recordingId: progress.recordingId,
      stage: progress.stage,
      pct: progress.pct === null ? null : Math.max(0, Math.min(100, Math.round(progress.pct))),
      ...(progress.etaMs === undefined ? {} : { etaMs: Math.max(0, Math.round(progress.etaMs)) }),
      fileName: progress.fileName,
      durationMs:
        progress.durationMs === null ? null : Math.max(0, Math.round(progress.durationMs)),
    }
    active.progress = info
    this.deps.emitProgress(info)
  }

  /**
   * Imports `file`, the path the dialog of main gave. Resolves when the import is refused or has
   * started; the rest is told with `videoImport.progress` and `videoImport.ended`.
   */
  async start(file: string): Promise<ChooseFileResult> {
    if (this.disposed) return 'refused'
    if (this.busy() || !this.idleEnough()) return this.refuse(new KeyrecError('IMP_E_BUSY', 'Busy'))
    const preparing = new AbortController()
    this.preparing = preparing
    try {
      const prepared = await this.deps.service.prepare(file, { signal: preparing.signal })
      if (preparing.signal.aborted) return 'cancelled'
      if (!this.idleEnough()) return this.refuse(new KeyrecError('IMP_E_BUSY', 'Busy'))
      this.deps.actor.send({ type: 'importStarted', importId: prepared.importId })
      if (!this.deps.actor.getSnapshot().matches('importing')) {
        return this.refuse(new KeyrecError('IMP_E_BUSY', 'The session did not take the import'))
      }
      const controller = new AbortController()
      const active: ActiveImport = {
        importId: prepared.importId,
        fileName: prepared.fileName,
        recordingId: null,
        controller,
        compressStarted: false,
        work: Promise.resolve(),
        progress: null,
      }
      this.active = active
      active.work = this.runImport(active, prepared, controller.signal)
      return 'started'
    } catch (error) {
      if (preparing.signal.aborted || isImportCancelled(error)) return 'cancelled'
      return this.refuse(error)
    } finally {
      if (this.preparing === preparing) this.preparing = undefined
    }
  }

  /** Cancels the check, the copy, the audio extraction or the compact copy that runs. */
  cancel(): void {
    this.preparing?.abort()
    this.active?.controller.abort()
  }

  async dispose(): Promise<void> {
    this.disposed = true
    this.unsubscribe()
    this.cancel()
    await this.active?.work.catch(() => undefined)
  }

  private idleEnough(): boolean {
    const snapshot = this.deps.actor.getSnapshot()
    return IMPORT_FROM.has(snapshot.value)
  }

  private refuse(error: unknown): ChooseFileResult {
    const code: ErrorCode = errorCodeOf(error) ?? 'IMP_E_FORMAT'
    const neededBytes = detailNumber(error, 'neededBytes')
    const freeBytes = detailNumber(error, 'freeBytes')
    this.log.info('A video was not imported', { code })
    this.deps.emitEnded({
      outcome: 'refused',
      code,
      ...(neededBytes === undefined ? {} : { neededBytes }),
      ...(freeBytes === undefined ? {} : { freeBytes }),
    })
    return 'refused'
  }

  private async runImport(
    active: ActiveImport,
    prepared: Awaited<ReturnType<VideoImportService['prepare']>>,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      const imported = await this.deps.service.run(prepared, { signal })
      active.recordingId = imported.recordingId
      if (this.active !== active) return
      if (!this.deps.actor.getSnapshot().matches('importing')) {
        // The session moved on (a failure elsewhere): the video is in the library, and that is all.
        this.settleAfterTranscription(this.deps.actor.getSnapshot().value)
        return
      }
      this.deps.actor.send({
        type: 'imported',
        recordingId: imported.recordingId,
        wavPath: imported.wavPath,
        compress: imported.compress,
      })
      // A fresh controller for the compact copy: the one of the copy has done its work.
      active.controller = new AbortController()
      this.settleAfterTranscription(this.deps.actor.getSnapshot().value)
    } catch (error) {
      if (this.active === active) this.active = undefined
      const importing = this.deps.actor.getSnapshot().matches('importing')
      if (isImportCancelled(error)) {
        this.log.info('An import was cancelled')
        if (importing) this.deps.actor.send({ type: 'importCancelled' })
        this.deps.emitEnded({ outcome: 'cancelled', importId: active.importId })
        return
      }
      const code: ErrorCode = errorCodeOf(error) ?? 'IMP_E_COPY'
      this.log.warn('An import failed', { code })
      if (importing) this.deps.actor.send({ type: 'importFailed', code })
      this.deps.emitEnded({ outcome: 'failed', importId: active.importId, code })
    }
  }

  /** The machine entered `compressing`: the compact copy of the import, then `compressionEnded`. */
  private compressActive(): void {
    const active = this.active
    const recordingId = active?.recordingId
    if (active === undefined || recordingId === undefined || recordingId === null) {
      // Not this import's (or none runs any more): nothing to make, and the session moves on.
      queueMicrotask(() => {
        if (this.deps.actor.getSnapshot().matches('compressing')) {
          this.deps.actor.send({ type: 'compressionEnded' })
        }
      })
      return
    }
    const signal = active.controller.signal
    active.compressStarted = true
    active.work = this.deps.service
      .compress(recordingId, { signal, importId: active.importId, fileName: active.fileName })
      .catch((error: unknown) => ({
        outcome: 'failed' as const,
        bytes: null,
        code: errorCodeOf(error) ?? ('CAP_E_FFMPEG_FAILED' as const),
      }))
      .then((result) => {
        if (this.active === active) this.active = undefined
        this.deps.emitEnded({
          outcome: 'imported',
          importId: active.importId,
          recordingId,
          compact: result.outcome,
          compactBytes: result.bytes,
          ...(result.code === undefined ? {} : { code: result.code }),
        })
        if (this.deps.actor.getSnapshot().matches('compressing')) {
          this.deps.actor.send({ type: 'compressionEnded' })
        }
      })
  }

  /**
   * The session left the import without a compact copy to make: a short video, a CANCEL of its
   * transcription, a failure elsewhere. The import ends there, told as imported without a copy.
   */
  private settleAfterTranscription(state: RecordingState): void {
    const active = this.active
    if (active === undefined || active.recordingId === null || active.compressStarted) return
    if (state === 'importing' || state === 'transcribing' || state === 'compressing') return
    this.active = undefined
    this.deps.emitEnded({
      outcome: 'imported',
      importId: active.importId,
      recordingId: active.recordingId,
      compact: 'not-needed',
      compactBytes: null,
    })
  }
}
