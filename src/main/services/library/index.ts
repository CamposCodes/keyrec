import { KeyrecError } from '../../../shared/errors'
import { openLibraryDatabase, type OpenLibraryDatabaseOptions } from './database'
import { LibraryService, type LibraryServiceOptions } from './service'

// The recordings library of the main process (STO-02). Everything another task needs is exported
// from here:
//
//   import { requireLibrary } from '../services/library'
//   const library = requireLibrary()
//   const recording = library.createRecording({ filePath, durationMs, audioTracks: ['mic'] })
//
// `requireLibrary()` is the library that src/main/modules/library.ts opened at startup (the file
// `library.db` in the user data folder). It throws `STO_E_DB_OPEN` when that failed, which the IPC
// router passes to the renderer with its code. A task that is not sure the library is there (the
// tray, which must still work) uses `getLibrary()`, which gives `undefined` instead.
//
// Tests build their own with `openLibrary({ path })`, in a temporary folder or `:memory:`, and
// `setActiveLibrary(service)` makes it the one that `requireLibrary()` and the IPC handlers use.

export { MEMORY, isCorruption, openLibraryDatabase, setDatabaseAside } from './database'
export type { OpenLibraryDatabaseOptions } from './database'
export {
  collectMigrations,
  currentSchemaVersion,
  loadBundledMigrations,
  loadMigrationsFromDirectory,
  MigrationError,
  migrationChecksum,
  runMigrations,
} from './migrations'
export type { Migration, MigrationFailure, MigrationReport } from './migrations'
export { LibraryService } from './service'
export type { LibraryServiceOptions } from './service'
export { toLibraryRecording, toLibrarySearchHit } from './view'
export type {
  AudioTrack,
  HistoryEntry,
  HistoryQuery,
  LibraryInfo,
  ListOrder,
  NewRecording,
  NewSegment,
  NewTranscript,
  Recording,
  RecordingPage,
  RecordingPatch,
  RecordingQuery,
  RecordingStatus,
  SearchHit,
  SearchOptions,
  SearchPage,
  SnippetPart,
  SourceKind,
  TranscriptInfo,
  TranscriptStatus,
} from './types'

/** The name of the database file in the user data folder. */
export const LIBRARY_FILE = 'library.db'

export type OpenLibraryOptions = OpenLibraryDatabaseOptions & LibraryServiceOptions

/**
 * Opens (and migrates) the database at `options.path` and returns the service on it. It does not
 * make it the active library: `setActiveLibrary` does. Throws `STO_E_DB_OPEN` when it cannot open.
 */
export function openLibrary(options: OpenLibraryOptions): LibraryService {
  const db = openLibraryDatabase(options)
  try {
    return new LibraryService(db, options)
  } catch (error) {
    db.close()
    throw error
  }
}

let active: LibraryService | undefined

/** Makes `service` the library of `getLibrary` and `requireLibrary`, or none for `undefined`. */
export function setActiveLibrary(service: LibraryService | undefined): void {
  active = service
}

/** The active library, or `undefined` when it is not open. */
export function getLibrary(): LibraryService | undefined {
  return active
}

/** The active library. Throws `STO_E_DB_OPEN` when there is none: it did not open, or it was closed. */
export function requireLibrary(): LibraryService {
  if (active === undefined) {
    throw new KeyrecError('STO_E_DB_OPEN', 'The library database is not open')
  }
  return active
}

/** Closes the active library, if any, and forgets it. */
export function closeLibrary(): void {
  const service = active
  active = undefined
  service?.close()
}
