import { z } from 'zod'
import { errorCodeSchema } from '../errors'
import { defineContract, defineSamples } from './core'
import { LIBRARY_LIMITS, recordingIdSchema } from './library'

// The `videoImport` IPC domain: the import of an outside video, to transcribe it (DESIGN_SPEC 4.6 and
// 4.10, spec v1.6.14). The file dialog is shown by main and the chosen file never comes back to the
// page: no channel takes or gives a path, only the name of the file for the Processing view. The
// handlers are src/main/ipc/handlers/video-import.ts, the work src/main/import.
//
//   videoImport.chooseFile  shows the file dialog (MP4, MOV, M4V, MKV, WebM). `cancelled` when the
//                           person closed it; `refused` when the file cannot be imported (the reason
//                           comes with `videoImport.ended`); `started` when the import runs
//   videoImport.cancel      cancels the copy, the audio extraction or the compact copy that runs; a
//                           transcription of the import is cancelled with `trx.cancel`, as any other
//   videoImport.current     the progress of the import that runs, or null: for a view that loads while
//                           it runs (as `trx.list` is for a transcription)
//
//   videoImport.progress    the copy, the audio extraction and the compact copy, at most a few times a
//                           second; the transcription in between has the `trx.*` events
//   videoImport.ended       how the import ended, for its toasts, also when it was started from the
//                           tray: refused (and, for a disk too small, what it needs and has), failed,
//                           cancelled, or imported with what became of its compact copy

/** The stages of an import that the Processing view shows. The transcription has its own events. */
export const IMPORT_STAGES = ['copying', 'extracting', 'compressing'] as const
export type ImportStage = (typeof IMPORT_STAGES)[number]

/** What became of the compact copy of an imported video: what the toasts tell. */
export const COMPACT_OUTCOMES = [
  'saved',
  'not-needed',
  'already-compact',
  'failed',
  'cancelled',
] as const
export type CompactOutcome = (typeof COMPACT_OUTCOMES)[number]

export const CHOOSE_FILE_RESULTS = ['cancelled', 'refused', 'started'] as const

/** An import id has the shape of a recording id: a token that cannot name a file. */
const importIdSchema = recordingIdSchema
/** The name of the chosen file, never its folder. */
const fileNameSchema = z
  .string()
  .min(1)
  .max(LIBRARY_LIMITS.fileNameLength)
  .refine((name) => !/[\\/]/.test(name), 'a file name, without a folder')
const bytesSchema = z.int().min(0)

export const importProgressSchema = z.strictObject({
  importId: importIdSchema,
  /** The library id, once the video is in the library (after the audio extraction). */
  recordingId: recordingIdSchema.nullable(),
  stage: z.enum(IMPORT_STAGES),
  pct: z.int().min(0).max(100).nullable(),
  /** While the compact copy is made: how long it should still take, when ffmpeg says its speed. */
  etaMs: z.int().min(0).optional(),
  fileName: fileNameSchema,
  durationMs: z.int().min(0).nullable(),
})
export type ImportProgressInfo = z.infer<typeof importProgressSchema>

export const importEndedSchema = z.discriminatedUnion('outcome', [
  z.strictObject({
    outcome: z.literal('refused'),
    code: errorCodeSchema,
    neededBytes: bytesSchema.optional(),
    freeBytes: bytesSchema.optional(),
  }),
  z.strictObject({ outcome: z.literal('failed'), importId: importIdSchema, code: errorCodeSchema }),
  z.strictObject({ outcome: z.literal('cancelled'), importId: importIdSchema }),
  z.strictObject({
    outcome: z.literal('imported'),
    importId: importIdSchema,
    recordingId: recordingIdSchema,
    compact: z.enum(COMPACT_OUTCOMES),
    compactBytes: bytesSchema.nullable(),
    /** Why the compact copy failed, when it did. */
    code: errorCodeSchema.optional(),
  }),
])
export type ImportEnded = z.infer<typeof importEndedSchema>

export const contract = defineContract({
  invoke: {
    'videoImport.chooseFile': {
      request: z.void(),
      response: z.strictObject({ result: z.enum(CHOOSE_FILE_RESULTS) }),
    },
    'videoImport.cancel': { request: z.void(), response: z.void() },
    'videoImport.current': { request: z.void(), response: importProgressSchema.nullable() },
  },
  events: {
    'videoImport.progress': { payload: importProgressSchema },
    'videoImport.ended': { payload: importEndedSchema },
  },
})

const notAPayload = [
  null,
  1,
  'C:\\Users',
  {},
  [],
  { path: 'C:\\Users\\ana\\Videos\\aula.mp4' },
] as const
const importId = '9d2c4b1e-1f0a-4c3e-8a55-6b7d0e2f4a10'
const recordingId = '0b7e4c52-5a58-4b0a-9a35-2d6f6f3c1a11'
const progress = {
  importId,
  recordingId: null,
  stage: 'copying',
  pct: 12,
  fileName: 'Aula 3.mp4',
  durationMs: 5_400_000,
}

export const samples = defineSamples(contract, {
  'videoImport.chooseFile': { valid: [undefined], invalid: [...notAPayload] },
  'videoImport.cancel': { valid: [undefined], invalid: [...notAPayload] },
  'videoImport.current': { valid: [undefined], invalid: [...notAPayload] },
  'videoImport.progress': {
    valid: [
      progress,
      { ...progress, stage: 'extracting', pct: null, durationMs: null },
      { ...progress, recordingId, stage: 'compressing', pct: 40, etaMs: 600_000 },
    ],
    invalid: [
      null,
      {},
      { ...progress, stage: 'transcribing' },
      { ...progress, pct: 101 },
      { ...progress, fileName: 'C:\\Users\\ana\\Videos\\Aula 3.mp4' },
      { ...progress, fileName: '/home/ana/aula.mp4' },
      { ...progress, path: 'C:\\Users\\ana\\Videos\\Aula 3.mp4' },
      { ...progress, importId: '../x' },
    ],
  },
  'videoImport.ended': {
    valid: [
      { outcome: 'refused', code: 'IMP_E_FORMAT' },
      { outcome: 'refused', code: 'IMP_E_DISK_LOW', neededBytes: 9_000_000, freeBytes: 1_000 },
      { outcome: 'failed', importId, code: 'IMP_E_COPY' },
      { outcome: 'cancelled', importId },
      { outcome: 'imported', importId, recordingId, compact: 'saved', compactBytes: 1_024 },
      { outcome: 'imported', importId, recordingId, compact: 'not-needed', compactBytes: null },
      {
        outcome: 'imported',
        importId,
        recordingId,
        compact: 'failed',
        compactBytes: null,
        code: 'CAP_E_FFMPEG_FAILED',
      },
    ],
    invalid: [
      null,
      {},
      { outcome: 'refused' },
      { outcome: 'refused', code: 'IMP_E_NOPE' },
      { outcome: 'failed', code: 'IMP_E_COPY' },
      { outcome: 'imported', importId, recordingId, compact: 'shown', compactBytes: null },
      { outcome: 'cancelled', importId, path: 'C:\\x' },
    ],
  },
})

declare module './core' {
  interface IpcContracts {
    'video-import': typeof contract
  }
}
