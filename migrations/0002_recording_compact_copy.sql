-- KEYREC library, schema version 2: imported videos (the "Import video" feature).
--
-- An imported video keeps the copy of the original file in file_path, and may get two more files in
-- its folder:
--   * compact_path / compact_size: the compact WebM copy (VP9 + Opus) of a long video, made after it
--     is transcribed. NULL when none was made (short video, already compact, failed or cancelled).
--     The library counts its bytes with the recording's.
--   * audio_path: the 16 kHz WAV that the transcription read. NULL when none is registered.
--
-- source_kind has no CHECK (see 0001_init.sql), so the new kind 'import' needs no SQL. A version of
-- KEYREC from before this file refuses to open the database (newer-schema): going back is manual.

ALTER TABLE recordings ADD COLUMN compact_path TEXT;
ALTER TABLE recordings ADD COLUMN compact_size INTEGER CHECK (compact_size IS NULL OR compact_size >= 0);
ALTER TABLE recordings ADD COLUMN audio_path TEXT;
