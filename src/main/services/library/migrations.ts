import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import type { Logger } from '../../log'

// The migrations of the library database (STO-02): the SQL files of migrations/, and the runner that
// applies the ones a database has not seen. The rules for writing one are at the top of
// migrations/0001_init.sql.
//
// The SQL is bundled into the main process at build time (`import.meta.glob` with `?raw`, the same
// way main bundles the locale catalogs and models.json), so a packaged app reads nothing from disk
// to migrate and cannot be broken by a missing or edited file next to it. migrations/** is also
// listed in electron-builder.yml, which only matters to code that reads the folder at run time.
//
// What the runner does, in one transaction per file:
//   1. makes `schema_migrations` if it is not there (version, name, checksum, applied_at);
//   2. checks what the database says it has applied against the files it knows: a version that no
//      file has means the database was made by a newer KEYREC and this one must not touch it, and a
//      file whose checksum differs from the one stored was edited after it was applied;
//   3. runs every file with a higher version, in order, with the row that records it. A file that
//      fails rolls back whole (SQLite's DDL is transactional), and nothing after it runs.

export interface Migration {
  /** From 1, counting up with no gap: the number in the file name. */
  readonly version: number
  /** The rest of the file name: `init` for `0001_init.sql`. */
  readonly name: string
  readonly sql: string
}

export interface MigrationReport {
  /** The version the database was at before: 0 for a new one. */
  readonly from: number
  /** The version it is at now. */
  readonly to: number
  /** What was applied, in order. */
  readonly applied: readonly Migration[]
}

export type MigrationFailure = 'newer-schema' | 'changed' | 'failed'

/**
 * Why a database cannot be migrated:
 *  - `newer-schema`  the database has migrations that this version of the app does not have
 *  - `changed`       a migration was edited after it was applied, or the record of them has a gap
 *  - `failed`        the SQL of a migration raised an error (and was rolled back)
 */
export class MigrationError extends Error {
  override readonly name = 'MigrationError'
  readonly reason: MigrationFailure

  constructor(reason: MigrationFailure, message: string, options?: ErrorOptions) {
    super(message, options)
    this.reason = reason
  }
}

// ---------------------------------------------------------------------------------------------
// The files
// ---------------------------------------------------------------------------------------------

const FILE_NAME = /^(\d{4})_([a-z0-9]+(?:_[a-z0-9]+)*)\.sql$/

function label(version: number, name: string): string {
  return `${String(version).padStart(4, '0')}_${name}`
}

/** `migrations/0002_add_x.sql` and its SQL as a `Migration`. Throws on a name that is not `NNNN_name.sql`. */
export function parseMigration(file: string, sql: string): Migration {
  const base = file.slice(Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\')) + 1)
  const [, digits, name] = FILE_NAME.exec(base) ?? []
  if (digits === undefined || name === undefined) {
    throw new Error(
      `${base}: a migration is named NNNN_what_it_does.sql (four digits, lower case words joined by "_")`,
    )
  }
  const version = Number(digits)
  if (version < 1) throw new Error(`${base}: migrations count from 0001`)
  if (sql.trim() === '') throw new Error(`${base}: the migration is empty`)
  return { version, name, sql }
}

/**
 * The migrations of a set of files (path to SQL), in order. Throws when the numbers do not count
 * up from 0001 without a gap or a repeat, because a database could not tell which one it was missing.
 */
export function collectMigrations(files: Readonly<Record<string, string>>): Migration[] {
  const migrations = Object.entries(files)
    .map(([file, sql]) => parseMigration(file, sql))
    .sort((a, b) => a.version - b.version || (a.name < b.name ? -1 : 1))
  migrations.forEach((migration, index) => {
    const expected = index + 1
    if (migration.version !== expected) {
      throw new Error(
        `migrations must count up from 0001 with no gap and no repeat: expected ${label(expected, '...')} but found ${label(migration.version, migration.name)}`,
      )
    }
  })
  return migrations
}

// Vite reads the files when it bundles. `?raw` gives the text of the file.
const bundledFiles = import.meta.glob<string>('../../../../migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
})

/** The migrations that ship with the app (migrations/*.sql). */
export function loadBundledMigrations(): Migration[] {
  return collectMigrations(bundledFiles)
}

/** The migrations in a folder on disk, for tests that write their own. */
export function loadMigrationsFromDirectory(directory: string): Migration[] {
  const files: Record<string, string> = {}
  for (const entry of readdirSync(directory)) {
    if (entry.endsWith('.sql')) files[entry] = readFileSync(join(directory, entry), 'utf8')
  }
  return collectMigrations(files)
}

/**
 * The SHA-256 of a migration's SQL with the line endings made `\n`, so that a checkout with CRLF
 * (a Windows machine with autocrlf) is the same migration as one with LF.
 */
export function migrationChecksum(sql: string): string {
  return createHash('sha256').update(sql.replace(/\r\n?/g, '\n')).digest('hex')
}

// ---------------------------------------------------------------------------------------------
// The runner
// ---------------------------------------------------------------------------------------------

interface AppliedRow {
  readonly version: number
  readonly name: string
  readonly checksum: string
}

export interface RunMigrationsOptions {
  /** Milliseconds since the epoch, written to `applied_at`. Default: the clock. */
  readonly now?: () => number
  readonly logger?: Logger
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** The highest version recorded in `schema_migrations`, 0 when there is none or no table. */
export function currentSchemaVersion(db: Database.Database): number {
  const table = db
    .prepare<[], { name: string }>(
      "SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'schema_migrations'",
    )
    .get()
  if (table === undefined) return 0
  const row = db
    .prepare<[], { version: number | null }>(
      'SELECT max(version) AS version FROM schema_migrations',
    )
    .get()
  return row?.version ?? 0
}

/**
 * Brings `db` up to the last of `migrations`. Throws a `MigrationError` when it cannot (see the
 * reasons above) and leaves the database as it found it, apart from the files that did apply.
 */
export function runMigrations(
  db: Database.Database,
  migrations: readonly Migration[],
  options: RunMigrationsOptions = {},
): MigrationReport {
  const now = options.now ?? Date.now

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    INTEGER NOT NULL PRIMARY KEY CHECK (version >= 1),
      name       TEXT    NOT NULL,
      checksum   TEXT    NOT NULL,
      applied_at INTEGER NOT NULL
    ) STRICT`)

  const applied = db
    .prepare<[], AppliedRow>(
      'SELECT version, name, checksum FROM schema_migrations ORDER BY version',
    )
    .all()
  const known = new Map(migrations.map((migration) => [migration.version, migration]))

  applied.forEach((row, index) => {
    const migration = known.get(row.version)
    if (migration === undefined) {
      throw new MigrationError(
        'newer-schema',
        `the database has migration ${label(row.version, row.name)}, which this version of KEYREC does not have: it was made by a newer version`,
      )
    }
    if (row.version !== index + 1) {
      throw new MigrationError(
        'changed',
        `the migrations recorded in the database skip ${label(index + 1, '...')}`,
      )
    }
    if (row.checksum !== migrationChecksum(migration.sql)) {
      throw new MigrationError(
        'changed',
        `migration ${label(migration.version, migration.name)} was changed after it was applied`,
      )
    }
  })

  const from = applied.at(-1)?.version ?? 0
  const pending = migrations.filter((migration) => migration.version > from)
  const record = db.prepare<{
    version: number
    name: string
    checksum: string
    appliedAt: number
  }>(
    'INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (@version, @name, @checksum, @appliedAt)',
  )
  const apply = db.transaction((migration: Migration): void => {
    db.exec(migration.sql)
    record.run({
      version: migration.version,
      name: migration.name,
      checksum: migrationChecksum(migration.sql),
      appliedAt: now(),
    })
  })

  const done: Migration[] = []
  for (const migration of pending) {
    try {
      apply.immediate(migration)
    } catch (cause) {
      throw new MigrationError(
        'failed',
        `migration ${label(migration.version, migration.name)} failed: ${messageOf(cause)}`,
        { cause },
      )
    }
    done.push(migration)
    options.logger?.info('Applied a library migration', {
      version: migration.version,
      name: migration.name,
    })
  }
  return { from, to: done.at(-1)?.version ?? from, applied: done }
}
