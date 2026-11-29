import Database from 'better-sqlite3'
import { readFileSync } from 'node:fs'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach } from 'vitest'
import { createMemoryLogger, type MemoryLogger, type Redactor } from '../../../src/main/log'
import {
  openLibrary,
  openLibraryDatabase,
  type LibraryService,
  type OpenLibraryOptions,
} from '../../../src/main/services/library'

// Helpers of the library's integration tests (STO-02): a real database file in a temporary folder,
// a clock and an id generator that count, and the seed fixture.

export const REPO_ROOT = join(import.meta.dirname, '..', '..', '..')

/** The 20 recordings of tests/fixtures/library/seed.sql, as SQL. */
export function readSeed(): string {
  return readFileSync(join(REPO_ROOT, 'tests', 'fixtures', 'library', 'seed.sql'), 'utf8')
}

/**
 * A redactor that changes nothing. The logger hides folders and account names by itself, which would
 * make a test that a record holds no path pass for the wrong reason: with this one, what is in the
 * record is what the code under test logged.
 */
export const NO_REDACTION: Redactor = {
  string: (text) => text,
  value: (input) => input,
  addRoot: () => undefined,
}

/** A logger that keeps its records, with every field as the code under test gave it. */
export function rawMemoryLogger(): MemoryLogger {
  return createMemoryLogger('library', { redactor: NO_REDACTION })
}

/** 2026-11-28 12:00:00 UTC: the clock of these tests starts here, a second apart at every reading. */
export const CLOCK_START = Date.UTC(2026, 10, 28, 12, 0, 0)

/** A clock that gives `start`, then a `step` later, and so on: every write gets its own time. */
export function steppingClock(start = CLOCK_START, step = 1_000): () => number {
  let next = start
  return () => {
    const now = next
    next += step
    return now
  }
}

/** `rec-001`, `rec-002`, ... */
export function sequentialIds(prefix = 'rec'): () => string {
  let count = 0
  return () => {
    count += 1
    return `${prefix}-${String(count).padStart(3, '0')}`
  }
}

export interface Harness {
  /** The temporary folder, absolute and canonical. */
  readonly dir: string
  /** The database file in it. */
  readonly path: string
  readonly library: LibraryService
  /** What the library logged. */
  readonly log: MemoryLogger
  /** An absolute path inside the folder, for the files of a recording (nothing is created). */
  file(name: string): string
}

export interface OpenOptions extends Partial<Omit<OpenLibraryOptions, 'path'>> {
  /** Open the database in this folder (a folder from an earlier `open`) instead of a new one. */
  readonly dir?: string
}

/**
 * Call it in a test file's body. `open()` gives a library on a new database file in a new temporary
 * folder, with the clock and the ids above; everything it opened is closed and removed after each
 * test, the databases first (Windows will not remove a folder with an open database in it).
 */
export function useLibraryHarness(): {
  open(options?: OpenOptions): Promise<Harness>
  openSeeded(options?: OpenOptions): Promise<Harness>
  tempDir(): Promise<string>
  raw(path: string): Database.Database
} {
  const cleanups: (() => Promise<void> | void)[] = []

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  })

  const tempDir = async (): Promise<string> => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'keyrec-library-')))
    cleanups.push(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
    return dir
  }

  const open = async (options: OpenOptions = {}): Promise<Harness> => {
    const { dir: given, ...rest } = options
    const dir = given ?? (await tempDir())
    const path = join(dir, 'library.db')
    const log = rawMemoryLogger()
    const library = openLibrary({
      path,
      logger: log.logger,
      now: steppingClock(),
      newId: sequentialIds(),
      ...rest,
    })
    cleanups.push(() => {
      library.close()
    })
    return { dir, path, library, log, file: (name: string) => join(dir, name) }
  }

  return {
    tempDir,
    open,

    /** The same, on a database that already holds the seed: the migrations first, then the SQL. */
    async openSeeded(options = {}) {
      const dir = options.dir ?? (await tempDir())
      const db = openLibraryDatabase({
        path: join(dir, 'library.db'),
        logger: rawMemoryLogger().logger,
      })
      try {
        db.exec(readSeed())
      } finally {
        db.close()
      }
      return open({ ...options, dir })
    },

    /** A second connection to a file, for what the tests check from outside the service. */
    raw(path) {
      const db = new Database(path)
      cleanups.push(() => {
        if (db.open) db.close()
      })
      return db
    },
  }
}
