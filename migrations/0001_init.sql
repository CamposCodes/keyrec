-- KEYREC library, schema version 1 (STO-02).
--
-- The runner is src/main/services/library/migrations.ts. The rules for this folder:
--   * One file per version, named NNNN_what_it_does.sql with NNNN counting up from 0001 and no gap.
--   * Plain SQL. The runner runs a file inside one transaction, together with the row it adds to
--     schema_migrations, so a file that fails changes nothing. That also means a file must not hold
--     BEGIN, COMMIT, PRAGMA foreign_keys or VACUUM: SQLite refuses them inside a transaction.
--   * A migration that has shipped is never edited. The runner keeps the SHA-256 of every file it
--     applied and refuses to start when one of them has changed. Fix a mistake with the next number.
--   * schema_migrations itself is created by the runner, before the first file.
--
-- Conventions of this schema:
--   * Times are milliseconds since the Unix epoch, UTC. Durations are milliseconds.
--   * Paths are absolute, in the form of the operating system the app runs on.
--   * STRICT tables: a value of the wrong type is an error, not a silent conversion.
--   * The renderer never sees this file. It reads through the `library` IPC domain, which does not
--     send paths.

-- ---------------------------------------------------------------------------------------------
-- Recordings
-- ---------------------------------------------------------------------------------------------

-- One row per recording. The row is created when the recording starts or when it is finalized, and
-- the file it points to is the video (or the audio, for an audio-only recording).
--
-- status: 'recording' (still being written, or a crash left it half done), 'finalized' (a complete,
-- playable file), 'missing' (the file is gone, found by the reconciliation in STO-04) and 'deleted'
-- (removed from the library: the row stays as a tombstone, hidden from lists and searches).
CREATE TABLE recordings (
  id           TEXT    NOT NULL PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 64),
  title        TEXT    NOT NULL CHECK (length(title) > 0),
  created_at   INTEGER NOT NULL CHECK (created_at >= 0),
  updated_at   INTEGER NOT NULL CHECK (updated_at >= 0),
  duration_ms  INTEGER NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
  file_path    TEXT    NOT NULL CHECK (length(file_path) > 0),
  file_size    INTEGER NOT NULL DEFAULT 0 CHECK (file_size >= 0),
  container    TEXT,
  video_codec  TEXT,
  -- A JSON array of the audio sources that were recorded: 'mic', 'system'.
  audio_tracks TEXT    NOT NULL DEFAULT '[]'
               CHECK (json_valid(audio_tracks) AND json_type(audio_tracks) = 'array'),
  -- 'screen', 'window', 'region' or 'audio'.
  source_kind  TEXT,
  source_label TEXT,
  thumb_path   TEXT,
  status       TEXT    NOT NULL DEFAULT 'finalized'
               CHECK (status IN ('recording', 'finalized', 'missing', 'deleted'))
) STRICT;

-- A file belongs to one recording. A deleted row does not count, so that a new recording can take
-- the path of one that went to the trash.
CREATE UNIQUE INDEX recordings_file_path ON recordings (file_path) WHERE status <> 'deleted';

-- The list is newest first.
CREATE INDEX recordings_created_at ON recordings (created_at, id);

-- ---------------------------------------------------------------------------------------------
-- Transcripts
-- ---------------------------------------------------------------------------------------------

-- At most one transcript per recording: transcribing again replaces it. status 'error' keeps a
-- failed run (with the error code in `error`) so that the UI can offer a retry; its text is empty.
--
-- `text` is everything that was said, the segments' text joined by single spaces. It is what the
-- search index reads and what a search result quotes. The words, the timestamps and the speakers
-- stay in the transcript.json that json_path points to (TRX-10 writes it, and `trx.get` reads it).
CREATE TABLE transcripts (
  id           INTEGER NOT NULL PRIMARY KEY,
  recording_id TEXT    NOT NULL UNIQUE REFERENCES recordings (id) ON DELETE CASCADE,
  status       TEXT    NOT NULL DEFAULT 'done' CHECK (status IN ('done', 'error')),
  model        TEXT    NOT NULL,
  language     TEXT,
  duration_ms  INTEGER NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
  word_count   INTEGER NOT NULL DEFAULT 0 CHECK (word_count >= 0),
  created_at   INTEGER NOT NULL CHECK (created_at >= 0),
  json_path    TEXT,
  error        TEXT,
  text         TEXT    NOT NULL DEFAULT '',
  CHECK (status = 'error' OR error IS NULL)
) STRICT;

-- ---------------------------------------------------------------------------------------------
-- Full-text search
-- ---------------------------------------------------------------------------------------------

-- An FTS5 index over transcripts.text. The text is stored once, in `transcripts` (an "external
-- content" table), and the three triggers below keep the index in step, whoever writes the rows:
-- the service, a cascade from a deleted recording, or a seed script. unicode61 with
-- remove_diacritics 2 makes "lancamento" find "lançamento" and "cafe" find "café".
CREATE VIRTUAL TABLE transcripts_fts USING fts5(
  text,
  content = 'transcripts',
  content_rowid = 'id',
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER transcripts_ai AFTER INSERT ON transcripts BEGIN
  INSERT INTO transcripts_fts (rowid, text) VALUES (new.id, new.text);
END;

CREATE TRIGGER transcripts_ad AFTER DELETE ON transcripts BEGIN
  INSERT INTO transcripts_fts (transcripts_fts, rowid, text) VALUES ('delete', old.id, old.text);
END;

-- Only when the text changes: a new status or path costs the index nothing.
CREATE TRIGGER transcripts_au AFTER UPDATE OF text ON transcripts BEGIN
  INSERT INTO transcripts_fts (transcripts_fts, rowid, text) VALUES ('delete', old.id, old.text);
  INSERT INTO transcripts_fts (rowid, text) VALUES (new.id, new.text);
END;

-- ---------------------------------------------------------------------------------------------
-- History
-- ---------------------------------------------------------------------------------------------

-- An activity feed: what happened to the library, in the order it happened. The service writes a
-- row for each change it makes; other code can add its own with LibraryService.recordEvent.
-- meta_json holds a small JSON object and never a title, a path or any text of a transcript. A row
-- outlives the recording it is about (recording_id becomes NULL when the recording is purged).
CREATE TABLE history (
  id           INTEGER NOT NULL PRIMARY KEY,
  ts           INTEGER NOT NULL CHECK (ts >= 0),
  event        TEXT    NOT NULL CHECK (length(event) BETWEEN 1 AND 64),
  recording_id TEXT    REFERENCES recordings (id) ON DELETE SET NULL,
  meta_json    TEXT    CHECK (meta_json IS NULL OR json_valid(meta_json))
) STRICT;

CREATE INDEX history_ts ON history (ts, id);
CREATE INDEX history_recording ON history (recording_id, id) WHERE recording_id IS NOT NULL;
