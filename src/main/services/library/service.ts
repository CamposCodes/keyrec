import type Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { basename, dirname, extname } from 'node:path'
import {
  AUDIO_TRACKS,
  LIBRARY_LIMITS,
  RECORDING_STATUSES,
  SOURCE_KINDS,
  TRANSCRIPT_STATUSES,
  type AudioTrack,
  type RecordingStatus,
  type SourceKind,
} from '../../../shared/ipc/library'
import { createLogger, type Logger } from '../../log'
import { currentSchemaVersion } from './migrations'
import { SNIPPETS_SQL, splitHighlighted, toMatchExpression, WINNERS_SQL } from './search'
import { cleanLine, countWords, truncate } from './text'
import {
  HISTORY_META_MAX_BYTES,
  historyEventSchema,
  historyQuerySchema,
  newRecordingSchema,
  newTranscriptSchema,
  recordingPatchSchema,
  recordingQuerySchema,
  searchOptionsSchema,
  type HistoryEntry,
  type HistoryQuery,
  type LibraryInfo,
  type NewRecording,
  type NewTranscript,
  type Recording,
  type RecordingPage,
  type RecordingPatch,
  type RecordingQuery,
  type SearchHit,
  type SearchOptions,
  type SearchPage,
  type TranscriptInfo,
} from './types'

// LibraryService (STO-02): the recordings library, a SQLite database in the user data folder
// (docs/plan/04 section 4.2). It stores one row per recording, the facts and the text of the
// transcript of a recording, a full-text index over that text (FTS5), and a history of what
// happened. The schema is migrations/0001_init.sql, and ./database.ts opens and migrates the file.
//
// How the rest of main uses it:
//   - CAP-09 registers a recording with `createRecording` and finishes it with `updateRecording`
//     (the final path, size, duration and `status: 'finalized'`).
//   - TRX-10 stores a transcript with `saveTranscript(recordingId, transcript)`. The `Transcript` of
//     src/shared/transcription/types.ts fits: its segments carry extra keys, which are dropped. Only
//     the text is kept here (joined, for search); the words and the timestamps stay in the
//     transcript.json, whose path is stored, and `trx.get` reads that.
//   - UI-08 (the tray) lists the last recordings with `listRecordings({ limit: 5 })`.
//   - STO-04 finds the recordings to reconcile or retire with `listRecordings` (`status`,
//     `createdBefore`, `order`), marks one `missing` with `updateRecording`, gets the files that
//     belong to one with `listRecordingFiles` and removes it with `deleteRecording`.
//   - The renderer reads through the `library` IPC domain (src/shared/ipc/library.ts), which sends
//     no file paths.
//
// The service is synchronous, like better-sqlite3: a call is a few milliseconds even for a long
// transcript, and every call that writes is one transaction, so a failure leaves nothing half done.
//
// Conventions.
//   - "Not there" is `undefined` (or `false` for a delete), not an error. A recording that is
//     `deleted` is not there, unless the call says `includeDeleted` or the filter asks for it.
//   - Input is validated with zod (./types.ts). A value that fails is a bug in the caller and throws
//     a `ZodError`. A constraint of the database (a file that is already in the library) throws the
//     `SqliteError` of better-sqlite3, with its `code`.
//   - Titles, labels and segment text are cleaned on the way in (./text.ts): one line, no control
//     characters. They are content, so none of it is ever written to the log, and neither is a path.
//   - Every change writes a row to `history`, with a small `meta` that holds no title, path or text.
//
// What `deleteRecording` does is only the library's half of a deletion. The files are the caller's:
// STO-04 and the delete action of the UI move them to the trash first (`listRecordingFiles` says
// which) and then call it. It never touches the disk.

const DEFAULT_LIST_STATUSES: readonly RecordingStatus[] = ['recording', 'finalized', 'missing']
const DEFAULT_LIST_LIMIT = 50
const DEFAULT_SEARCH_LIMIT = 20
const DEFAULT_HISTORY_LIMIT = 100
const DEFAULT_TITLE = 'Recording'

export interface LibraryServiceOptions {
  /** Milliseconds since the epoch. Default: the clock. */
  readonly now?: () => number
  /** The id of a recording that does not bring its own. Default: a random UUID. */
  readonly newId?: () => string
  /** Default: the `library` logger. */
  readonly logger?: Logger
}

// ---------------------------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------------------------

interface RecordingRow {
  readonly id: string
  readonly title: string
  readonly created_at: number
  readonly updated_at: number
  readonly duration_ms: number
  readonly file_path: string
  readonly file_size: number
  readonly container: string | null
  readonly video_codec: string | null
  readonly audio_tracks: string
  readonly source_kind: string | null
  readonly source_label: string | null
  readonly thumb_path: string | null
  readonly compact_path: string | null
  readonly compact_size: number | null
  readonly audio_path: string | null
  readonly status: string
  readonly t_status: string | null
  readonly t_model: string | null
  readonly t_language: string | null
  readonly t_duration_ms: number | null
  readonly t_word_count: number | null
  readonly t_created_at: number | null
  readonly t_json_path: string | null
  readonly t_error: string | null
}

interface TranscriptRow {
  readonly recording_id: string
  readonly status: string
  readonly model: string
  readonly language: string | null
  readonly duration_ms: number
  readonly word_count: number
  readonly created_at: number
  readonly json_path: string | null
  readonly error: string | null
}

interface EventRow {
  readonly id: number
  readonly ts: number
  readonly event: string
  readonly recording_id: string | null
  readonly meta_json: string | null
}

function isMember<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value)
}

/** A value the database cannot hold unless something outside the service wrote it: report it. */
function unexpected(what: string, value: unknown): Error {
  return new Error(`the library database holds an unexpected ${what}: ${String(value)}`)
}

function parseTracks(json: string): AudioTrack[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return []
  }
  const list: unknown[] = Array.isArray(parsed) ? (parsed as unknown[]) : []
  return list.filter((track): track is AudioTrack => isMember(AUDIO_TRACKS, track))
}

function parseMeta(json: string | null): Record<string, unknown> | null {
  if (json === null) return null
  try {
    const parsed: unknown = JSON.parse(json)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function toTranscriptInfo(row: TranscriptRow): TranscriptInfo {
  if (!isMember(TRANSCRIPT_STATUSES, row.status)) throw unexpected('transcript status', row.status)
  return {
    recordingId: row.recording_id,
    status: row.status,
    model: row.model,
    language: row.language,
    durationMs: row.duration_ms,
    wordCount: row.word_count,
    createdAt: row.created_at,
    jsonPath: row.json_path,
    error: row.error,
  }
}

function toRecording(row: RecordingRow): Recording {
  if (!isMember(RECORDING_STATUSES, row.status)) throw unexpected('recording status', row.status)
  // A kind this version does not know (written by a newer one) is shown as none, not as an error.
  const sourceKind: SourceKind | null = isMember(SOURCE_KINDS, row.source_kind)
    ? row.source_kind
    : null
  const transcript =
    row.t_model === null
      ? null
      : toTranscriptInfo({
          recording_id: row.id,
          status: row.t_status ?? 'done',
          model: row.t_model,
          language: row.t_language,
          duration_ms: row.t_duration_ms ?? 0,
          word_count: row.t_word_count ?? 0,
          created_at: row.t_created_at ?? 0,
          json_path: row.t_json_path,
          error: row.t_error,
        })
  return {
    id: row.id,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    durationMs: row.duration_ms,
    filePath: row.file_path,
    fileSize: row.file_size,
    container: row.container,
    videoCodec: row.video_codec,
    audioTracks: parseTracks(row.audio_tracks),
    sourceKind,
    sourceLabel: row.source_label,
    thumbPath: row.thumb_path,
    compactPath: row.compact_path,
    compactSize: row.compact_size,
    audioPath: row.audio_path,
    status: row.status,
    transcript,
  }
}

/** File names that say what the file is and not which recording: the folder says that. */
const GENERIC_FILE_NAMES: ReadonlySet<string> = new Set(['video', 'audio', 'recording'])

/**
 * The title of a recording that was not given one: its file name without the extension, or the name
 * of its folder when the file is called `video.webm` or the like, which is how a recording is laid
 * out on disk (docs/plan/04 section 4.3: one folder per recording).
 */
function defaultTitle(filePath: string): string {
  const file = cleanLine(basename(filePath, extname(filePath)))
  const name = GENERIC_FILE_NAMES.has(file.toLowerCase())
    ? cleanLine(basename(dirname(filePath)))
    : file
  return truncate(name === '' ? DEFAULT_TITLE : name, LIBRARY_LIMITS.titleLength)
}

/** A label or speaker name as stored: one clean line, or `null` when nothing is left of it. */
function cleanOptional(text: string | null | undefined): string | null {
  if (text === undefined || text === null) return null
  const line = cleanLine(text)
  return line === '' ? null : line
}

interface TranscriptText {
  /** Everything that was said, the segments joined by single spaces. */
  readonly text: string
  readonly wordCount: number
  /** The end of the last segment. */
  readonly endMs: number
}

/**
 * The text of a transcript from its segments: each one cleaned to a line and cut at its limit, the
 * empty ones dropped, the rest joined by a space. The words are counted on the way.
 */
function joinSegments(segments: readonly { endMs: number; text: string }[]): TranscriptText {
  const lines: string[] = []
  let wordCount = 0
  let endMs = 0
  for (const segment of segments) {
    const line = cleanLine(truncate(cleanLine(segment.text), LIBRARY_LIMITS.segmentTextLength))
    if (line === '') continue
    lines.push(line)
    wordCount += countWords(line)
    endMs = Math.max(endMs, segment.endMs)
  }
  return { text: lines.join(' '), wordCount, endMs }
}

// ---------------------------------------------------------------------------------------------
// SQL
// ---------------------------------------------------------------------------------------------

// Every statement uses named parameters: better-sqlite3 13 does not take numbered ones (`?1`).

const RECORDING_SELECT = `
SELECT r.id, r.title, r.created_at, r.updated_at, r.duration_ms, r.file_path, r.file_size,
       r.container, r.video_codec, r.audio_tracks, r.source_kind, r.source_label, r.thumb_path,
       r.compact_path, r.compact_size, r.audio_path, r.status,
       t.status AS t_status, t.model AS t_model, t.language AS t_language,
       t.duration_ms AS t_duration_ms, t.word_count AS t_word_count, t.created_at AS t_created_at,
       t.json_path AS t_json_path, t.error AS t_error
FROM recordings AS r
LEFT JOIN transcripts AS t ON t.recording_id = r.id`

const LIST_FILTER = `
WHERE r.status IN (SELECT value FROM json_each(@statuses))
  AND (@createdFrom IS NULL OR r.created_at >= @createdFrom)
  AND (@createdBefore IS NULL OR r.created_at < @createdBefore)`

interface ListFilter {
  statuses: string
  createdFrom: number | null
  createdBefore: number | null
}

interface ListParameters extends ListFilter {
  limit: number
  offset: number
}

interface NewRecordingRow {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  durationMs: number
  filePath: string
  fileSize: number
  container: string | null
  videoCodec: string | null
  audioTracks: string
  sourceKind: string | null
  sourceLabel: string | null
  thumbPath: string | null
  compactPath: string | null
  compactSize: number | null
  audioPath: string | null
  status: string
}

interface NewTranscriptRow {
  recordingId: string
  status: string
  model: string
  language: string | null
  durationMs: number
  wordCount: number
  createdAt: number
  jsonPath: string | null
  error: string | null
  text: string
}

function prepareStatements(db: Database.Database) {
  return {
    insertRecording: db.prepare<NewRecordingRow>(`
      INSERT INTO recordings (id, title, created_at, updated_at, duration_ms, file_path, file_size,
                              container, video_codec, audio_tracks, source_kind, source_label,
                              thumb_path, compact_path, compact_size, audio_path, status)
      VALUES (@id, @title, @createdAt, @updatedAt, @durationMs, @filePath, @fileSize,
              @container, @videoCodec, @audioTracks, @sourceKind, @sourceLabel,
              @thumbPath, @compactPath, @compactSize, @audioPath, @status)`),
    recordingById: db.prepare<{ id: string }, RecordingRow>(`${RECORDING_SELECT}
      WHERE r.id = @id`),
    recordingByPath: db.prepare<{ filePath: string }, RecordingRow>(`${RECORDING_SELECT}
      WHERE r.file_path = @filePath AND r.status <> 'deleted'`),
    recordingsByIds: db.prepare<{ ids: string }, RecordingRow>(`${RECORDING_SELECT}
      WHERE r.id IN (SELECT value FROM json_each(@ids))`),
    listNewest: db.prepare<ListParameters, RecordingRow>(`${RECORDING_SELECT}${LIST_FILTER}
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT @limit OFFSET @offset`),
    listOldest: db.prepare<ListParameters, RecordingRow>(`${RECORDING_SELECT}${LIST_FILTER}
      ORDER BY r.created_at ASC, r.id ASC
      LIMIT @limit OFFSET @offset`),
    countRecordings: db.prepare<ListFilter, { total: number; bytes: number }>(`
      SELECT count(*) AS total, coalesce(sum(r.file_size + ifnull(r.compact_size, 0)), 0) AS bytes
      FROM recordings AS r${LIST_FILTER}`),
    recordingStatus: db.prepare<{ id: string }, { status: string }>(
      'SELECT status FROM recordings WHERE id = @id',
    ),
    softDelete: db.prepare<{ id: string; updatedAt: number }>(
      "UPDATE recordings SET status = 'deleted', updated_at = @updatedAt WHERE id = @id AND status <> 'deleted'",
    ),
    purge: db.prepare<{ id: string }>('DELETE FROM recordings WHERE id = @id'),

    deleteTranscript: db.prepare<{ recordingId: string }>(
      'DELETE FROM transcripts WHERE recording_id = @recordingId',
    ),
    insertTranscript: db.prepare<NewTranscriptRow>(`
      INSERT INTO transcripts (recording_id, status, model, language, duration_ms, word_count,
                               created_at, json_path, error, text)
      VALUES (@recordingId, @status, @model, @language, @durationMs, @wordCount,
              @createdAt, @jsonPath, @error, @text)`),
    transcriptByRecording: db.prepare<{ recordingId: string }, TranscriptRow>(`
      SELECT t.recording_id AS recording_id, t.status AS status, t.model AS model,
             t.language AS language, t.duration_ms AS duration_ms, t.word_count AS word_count,
             t.created_at AS created_at, t.json_path AS json_path, t.error AS error
      FROM transcripts AS t
      JOIN recordings AS r ON r.id = t.recording_id AND r.status <> 'deleted'
      WHERE t.recording_id = @recordingId`),

    winners: db.prepare<
      { match: string; limit: number; offset: number },
      { transcript_id: number; recording_id: string }
    >(WINNERS_SQL),
    snippets: db.prepare<{ match: string; ids: string }, { transcript_id: number; marked: string }>(
      SNIPPETS_SQL,
    ),

    insertEvent: db.prepare<{
      ts: number
      event: string
      recordingId: string | null
      metaJson: string | null
    }>(`
      INSERT INTO history (ts, event, recording_id, meta_json)
      VALUES (@ts, @event, @recordingId, @metaJson)`),
    listEvents: db.prepare<{ recordingId: string | null; limit: number }, EventRow>(`
      SELECT id, ts, event, recording_id, meta_json
      FROM history
      WHERE (@recordingId IS NULL OR recording_id = @recordingId)
      ORDER BY id DESC
      LIMIT @limit`),

    counts: db.prepare<[], { recordings: number; transcripts: number; bytes: number }>(`
      SELECT (SELECT count(*) FROM recordings WHERE status <> 'deleted') AS recordings,
             (SELECT count(*) FROM transcripts) AS transcripts,
             (SELECT coalesce(sum(file_size + ifnull(compact_size, 0)), 0) FROM recordings
               WHERE status <> 'deleted') AS bytes`),
    sqliteVersion: db.prepare<[], { version: string }>('SELECT sqlite_version() AS version'),
  }
}

// ---------------------------------------------------------------------------------------------
// The service
// ---------------------------------------------------------------------------------------------

export class LibraryService {
  private readonly db: Database.Database
  private readonly sql: ReturnType<typeof prepareStatements>
  private readonly updates = new Map<string, Database.Statement<[Record<string, unknown>]>>()
  private readonly now: () => number
  private readonly newId: () => string
  private readonly log: Logger

  /**
   * Works on a database that `openLibraryDatabase` (./database.ts) opened and migrated. Throws if
   * the tables are not there. `close()` closes it.
   */
  constructor(db: Database.Database, options: LibraryServiceOptions = {}) {
    this.db = db
    this.now = options.now ?? Date.now
    this.newId = options.newId ?? randomUUID
    this.log = options.logger ?? createLogger('library')
    this.sql = prepareStatements(db)
  }

  // ---- Recordings --------------------------------------------------------------------------

  /**
   * Adds a recording. `filePath` is the only required value; a new UUID, the clock and the file's
   * name are the defaults of `id`, `createdAt` and `title`, and the status is `finalized`. Throws
   * when the id or the file is already in the library (a `SqliteError`): `findRecordingByPath` says
   * whether a file is.
   */
  createRecording(input: NewRecording): Recording {
    const data = newRecordingSchema.parse(input)
    const now = this.now()
    const id = data.id ?? this.newId()
    const status = data.status ?? 'finalized'
    this.transact(() => {
      this.sql.insertRecording.run({
        id,
        title: cleanLine(data.title ?? '') || defaultTitle(data.filePath),
        createdAt: data.createdAt ?? now,
        updatedAt: now,
        durationMs: data.durationMs ?? 0,
        filePath: data.filePath,
        fileSize: data.fileSize ?? 0,
        container: data.container ?? null,
        videoCodec: data.videoCodec ?? null,
        audioTracks: JSON.stringify([...new Set(data.audioTracks ?? [])]),
        sourceKind: data.sourceKind ?? null,
        sourceLabel: cleanOptional(data.sourceLabel),
        thumbPath: data.thumbPath ?? null,
        compactPath: data.compactPath ?? null,
        compactSize: data.compactSize ?? null,
        audioPath: data.audioPath ?? null,
        status,
      })
      this.addEvent('recording.created', id, { status })
    })
    return this.mustGetRecording(id)
  }

  /** The recording, or `undefined` when there is none, or when it was deleted and `includeDeleted` is not set. */
  getRecording(
    id: string,
    options: { readonly includeDeleted?: boolean } = {},
  ): Recording | undefined {
    const row = this.sql.recordingById.get({ id })
    if (row === undefined) return undefined
    const recording = toRecording(row)
    return recording.status === 'deleted' && options.includeDeleted !== true ? undefined : recording
  }

  /** The recording that has this file (an absolute path, as it was registered), or `undefined`. */
  findRecordingByPath(filePath: string): Recording | undefined {
    const row = this.sql.recordingByPath.get({ filePath })
    return row === undefined ? undefined : toRecording(row)
  }

  /**
   * A page of recordings, newest first by default, without the deleted ones unless `status` asks
   * for them. `total` counts every recording that matches, over all pages.
   */
  listRecordings(query: RecordingQuery = {}): RecordingPage {
    const q = recordingQuerySchema.parse(query)
    const filter: ListFilter = {
      statuses: JSON.stringify(q.status ?? DEFAULT_LIST_STATUSES),
      createdFrom: q.createdFrom ?? null,
      createdBefore: q.createdBefore ?? null,
    }
    const list = (q.order ?? 'newest') === 'newest' ? this.sql.listNewest : this.sql.listOldest
    const rows = list.all({
      ...filter,
      limit: q.limit ?? DEFAULT_LIST_LIMIT,
      offset: q.offset ?? 0,
    })
    const counts = this.sql.countRecordings.get(filter)
    return {
      items: rows.map(toRecording),
      total: counts?.total ?? 0,
      totalBytes: counts?.bytes ?? 0,
    }
  }

  /**
   * Changes the fields in `patch` and leaves the others. Returns the recording as it is now, or
   * `undefined` when there is none (a deleted one cannot be changed). A change of status is written
   * to the history.
   */
  updateRecording(id: string, patch: RecordingPatch): Recording | undefined {
    const data = recordingPatchSchema.parse(patch)
    const assignments: string[] = []
    const parameters: Record<string, unknown> = { id, updated_at: this.now() }
    const set = (column: string, value: string | number | null): void => {
      assignments.push(`${column} = @${column}`)
      parameters[column] = value
    }
    if (data.title !== undefined) set('title', cleanLine(data.title))
    if (data.durationMs !== undefined) set('duration_ms', data.durationMs)
    if (data.filePath !== undefined) set('file_path', data.filePath)
    if (data.fileSize !== undefined) set('file_size', data.fileSize)
    if (data.container !== undefined) set('container', data.container)
    if (data.videoCodec !== undefined) set('video_codec', data.videoCodec)
    if (data.audioTracks !== undefined)
      set('audio_tracks', JSON.stringify([...new Set(data.audioTracks)]))
    if (data.sourceKind !== undefined) set('source_kind', data.sourceKind)
    if (data.sourceLabel !== undefined) set('source_label', cleanOptional(data.sourceLabel))
    if (data.thumbPath !== undefined) set('thumb_path', data.thumbPath)
    if (data.compactPath !== undefined) set('compact_path', data.compactPath)
    if (data.compactSize !== undefined) set('compact_size', data.compactSize)
    if (data.audioPath !== undefined) set('audio_path', data.audioPath)
    if (data.status !== undefined) set('status', data.status)
    if (assignments.length === 0) return this.getRecording(id)

    const update = this.prepareUpdate(
      `UPDATE recordings SET ${assignments.join(', ')}, updated_at = @updated_at WHERE id = @id AND status <> 'deleted'`,
    )
    const changed = this.transact(() => {
      const before = this.sql.recordingStatus.get({ id })
      if (before === undefined || before.status === 'deleted') return false
      update.run(parameters)
      if (data.status !== undefined && data.status !== before.status) {
        this.addEvent('recording.status', id, { from: before.status, to: data.status })
      }
      return true
    })
    return changed ? this.getRecording(id) : undefined
  }

  /**
   * Takes a recording out of the library: its row stays as a `deleted` tombstone that no list or
   * search shows, and its transcript and search entries go. Returns `false` when there
   * was no recording to delete. With `purge` the row goes too (the history keeps its entries, with
   * no recording). The files are not touched: see the notes at the top.
   */
  deleteRecording(id: string, options: { readonly purge?: boolean } = {}): boolean {
    const updatedAt = this.now()
    return this.transact(() => {
      const row = this.sql.recordingStatus.get({ id })
      if (row === undefined) return false
      if (options.purge === true) {
        this.sql.purge.run({ id })
        this.addEvent('recording.purged', null, { recordingId: id })
        return true
      }
      if (row.status === 'deleted') return false
      const hadTranscript = this.sql.deleteTranscript.run({ recordingId: id }).changes > 0
      this.sql.softDelete.run({ id, updatedAt })
      this.addEvent('recording.deleted', id, { hadTranscript })
      return true
    })
  }

  /**
   * The files that belong to a recording: the video, the thumbnail, the transcript.json and, for an
   * imported video, its compact copy and its 16 kHz WAV, those that are registered. Empty when there is no such recording. This is what to move to the trash
   * before `deleteRecording`.
   */
  listRecordingFiles(id: string): string[] {
    const recording = this.getRecording(id)
    if (recording === undefined) return []
    const files = [
      recording.filePath,
      recording.thumbPath,
      recording.transcript?.jsonPath,
      recording.compactPath,
      recording.audioPath,
    ]
    return [...new Set(files.filter((file): file is string => file !== null && file !== undefined))]
  }

  // ---- Transcripts -------------------------------------------------------------------------

  /**
   * Stores the transcript of a recording, replacing the one it had, and indexes its text for search.
   * Returns it, or `undefined` when there is no such recording. The text is the segments' text,
   * each cleaned to one line and joined by spaces; a segment with no text is dropped, and the words
   * are counted here. Times and speakers are not kept (they stay in the transcript.json that
   * `jsonPath` names). A failed run is stored with `status: 'error'`, its code in `error` and no
   * segments, so that the UI can offer a retry.
   */
  saveTranscript(recordingId: string, input: NewTranscript): TranscriptInfo | undefined {
    const data = newTranscriptSchema.parse(input)
    const status = data.status ?? 'done'
    const { text, wordCount, endMs } = joinSegments(
      data.segments.map((segment) => ({ text: segment.text, endMs: Math.round(segment.endMs) })),
    )
    if (text.length > LIBRARY_LIMITS.transcriptTextLength) {
      throw new RangeError(
        `a transcript has at most ${LIBRARY_LIMITS.transcriptTextLength} characters of text`,
      )
    }
    const createdAt = data.createdAt ?? this.now()
    return this.transact(() => {
      const recording = this.sql.recordingStatus.get({ id: recordingId })
      if (recording === undefined || recording.status === 'deleted') return undefined
      this.sql.deleteTranscript.run({ recordingId })
      this.sql.insertTranscript.run({
        recordingId,
        status,
        model: data.model,
        language: data.language ?? null,
        durationMs: Math.round(data.durationMs ?? endMs),
        wordCount,
        createdAt,
        jsonPath: data.jsonPath ?? null,
        error: status === 'error' ? (data.error ?? null) : null,
        text,
      })
      this.addEvent(status === 'done' ? 'transcript.saved' : 'transcript.failed', recordingId, {
        model: data.model,
        language: data.language ?? null,
        words: wordCount,
      })
      return this.mustGetTranscriptInfo(recordingId)
    })
  }

  /** What the library says about the transcript of a recording, or `undefined` when it has none. */
  getTranscriptInfo(recordingId: string): TranscriptInfo | undefined {
    const row = this.sql.transcriptByRecording.get({ recordingId })
    return row === undefined ? undefined : toTranscriptInfo(row)
  }

  /** Removes the transcript of a recording and its search entries. `false` when it had none. */
  deleteTranscript(recordingId: string): boolean {
    return this.transact(() => {
      const removed = this.sql.deleteTranscript.run({ recordingId }).changes > 0
      if (removed) this.addEvent('transcript.deleted', recordingId, null)
      return removed
    })
  }

  // ---- Search ------------------------------------------------------------------------------

  /**
   * Full-text search of the transcripts. Every word of `text` has to be in the transcript, the last
   * one may be the start of a word, and accents and case do not matter. What it returns is the
   * recordings whose transcript matches, best first, each with the passage that matches best cut
   * into pieces so that the matches can be marked. A text with no word in it finds nothing.
   */
  search(text: string, options: SearchOptions = {}): SearchPage {
    const o = searchOptionsSchema.parse(options)
    const match = toMatchExpression(text)
    if (match === undefined) return { hits: [], hasMore: false }

    const limit = o.limit ?? DEFAULT_SEARCH_LIMIT
    const winners = this.sql.winners.all({ match, limit: limit + 1, offset: o.offset ?? 0 })
    const page = winners.slice(0, limit)
    if (page.length === 0) return { hits: [], hasMore: false }

    const snippets = new Map(
      this.sql.snippets
        .all({ match, ids: JSON.stringify(page.map((winner) => winner.transcript_id)) })
        .map((row) => [row.transcript_id, row.marked] as const),
    )
    const recordings = new Map(
      this.sql.recordingsByIds
        .all({ ids: JSON.stringify(page.map((winner) => winner.recording_id)) })
        .map((row) => [row.id, toRecording(row)] as const),
    )
    const hits: SearchHit[] = []
    for (const winner of page) {
      const marked = snippets.get(winner.transcript_id)
      const recording = recordings.get(winner.recording_id)
      if (marked === undefined || recording === undefined) continue
      hits.push({
        recording,
        snippet: splitHighlighted(truncate(marked, LIBRARY_LIMITS.snippetLength)),
      })
    }
    return { hits, hasMore: winners.length > limit }
  }

  // ---- History -----------------------------------------------------------------------------

  /**
   * Adds an entry to the history. `event` is dotted lower case words (`retention.trashed`) and `meta`
   * a small object (4 KiB as JSON): put no title, path or text of a transcript in it.
   */
  recordEvent(
    event: string,
    recordingId: string | null = null,
    meta: Readonly<Record<string, unknown>> | null = null,
  ): void {
    historyEventSchema.parse(event)
    this.addEvent(event, recordingId, meta)
  }

  /** The newest entries first, of one recording when `recordingId` is given. */
  listHistory(query: HistoryQuery = {}): HistoryEntry[] {
    const q = historyQuerySchema.parse(query)
    return this.sql.listEvents
      .all({ recordingId: q.recordingId ?? null, limit: q.limit ?? DEFAULT_HISTORY_LIMIT })
      .map((row) => ({
        id: row.id,
        ts: row.ts,
        event: row.event,
        recordingId: row.recording_id,
        meta: parseMeta(row.meta_json),
      }))
  }

  // ---- The database ------------------------------------------------------------------------

  /** What the database is and holds: for diagnostics, and for the tests that check WAL is on. */
  info(): LibraryInfo {
    const counts = this.sql.counts.get()
    const journalMode = this.db.pragma('journal_mode', { simple: true })
    return {
      path: this.db.name,
      sqliteVersion: this.sql.sqliteVersion.get()?.version ?? 'unknown',
      schemaVersion: currentSchemaVersion(this.db),
      journalMode: typeof journalMode === 'string' ? journalMode : 'unknown',
      foreignKeys: this.db.pragma('foreign_keys', { simple: true }) === 1,
      recordings: counts?.recordings ?? 0,
      transcripts: counts?.transcripts ?? 0,
      totalFileBytes: counts?.bytes ?? 0,
    }
  }

  /** Closes the database. Safe to call twice. Nothing else may be called afterwards. */
  close(): void {
    if (!this.db.open) return
    try {
      // Lets SQLite refresh the statistics its query planner keeps. Cheap, and not worth failing a close for.
      this.db.pragma('optimize')
    } catch (error) {
      this.log.warn('The library database could not be optimized before closing', { err: error })
    }
    this.db.close()
  }

  // ---- Inside ------------------------------------------------------------------------------

  /** Runs `work` in one transaction that takes the write lock at once, so that it cannot be left half done. */
  private transact<T>(work: () => T): T {
    return this.db.transaction(work).immediate()
  }

  private prepareUpdate(sql: string): Database.Statement<[Record<string, unknown>]> {
    let statement = this.updates.get(sql)
    if (statement === undefined) {
      statement = this.db.prepare<Record<string, unknown>>(sql)
      this.updates.set(sql, statement)
    }
    return statement
  }

  private addEvent(
    event: string,
    recordingId: string | null,
    meta: Readonly<Record<string, unknown>> | null,
  ): void {
    const metaJson = meta === null ? null : JSON.stringify(meta)
    if (metaJson !== null && Buffer.byteLength(metaJson) > HISTORY_META_MAX_BYTES) {
      throw new RangeError(`the meta of a history entry is over ${HISTORY_META_MAX_BYTES} bytes`)
    }
    this.sql.insertEvent.run({ ts: this.now(), event, recordingId, metaJson })
  }

  private mustGetRecording(id: string): Recording {
    const recording = this.getRecording(id, { includeDeleted: true })
    if (recording === undefined) throw new Error('a recording that was just written is not there')
    return recording
  }

  private mustGetTranscriptInfo(recordingId: string): TranscriptInfo {
    const info = this.getTranscriptInfo(recordingId)
    if (info === undefined) throw new Error('a transcript that was just written is not there')
    return info
  }
}
