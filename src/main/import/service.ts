import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { realpath, rm, rmdir, stat } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import { errorCodeOf, isKeyrecError, KeyrecError, type ErrorCode } from '../../shared/errors'
import { STOP_BELOW_BYTES } from '../capture/disk-guard'
import {
  inputFormatOfContainer,
  planCompression,
  type FfmpegProgress,
  type InputFormat,
  type MediaProbe,
} from '../ffmpeg/jobs'
import type { FfmpegService } from '../ffmpeg/service'
import { createLogger, type Logger } from '../log'
import type { LibraryService } from '../services/library'
import type { PathsService } from '../services/paths'
import { partialPathFor, sanitizeFileName } from '../services/paths-names'
import { WAV_FILE } from '../transcription/service'
import { copyIntoFolder } from './copy'
import {
  manifestPathOf,
  readManifest,
  serializeManifest,
  type CompactResult,
  type ImportManifest,
  type ImportState,
} from './manifest'
import {
  checkDuration,
  checkProbe,
  COMPACT_ABANDON_RATIO,
  compactNotWorthIt,
  pickAudioTrack,
  requiredDiskBytes,
  shouldCompress,
} from './plan'
import {
  containerOf,
  inputFormatOfSniffed,
  isImportExtension,
  readHead,
  sniffContainer,
} from './sniff'

// The import of an outside video (the "Import video" feature), in main. The renderer never sees a
// path: the dialog of src/main/ipc/handlers/video-import.ts hands the chosen file to the module, which
// runs these steps and drives the recording machine (src/main/modules/video-import.ts).
//
//   prepare(file)    looks at the file where it is, and refuses it early, before anything is
//                    written: a name and first bytes of a video KEYREC imports (IMP_E_FORMAT), not in
//                    the library yet (IMP_E_ALREADY), the probe (IMP_E_FORMAT, IMP_E_CODEC,
//                    IMP_E_NO_AUDIO, IMP_E_TOO_LONG) and the free space (IMP_E_DISK_LOW)
//   run(prepared)    makes the folder of the import (`<output>/<yyyy-MM>/KEYREC_<date>/`), copies the
//                    original into it, probes the copy again (everything after reads the copy),
//                    extracts the 16 kHz WAV and registers the recording (source kind `import`). A
//                    cancel or a failure removes what this import made, and the person's file is
//                    never written to
//   compress(id)     after the transcription, the compact WebM copy of a long video (./plan.ts says
//                    when), dropped when it is not much smaller than the original. It never throws:
//                    the result says what became of it, and the original and the transcript stay
//
// The log carries sizes, lengths, codecs and codes, never the name, the title or a path of a file
// (the rule of src/main/transcription/service.ts).

/** The stages of an import that the Processing view shows. The transcription has its own events. */
export const IMPORT_STAGES = ['copying', 'extracting', 'compressing'] as const
export type ImportStage = (typeof IMPORT_STAGES)[number]

/** What `compress` made: the outcomes of the compact copy that the toasts tell. */
export const COMPACT_OUTCOMES = [
  'saved',
  'not-needed',
  'already-compact',
  'failed',
  'cancelled',
] as const
export type CompactOutcome = (typeof COMPACT_OUTCOMES)[number]

export interface ImportProgress {
  readonly importId: string
  /** `null` until the recording is registered. */
  readonly recordingId: string | null
  readonly stage: ImportStage
  readonly pct: number | null
  /** The time the compact copy still needs, when it is known. */
  readonly etaMs?: number
  /** The name of the original file, without its folder: shown, never logged. */
  readonly fileName: string
  readonly durationMs: number | null
}

/** A file that `prepare` accepted. `source` is a path of main's: it never leaves main. */
export interface PreparedImport {
  readonly importId: string
  readonly source: string
  readonly fileName: string
  readonly bytes: number
  readonly inputFormat: InputFormat
  /** The extension the copy is recorded with, without the dot. */
  readonly container: string
  readonly probe: MediaProbe
}

export interface ImportedRecording {
  readonly recordingId: string
  readonly wavPath: string
  /** Will `compress` make a compact copy of it? */
  readonly compress: boolean
  readonly durationMs: number | null
}

export interface CompressionResult {
  readonly outcome: CompactOutcome
  /** Bytes of the compact copy that was saved, `null` otherwise. */
  readonly bytes: number | null
  /** Why it failed. */
  readonly code?: ErrorCode
}

export interface VideoImportServiceDeps {
  readonly ffmpeg: Pick<FfmpegService, 'probe' | 'wav16k' | 'compressVp9'>
  readonly library: () => LibraryService | undefined
  readonly paths: Pick<
    PathsService,
    'ensureOutputDir' | 'createRecordingFolder' | 'writeFileAtomic' | 'finalizePartial'
  >
  /** Every step of every import, for the Processing view. */
  readonly onProgress?: (progress: ImportProgress) => void
  /** Free bytes on the volume of a folder. Default: `fs.promises.statfs`, looked up at every call. */
  readonly freeBytes?: (folder: string) => Promise<number>
  /** Logical processors, for the threads of the compact copy. Default: `availableParallelism()`. */
  readonly cores?: () => number
  readonly now?: () => number
  readonly newId?: () => string
  readonly log?: Logger
  /** How often the free space is looked at while copying and compacting. Default 10 s. */
  readonly diskPollMs?: number
}

const DISK_POLL_MS = 10_000

async function statfsFreeBytes(folder: string): Promise<number> {
  // Looked up at every call, so that the `faults` seam of the test build can stand in for it.
  const { bavail, bsize } = await fs.promises.statfs(folder)
  return bavail * bsize
}

function cancelled(): Error {
  return new DOMException('The import was cancelled', 'AbortError')
}

export function isImportCancelled(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

/** The name of a file without its extension, for the title of the recording. */
function stemOf(name: string): string {
  const extension = extname(name)
  return extension === '' ? name : name.slice(0, -extension.length)
}

export class VideoImportService {
  private readonly deps: VideoImportServiceDeps
  private readonly log: Logger
  private readonly now: () => number
  private readonly newId: () => string
  private readonly freeBytes: (folder: string) => Promise<number>

  constructor(deps: VideoImportServiceDeps) {
    this.deps = deps
    this.log = deps.log ?? createLogger('import')
    this.now = deps.now ?? Date.now
    this.newId = deps.newId ?? randomUUID
    this.freeBytes = deps.freeBytes ?? statfsFreeBytes
  }

  // --- prepare --------------------------------------------------------------------------------

  /** Looks at the chosen file and refuses it with a KeyrecError, or says how to import it. */
  async prepare(file: string, options: { signal?: AbortSignal } = {}): Promise<PreparedImport> {
    const library = this.deps.library()
    if (library === undefined) throw new KeyrecError('STO_E_DB_OPEN')

    let source: string
    let bytes: number
    try {
      source = await realpath(file)
      const info = await stat(source)
      if (!info.isFile()) throw new KeyrecError('IMP_E_FORMAT', 'The chosen path is not a file')
      bytes = info.size
    } catch (error) {
      if (isKeyrecError(error)) throw error
      throw new KeyrecError('STO_E_FILE_MISSING', 'The chosen file cannot be read', {
        cause: error,
      })
    }
    const fileName = basename(source)
    const extension = extname(fileName)
    if (!isImportExtension(extension)) {
      throw new KeyrecError('IMP_E_FORMAT', 'The name of the file is not one of a video')
    }
    if (
      library.findRecordingByPath(source) !== undefined ||
      library.findRecordingByPath(file) !== undefined
    ) {
      throw new KeyrecError('IMP_E_ALREADY')
    }
    const sniffed = sniffContainer(await readHead(source))
    if (sniffed === undefined) {
      throw new KeyrecError('IMP_E_FORMAT', 'The first bytes of the file are not of a video')
    }
    const inputFormat = inputFormatOfSniffed(sniffed)
    const probe = await this.probe(source, inputFormat, options.signal)
    checkProbe(probe)

    const root = await this.deps.paths.ensureOutputDir()
    const neededBytes = requiredDiskBytes({
      bytes,
      durationMs: probe.durationMs,
      bitRateKbps: probe.bitRateKbps,
    })
    const freeBytes = await this.freeBytes(root)
    if (freeBytes < neededBytes) {
      throw new KeyrecError('IMP_E_DISK_LOW', undefined, { details: { neededBytes, freeBytes } })
    }

    const prepared: PreparedImport = {
      importId: this.newId(),
      source,
      fileName,
      bytes,
      inputFormat,
      container: containerOf(extension, sniffed),
      probe,
    }
    this.log.info('A video was accepted for import', {
      importId: prepared.importId,
      bytes,
      durationMs: probe.durationMs,
      container: prepared.container,
      video: probe.video.map((stream) => stream.codec),
      audio: probe.audio.map((stream) => stream.codec),
    })
    return prepared
  }

  // --- run --------------------------------------------------------------------------------------

  /**
   * Copies, extracts and registers. Rejects with an AbortError (`isImportCancelled`) when `signal`
   * is aborted, and with the KeyrecError of the step that failed; either way, what it made is gone.
   */
  async run(
    prepared: PreparedImport,
    options: { signal?: AbortSignal } = {},
  ): Promise<ImportedRecording> {
    const { importId, fileName } = prepared
    const disk = new AbortController()
    const signal =
      options.signal === undefined ? disk.signal : AbortSignal.any([options.signal, disk.signal])
    const startedAt = this.now()
    const folder = await this.deps.paths.createRecordingFolder(new Date(startedAt))
    const original = sanitizeFileName(fileName, { fallback: `video.${prepared.container}` })
    const target = join(folder.dir, original)
    const wavPath = join(folder.dir, WAV_FILE)
    let manifest: ImportManifest = {
      version: 1,
      state: 'copying',
      original,
      startedAt,
      updatedAt: startedAt,
    }
    const progress = (stage: ImportStage, pct: number | null, durationMs: number | null): void => {
      this.emit({ importId, recordingId: null, stage, pct, fileName, durationMs })
    }
    let durationMs = prepared.probe.durationMs
    const stopWatching = this.watchDisk(folder.dir, disk, 'IMP_E_DISK_LOW')
    try {
      await this.writeManifest(folder.dir, manifest)
      progress('copying', 0, durationMs)
      let lastPct = 0
      await copyIntoFolder(prepared.source, target, {
        signal,
        finalize: (partial, to) => this.deps.paths.finalizePartial(partial, to),
        onProgress: (copied, total) => {
          const pct = total === 0 ? 100 : Math.floor((copied / total) * 100)
          if (pct !== lastPct) progress('copying', pct, durationMs)
          lastPct = pct
        },
      })

      // Everything that is decoded from here on reads the copy, which was probed again.
      const probe = await this.probe(target, prepared.inputFormat, signal)
      checkProbe(probe)
      durationMs = probe.durationMs ?? durationMs
      manifest = await this.advance(folder.dir, manifest, 'extracting')
      progress('extracting', 0, durationMs)
      const wav = await this.deps.ffmpeg.wav16k({
        input: target,
        output: wavPath,
        inputFormat: prepared.inputFormat,
        decoders: 'import',
        track: pickAudioTrack(probe),
        ...(durationMs === null ? {} : { durationHintMs: durationMs }),
        signal,
        onProgress: ({ fraction }) => {
          progress('extracting', fraction === null ? null : Math.floor(fraction * 100), durationMs)
        },
      })
      // A WebM of MediaRecorder says nothing of its length: the WAV does.
      durationMs = durationMs ?? wav.durationMs
      checkDuration(durationMs)
      signal.throwIfAborted()

      const library = this.deps.library()
      if (library === undefined) throw new KeyrecError('STO_E_DB_OPEN')
      const recording = library.createRecording({
        title: stemOf(fileName),
        createdAt: startedAt,
        durationMs: Math.max(0, Math.round(durationMs ?? 0)),
        filePath: target,
        fileSize: prepared.bytes,
        container: prepared.container,
        videoCodec: probe.video[0]?.codec ?? null,
        audioTracks: [],
        sourceKind: 'import',
        sourceLabel: fileName,
        audioPath: wavPath,
        status: 'finalized',
      })
      const compress = shouldCompress({
        bytes: prepared.bytes,
        durationMs,
        bitRateKbps: probe.bitRateKbps,
      })
      manifest = await this.advance(folder.dir, manifest, compress ? 'registered' : 'done', {
        recordingId: recording.id,
        ...(compress ? {} : { compactResult: 'not-needed' as const }),
      })
      this.log.info('A video was imported', {
        importId,
        recordingId: recording.id,
        durationMs,
        compress,
        elapsedMs: this.now() - startedAt,
      })
      return { recordingId: recording.id, wavPath, compress, durationMs }
    } catch (error) {
      await this.removeImport(folder.dir, target, wavPath)
      const reason: unknown = disk.signal.reason
      if (disk.signal.aborted && isKeyrecError(reason)) {
        this.log.warn('An import stopped: the disk is almost full', { importId })
        throw reason
      }
      if (options.signal?.aborted === true || isImportCancelled(error)) {
        this.log.info('An import was cancelled', { importId })
        throw cancelled()
      }
      this.log.error('An import failed', { importId, code: errorCodeOf(error), err: error })
      if (isKeyrecError(error)) throw error
      throw new KeyrecError('IMP_E_COPY', undefined, { cause: error })
    } finally {
      stopWatching()
    }
  }

  // --- compress ----------------------------------------------------------------------------------

  /** The compact copy of an imported recording. Never rejects: the result says what happened. */
  async compress(
    recordingId: string,
    options: { signal?: AbortSignal; importId?: string; fileName?: string } = {},
  ): Promise<CompressionResult> {
    const library = this.deps.library()
    const recording = library?.getRecording(recordingId)
    if (library === undefined || recording?.sourceKind !== 'import') {
      return { outcome: 'not-needed', bytes: null }
    }
    const folder = dirname(recording.filePath)
    const durationMs = recording.durationMs > 0 ? recording.durationMs : null
    const compactName = sanitizeFileName(`${stemOf(basename(recording.filePath))}-compact.webm`, {
      fallback: 'video-compact.webm',
    })
    const output = join(folder, compactName)
    const inputFormat = inputFormatOfContainer(recording.container)
    const control = new AbortController()
    const notWorthIt = new Error('The compact copy is not much smaller than the original')
    const signal =
      options.signal === undefined
        ? control.signal
        : AbortSignal.any([options.signal, control.signal])
    const emit = (pct: number | null, etaMs?: number): void => {
      this.emit({
        importId: options.importId ?? recordingId,
        recordingId,
        stage: 'compressing',
        pct,
        ...(etaMs === undefined ? {} : { etaMs }),
        fileName: options.fileName ?? recording.sourceLabel ?? basename(recording.filePath),
        durationMs,
      })
    }
    const stopWatching = this.watchDisk(folder, control, 'CAP_E_DISK')
    const startedAt = this.now()
    let result: CompressionResult
    try {
      const probe = await this.probe(recording.filePath, inputFormat, signal)
      const facts = { bytes: recording.fileSize, durationMs, bitRateKbps: probe.bitRateKbps }
      if (!shouldCompress(facts)) {
        stopWatching()
        await this.finishManifest(folder, 'not-needed')
        return { outcome: 'not-needed', bytes: null }
      }
      await this.updateManifest(folder, { state: 'compressing', compact: compactName })
      emit(0)
      const plan = planCompression(probe, this.deps.cores?.() ?? availableParallelism())
      const made = await this.deps.ffmpeg.compressVp9({
        input: recording.filePath,
        output,
        inputFormat,
        decoders: 'import',
        plan,
        ...(durationMs === null ? {} : { durationHintMs: durationMs }),
        signal,
        onProgress: (progress) => {
          if (compactNotWorthIt(progress, recording.fileSize)) control.abort(notWorthIt)
          emit(
            progress.fraction === null ? null : Math.floor(progress.fraction * 100),
            etaOf(progress, durationMs),
          )
        },
      })
      if (made.bytes > COMPACT_ABANDON_RATIO * recording.fileSize) {
        await rm(output, { force: true })
        result = { outcome: 'already-compact', bytes: null }
      } else {
        library.updateRecording(recordingId, { compactPath: output, compactSize: made.bytes })
        result = { outcome: 'saved', bytes: made.bytes }
      }
    } catch (error) {
      await rm(output, { force: true }).catch(() => undefined)
      await rm(`${output}.tmp`, { force: true }).catch(() => undefined)
      const reason: unknown = control.signal.reason
      if (control.signal.aborted && reason === notWorthIt) {
        result = { outcome: 'already-compact', bytes: null }
      } else if (control.signal.aborted && isKeyrecError(reason)) {
        result = { outcome: 'failed', bytes: null, code: reason.code }
      } else if (options.signal?.aborted === true) {
        result = { outcome: 'cancelled', bytes: null }
      } else {
        result = {
          outcome: 'failed',
          bytes: null,
          code: errorCodeOf(error) ?? 'CAP_E_FFMPEG_FAILED',
        }
        this.log.error('A compact copy failed', { recordingId, code: result.code, err: error })
      }
    } finally {
      stopWatching()
    }
    await this.finishManifest(folder, result.outcome, result.code)
    this.log.info('A compact copy ended', {
      recordingId,
      outcome: result.outcome,
      code: result.code,
      originalBytes: recording.fileSize,
      compactBytes: result.bytes,
      durationMs,
      elapsedMs: this.now() - startedAt,
    })
    return result
  }

  // --- inside -------------------------------------------------------------------------------------

  private emit(progress: ImportProgress): void {
    try {
      this.deps.onProgress?.(progress)
    } catch (error) {
      this.log.warn('An import progress listener threw', { err: error })
    }
  }

  private async probe(
    file: string,
    inputFormat: InputFormat,
    signal: AbortSignal | undefined,
  ): Promise<MediaProbe> {
    try {
      return await this.deps.ffmpeg.probe({
        input: file,
        inputFormat,
        decoders: 'import',
        ...(signal === undefined ? {} : { signal }),
      })
    } catch (error) {
      // ffmpeg could not open it with the demuxer of its first bytes: it is not a video we read.
      if (isKeyrecError(error) && error.code === 'CAP_E_FFMPEG_FAILED') {
        throw new KeyrecError('IMP_E_FORMAT', 'ffmpeg could not read the file', {
          cause: error,
        })
      }
      throw error
    }
  }

  /** Aborts `controller` with `code` when the free space of `folder` goes under STOP_BELOW_BYTES. */
  private watchDisk(folder: string, controller: AbortController, code: ErrorCode): () => void {
    const timer = setInterval(() => {
      void this.freeBytes(folder).then(
        (freeBytes) => {
          if (freeBytes < STOP_BELOW_BYTES && !controller.signal.aborted) {
            controller.abort(
              new KeyrecError(code, 'The disk is almost full', { details: { freeBytes } }),
            )
          }
        },
        () => undefined,
      )
    }, this.deps.diskPollMs ?? DISK_POLL_MS)
    timer.unref()
    return () => {
      clearInterval(timer)
    }
  }

  private async writeManifest(folder: string, manifest: ImportManifest): Promise<void> {
    await this.deps.paths.writeFileAtomic(manifestPathOf(folder), serializeManifest(manifest))
  }

  private async advance(
    folder: string,
    manifest: ImportManifest,
    state: ImportState,
    extra: Partial<ImportManifest> = {},
  ): Promise<ImportManifest> {
    const next: ImportManifest = { ...manifest, ...extra, state, updatedAt: this.now() }
    await this.writeManifest(folder, next)
    return next
  }

  /** Changes the manifest of a folder, when it has one; a manifest that cannot be written is logged. */
  private async updateManifest(folder: string, change: Partial<ImportManifest>): Promise<void> {
    const manifest = await readManifest(folder)
    if (manifest === undefined) return
    try {
      await this.writeManifest(folder, { ...manifest, ...change, updatedAt: this.now() })
    } catch (error) {
      this.log.warn('The manifest of an import could not be written', { err: error })
    }
  }

  private async finishManifest(
    folder: string,
    compactResult: CompactResult,
    code?: ErrorCode,
  ): Promise<void> {
    const manifest = await readManifest(folder)
    if (manifest === undefined) return
    const finished: ImportManifest = {
      version: manifest.version,
      state: 'done',
      original: manifest.original,
      ...(compactResult === 'saved' && manifest.compact !== undefined
        ? { compact: manifest.compact }
        : {}),
      compactResult,
      ...(manifest.recordingId === undefined ? {} : { recordingId: manifest.recordingId }),
      ...(code === undefined ? {} : { code }),
      startedAt: manifest.startedAt,
      updatedAt: this.now(),
    }
    try {
      await this.writeManifest(folder, finished)
    } catch (error) {
      this.log.warn('The manifest of an import could not be written', { err: error })
    }
  }

  /** What `run` made, and the folder when nothing else is in it. */
  private async removeImport(folder: string, target: string, wavPath: string): Promise<void> {
    for (const file of [
      target,
      partialPathFor(target),
      wavPath,
      `${wavPath}.tmp`,
      manifestPathOf(folder),
    ]) {
      await rm(file, { force: true }).catch((error: unknown) => {
        this.log.warn('A file of a stopped import could not be removed', { err: error })
      })
    }
    await rmdir(folder).catch(() => undefined)
  }
}

/** The time the compact copy still needs: the media left at the speed of ffmpeg. */
function etaOf(progress: FfmpegProgress, durationMs: number | null): number | undefined {
  if (durationMs === null || progress.speed === null || progress.speed <= 0) return undefined
  return Math.max(0, Math.round((durationMs - progress.outTimeMs) / progress.speed))
}

export function createVideoImportService(deps: VideoImportServiceDeps): VideoImportService {
  return new VideoImportService(deps)
}
