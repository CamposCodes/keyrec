import { isAbsolute } from 'node:path'
import { z } from 'zod'
import {
  AUDIO_TRACKS,
  LIBRARY_LIMITS,
  LIST_ORDERS,
  audioTrackSchema,
  countSchema,
  recordingIdSchema,
  recordingStatusSchema,
  sourceKindSchema,
  timestampSchema,
  transcriptStatusSchema,
  type AudioTrack,
  type ListOrder,
  type RecordingStatus,
  type SourceKind,
  type TranscriptStatus,
} from '../../../shared/ipc/library'

// The types of LibraryService (STO-02), and the schemas that check what a caller hands it. The
// words (statuses, tracks, limits) are the ones of src/shared/ipc/library.ts, so the database, the
// service and the IPC answers agree.
//
// What goes in is checked with zod and what comes out is a plain, readonly object with camelCase
// names. Inputs are not strict: an object with more keys than the schema knows (a `Transcript` of
// src/shared/transcription/types.ts, whose segments carry `id` and `words`) is accepted, and the
// extra keys are dropped. A value that fails the schema is a bug in the caller, and the service
// throws a `ZodError` for it.

export type { AudioTrack, ListOrder, RecordingStatus, SourceKind, TranscriptStatus }

// ---------------------------------------------------------------------------------------------
// What comes out
// ---------------------------------------------------------------------------------------------

/**
 * What the library says about the transcript of a recording: the facts about it, not its text (the
 * text is in the database for search and in transcript.json for everything else).
 */
export interface TranscriptInfo {
  readonly recordingId: string
  readonly status: TranscriptStatus
  readonly model: string
  /** The language whisper used or detected, `null` when it did not say. */
  readonly language: string | null
  readonly durationMs: number
  /** Counted by the service from the segments, never given by a caller. */
  readonly wordCount: number
  readonly createdAt: number
  /** The `transcript.json` written next to the recording, `null` when none was registered. It is the portable copy, with the words and the timestamps. */
  readonly jsonPath: string | null
  /** The error code of a failed run, `null` for `done`. */
  readonly error: string | null
}

export interface Recording {
  readonly id: string
  readonly title: string
  /** When the recording started, in milliseconds since the Unix epoch. */
  readonly createdAt: number
  readonly updatedAt: number
  readonly durationMs: number
  /** Absolute path of the video, or of the audio for an audio-only recording. Never sent to a renderer. */
  readonly filePath: string
  readonly fileSize: number
  readonly container: string | null
  readonly videoCodec: string | null
  readonly audioTracks: readonly AudioTrack[]
  readonly sourceKind: SourceKind | null
  /** The name of the display or window that was recorded. Content: shown, never logged. */
  readonly sourceLabel: string | null
  /** Absolute path of the thumbnail. Never sent to a renderer. */
  readonly thumbPath: string | null
  /** Absolute path of the compact WebM copy of an imported video, when one was made. Never sent to a renderer. */
  readonly compactPath: string | null
  /** Bytes of the compact copy, counted with the recording's. */
  readonly compactSize: number | null
  /** Absolute path of the 16 kHz WAV of the transcription, when one is registered. Never sent to a renderer. */
  readonly audioPath: string | null
  readonly status: RecordingStatus
  readonly transcript: TranscriptInfo | null
}

export interface RecordingPage {
  readonly items: readonly Recording[]
  /** Recordings that match the query, over all pages. */
  readonly total: number
  /** Bytes of the files of the recordings that match the query, over all pages (compact copies included). */
  readonly totalBytes: number
}

/** A piece of a search result's snippet: the pieces joined are the quotation, the matches are marked. */
export interface SnippetPart {
  readonly text: string
  readonly match: boolean
}

export interface SearchHit {
  readonly recording: Recording
  /** The passage of the transcript that matches best, cut into pieces so that the matches can be marked. */
  readonly snippet: readonly SnippetPart[]
}

export interface SearchPage {
  readonly hits: readonly SearchHit[]
  /** There is another page after this one. */
  readonly hasMore: boolean
}

export interface HistoryEntry {
  readonly id: number
  readonly ts: number
  /** `recording.created`, `transcript.saved`, ... */
  readonly event: string
  /** `null` for an event that is not about one recording, or whose recording was purged. */
  readonly recordingId: string | null
  readonly meta: Readonly<Record<string, unknown>> | null
}

export interface LibraryInfo {
  /** Where the database is: a file path, `:memory:` or an empty string (a temporary database). */
  readonly path: string
  readonly sqliteVersion: string
  /** The highest migration that is applied. */
  readonly schemaVersion: number
  /** `wal` when write-ahead logging is on, which it is for a file on a local disk. */
  readonly journalMode: string
  readonly foreignKeys: boolean
  /** Recordings that are not deleted. */
  readonly recordings: number
  readonly transcripts: number
  /** Bytes of the files of the recordings that are not deleted (compact copies included). */
  readonly totalFileBytes: number
}

// ---------------------------------------------------------------------------------------------
// What goes in
// ---------------------------------------------------------------------------------------------

/** Rows of a list, at most, in one call of the service. Larger libraries page with `createdBefore`. */
export const SERVICE_LIST_MAX = 10_000

const absolutePath = z
  .string()
  .min(1)
  .max(LIBRARY_LIMITS.pathLength)
  .refine((path) => isAbsolute(path), { error: 'must be an absolute path' })

/** `webm`, `h264`: a short name for a fact about a file. */
const shortName = (max: number): z.ZodString => z.string().min(1).max(max)

/** The states a recording can be given. `deleted` is set by `deleteRecording` and by nothing else. */
const liveStatusSchema = z.enum(['recording', 'finalized', 'missing'])

const optionalLabel = z.string().max(LIBRARY_LIMITS.labelLength).nullable().optional()

/** The tracks of a recording. A track that is listed twice counts once: the service drops the repeat. */
const tracksSchema = z.array(audioTrackSchema).max(AUDIO_TRACKS.length * 4)

export const newRecordingSchema = z.object({
  /** Default: a new UUID. A caller that already has an id (the session of the capture) passes it. */
  id: recordingIdSchema.optional(),
  /** Default: the name of the file without its extension. */
  title: z.string().max(LIBRARY_LIMITS.titleLength).optional(),
  /** Default: now. */
  createdAt: timestampSchema.optional(),
  durationMs: countSchema.optional(),
  filePath: absolutePath,
  fileSize: countSchema.optional(),
  container: shortName(32).nullable().optional(),
  videoCodec: shortName(64).nullable().optional(),
  audioTracks: tracksSchema.optional(),
  sourceKind: sourceKindSchema.nullable().optional(),
  sourceLabel: optionalLabel,
  thumbPath: absolutePath.nullable().optional(),
  compactPath: absolutePath.nullable().optional(),
  compactSize: countSchema.nullable().optional(),
  audioPath: absolutePath.nullable().optional(),
  /** Default: `finalized`. */
  status: liveStatusSchema.optional(),
})

export type NewRecording = z.input<typeof newRecordingSchema>

/** What `updateRecording` may change. A key that is left out stays as it is, `null` clears one. */
export const recordingPatchSchema = z.object({
  title: z.string().trim().min(1).max(LIBRARY_LIMITS.titleLength).optional(),
  durationMs: countSchema.optional(),
  filePath: absolutePath.optional(),
  fileSize: countSchema.optional(),
  container: shortName(32).nullable().optional(),
  videoCodec: shortName(64).nullable().optional(),
  audioTracks: tracksSchema.optional(),
  sourceKind: sourceKindSchema.nullable().optional(),
  sourceLabel: optionalLabel,
  thumbPath: absolutePath.nullable().optional(),
  compactPath: absolutePath.nullable().optional(),
  compactSize: countSchema.nullable().optional(),
  audioPath: absolutePath.nullable().optional(),
  status: liveStatusSchema.optional(),
})

export type RecordingPatch = z.input<typeof recordingPatchSchema>

export const recordingQuerySchema = z.object({
  /** Default: every status but `deleted`. */
  status: z.array(recordingStatusSchema).min(1).max(4).optional(),
  /** Started at or after this time. */
  createdFrom: timestampSchema.optional(),
  /** Started before this time. */
  createdBefore: timestampSchema.optional(),
  /** Default: `newest`. */
  order: z.enum(LIST_ORDERS).optional(),
  /** Default: 50. */
  limit: z.int().min(1).max(SERVICE_LIST_MAX).optional(),
  offset: z.int().min(0).optional(),
})

export type RecordingQuery = z.input<typeof recordingQuerySchema>

/**
 * A time or a length in milliseconds that is not yet a whole number: the service rounds it. (zod 4
 * refuses `NaN` and the infinities on its own.)
 */
const milliseconds = z.number().min(0).max(Number.MAX_SAFE_INTEGER)

/** One stretch of speech. Times are rounded to whole milliseconds, and an end before the start is raised to it. */
export const newSegmentSchema = z.object({
  startMs: milliseconds,
  endMs: milliseconds,
  text: z.string(),
  speaker: z.string().max(LIBRARY_LIMITS.speakerLength).nullable().optional(),
})

export type NewSegment = z.input<typeof newSegmentSchema>

export const newTranscriptSchema = z
  .object({
    model: z.string().min(1).max(LIBRARY_LIMITS.modelLength),
    language: z.string().min(1).max(LIBRARY_LIMITS.languageLength).nullable().optional(),
    /** Default: `done`. */
    status: transcriptStatusSchema.optional(),
    /** The error code of a failed run. Only with status `error`. */
    error: z.string().min(1).max(LIBRARY_LIMITS.errorLength).nullable().optional(),
    /** Default: the end of the last segment. */
    durationMs: milliseconds.optional(),
    /** Default: now. */
    createdAt: timestampSchema.optional(),
    /** The `transcript.json` next to the recording, the portable copy of what is stored here. */
    jsonPath: absolutePath.nullable().optional(),
    /** In time order. Empty for a silent recording and for status `error`. */
    segments: z.array(newSegmentSchema).max(LIBRARY_LIMITS.segments),
  })
  .superRefine((transcript, context) => {
    const failed = (transcript.status ?? 'done') === 'error'
    const hasError = transcript.error !== undefined && transcript.error !== null
    if (hasError && !failed) {
      context.addIssue({
        code: 'custom',
        path: ['error'],
        message: 'only a failed run has an error',
      })
    }
    if (failed && transcript.segments.length > 0) {
      context.addIssue({
        code: 'custom',
        path: ['segments'],
        message: 'a failed run has no segments',
      })
    }
  })

export type NewTranscript = z.input<typeof newTranscriptSchema>

export const searchOptionsSchema = z.object({
  /** Default: 20. */
  limit: z.int().min(1).max(LIBRARY_LIMITS.searchLimit).optional(),
  offset: z.int().min(0).optional(),
})

export type SearchOptions = z.input<typeof searchOptionsSchema>

const EVENT_NAME = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/

/** The most a history entry's `meta` may take once it is written as JSON. */
export const HISTORY_META_MAX_BYTES = 4_096

export const historyEventSchema = z.string().max(64).regex(EVENT_NAME, {
  error: 'must be dotted lower case words, like "recording.created"',
})

export const historyQuerySchema = z.object({
  /** Only the events of this recording. */
  recordingId: recordingIdSchema.optional(),
  /** Default: 100. */
  limit: z.int().min(1).max(1_000).optional(),
})

export type HistoryQuery = z.input<typeof historyQuerySchema>
