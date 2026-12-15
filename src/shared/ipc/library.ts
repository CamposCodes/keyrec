import { z } from 'zod'
import { defineContract, defineSamples } from './core'

// The `library` IPC domain (STO-02, and STO-03 for the actions on files): what the renderer may read
// from the recordings library, the SQLite database that LibraryService (src/main/services/library)
// keeps, and what it may do with the file of a recording. The handlers are
// src/main/ipc/handlers/library.ts.
//
// The reads are `library.list`, `library.get` and `library.search`. Recordings and transcripts are
// written by main (the capture and the transcription pipelines), never by a page, so there is no
// channel that writes them. The text of a transcript is read with `trx.get` (the `trx` domain, from
// transcript.json, with the words); this domain answers what the library itself knows: the list of
// recordings, one recording, and the search over the transcripts' text.
//
// The actions are `library.open`, `library.reveal` and `library.trash`. They act on the file that the
// library holds for a recording, through PathsService (src/main/services/paths.ts): that file has to be
// inside a folder that KEYREC manages, and `library.open` only opens the types of file that KEYREC writes.
// The failures have a code that the page can show (`decodeIpcError`): `STO_E_FILE_MISSING` (no such
// recording, or its file is gone), `STO_E_PATH_OUTSIDE_ROOT` (its file is not in a library folder),
// `STO_E_PATH_INVALID` (not a path that can be used, or not a type of file that is opened) and, for
// `library.trash`, `STO_E_TRASH_FAILED`.
//
// The renderer never gets a file path, and never sends one. A recording is identified by its `id`,
// shows its `fileName`, and main finds the real path when it has to open something.
//
// This file is also the vocabulary of the library (statuses, tracks, limits). The main-process
// service imports it, so the database and the IPC answer say the same words. It imports zod and
// `./core` only: no Node and no Electron, because the preload and the renderer bundle it.

// ---------------------------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------------------------

/**
 * Where a recording is in its life:
 *  - `recording`  still being written, or a crash left it half done (STO-04 lists these)
 *  - `finalized`  a complete, playable file
 *  - `missing`    the file is gone; found by the reconciliation of STO-04
 *  - `deleted`    removed from the library. The row stays as a tombstone and is hidden everywhere.
 */
export const RECORDING_STATUSES = ['recording', 'finalized', 'missing', 'deleted'] as const
export type RecordingStatus = (typeof RECORDING_STATUSES)[number]
export const recordingStatusSchema = z.enum(RECORDING_STATUSES)

/**
 * The statuses a renderer ever sees: everything but `deleted`. A deleted recording is a tombstone
 * that only main keeps (for the history and for STO-04), so no channel lists it or answers with one.
 */
export const LIVE_RECORDING_STATUSES = ['recording', 'finalized', 'missing'] as const
export type LiveRecordingStatus = (typeof LIVE_RECORDING_STATUSES)[number]
export const liveRecordingStatusSchema = z.enum(LIVE_RECORDING_STATUSES)

/** The audio sources that went into a recording. */
export const AUDIO_TRACKS = ['mic', 'system'] as const
export type AudioTrack = (typeof AUDIO_TRACKS)[number]
export const audioTrackSchema = z.enum(AUDIO_TRACKS)

/**
 * What was recorded: a whole display, one window, a region of a display, or sound only; or a video
 * that was not recorded by KEYREC but imported from a file (`import`).
 */
export const SOURCE_KINDS = ['screen', 'window', 'region', 'audio', 'import'] as const
export type SourceKind = (typeof SOURCE_KINDS)[number]
export const sourceKindSchema = z.enum(SOURCE_KINDS)

/** A transcript is `done`, or `error` when the run failed (it then has no text). */
export const TRANSCRIPT_STATUSES = ['done', 'error'] as const
export type TranscriptStatus = (typeof TRANSCRIPT_STATUSES)[number]
export const transcriptStatusSchema = z.enum(TRANSCRIPT_STATUSES)

export const LIST_ORDERS = ['newest', 'oldest'] as const
export type ListOrder = (typeof LIST_ORDERS)[number]

/** Size limits, shared by the schemas below and by the service that validates what it stores. */
export const LIBRARY_LIMITS = {
  /** Longest recording id. */
  idLength: 64,
  titleLength: 300,
  labelLength: 300,
  pathLength: 4_096,
  /** A file name as shown (the last part of a path). */
  fileNameLength: 300,
  modelLength: 100,
  /** A BCP 47 tag is at most 35 characters. */
  languageLength: 35,
  errorLength: 200,
  speakerLength: 100,
  /** The text of one segment. The service cuts what is longer. */
  segmentTextLength: 2_000,
  /** Segments in one transcript, about 200 hours of speech. */
  segments: 200_000,
  /** All the text of one transcript. More than this is a bug in the caller, not a long talk. */
  transcriptTextLength: 10_000_000,
  /** The text of a search result's snippet, cut when it is longer. */
  snippetLength: 2_000,
  /** The longest search text. */
  queryLength: 200,
  /** Most recordings one `library.list` answers. */
  listLimit: 200,
  /** Most hits one `library.search` answers. */
  searchLimit: 100,
} as const

// ---------------------------------------------------------------------------------------------
// Field schemas (the service builds its input schemas from the same pieces)
// ---------------------------------------------------------------------------------------------

/**
 * A recording id: a UUID, or any short token. It is not used to build a path, but it comes from a
 * page over IPC, so the pattern leaves out every character that could name one (the same pattern
 * as `recordingIdSchema` of src/shared/transcription/types.ts, so an id that one domain accepts is
 * accepted by the other).
 */
export const recordingIdSchema = z
  .string()
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/,
    'must be 1 to 64 letters, digits, "_" or "-", starting with a letter or digit',
  )

/** Milliseconds since the Unix epoch. */
export const timestampSchema = z.int().min(0)

/** A duration in milliseconds, a size in bytes, a count. */
export const countSchema = z.int().min(0)

// ---------------------------------------------------------------------------------------------
// What the renderer receives
// ---------------------------------------------------------------------------------------------

/** What the library knows of a transcript: enough for a list row and for the header of the Done view. */
export const transcriptSummarySchema = z.strictObject({
  status: transcriptStatusSchema,
  model: z.string().min(1).max(LIBRARY_LIMITS.modelLength),
  /** The language whisper used or detected (`en`, `pt`), `null` when it did not say. */
  language: z.string().min(1).max(LIBRARY_LIMITS.languageLength).nullable(),
  durationMs: countSchema,
  wordCount: countSchema,
  createdAt: timestampSchema,
  /** The error code of a failed run (`TRX_E_WHISPER_FAILED`), `null` for `done`. */
  error: z.string().min(1).max(LIBRARY_LIMITS.errorLength).nullable(),
})

export const recordingSchema = z.strictObject({
  id: recordingIdSchema,
  title: z.string().min(1).max(LIBRARY_LIMITS.titleLength),
  /** The last part of the file's path, such as `KEYREC_2026-11-28_14-03-22.webm`. */
  fileName: z.string().max(LIBRARY_LIMITS.fileNameLength),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  durationMs: countSchema,
  /** Bytes. */
  fileSize: countSchema,
  /** `webm`, `mp4`, ... */
  container: z.string().min(1).max(32).nullable(),
  /** `vp9`, `h264`, ...; `null` for an audio-only recording. */
  videoCodec: z.string().min(1).max(64).nullable(),
  audioTracks: z.array(audioTrackSchema).max(AUDIO_TRACKS.length),
  sourceKind: sourceKindSchema.nullable(),
  /** The name of the display or window that was recorded. */
  sourceLabel: z.string().min(1).max(LIBRARY_LIMITS.labelLength).nullable(),
  status: liveRecordingStatusSchema,
  transcript: transcriptSummarySchema.nullable(),
})

export type LibraryRecording = z.output<typeof recordingSchema>
export type LibraryTranscriptSummary = z.output<typeof transcriptSummarySchema>

/**
 * A piece of a search result's snippet. The pieces joined are a quotation from the transcript, with
 * "…" where it was cut, and the ones with `match: true` are the words the search found. Render each
 * piece as text, in a `<mark>` for a match: the text is never HTML.
 */
export const snippetPartSchema = z.strictObject({
  text: z.string().max(LIBRARY_LIMITS.snippetLength),
  match: z.boolean(),
})

/** One recording whose transcript matched a search, with the passage that matched best. */
export const searchHitSchema = z.strictObject({
  recording: recordingSchema,
  snippet: z.array(snippetPartSchema).max(LIBRARY_LIMITS.snippetLength),
})

export type LibrarySearchHit = z.output<typeof searchHitSchema>

// ---------------------------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------------------------

const listRequestSchema = z
  .strictObject({
    /** Default: all of them. */
    status: z
      .array(liveRecordingStatusSchema)
      .min(1)
      .max(LIVE_RECORDING_STATUSES.length)
      .optional(),
    /** Only recordings that started at or after this time. */
    createdFrom: timestampSchema.optional(),
    /** Only recordings that started before this time. */
    createdBefore: timestampSchema.optional(),
    order: z.enum(LIST_ORDERS).default('newest'),
    limit: z.int().min(1).max(LIBRARY_LIMITS.listLimit).default(50),
    offset: z.int().min(0).max(100_000).default(0),
  })
  // `library.list()` with no argument is the first page: the empty object goes through the
  // defaults above, so the handler always gets a complete request.
  .prefault({})

const searchRequestSchema = z.strictObject({
  /**
   * What the person typed. It is split into words, every word has to appear somewhere in the
   * transcript, and the last one may be a beginning ("lanç" finds "lançamento"). Accents and case do
   * not matter. Operators and quotes mean nothing: they are searched for as text. A text with no
   * word in it finds nothing.
   */
  query: z.string().max(LIBRARY_LIMITS.queryLength),
  limit: z.int().min(1).max(LIBRARY_LIMITS.searchLimit).default(20),
  offset: z.int().min(0).max(10_000).default(0),
})

/**
 * What every channel that acts on one recording takes: its id. Strict, so that a request that carries
 * a path (`{ id, path }`) is refused and never reaches main with one.
 */
const recordingRequestSchema = z.strictObject({ id: recordingIdSchema })

/** The most recovered recordings that one notice lists. */
export const MAX_RECOVERED = 20

/**
 * The recordings that the crash recovery of the last start brought back (CAP-12): KEYREC closed while
 * they were being recorded, and their `.part` files were remuxed into the library. For the notice of
 * the pop-up (Jornada 06, "Recording recovered"). No path, as everywhere here.
 */
export const recoveredSchema = z.strictObject({
  recordings: z
    .array(
      z.strictObject({
        id: recordingIdSchema,
        durationMs: countSchema,
        /** The end of the recording could not be read: what is there is shorter than what was recorded. */
        truncated: z.boolean(),
      }),
    )
    .max(MAX_RECOVERED),
})
export type LibraryRecovered = z.infer<typeof recoveredSchema>

export const contract = defineContract({
  invoke: {
    /** Recordings, newest first, a page at a time. */
    'library.list': {
      request: listRequestSchema,
      response: z.strictObject({
        items: z.array(recordingSchema).max(LIBRARY_LIMITS.listLimit),
        /** How many recordings match, over all pages. Kept for the callers that read it; same as `totalCount`. */
        total: countSchema,
        /** How many recordings match, over all pages (not only the ones of this page). */
        totalCount: countSchema,
        /**
         * Bytes of the files of every recording that matches, over all pages: the size that the header
         * of the library shows, which a sum of `items` would cut at the page.
         */
        totalBytes: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      }),
    },
    /** One recording, or `null` when there is none (or it was deleted: a deleted one is not there). */
    'library.get': {
      request: recordingRequestSchema,
      response: recordingSchema.nullable(),
    },
    /**
     * Full-text search of the transcripts: the recordings whose transcript has the words, best
     * match first, each with the passage that matches best. `hasMore` says there is another page.
     */
    'library.search': {
      request: searchRequestSchema,
      response: z.strictObject({
        hits: z.array(searchHitSchema).max(LIBRARY_LIMITS.searchLimit),
        hasMore: z.boolean(),
      }),
    },
    /**
     * Opens the file of a recording in the program that the system uses for it (the player).
     * `opened` is false when the system said that it could not (no program for the type, say). The
     * other failures reject with a code: see the top of this file.
     */
    'library.open': {
      request: recordingRequestSchema,
      response: z.strictObject({ opened: z.boolean() }),
    },
    /** Shows the file of a recording in the file manager, selected where the system can. */
    'library.reveal': {
      request: recordingRequestSchema,
      response: z.void(),
    },
    /**
     * Moves the files of a recording (the video, the thumbnail and transcript.json) to the OS trash,
     * where the person can put them back, and takes the recording out of the library: a `library.get`
     * after it answers `null`. A file that is already gone is not an error, so that a second try after
     * a failure picks up where the first stopped. Nothing is deleted for good.
     */
    'library.trash': {
      request: recordingRequestSchema,
      response: z.void(),
    },
    /**
     * The recovered recordings that no page has been told about yet, and forgets them: a pop-up that
     * loads after the recovery finished asks once, and the notice is shown once. Empty most of the time.
     */
    'library.takeRecovered': { request: z.void(), response: recoveredSchema },
    /**
     * Declines a recovery (FR-06, the Discard of the recovery notice, Jornada 06): moves to the OS trash
     * what the crash left and what the recovery made of it (the `.part` files, the manifest, the
     * recovered video, the 16 kHz audio, and the thumbnail and transcript.json if any) and takes the
     * recording out of the library. Only for a recording that the recovery of this run brought back:
     * any other answers `STO_E_FILE_MISSING`, so that this is never a second way to delete a recording.
     * Nothing is deleted for good.
     */
    'library.discardRecovered': {
      request: recordingRequestSchema,
      response: z.void(),
    },
  },
  events: {
    /** The startup recovery brought recordings back. A page shows the notice from `takeRecovered`. */
    'library.recovered': { payload: recoveredSchema },
  },
})

// The requests that no action on a recording accepts: no id, an id that is not one, and a path, which a
// page never sends (the id is the only way to name a file).
const NOT_A_RECORDING_REQUEST: readonly [unknown, ...unknown[]] = [
  undefined,
  null,
  {},
  { id: '' },
  { id: 7 },
  { id: '../secrets' },
  { id: 'C:\\Windows\\notepad.exe' },
  { id: 'a/b' },
  { id: '-leading-dash' },
  { id: 'x'.repeat(LIBRARY_LIMITS.idLength + 1) },
  { id: 'ok', path: 'C:\\Windows\\notepad.exe' },
  { id: 'ok', filePath: '/etc/passwd' },
  { path: '/etc/passwd' },
  { filePath: '/etc/passwd' },
  'ok',
]

// Contract-suite hooks (docs/plan/05 section 6).
export const samples = defineSamples(contract, {
  'library.list': {
    valid: [
      undefined,
      {},
      { limit: 5 },
      {
        status: ['finalized', 'missing'],
        createdFrom: 0,
        createdBefore: 1_764_331_200_000,
        order: 'oldest',
        limit: 200,
        offset: 10,
      },
    ],
    invalid: [
      null,
      'finalized',
      [],
      { limit: 0 },
      { limit: 201 },
      { limit: 1.5 },
      { limit: '10' },
      { offset: -1 },
      { status: [] },
      { status: ['gone'] },
      { status: ['deleted'] },
      { status: ['finalized', 'finalized', 'missing', 'recording'] },
      { status: 'finalized' },
      { order: 'random' },
      { createdFrom: -1 },
      { createdBefore: 1.5 },
      { unknown: true },
    ],
  },
  'library.get': {
    valid: [{ id: '6f1b2c8e-3d4a-4c5b-9e7f-0a1b2c3d4e5f' }, { id: 'session_2026-11-28' }],
    invalid: [
      undefined,
      null,
      {},
      { id: '' },
      { id: 7 },
      { id: '../secrets' },
      { id: 'C:\\Windows' },
      { id: 'a/b' },
      { id: '-leading-dash' },
      { id: 'x'.repeat(LIBRARY_LIMITS.idLength + 1) },
      { id: 'ok', extra: 1 },
      'ok',
    ],
  },
  'library.search': {
    valid: [
      { query: 'lançamento' },
      { query: '' },
      { query: 'budget "Q4" AND', limit: 100, offset: 100 },
    ],
    invalid: [
      undefined,
      null,
      {},
      'budget',
      { query: 7 },
      { query: 'x'.repeat(LIBRARY_LIMITS.queryLength + 1) },
      { query: 'x', limit: 0 },
      { query: 'x', limit: 101 },
      { query: 'x', offset: -1 },
      { query: 'x', extra: true },
    ],
  },
  'library.open': {
    valid: [{ id: '6f1b2c8e-3d4a-4c5b-9e7f-0a1b2c3d4e5f' }, { id: 'session_2026-11-28' }],
    invalid: NOT_A_RECORDING_REQUEST,
  },
  'library.reveal': {
    valid: [{ id: '6f1b2c8e-3d4a-4c5b-9e7f-0a1b2c3d4e5f' }, { id: 'rec-001' }],
    invalid: NOT_A_RECORDING_REQUEST,
  },
  'library.trash': {
    valid: [{ id: '6f1b2c8e-3d4a-4c5b-9e7f-0a1b2c3d4e5f' }, { id: 'rec-001' }],
    invalid: NOT_A_RECORDING_REQUEST,
  },
  'library.takeRecovered': { valid: [undefined], invalid: [null, {}, 'all'] },
  'library.discardRecovered': {
    valid: [{ id: '6f1b2c8e-3d4a-4c5b-9e7f-0a1b2c3d4e5f' }, { id: 'rec-001' }],
    invalid: NOT_A_RECORDING_REQUEST,
  },
  'library.recovered': {
    valid: [
      { recordings: [] },
      { recordings: [{ id: 'rec-001', durationMs: 511_000, truncated: false }] },
    ],
    invalid: [
      null,
      {},
      { recordings: [{ id: '../x', durationMs: 1, truncated: false }] },
      { recordings: [{ id: 'rec-001', durationMs: -1, truncated: false }] },
      { recordings: [{ id: 'rec-001', durationMs: 1, truncated: false, path: '/x.webm' }] },
    ],
  },
})

// Types for the whole app (`KeyrecApi`, the typed `emit`).
declare module './core' {
  interface IpcContracts {
    library: typeof contract
  }
}
