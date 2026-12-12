import type { ModelDownloader } from '../../../../src/main/models/downloader'
import {
  setTranscriptionService,
  type TranscriptionService,
} from '../../../../src/main/transcription/service'
import { setModelDownloader } from '../../../../src/main/models/downloader'
import type {
  ExportFormat,
  ModelInfo,
  Transcript,
  TranscriptionJob,
  TrxStartRequest,
} from '../../../../src/shared/transcription/types'
import { defineDomainFake } from '../domain-fake'

// The `trx` domain (TRX-10). src/main/ipc/handlers/trx.ts asks `getTranscriptionService()` for the
// jobs and `getModelDownloader()` for the models; the transcription module (src/main/modules/
// transcription.ts) installs both in the app. Here both seams get a stand-in that answers like the real
// service would, with data that the response schemas check: a job that runs, a transcript with words,
// the files an export writes, and a manifest of three models in three states. Nothing is transcribed,
// downloaded or written.
//
// `trx.export` with `destination: 'ask'` shows the folder dialog; the electron fake cancels every
// dialog, so that sample answers `{ paths: [] }`, which the contract allows.
//
// The ids are the ones that the samples of src/shared/ipc/trx.ts use, and the model names are those of
// the manifest (resources/models/models.json).

const RECORDING_ID = '0b7e4c52-5a58-4b0a-9a35-2d6f6f3c1a11'
const JOB_ID = 'a3c1f0a0-6a43-4f4e-8f8e-1f6b8f3d2c55'
const FOLDER = process.platform === 'win32' ? 'C:\\KEYREC\\2026-11' : '/home/someone/KEYREC/2026-11'

const MODELS: readonly ModelInfo[] = [
  {
    name: 'base',
    bytes: 147_951_465,
    multilingual: true,
    quant: 'f16',
    status: 'installed',
    downloadedBytes: 147_951_465,
    error: null,
  },
  {
    name: 'large-v3-turbo-q5_0',
    bytes: 574_041_195,
    multilingual: true,
    quant: 'q5_0',
    status: 'not-downloaded',
    downloadedBytes: 0,
    error: null,
  },
  {
    name: 'tiny.en-q5_1',
    bytes: 32_166_155,
    multilingual: false,
    quant: 'q5_1',
    status: 'resumable',
    downloadedBytes: 10_000_000,
    error: null,
  },
]

function transcript(recordingId: string): Transcript {
  return {
    version: 1,
    recordingId,
    model: 'base',
    language: 'pt',
    detectedLanguageProb: 0.97,
    translated: false,
    durationMs: 8_000,
    createdAt: '2026-11-28T10:00:00.000Z',
    segments: [
      {
        id: 0,
        startMs: 0,
        endMs: 4_000,
        text: 'Vamos falar do lançamento',
        words: [
          { text: 'Vamos', startMs: 0, endMs: 900, p: 0.98 },
          { text: 'falar', startMs: 900, endMs: 1_800, p: 0.95 },
          { text: 'do', startMs: 1_800, endMs: 2_200, p: 0.99 },
          { text: 'lançamento', startMs: 2_200, endMs: 4_000, p: 0.9 },
        ],
      },
      { id: 1, startMs: 4_000, endMs: 8_000, text: 'Na próxima semana' },
    ],
  }
}

function job(request: TrxStartRequest): TranscriptionJob {
  const { recordingId, ...options } = request
  return {
    jobId: JOB_ID,
    recordingId,
    options,
    state: 'running',
    stage: 'transcribing',
    pct: 42,
    error: null,
    queuedAt: 1_764_331_200_000,
    startedAt: 1_764_331_201_000,
  }
}

/** The part of the service that the handlers call. */
type TranscriptionSurface = Pick<
  TranscriptionService,
  'start' | 'cancel' | 'list' | 'get' | 'export'
>

function fakeTranscriptionService(): TranscriptionSurface {
  return {
    start: () => Promise.resolve({ jobId: JOB_ID }),
    cancel: () => Promise.resolve(),
    list: () => [
      job({
        recordingId: RECORDING_ID,
        model: 'base',
        language: 'auto',
        translate: false,
        vad: true,
        speakers: false,
      }),
    ],
    get: (recordingId: string) => Promise.resolve(transcript(recordingId)),
    export: (_recordingId: string, formats: readonly ExportFormat[], dir?: string) =>
      Promise.resolve(formats.map((format) => `${dir ?? FOLDER}/transcript.${format}`)),
  }
}

/** The part of the downloader that the handlers call. */
type DownloaderSurface = Pick<
  ModelDownloader,
  'list' | 'get' | 'download' | 'cancel' | 'delete' | 'space'
>

function fakeModelDownloader(): DownloaderSurface {
  return {
    list: () => Promise.resolve(MODELS.map((model) => ({ ...model }))),
    get: (name: string) => Promise.resolve(MODELS.find((model) => model.name === name)),
    download: () => Promise.resolve(),
    cancel: () => Promise.resolve(),
    delete: () => Promise.resolve(),
    space: () =>
      Promise.resolve({ requiredBytes: 85_460_885, freeBytes: 10_000_000_000, drive: 'C:' }),
  }
}

export default defineDomainFake({
  scenarios: [
    {
      name: 'a running job, a transcript and three models',
      setup: () => {
        // The handlers use only the methods above; the casts give the seams the full types they take.
        setTranscriptionService(fakeTranscriptionService() as TranscriptionService)
        setModelDownloader(fakeModelDownloader() as ModelDownloader)
        return () => {
          setTranscriptionService(undefined)
          setModelDownloader(undefined)
        }
      },
    },
  ],
})
