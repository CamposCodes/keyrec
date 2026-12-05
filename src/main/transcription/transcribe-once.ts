import type { Segment } from '../../shared/transcription/types'
import { numberSegments, segmentsOf } from './normalize'
import { runWhisper, type WhisperCommand } from './whisper-run'

// One whisper-cli run turned into the answer of the transcriber's `transcribe` request (TRX-09).
// The utility process calls it (src/utility/transcriber/handlers.ts), and so does the in-process
// worker that tests and a fallback use (./worker.ts). No Electron import here.

export interface TranscribeRequest {
  readonly jobId: string
  readonly whisper: WhisperCommand
  readonly outputBase: string
}

export interface TranscribeProgress {
  readonly jobId: string
  readonly stage: 'loading-model' | 'transcribing'
  readonly pct: number | null
  readonly lastText?: string
}

export interface TranscribeResult {
  readonly language: string | null
  readonly detectedLanguage?: string
  readonly detectedLanguageProb?: number
  readonly segments: Segment[]
  readonly elapsedMs: number
}

export async function transcribeOnce(
  request: TranscribeRequest,
  emit: (progress: TranscribeProgress) => void,
  signal?: AbortSignal,
): Promise<TranscribeResult> {
  const { jobId } = request
  emit({ jobId, stage: 'loading-model', pct: null })
  let pct: number | null = null
  const result = await runWhisper({
    whisper: request.whisper,
    outputBase: request.outputBase,
    ...(signal === undefined ? {} : { signal }),
    onProcessing: () => {
      emit({ jobId, stage: 'transcribing', pct })
    },
    onProgress: (value) => {
      pct = value
      emit({ jobId, stage: 'transcribing', pct })
    },
    onSegment: (text) => {
      emit({ jobId, stage: 'transcribing', pct, lastText: text.slice(0, 2_000) })
    },
  })
  return {
    language: result.json.result?.language ?? null,
    ...(result.detectedLanguage === undefined ? {} : { detectedLanguage: result.detectedLanguage }),
    ...(result.detectedLanguageProb === undefined
      ? {}
      : { detectedLanguageProb: result.detectedLanguageProb }),
    segments: numberSegments(segmentsOf(result.json)),
    elapsedMs: Math.max(0, Math.round(result.elapsedMs)),
  }
}
