import { randomUUID } from 'node:crypto'
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { availableParallelism, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { errorCodeOf, describeErrorCode, KeyrecError, type ErrorCode } from '../../shared/errors'
import { exportTranscript, type ExportOptions } from '../../shared/transcription/export'
import {
  isWhisperLanguage,
  TRANSCRIPT_VERSION,
  transcriptSchema,
  type ExportFormat,
  type ModelInfo,
  type Segment,
  type Transcript,
  type TranscriptionJob,
  type TranscriptionOptions,
  type TrxDone,
  type TrxFailure,
  type TrxProgress,
  type TrxStage,
  type TrxStartRequest,
  type WhisperLanguage,
} from '../../shared/transcription/types'
import { inputFormatOfContainer, type DecoderPolicy, type InputFormat } from '../ffmpeg/jobs'
import type { Logger } from '../log'
import type { DownloadableFile } from '../models/manifest'
import type { LibraryService, Recording } from '../services/library'
import type { ResolvedWhisper, WhisperBinaryResolver } from './binary'
import { buildWhisperSpawn } from './binary'
import { countWords } from './normalize'
import type { TranscribeResult } from './transcribe-once'
import { isCancelled } from './whisper-run'
import type { TranscriberWorker } from './worker'

// TranscriptionService (TRX-10, docs/plan/03-transcription.md sections 3 and 5). It queues jobs and
// runs one at a time:
//
//   extracting      the 16 kHz mono WAV: the one the recorder left (audio-16k.wav next to the
//                   recording), or ffmpeg makes it from the recording's file
//   loading-model   whisper-cli starts (the worker, ./worker.ts)
//   transcribing    the decoding, with whisper's percent and the last decoded segment
//   writing         the Transcript is checked, written next to the recording as transcript.json
//                   (atomic: temp file, then rename) and indexed in the library
//   done            `trx.done` follows
//
// Progress goes out at most every `progressIntervalMs` (250 ms: 4 Hz), and at once when the stage
// changes, so the latency of a change stays well under 1 s. `cancel` resolves once the job has
// stopped (its process tree is gone); `cancelAll` is what the app calls when it quits. A failed job
// sends `trx.error` with its code (TRX_E_*, or CAP_E_FFMPEG_* when the extraction failed) and is
// stored in the library with status `error`, so that the UI can offer a retry. A run on the GPU
// that fails is retried once on the CPU (TRX-07 `disableGpu`).
//
// The service never logs a transcript, a title or a path.

export interface TranscriptionEvents {
  'trx.progress': TrxProgress
  'trx.done': TrxDone
  'trx.error': TrxFailure
}

export type TranscriptionEmit = <K extends keyof TranscriptionEvents>(
  channel: K,
  payload: TranscriptionEvents[K],
) => void

export type JobOutcome =
  | { readonly type: 'done'; readonly done: TrxDone }
  | { readonly type: 'cancelled' }
  | { readonly type: 'error'; readonly code: ErrorCode; readonly message: string }

export interface TranscriptionServiceDeps {
  readonly worker: TranscriberWorker
  readonly resolver: Pick<WhisperBinaryResolver, 'resolve' | 'disableGpu'>
  readonly models: {
    get(name: string): Promise<ModelInfo | undefined>
    pathOf(name: string): Promise<string | undefined>
    ensure?(file: DownloadableFile, options?: { signal?: AbortSignal }): Promise<string>
  }
  /** The Silero VAD file of the manifest, fetched when a job asks for `vad`. */
  readonly vadFile?: () => DownloadableFile | undefined
  readonly library: () => LibraryService | undefined
  readonly ffmpeg: {
    wav16k(options: {
      input: string
      output: string
      /** The demuxer of the container of the recording: MP4 and MOV are not WebM. */
      inputFormat?: InputFormat
      /** `import` for an imported video: ffmpeg may use only the decoders of the import. */
      decoders?: DecoderPolicy
      durationHintMs?: number
      signal?: AbortSignal
      onProgress?: (progress: { fraction: number | null }) => void
    }): Promise<{ output: string; durationMs: number | null }>
  }
  readonly emit: TranscriptionEmit
  readonly preferCpu?: () => boolean
  readonly speakerLabels?: () => ExportOptions['speakerLabels']
  readonly threads?: number
  readonly log?: Logger
  readonly now?: () => number
  readonly newId?: () => string
  readonly progressIntervalMs?: number
  /** Where whisper writes its JSON before it is read. Default: the OS temp folder. */
  readonly tempDir?: string
}

export interface StartExtras {
  /** The WAV the recorder made, when the caller knows it. */
  readonly wavPath?: string | null
}

interface JobRecord {
  info: TranscriptionJob
  readonly recording: Recording
  readonly modelPath: string
  readonly wavPath: string | null
  readonly controller: AbortController
  lastText?: string
  lastEmit: number
  pendingTimer?: ReturnType<typeof setTimeout>
  finished: Promise<void>
  finish: () => void
}

export const TRANSCRIPT_FILE = 'transcript.json'
export const WAV_FILE = 'audio-16k.wav'
const PROGRESS_INTERVAL_MS = 250
const MAX_FINISHED_JOBS = 50

const DEFAULT_LABELS = { me: 'Me', others: 'Others' } as const

function defaultThreads(): number {
  return Math.max(1, Math.min(availableParallelism() - 1, 8))
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

/** Writes a file whole or not at all: a temp file next to it, then a rename. UTF-8, no BOM. */
export async function writeFileAtomic(path: string, data: string): Promise<void> {
  const temp = `${path}.${randomUUID().slice(0, 8)}.tmp`
  try {
    await writeFile(temp, data, 'utf8')
    await rename(temp, path)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined)
    throw error
  }
}

/** An English-only model cannot take another language nor translate; turbo cannot translate. */
export function coerceOptions(
  options: TranscriptionOptions,
  model: Pick<ModelInfo, 'multilingual'>,
): TranscriptionOptions {
  if (!model.multilingual) return { ...options, language: 'en', translate: false }
  if (options.model.startsWith('large-v3-turbo') && options.translate) {
    return { ...options, translate: false }
  }
  return options
}

export class TranscriptionService {
  private readonly jobs: JobRecord[] = []
  private running: JobRecord | undefined
  private readonly endListeners = new Set<(job: TranscriptionJob, outcome: JobOutcome) => void>()
  private disposed = false
  private readonly now: () => number
  private readonly interval: number

  constructor(private readonly deps: TranscriptionServiceDeps) {
    this.now = deps.now ?? Date.now
    this.interval = deps.progressIntervalMs ?? PROGRESS_INTERVAL_MS
  }

  // ---- Queries ----------------------------------------------------------------------------

  list(): TranscriptionJob[] {
    return this.jobs.map((job) => ({ ...job.info }))
  }

  /** The newest job of a recording. */
  jobOf(recordingId: string): TranscriptionJob | undefined {
    const job = [...this.jobs].reverse().find((item) => item.info.recordingId === recordingId)
    return job === undefined ? undefined : { ...job.info }
  }

  onJobEnd(listener: (job: TranscriptionJob, outcome: JobOutcome) => void): () => void {
    this.endListeners.add(listener)
    return () => {
      this.endListeners.delete(listener)
    }
  }

  /** The transcript of a recording, from its transcript.json, or `null` when it has none. */
  async get(recordingId: string): Promise<Transcript | null> {
    const info = this.deps.library()?.getTranscriptInfo(recordingId)
    if (info?.status !== 'done' || info.jsonPath === null) return null
    try {
      return transcriptSchema.parse(JSON.parse(await readFile(info.jsonPath, 'utf8')))
    } catch (error) {
      this.deps.log?.warn('A transcript.json could not be read', { err: error })
      return null
    }
  }

  /** Writes the transcript of a recording in each format into `dir` and returns the paths. */
  async export(
    recordingId: string,
    formats: readonly ExportFormat[],
    dir?: string,
  ): Promise<string[]> {
    const library = this.requireLibrary()
    const recording = library.getRecording(recordingId)
    const transcript = await this.get(recordingId)
    if (recording === undefined || transcript === null) {
      throw new KeyrecError('STO_E_FILE_MISSING', 'The recording has no transcript')
    }
    const target = dir ?? dirname(recording.filePath)
    const options: ExportOptions = {
      speakerLabels: this.deps.speakerLabels?.() ?? DEFAULT_LABELS,
      title: recording.title,
      nativeEol: process.platform === 'win32' ? 'crlf' : 'lf',
    }
    const paths: string[] = []
    for (const format of formats) {
      const path = join(target, `transcript.${format}`)
      await writeFileAtomic(path, exportTranscript(format, transcript, options))
      paths.push(path)
    }
    return paths
  }

  // ---- Commands ---------------------------------------------------------------------------

  /**
   * Queues a job and answers with its id. Throws STO_E_DB_OPEN without a library,
   * STO_E_FILE_MISSING for a recording that is not in it and TRX_E_MODEL_MISSING for a model
   * that is not installed.
   */
  async start(request: TrxStartRequest, extras: StartExtras = {}): Promise<{ jobId: string }> {
    if (this.disposed) throw new KeyrecError('TRX_E_WHISPER_FAILED', 'The app is quitting')
    const library = this.requireLibrary()
    const recording = library.getRecording(request.recordingId)
    if (recording === undefined) {
      throw new KeyrecError('STO_E_FILE_MISSING', 'The recording is not in the library')
    }
    const model = await this.deps.models.get(request.model)
    const modelPath = model === undefined ? undefined : await this.deps.models.pathOf(request.model)
    if (model === undefined || modelPath === undefined) {
      throw new KeyrecError('TRX_E_MODEL_MISSING')
    }
    const { recordingId, ...rest } = request
    const options = coerceOptions(rest, model)
    const jobId = (this.deps.newId ?? randomUUID)()
    let finish!: () => void
    const finished = new Promise<void>((resolve) => {
      finish = resolve
    })
    const job: JobRecord = {
      info: {
        jobId,
        recordingId,
        options,
        state: 'queued',
        stage: null,
        pct: null,
        error: null,
        queuedAt: this.now(),
        startedAt: null,
      },
      recording,
      modelPath,
      wavPath: extras.wavPath ?? null,
      controller: new AbortController(),
      lastEmit: 0,
      finished,
      finish,
    }
    this.jobs.push(job)
    this.prune()
    this.pump()
    return { jobId }
  }

  /** Stops a job, and resolves once it has stopped. Does nothing for a job that has ended. */
  async cancel(jobId: string): Promise<void> {
    const job = this.jobs.find((item) => item.info.jobId === jobId)
    if (job === undefined) return
    if (job.info.state === 'queued') {
      job.info = { ...job.info, state: 'cancelled' }
      this.end(job, { type: 'cancelled' })
      return
    }
    if (job.info.state !== 'running') return
    job.controller.abort()
    await job.finished
  }

  /** Cancels every job: the app is quitting. Nothing new is accepted after. */
  async cancelAll(): Promise<void> {
    this.disposed = true
    await Promise.all(this.jobs.map((job) => this.cancel(job.info.jobId)))
  }

  // ---- Inside -----------------------------------------------------------------------------

  private requireLibrary(): LibraryService {
    const library = this.deps.library()
    if (library === undefined) throw new KeyrecError('STO_E_DB_OPEN')
    return library
  }

  private prune(): void {
    const ended = this.jobs.filter((job) => job.info.state !== 'queued' && job !== this.running)
    for (const job of ended.slice(0, Math.max(0, ended.length - MAX_FINISHED_JOBS))) {
      this.jobs.splice(this.jobs.indexOf(job), 1)
    }
  }

  private pump(): void {
    if (this.running) return
    const next = this.jobs.find((job) => job.info.state === 'queued')
    if (next === undefined) return
    this.running = next
    void this.run(next).finally(() => {
      this.running = undefined
      this.pump()
    })
  }

  private end(job: JobRecord, outcome: JobOutcome): void {
    if (job.pendingTimer !== undefined) clearTimeout(job.pendingTimer)
    job.pendingTimer = undefined
    job.finish()
    const snapshot = { ...job.info }
    for (const listener of this.endListeners) {
      try {
        listener(snapshot, outcome)
      } catch (error) {
        this.deps.log?.error('A transcription listener failed', { err: error })
      }
    }
  }

  private progress(job: JobRecord, stage: TrxStage, pct: number | null, lastText?: string): void {
    const changed = job.info.stage !== stage
    job.info = { ...job.info, stage, pct }
    if (lastText !== undefined) job.lastText = lastText
    const send = (): void => {
      job.pendingTimer = undefined
      job.lastEmit = this.now()
      this.deps.emit('trx.progress', {
        jobId: job.info.jobId,
        recordingId: job.info.recordingId,
        stage: job.info.stage ?? stage,
        pct: job.info.pct,
        ...(job.lastText === undefined ? {} : { lastText: job.lastText }),
      })
    }
    if (changed || this.now() - job.lastEmit >= this.interval) {
      if (job.pendingTimer !== undefined) clearTimeout(job.pendingTimer)
      send()
    } else {
      job.pendingTimer ??= setTimeout(send, this.interval - (this.now() - job.lastEmit))
    }
  }

  private async run(job: JobRecord): Promise<void> {
    const { signal } = job.controller
    job.info = { ...job.info, state: 'running', startedAt: this.now() }
    let outputBase: string | undefined
    try {
      const dir = dirname(job.recording.filePath)
      const wav = await this.audioOf(job, dir, signal)
      signal.throwIfAborted()
      const preferCpu = this.deps.preferCpu?.() ?? false
      let resolved = await this.deps.resolver.resolve({ preferCpu })
      signal.throwIfAborted()
      const vadArgs = await this.vadArgs(job, signal)
      const tempDir = this.deps.tempDir ?? join(tmpdir(), 'keyrec-transcription')
      await mkdir(tempDir, { recursive: true })
      outputBase = join(tempDir, job.info.jobId)
      const { options } = job.info
      const whisperArgs = [
        '-m',
        job.modelPath,
        '-f',
        wav,
        '-l',
        options.language,
        '-t',
        String(this.deps.threads ?? defaultThreads()),
        '-ojf',
        '-of',
        outputBase,
        '-pp',
        ...(options.translate ? ['-tr'] : []),
        ...vadArgs,
      ]
      let result: TranscribeResult
      try {
        result = await this.whisper(job, resolved, whisperArgs, outputBase, signal)
      } catch (error) {
        if (
          isCancelled(error) ||
          signal.aborted ||
          errorCodeOf(error) !== 'TRX_E_WHISPER_FAILED' ||
          resolved.backend.kind !== 'gpu'
        ) {
          throw error
        }
        this.deps.log?.warn('whisper-cli failed on the GPU: retrying on the CPU', { err: error })
        this.deps.resolver.disableGpu('a transcription failed on the GPU')
        resolved = await this.deps.resolver.resolve({ preferCpu: true })
        result = await this.whisper(job, resolved, whisperArgs, outputBase, signal)
      }
      signal.throwIfAborted()
      this.progress(job, 'writing', null)
      const done = await this.save(job, dir, result)
      this.progress(job, 'done', 100)
      job.info = { ...job.info, state: 'done', stage: 'done', pct: 100 }
      this.deps.emit('trx.done', done)
      this.end(job, { type: 'done', done })
    } catch (error) {
      if (signal.aborted || isCancelled(error)) {
        job.info = { ...job.info, state: 'cancelled' }
        this.end(job, { type: 'cancelled' })
        return
      }
      const code = errorCodeOf(error) ?? 'TRX_E_WHISPER_FAILED'
      const message =
        error instanceof KeyrecError && error.message !== ''
          ? error.message
          : describeErrorCode(code)
      this.deps.log?.error('A transcription failed', { code, err: error })
      job.info = { ...job.info, state: 'error', error: { code, message } }
      this.deps.emit('trx.error', {
        jobId: job.info.jobId,
        recordingId: job.info.recordingId,
        code,
        message,
      })
      try {
        this.deps.library()?.saveTranscript(job.info.recordingId, {
          model: job.info.options.model,
          status: 'error',
          error: code,
          segments: [],
        })
      } catch (saveError) {
        this.deps.log?.warn('The failed transcription could not be stored', { err: saveError })
      }
      this.end(job, { type: 'error', code, message })
    } finally {
      if (outputBase !== undefined) await rm(`${outputBase}.json`, { force: true }).catch(() => {})
    }
  }

  /**
   * The 16 kHz WAV of the recording: the one the job was given, the one registered with the
   * recording, the one next to it, or a new one made from the recording's own file (never from the
   * compact copy of an imported video, whose sound was encoded again), read with the demuxer of its
   * container.
   */
  private async audioOf(job: JobRecord, dir: string, signal: AbortSignal): Promise<string> {
    const { recording } = job
    if (job.wavPath !== null && (await exists(job.wavPath))) return job.wavPath
    if (recording.audioPath !== null && (await exists(recording.audioPath))) {
      return recording.audioPath
    }
    const sidecar = join(dir, WAV_FILE)
    if (await exists(sidecar)) return sidecar
    this.progress(job, 'extracting', null)
    const result = await this.deps.ffmpeg.wav16k({
      input: recording.filePath,
      output: sidecar,
      inputFormat: inputFormatOfContainer(recording.container),
      ...(recording.sourceKind === 'import' ? { decoders: 'import' as const } : {}),
      ...(job.recording.durationMs > 0 ? { durationHintMs: job.recording.durationMs } : {}),
      signal,
      onProgress: ({ fraction }) => {
        this.progress(job, 'extracting', fraction === null ? null : Math.floor(fraction * 100))
      },
    })
    return result.output
  }

  private async vadArgs(job: JobRecord, signal: AbortSignal): Promise<string[]> {
    if (!job.info.options.vad) return []
    const file = this.deps.vadFile?.()
    if (file === undefined || this.deps.models.ensure === undefined) return []
    try {
      const path = await this.deps.models.ensure(file, { signal })
      return ['--vad', '-vm', path]
    } catch (error) {
      if (signal.aborted) throw error
      this.deps.log?.warn('The VAD model is not available: transcribing without it', { err: error })
      return []
    }
  }

  private whisper(
    job: JobRecord,
    resolved: ResolvedWhisper,
    args: readonly string[],
    outputBase: string,
    signal: AbortSignal,
  ): Promise<TranscribeResult> {
    this.progress(job, 'loading-model', null)
    const spawn = buildWhisperSpawn(resolved, args)
    return this.deps.worker.transcribe(
      { jobId: job.info.jobId, whisper: spawn, outputBase },
      {
        signal,
        onProgress: (progress) => {
          this.progress(job, progress.stage, progress.pct, progress.lastText)
        },
      },
    )
  }

  private async save(job: JobRecord, dir: string, result: TranscribeResult): Promise<TrxDone> {
    const { options, recordingId, jobId } = job.info
    const auto = options.language === 'auto'
    const candidates = [
      auto ? result.detectedLanguage : options.language,
      result.language ?? undefined,
      'en',
    ]
    const language = candidates.find(
      (value): value is WhisperLanguage => value !== undefined && isWhisperLanguage(value),
    ) as WhisperLanguage
    const segments: Segment[] = result.segments
    const lastEnd = segments.at(-1)?.endMs ?? 0
    const transcript = transcriptSchema.parse({
      version: TRANSCRIPT_VERSION,
      recordingId,
      model: options.model,
      language,
      ...(auto && result.detectedLanguageProb !== undefined
        ? { detectedLanguageProb: result.detectedLanguageProb }
        : {}),
      translated: options.translate,
      durationMs: Math.max(job.recording.durationMs, lastEnd),
      createdAt: new Date(this.now()).toISOString(),
      segments,
    } satisfies Transcript)
    const jsonPath = join(dir, TRANSCRIPT_FILE)
    try {
      await writeFileAtomic(jsonPath, `${JSON.stringify(transcript, null, 2)}\n`)
    } catch (cause) {
      throw new KeyrecError('TRX_E_BAD_OUTPUT', 'The transcript could not be written', { cause })
    }
    this.deps.library()?.saveTranscript(recordingId, {
      model: options.model,
      language,
      durationMs: transcript.durationMs,
      createdAt: this.now(),
      jsonPath,
      segments: segments.map((segment) => ({
        startMs: segment.startMs,
        endMs: segment.endMs,
        text: segment.text,
        speaker: segment.speaker ?? null,
      })),
    })
    return {
      jobId,
      recordingId,
      transcriptPath: jsonPath,
      language,
      ...(transcript.detectedLanguageProb === undefined
        ? {}
        : { detectedLanguageProb: transcript.detectedLanguageProb }),
      segmentCount: segments.length,
      wordCount: countWords(segments),
    }
  }
}

let active: TranscriptionService | undefined

/** Registers the service that the handlers find. The transcription module does it in `ready`. */
export function setTranscriptionService(service: TranscriptionService | undefined): void {
  active = service
}

/** The service, or TRX_E_BINARY_MISSING before the transcription module has made it. */
export function getTranscriptionService(): TranscriptionService {
  if (active === undefined) {
    throw new KeyrecError('TRX_E_BINARY_MISSING', 'Transcription is not available')
  }
  return active
}
