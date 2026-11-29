import Database from 'better-sqlite3'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createMemoryLogger } from '../../log'
import {
  collectMigrations,
  currentSchemaVersion,
  loadBundledMigrations,
  loadMigrationsFromDirectory,
  MigrationError,
  migrationChecksum,
  parseMigration,
  runMigrations,
  type Migration,
} from './migrations'

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..', '..')

const one: Migration = { version: 1, name: 'one', sql: 'CREATE TABLE one (x INTEGER);' }
const two: Migration = {
  version: 2,
  name: 'two',
  sql: 'CREATE TABLE two (x INTEGER); INSERT INTO two (x) VALUES (2);',
}
const three: Migration = { version: 3, name: 'three_words', sql: 'CREATE TABLE three (x INTEGER);' }

let db: Database.Database

/** The `MigrationError` that `work` throws. */
function thrownBy(work: () => unknown): MigrationError {
  try {
    work()
  } catch (error) {
    if (error instanceof MigrationError) return error
    throw error
  }
  throw new Error('expected the call to throw')
}

beforeEach(() => {
  db = new Database(':memory:')
})

afterEach(() => {
  if (db.open) db.close()
})

function tables(): string[] {
  return db
    .prepare<[], { name: string }>(
      "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name",
    )
    .all()
    .map((row) => row.name)
}

describe('parseMigration', () => {
  it('reads the version and the name from the file name, whatever the separator of the path', () => {
    expect(parseMigration('migrations/0001_init.sql', 'SELECT 1;')).toEqual({
      version: 1,
      name: 'init',
      sql: 'SELECT 1;',
    })
    expect(parseMigration('..\\..\\migrations\\0042_add_the_thing_2.sql', 'SELECT 1;')).toEqual({
      version: 42,
      name: 'add_the_thing_2',
      sql: 'SELECT 1;',
    })
    expect(parseMigration('0007_a.sql', 'SELECT 1;').version).toBe(7)
  })

  it.each([
    'init.sql',
    '1_init.sql',
    '00001_init.sql',
    '0001-init.sql',
    '0001_Init.sql',
    '0001_init.txt',
    '0001_init',
    '0001_.sql',
    '0001__double.sql',
    '0001_trailing_.sql',
    '0001_init sql.sql',
    '0001_init.sql.bak',
    '.sql',
  ])('refuses the file name %j', (name) => {
    expect(() => parseMigration(`migrations/${name}`, 'SELECT 1;')).toThrow(
      /NNNN_what_it_does\.sql/,
    )
  })

  it('refuses version 0, and a file with nothing in it', () => {
    expect(() => parseMigration('0000_zero.sql', 'SELECT 1;')).toThrow(/count from 0001/)
    expect(() => parseMigration('0001_empty.sql', '')).toThrow(/empty/)
    expect(() => parseMigration('0001_blank.sql', '  \n\t ')).toThrow(/empty/)
  })
})

describe('collectMigrations', () => {
  it('puts the files in order of their version, whatever order they come in', () => {
    const migrations = collectMigrations({
      'm/0003_c.sql': 'SELECT 3;',
      'm/0001_a.sql': 'SELECT 1;',
      'm/0002_b.sql': 'SELECT 2;',
    })

    expect(migrations.map((migration) => [migration.version, migration.name])).toEqual([
      [1, 'a'],
      [2, 'b'],
      [3, 'c'],
    ])
  })

  it('is empty for no files', () => {
    expect(collectMigrations({})).toEqual([])
  })

  it.each<[string, Record<string, string>, RegExp]>([
    [
      'does not begin at 0001',
      { '0002_b.sql': 'SELECT 2;' },
      /expected 0001_\.\.\. but found 0002_b/,
    ],
    [
      'skips a number',
      { '0001_a.sql': 'SELECT 1;', '0003_c.sql': 'SELECT 3;' },
      /expected 0002_\.\.\. but found 0003_c/,
    ],
    [
      'repeats a number',
      { '0001_a.sql': 'SELECT 1;', '0002_b.sql': 'SELECT 2;', '0002_other.sql': 'SELECT 2;' },
      /expected 0003_\.\.\. but found 0002_/,
    ],
  ])('refuses a set of files that %s', (_what, files, message) => {
    expect(() => collectMigrations(files)).toThrow(message)
  })
})

describe('the migrations of the app', () => {
  it('are bundled with every file of migrations/, as the folder has them', () => {
    const bundled = loadBundledMigrations()
    const onDisk = loadMigrationsFromDirectory(join(REPO_ROOT, 'migrations'))

    expect(bundled.length).toBeGreaterThanOrEqual(1)
    expect(bundled[0]).toMatchObject({ version: 1, name: 'init' })
    // Same files, same SQL: the line endings of a checkout do not change which migration it is.
    expect(bundled.map(({ version, name }) => [version, name])).toEqual(
      onDisk.map(({ version, name }) => [version, name]),
    )
    expect(bundled.map((migration) => migrationChecksum(migration.sql))).toEqual(
      onDisk.map((migration) => migrationChecksum(migration.sql)),
    )
  })

  it('create the schema that the service needs, on an empty database', () => {
    runMigrations(db, loadBundledMigrations())

    expect(tables()).toEqual(
      expect.arrayContaining([
        'history',
        'recordings',
        'schema_migrations',
        'transcripts',
        'transcripts_fts',
      ]),
    )
  })

  it('give a foreign key that cascades, so that a recording takes its transcript with it', () => {
    runMigrations(db, loadBundledMigrations())
    db.pragma('foreign_keys = ON')
    db.exec(`
      INSERT INTO recordings (id, title, created_at, updated_at, file_path) VALUES ('r', 't', 1, 1, '/a');
      INSERT INTO transcripts (recording_id, model, created_at, text) VALUES ('r', 'base', 1, 'words');
      DELETE FROM recordings WHERE id = 'r';
    `)

    expect(db.prepare('SELECT count(*) FROM transcripts').pluck().get()).toBe(0)
  })
})

describe('loadMigrationsFromDirectory', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'keyrec-migrations-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('reads the .sql files and ignores everything else', () => {
    writeFileSync(join(dir, '0002_two.sql'), two.sql)
    writeFileSync(join(dir, '0001_one.sql'), one.sql)
    writeFileSync(join(dir, 'README.md'), 'not a migration')
    mkdirSync(join(dir, 'sub'))

    expect(loadMigrationsFromDirectory(dir)).toEqual([
      { version: 1, name: 'one', sql: one.sql },
      { version: 2, name: 'two', sql: two.sql },
    ])
  })

  it('refuses a folder with a gap', () => {
    writeFileSync(join(dir, '0001_one.sql'), one.sql)
    writeFileSync(join(dir, '0003_three_words.sql'), three.sql)

    expect(() => loadMigrationsFromDirectory(dir)).toThrow(/no gap/)
  })
})

describe('migrationChecksum', () => {
  it('is a SHA-256, the same for the same SQL and another for other SQL', () => {
    expect(migrationChecksum('SELECT 1;')).toMatch(/^[0-9a-f]{64}$/)
    expect(migrationChecksum('SELECT 1;')).toBe(migrationChecksum('SELECT 1;'))
    expect(migrationChecksum('SELECT 1;')).not.toBe(migrationChecksum('SELECT 2;'))
  })

  it('does not tell CRLF, CR and LF apart', () => {
    expect(migrationChecksum('a;\r\nb;\r\n')).toBe(migrationChecksum('a;\nb;\n'))
    expect(migrationChecksum('a;\rb;\r')).toBe(migrationChecksum('a;\nb;\n'))
  })
})

describe('runMigrations', () => {
  it('applies every migration to a new database, in order, and records each', () => {
    const report = runMigrations(db, [one, two, three], { now: () => 1_234 })

    expect(report).toEqual({ from: 0, to: 3, applied: [one, two, three] })
    expect(tables()).toEqual(['one', 'schema_migrations', 'three', 'two'])
    expect(db.prepare('SELECT * FROM schema_migrations ORDER BY version').all()).toEqual([
      { version: 1, name: 'one', checksum: migrationChecksum(one.sql), applied_at: 1_234 },
      { version: 2, name: 'two', checksum: migrationChecksum(two.sql), applied_at: 1_234 },
      {
        version: 3,
        name: 'three_words',
        checksum: migrationChecksum(three.sql),
        applied_at: 1_234,
      },
    ])
    // A file of several statements ran whole.
    expect(db.prepare('SELECT x FROM two').pluck().all()).toEqual([2])
  })

  it('applies only what is new, and does nothing the second time', () => {
    runMigrations(db, [one])

    const more = runMigrations(db, [one, two, three])
    const again = runMigrations(db, [one, two, three])

    expect(more).toEqual({ from: 1, to: 3, applied: [two, three] })
    expect(again).toEqual({ from: 3, to: 3, applied: [] })
  })

  it('does nothing for no migrations at all', () => {
    expect(runMigrations(db, [])).toEqual({ from: 0, to: 0, applied: [] })
    expect(tables()).toEqual(['schema_migrations'])
  })

  it('logs each migration it applies, by number and name', () => {
    const memory = createMemoryLogger('library')

    runMigrations(db, [one, two], { logger: memory.logger })

    expect(memory.records.map((record) => [record.msg, record.data])).toEqual([
      ['Applied a library migration', { version: 1, name: 'one' }],
      ['Applied a library migration', { version: 2, name: 'two' }],
    ])
  })

  it('knows which version a database is at', () => {
    expect(currentSchemaVersion(db)).toBe(0)

    runMigrations(db, [one, two])

    expect(currentSchemaVersion(db)).toBe(2)
  })

  it('refuses a database that has a migration it does not know: a newer version made it', () => {
    runMigrations(db, [one, two])

    const attempt = (): unknown => runMigrations(db, [one])

    expect(attempt).toThrow(MigrationError)
    expect(attempt).toThrow(/0002_two.*newer version/)
    try {
      attempt()
    } catch (error) {
      expect(error).toMatchObject({ name: 'MigrationError', reason: 'newer-schema' })
    }
    // It touched nothing.
    expect(currentSchemaVersion(db)).toBe(2)
  })

  it('refuses a migration whose SQL is not what was applied', () => {
    runMigrations(db, [one, two])

    const error = thrownBy(() => runMigrations(db, [one, { ...two, sql: `${two.sql} -- edited` }]))

    expect(error.reason).toBe('changed')
    expect(error.message).toMatch(/0002_two was changed/)
  })

  it('accepts the same migration with other line endings', () => {
    runMigrations(db, [
      { version: 1, name: 'lines', sql: 'CREATE TABLE a (x);\nCREATE TABLE b (x);\n' },
    ])

    expect(() =>
      runMigrations(db, [
        { version: 1, name: 'lines', sql: 'CREATE TABLE a (x);\r\nCREATE TABLE b (x);\r\n' },
      ]),
    ).not.toThrow()
  })

  it('refuses a record of migrations that has a gap in it', () => {
    runMigrations(db, [one, two, three])
    db.prepare('DELETE FROM schema_migrations WHERE version = 2').run()

    const error = thrownBy(() => runMigrations(db, [one, two, three]))

    expect(error.reason).toBe('changed')
    expect(error.message).toMatch(/skip 0002/)
  })

  it('rolls back a migration that fails, whole, and runs none after it', () => {
    const failing: Migration = {
      version: 2,
      name: 'fails',
      sql: 'CREATE TABLE half (x INTEGER); INSERT INTO nowhere (x) VALUES (1);',
    }

    const error = thrownBy(() => runMigrations(db, [one, failing, three]))

    expect(error.reason).toBe('failed')
    expect(error.message).toMatch(/0002_fails failed: no such table: nowhere/)
    expect(error.cause).toMatchObject({ code: 'SQLITE_ERROR' })

    expect(tables()).toEqual(['one', 'schema_migrations'])
    expect(db.prepare('SELECT version FROM schema_migrations').pluck().all()).toEqual([1])
    expect(db.inTransaction).toBe(false)
  })

  it('can be run again after a failure is fixed', () => {
    const broken: Migration = {
      version: 2,
      name: 'fix_me',
      sql: 'CREATE TABLE a (x); SELECT * FROM nowhere;',
    }
    expect(() => runMigrations(db, [one, broken])).toThrow(MigrationError)

    const fixed: Migration = { version: 2, name: 'fix_me', sql: 'CREATE TABLE a (x);' }

    expect(runMigrations(db, [one, fixed])).toMatchObject({ from: 1, to: 2 })
    expect(tables()).toContain('a')
  })

  it('refuses a migration that opens a transaction of its own, which the runner has already done', () => {
    const own: Migration = {
      version: 1,
      name: 'own_transaction',
      sql: 'BEGIN; CREATE TABLE a (x); COMMIT;',
    }

    const error = thrownBy(() => runMigrations(db, [own]))

    expect(error.reason).toBe('failed')
    expect(error.message).toMatch(/within a transaction/)
    expect(tables()).toEqual(['schema_migrations'])
  })
})
