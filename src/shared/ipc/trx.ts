import { z } from 'zod'
import {
  jobIdSchema,
  modelInfoSchema,
  modelNameSchema,
  modelProgressSchema,
  modelSpaceSchema,
  recordingIdSchema,
  transcriptSchema,
  transcriptionJobSchema,
  trxDoneSchema,
  trxExportRequestSchema,
  trxExportResultSchema,
  trxFailureSchema,
  trxProgressSchema,
  trxStartRequestSchema,
} from '../transcription/types'
import { defineContract, defineSamples } from './core'

// The `trx` IPC domain (TRX-03): transcription jobs and the whisper models, which is the contract of
// docs/plan/03-transcription.md section 5. One file, two namespaces: `trx.*` for jobs and exports,
// `models.*` for the model manager (the core allows several namespaces per domain). The shapes are
// in src/shared/transcription/types.ts, which has the comments that explain them.
//
// The handlers arrive with TRX-10 (src/main/ipc/handlers/trx.ts). Until then that file is a
// placeholder that answers every channel with IPC_E_NO_HANDLER.
//
// Jobs. `trx.start` queues a job and answers at once with its id; the work is told by events, and
// `trx.list` gives the jobs again after a reload. `trx.progress` carries the stage and the percent,
// `trx.done` says the transcript is on disk, `trx.error` carries the code of a failure.
// `trx.cancel` resolves once the job has stopped (its process tree is gone, 03 section 3.3: within
// 3 s) and does nothing for a job that is not running or waiting. `trx.get` is how a page reads a
// transcript, with its words, from the transcript.json of a recording (the library, STO-02, holds
// the text for search and says whether a recording has a transcript, not the text itself); it
// answers `null` when the recording has none. `trx.export` writes subtitle and text files from the
// stored transcript (the exporters are TRX-08) and answers with their paths.
//
// Models. One download runs at a time, so `models.download` only queues or resumes and answers at
// once, and so do `models.cancel` and `models.delete`. A row's state arrives as `models.changed`
// (installed, failed, resumable after a cancel, deleted); the bytes arrive as `models.progress`.
// 03 section 5 has `models:progress` only, and `models.changed` is what lets a view learn that a
// download ended without asking again.
//
// Typical use in the renderer (UI-07, TRX-11):
//
//   const { jobId } = await window.keyrec.trx.start({ recordingId, ...options })
//   const stop = window.keyrec.trx.onProgress((p) => { if (p.jobId === jobId) draw(p.stage, p.pct) })
//   window.keyrec.trx.onDone((d) => { void window.keyrec.trx.get({ recordingId: d.recordingId }) })
//   await window.keyrec.trx.cancel({ jobId })      // the CANCEL cap
//   await window.keyrec.models.download({ name })  // the GET cap; the row follows as models.changed
//
// Failures a handler may throw, as `KeyrecError`s with a registered code, which the router lets
// through: `TRX_E_MODEL_MISSING` from `trx.start` when the model is not installed (the UI then
// offers the download), `TRX_E_MODEL_DISK` from `models.download` when the disk is too small, and
// `STO_E_FILE_MISSING` when the recording is gone. The failures of the job itself come as
// `trx.error`. What the schemas cannot know is for the handler to refuse: a model name that the
// manifest does not list, a recording that does not exist.
//
// Not here, on purpose:
//   - The clipboard. The renderer copies through a main-side channel of its own, because
//     `navigator.clipboard` is denied by policy.
//   - Opening or revealing a file, which goes through the path rules of STO-03.
//   - The hardware advisor (TRX-12) and the Silero VAD file: that is not a model the user manages,
//     so the service fetches it when a job asks for `vad` and sends no `models.*` event for it.

const jobRef = z.strictObject({ jobId: jobIdSchema })
const recordingRef = z.strictObject({ recordingId: recordingIdSchema })
const modelRef = z.strictObject({ name: modelNameSchema })

export const contract = defineContract({
  invoke: {
    'trx.start': {
      request: trxStartRequestSchema,
      response: z.strictObject({ jobId: jobIdSchema }),
    },
    'trx.cancel': { request: jobRef, response: z.void() },
    'trx.list': { request: z.void(), response: z.array(transcriptionJobSchema) },
    'trx.get': { request: recordingRef, response: transcriptSchema.nullable() },
    'trx.export': { request: trxExportRequestSchema, response: trxExportResultSchema },

    'models.list': { request: z.void(), response: z.array(modelInfoSchema) },
    'models.download': { request: modelRef, response: z.void() },
    'models.cancel': { request: modelRef, response: z.void() },
    'models.delete': { request: modelRef, response: z.void() },
    'models.space': { request: modelRef, response: modelSpaceSchema },
  },
  events: {
    'trx.progress': { payload: trxProgressSchema },
    'trx.done': { payload: trxDoneSchema },
    'trx.error': { payload: trxFailureSchema },

    'models.progress': { payload: modelProgressSchema },
    'models.changed': { payload: modelInfoSchema },
  },
})

// Contract-suite hooks (docs/plan/05 section 6): a payload each schema takes and one it refuses.
const recordingId = '0b7e4c52-5a58-4b0a-9a35-2d6f6f3c1a11'
const jobId = 'a3c1f0a0-6a43-4f4e-8f8e-1f6b8f3d2c55'
const start = {
  recordingId,
  model: 'base',
  language: 'auto',
  translate: false,
  vad: true,
  speakers: false,
}
const progress = { jobId, recordingId, stage: 'transcribing', pct: 42 }
const failure = { code: 'TRX_E_MODEL_CHECKSUM', message: 'The model failed its SHA-256 check' }
const done = {
  jobId,
  recordingId,
  transcriptPath: 'C:\\Users\\someone\\Videos\\KEYREC\\2026-11\\meeting\\transcript.json',
  language: 'pt',
  detectedLanguageProb: 0.99405,
  segmentCount: 4,
  wordCount: 31,
}
const exportRequest = { recordingId, formats: ['srt', 'vtt'], destination: 'recording-folder' }
const model = {
  name: 'base',
  bytes: 147_951_465,
  multilingual: true,
  quant: 'f16',
  status: 'not-downloaded',
  downloadedBytes: 0,
  error: null,
}
const modelProgress = { name: 'base', bytes: 1_048_576, total: 147_951_465, bps: 2_500_000.5 }

export const samples = defineSamples(contract, {
  'trx.start': {
    valid: [
      start,
      { ...start, model: 'large-v3-turbo-q5_0', language: 'pt', translate: true, speakers: true },
    ],
    invalid: [
      undefined,
      null,
      {},
      { ...start, recordingId: undefined },
      // whisper-cli takes `pt`: a locale ends its run with exit code 0 and no file.
      { ...start, language: 'pt-BR' },
      { ...start, model: '../ggml-base' },
      { ...start, recordingId: '../etc/passwd' },
      { ...start, vad: 'yes' },
      { ...start, jobId },
    ],
  },
  'trx.cancel': {
    valid: [{ jobId }],
    invalid: [undefined, {}, { jobId: '' }, { jobId: 'a/b' }, { jobId, force: true }, jobId],
  },
  'trx.list': { valid: [undefined], invalid: [null, {}, 'all'] },
  'trx.get': {
    valid: [{ recordingId }],
    invalid: [undefined, {}, { recordingId: '' }, { recordingId: '../x' }, { recordingId, jobId }],
  },
  'trx.export': {
    valid: [
      exportRequest,
      { ...exportRequest, formats: ['srt', 'vtt', 'txt', 'md'], destination: 'ask' },
    ],
    invalid: [
      undefined,
      { ...exportRequest, formats: [] },
      { ...exportRequest, formats: ['srt', 'srt'] },
      { ...exportRequest, formats: ['pdf'] },
      // The renderer never names a folder.
      { ...exportRequest, destination: 'C:\\Users\\someone\\Desktop' },
      { recordingId, formats: ['srt'] },
      { ...exportRequest, dir: 'C:\\Users\\someone\\Desktop' },
    ],
  },

  'models.list': { valid: [undefined], invalid: [null, {}, 'all'] },
  'models.download': {
    valid: [{ name: 'base' }, { name: 'large-v3-turbo-q5_0' }],
    invalid: [undefined, {}, { name: '' }, { name: 'Base' }, { name: '../ggml-base' }, 'base'],
  },
  'models.cancel': {
    valid: [{ name: 'base' }],
    invalid: [undefined, {}, { name: 'ggml base' }, { name: 'base', force: true }],
  },
  'models.delete': {
    valid: [{ name: 'tiny.en-q5_1' }],
    invalid: [undefined, {}, { name: '.hidden' }, { name: 'base', all: true }],
  },
  'models.space': {
    valid: [{ name: 'tiny' }],
    invalid: [undefined, {}, { name: '../tiny' }, { name: 'base', drive: 'C:' }],
  },

  'trx.progress': {
    valid: [
      progress,
      { ...progress, stage: 'loading-model', pct: null },
      { ...progress, etaMs: 38_000, lastText: '…e então decidimos mover o lançamento' },
    ],
    invalid: [
      undefined,
      {},
      { ...progress, pct: 101 },
      { ...progress, pct: -1 },
      { ...progress, pct: 42.5 },
      { ...progress, stage: 'uploading' },
      { ...progress, jobId: undefined },
      { ...progress, etaMs: -1 },
    ],
  },
  'trx.done': {
    valid: [done, { ...done, detectedLanguageProb: undefined, segmentCount: 0, wordCount: 0 }],
    invalid: [
      undefined,
      {},
      { ...done, transcriptPath: '' },
      { ...done, language: 'auto' },
      { ...done, detectedLanguageProb: 1.5 },
      { ...done, wordCount: -1 },
      { ...done, segmentCount: 1.5 },
    ],
  },
  'trx.error': {
    valid: [
      { jobId, recordingId, ...failure },
      { jobId, recordingId, code: 'CAP_E_FFMPEG_FAILED', message: 'ffmpeg exited with code 1' },
    ],
    invalid: [
      undefined,
      {},
      { jobId, recordingId, ...failure, code: 'TRX_E_NOT_A_CODE' },
      { jobId, recordingId, ...failure, message: '' },
      { jobId, ...failure },
    ],
  },

  'models.progress': {
    valid: [modelProgress, { ...modelProgress, bytes: 0, bps: 0 }],
    invalid: [
      undefined,
      {},
      { ...modelProgress, bytes: modelProgress.total + 1 },
      { ...modelProgress, bps: -1 },
      { ...modelProgress, total: 0 },
      { ...modelProgress, bytes: 0.5 },
    ],
  },
  'models.changed': {
    valid: [
      model,
      { ...model, status: 'downloading', downloadedBytes: 1_048_576 },
      { ...model, status: 'resumable', downloadedBytes: 70_000_000 },
      { ...model, status: 'installed', downloadedBytes: model.bytes },
      { ...model, status: 'failed', error: failure },
    ],
    invalid: [
      undefined,
      {},
      { ...model, status: 'ready' },
      { ...model, downloadedBytes: model.bytes + 1 },
      // Installed means all of it is there.
      { ...model, status: 'installed', downloadedBytes: 1 },
      { ...model, status: 'not-downloaded', downloadedBytes: 1 },
      // A failure carries its error, and only a failure does.
      { ...model, status: 'failed', error: null },
      { ...model, status: 'downloading', error: failure },
      { ...model, quant: 'q4_0' },
    ],
  },
})

declare module './core' {
  interface IpcContracts {
    trx: typeof contract
  }
}
