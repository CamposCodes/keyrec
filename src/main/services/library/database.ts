import Database from 'better-sqlite3'
import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { KeyrecError } from '../../../shared/errors'
import { createLogger, type Logger } from '../../log'
import {
  loadBundledMigrations,
  MigrationError,
  runMigrations,
  type Migration,
  type MigrationFailure,
} from './migrations'

// Opening the library database (STO-02): the file, its settings, the check that it is whole, and
// the migrations. LibraryService (./service.ts) works on what this returns.
//
// Settings. WAL is stored in the file; the others are set for every connection.
//   journal_mode = WAL        readers do not block the writer and a crash cannot leave a half
//                             written page. The `-wal` and `-shm` files next to the database are
//                             part of it, and are folded back in when the last connection closes.
//   synchronous = NORMAL      the setting that goes with WAL: a power cut can lose the last
//                             transaction but never corrupts the file. Nothing in the library is the
//                             only copy of a recording or of a transcript (those are files on disk),
//                             so the cheaper commit is the right one.
//   foreign_keys = ON         the cascades of the schema (a recording takes its transcript with it)
//                             only run with it, and SQLite leaves it off by default (this build of
//                             SQLite turns it on, and it is set here so nothing depends on that).
//   journal_size_limit        the `-wal` file shrinks back to 32 MiB after a checkpoint instead of
//                             keeping the size of its busiest moment.
//
// A database that is not a database. `SQLITE_NOTADB` (the file is not SQLite at all) and
// `SQLITE_CORRUPT*` (a page does not add up, found while opening or by `PRAGMA quick_check`) mean
// the file cannot be trusted. It is renamed to `library.corrupt-<time>.db` (with its `-wal` and
// `-shm`), never deleted, and a new database is started in its place: a library that cannot be
// opened is worse for the person than one that starts empty, and the recordings themselves are
// files on disk. Anything else (a locked file, no permission, a full disk, a database made by a
// newer version) is NOT treated as damage, because resetting would throw good data away. It is
// reported as `STO_E_DB_OPEN` and the library stays closed.

/** The database of an app that has no files: `openLibraryDatabase({ path: MEMORY })`. */
export const MEMORY = ':memory:'

export interface OpenLibraryDatabaseOptions {
  /** The database file, or `:memory:`. The folder is made if it is not there. */
  readonly path: string
  /** Default: the migrations of migrations/*.sql. */
  readonly migrations?: readonly Migration[]
  /** Default: the `library` logger. */
  readonly logger?: Logger
  /** Milliseconds since the epoch. Default: the clock. */
  readonly now?: () => number
  /**
   * What to do with a file that is damaged: `reset` sets it aside and starts a new database (the
   * default), `throw` reports `STO_E_DB_OPEN` and leaves the file where it is.
   */
  readonly onCorrupt?: 'reset' | 'throw'
}

const WAL_SIZE_LIMIT_BYTES = 32 * 1024 * 1024

/** The error that `quick_check` is turned into, so that it takes the path of any other damage. */
class IntegrityError extends Error {
  override readonly name = 'IntegrityError'
  readonly code = 'SQLITE_CORRUPT'
}

function codeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  return typeof error.code === 'string' ? error.code : undefined
}

/** The file is not a database, or one of its pages is wrong. */
export function isCorruption(error: unknown): boolean {
  const code = codeOf(error)
  return code !== undefined && (code === 'SQLITE_NOTADB' || code.startsWith('SQLITE_CORRUPT'))
}

/** Applies the settings and returns the journal mode that is in force (`wal` for a file on a local disk). */
function configure(db: Database.Database, memory: boolean, log: Logger): string {
  const mode = db.pragma('journal_mode = WAL', { simple: true })
  const journalMode = typeof mode === 'string' ? mode : 'unknown'
  // A memory database has no journal to speak of, and a file on a network share cannot do WAL.
  if (!memory && journalMode !== 'wal') {
    log.warn('The library database could not turn on write-ahead logging', { journalMode })
  }
  db.pragma('synchronous = NORMAL')
  db.pragma('foreign_keys = ON')
  db.pragma(`journal_size_limit = ${WAL_SIZE_LIMIT_BYTES}`)
  return journalMode
}

/** `quick_check` reads every page of the file and says `ok`, or what is wrong. */
function assertIntact(db: Database.Database): void {
  const result = db.pragma('quick_check', { simple: true })
  if (result !== 'ok') {
    throw new IntegrityError(
      `the database failed its integrity check: ${typeof result === 'string' ? result : 'unknown'}`,
    )
  }
}

/**
 * Renames the database file and its two companions (`-wal`, `-shm`) to `<name>.corrupt-<time><ext>`,
 * and returns the new name of the file. The companions go with it because a log left next to a new
 * database file would be replayed into it. A name that is taken gets `-1`, `-2`, ... after the time.
 * (SQLite usually removes the log itself when the connection that failed to open closes, but not
 * when it cannot finish the checkpoint that the damage stops.)
 */
export function setDatabaseAside(path: string, now: () => number): string {
  const stamp = new Date(now()).toISOString().replaceAll(/[:.]/g, '-')
  const extension = extname(path)
  const stem = join(dirname(path), `${basename(path, extension)}.corrupt-${stamp}`)
  let target = `${stem}${extension}`
  for (let n = 1; existsSync(target); n += 1) target = `${stem}-${n}${extension}`
  const suffixes = ['', '-wal', '-shm']
  for (const suffix of suffixes) {
    if (existsSync(`${path}${suffix}`)) renameSync(`${path}${suffix}`, `${target}${suffix}`)
  }
  return target
}

const OPEN_FAILURES: Readonly<Record<MigrationFailure | 'corrupt' | 'other', string>> = {
  'newer-schema':
    'The library database was made by a newer version of KEYREC and cannot be opened by this one',
  changed: 'A migration of the library database was changed after it was applied',
  failed: 'A migration of the library database failed',
  corrupt: 'The library database is damaged and could not be reset',
  other: 'The library database could not be opened',
}

/** `STO_E_DB_OPEN` with a message that says why and names no path, and the real error as its cause. */
function openError(error: unknown): KeyrecError {
  if (error instanceof KeyrecError) return error
  const reason =
    error instanceof MigrationError ? error.reason : isCorruption(error) ? 'corrupt' : 'other'
  return new KeyrecError('STO_E_DB_OPEN', OPEN_FAILURES[reason], {
    cause: error,
    details: { reason },
  })
}

/**
 * Opens the library database at `options.path`, sets it up and migrates it to the latest schema.
 * Throws `KeyrecError('STO_E_DB_OPEN')` when it cannot: the reason is in `details.reason`.
 */
export function openLibraryDatabase(options: OpenLibraryDatabaseOptions): Database.Database {
  const { path } = options
  const log = options.logger ?? createLogger('library')
  const now = options.now ?? Date.now
  const memory = path === MEMORY
  // Read the migrations before anything is opened: a broken file is a bug and has no database to blame.
  const migrations = options.migrations ?? loadBundledMigrations()

  const openOnce = (): Database.Database => {
    const db = new Database(path)
    try {
      const journalMode = configure(db, memory, log)
      if (!memory) assertIntact(db)
      const report = runMigrations(db, migrations, { now, logger: log })
      log.info('The library database is open', {
        schemaVersion: report.to,
        migrated: report.applied.length,
        journalMode,
      })
      return db
    } catch (error) {
      try {
        db.close()
      } catch {
        // The failure being reported is the one that matters.
      }
      throw error
    }
  }

  try {
    if (!memory) mkdirSync(dirname(path), { recursive: true })
    return openOnce()
  } catch (error) {
    if (memory || (options.onCorrupt ?? 'reset') !== 'reset' || !isCorruption(error)) {
      throw openError(error)
    }
    let backup: string
    try {
      backup = setDatabaseAside(path, now)
    } catch (renameFailure) {
      throw openError(renameFailure)
    }
    log.error('The library database is damaged: it was set aside and a new one is started', {
      code: 'STO_E_DB_OPEN',
      err: error,
      backup: basename(backup),
    })
    try {
      return openOnce()
    } catch (second) {
      throw openError(second)
    }
  }
}
