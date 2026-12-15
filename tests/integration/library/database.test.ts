import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  statSync,
  truncateSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  isCorruption,
  loadBundledMigrations,
  MEMORY,
  migrationChecksum,
  openLibrary,
  openLibraryDatabase,
  setDatabaseAside,
  type Migration,
} from '../../../src/main/services/library'
import { isKeyrecError, type KeyrecError } from '../../../src/shared/errors'
import { CLOCK_START, rawMemoryLogger, useLibraryHarness } from './helpers'

// Opening the library database (STO-02) on real files: the settings it applies (WAL, foreign keys),
// the migrations, and what happens to a file that is damaged, newer than the app, or in the way.

const harness = useLibraryHarness()
const bundled = loadBundledMigrations()

const GARBAGE = 'This is not a SQLite database. '.repeat(300)

function thrown(work: () => unknown): KeyrecError {
  try {
    work()
  } catch (error) {
    if (isKeyrecError(error)) return error
    throw error
  }
  throw new Error('expected the call to throw')
}

const one: Migration = { version: 1, name: 'one', sql: 'CREATE TABLE one (x INTEGER);' }
const two: Migration = { version: 2, name: 'two', sql: 'CREATE TABLE two (x INTEGER);' }

describe('the settings of the database', () => {
  it('turns on write-ahead logging, foreign keys and the normal synchronous mode', async () => {
    const dir = await harness.tempDir()
    const path = join(dir, 'library.db')
    const db = openLibraryDatabase({ path, logger: rawMemoryLogger().logger })
    try {
      expect(db.pragma('journal_mode', { simple: true })).toBe('wal')
      expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
      expect(db.pragma('synchronous', { simple: true })).toBe(1) // NORMAL
      expect(db.pragma('journal_size_limit', { simple: true })).toBe(32 * 1024 * 1024)
    } finally {
      db.close()
    }
  })

  it('stores WAL in the file, so that another connection finds it on', async () => {
    const { library, path } = await harness.open()

    expect(library.info().journalMode).toBe('wal')
    expect(harness.raw(path).pragma('journal_mode', { simple: true })).toBe('wal')
  })

  it('keeps the log next to the file while it is open and folds it in when it closes', async () => {
    const { library, path, file } = await harness.open()

    library.createRecording({ filePath: file('a.webm') })
    expect(existsSync(`${path}-wal`)).toBe(true)
    expect(existsSync(`${path}-shm`)).toBe(true)

    library.close()
    expect(existsSync(`${path}-wal`)).toBe(false)
    expect(existsSync(`${path}-shm`)).toBe(false)
    expect(statSync(path).size).toBeGreaterThan(0)
  })

  it('lets another connection read while the service has written and not closed', async () => {
    const { library, path, file } = await harness.open()
    library.createRecording({ filePath: file('a.webm'), title: 'seen from outside' })

    const titles = harness.raw(path).prepare('SELECT title FROM recordings').pluck().all()

    expect(titles).toEqual(['seen from outside'])
  })

  it('makes the folders of the path', async () => {
    const dir = await harness.tempDir()
    const path = join(dir, 'deeper', 'still', 'library.db')

    const db = openLibraryDatabase({ path, logger: rawMemoryLogger().logger })
    db.close()

    expect(existsSync(path)).toBe(true)
  })

  it('is a memory database for ":memory:", with no file and no journal', () => {
    const library = openLibrary({ path: MEMORY, logger: rawMemoryLogger().logger })
    try {
      expect(library.info().journalMode).toBe('memory')
      expect(library.info().schemaVersion).toBe(bundled.length)
      const recording = library.createRecording({ filePath: join(process.cwd(), 'a.webm') })
      expect(library.getRecording(recording.id)?.title).toBe('a')
    } finally {
      library.close()
    }
  })
})

describe('the migrations', () => {
  it('applies every file of migrations/ to a new database and records each one', async () => {
    const { library, path } = await harness.open()

    expect(library.info().schemaVersion).toBe(bundled.length)
    expect(
      harness.raw(path).prepare('SELECT * FROM schema_migrations ORDER BY version').all(),
    ).toEqual(
      bundled.map((migration) => ({
        version: migration.version,
        name: migration.name,
        checksum: migrationChecksum(migration.sql),
        applied_at: CLOCK_START + (migration.version - 1) * 1_000,
      })),
    )
  })

  it('creates the tables, the full-text index and its three triggers', async () => {
    const { path } = await harness.open()

    const names = harness
      .raw(path)
      .prepare<[], { name: string }>(
        "SELECT name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'",
      )
      .all()
      .map((row) => row.name)

    expect(names).toEqual(
      expect.arrayContaining([
        'recordings',
        'transcripts',
        'transcripts_fts',
        'history',
        'schema_migrations',
        'transcripts_ai',
        'transcripts_ad',
        'transcripts_au',
        'recordings_file_path',
      ]),
    )
  })

  it('does not apply them again when the database is opened again', async () => {
    const first = await harness.open()
    const recording = first.library.createRecording({ filePath: first.file('a.webm') })
    first.library.close()

    const second = await harness.open({ dir: first.dir })

    expect(second.log.records.map((record) => record.msg)).not.toContain(
      'Applied a library migration',
    )
    expect(second.library.getRecording(recording.id)?.id).toBe(recording.id)
    expect(
      harness.raw(second.path).prepare('SELECT count(*) FROM schema_migrations').pluck().get(),
    ).toBe(bundled.length)
  })

  it('logs what it did without a path or a name', async () => {
    const { log, dir } = await harness.open()

    const text = JSON.stringify(log.records)
    expect(log.records.map((record) => record.msg)).toEqual([
      ...bundled.map(() => 'Applied a library migration'),
      'The library database is open',
    ])
    expect(log.records[bundled.length]?.data).toMatchObject({
      schemaVersion: bundled.length,
      migrated: bundled.length,
      journalMode: 'wal',
    })
    expect(text).not.toContain(dir)
    expect(text).not.toContain('library.db')
  })

  it('refuses a database that a newer version made, and leaves it alone', async () => {
    const dir = await harness.tempDir()
    const path = join(dir, 'library.db')
    const logger = rawMemoryLogger().logger
    openLibraryDatabase({ path, migrations: [one, two], logger }).close()
    const sizeBefore = statSync(path).size

    const error = thrown(() => openLibraryDatabase({ path, migrations: [one], logger }))

    expect(error.code).toBe('STO_E_DB_OPEN')
    expect(error.details).toEqual({ reason: 'newer-schema' })
    expect(error.message).toMatch(/newer version/)
    expect(error.message).not.toContain(dir)
    expect(readdirSync(dir).filter((name) => name.includes('corrupt'))).toEqual([])
    expect(statSync(path).size).toBe(sizeBefore)
    // The same database opens with the version that made it.
    openLibraryDatabase({ path, migrations: [one, two], logger }).close()
  })

  it('refuses a migration that was edited after it was applied', async () => {
    const dir = await harness.tempDir()
    const path = join(dir, 'library.db')
    const logger = rawMemoryLogger().logger
    openLibraryDatabase({ path, migrations: [one], logger }).close()

    const error = thrown(() =>
      openLibraryDatabase({
        path,
        migrations: [{ ...one, sql: 'CREATE TABLE one (x INTEGER, y TEXT);' }],
        logger,
      }),
    )

    expect(error.code).toBe('STO_E_DB_OPEN')
    expect(error.details).toEqual({ reason: 'changed' })
    expect(error.message).toMatch(/changed after it was applied/)
  })

  it('takes the same checksum for a file with Windows line endings', () => {
    expect(migrationChecksum('CREATE TABLE a (x);\r\nCREATE TABLE b (x);\r\n')).toBe(
      migrationChecksum('CREATE TABLE a (x);\nCREATE TABLE b (x);\n'),
    )
  })

  it('rolls back a migration that fails, all of it, and runs nothing after it', async () => {
    const dir = await harness.tempDir()
    const path = join(dir, 'library.db')
    const failing: Migration = {
      version: 2,
      name: 'half_done',
      sql: 'CREATE TABLE half (x INTEGER); INSERT INTO there_is_no_such_table VALUES (1);',
    }
    const never: Migration = { version: 3, name: 'never', sql: 'CREATE TABLE never (x INTEGER);' }

    const error = thrown(() =>
      openLibraryDatabase({
        path,
        migrations: [one, failing, never],
        logger: rawMemoryLogger().logger,
      }),
    )

    expect(error.code).toBe('STO_E_DB_OPEN')
    expect(error.details).toEqual({ reason: 'failed' })
    expect(error.cause).toMatchObject({ reason: 'failed' })
    expect((error.cause as Error).message).toContain('0002_half_done')
    const db = harness.raw(path)
    const tables = db
      .prepare<[], { name: string }>("SELECT name FROM sqlite_schema WHERE type = 'table'")
      .all()
      .map((row) => row.name)
    expect(tables).toContain('one')
    expect(tables).not.toContain('half')
    expect(tables).not.toContain('never')
    expect(db.prepare('SELECT version FROM schema_migrations').pluck().all()).toEqual([1])
    // A failed migration is not damage: nothing was set aside.
    expect(readdirSync(dir).filter((name) => name.includes('corrupt'))).toEqual([])
  })
})

describe('a file that cannot be trusted', () => {
  it('sets aside a file that is not a database and starts a new one', async () => {
    const dir = await harness.tempDir()
    const path = join(dir, 'library.db')
    writeFileSync(path, GARBAGE)
    const log = rawMemoryLogger()

    const library = openLibrary({ path, logger: log.logger, now: () => CLOCK_START })
    try {
      expect(library.info().recordings).toBe(0)
      expect(library.info().journalMode).toBe('wal')
      library.createRecording({ filePath: join(dir, 'a.webm') })
    } finally {
      library.close()
    }

    const backups = readdirSync(dir).filter((name) => name.startsWith('library.corrupt-'))
    expect(backups).toEqual(['library.corrupt-2026-11-28T12-00-00-000Z.db'])
    expect(statSync(join(dir, backups[0] ?? '')).size).toBe(GARBAGE.length)
    const record = log.records.find((entry) => entry.level === 'error')
    expect(record).toMatchObject({
      code: 'STO_E_DB_OPEN',
      msg: 'The library database is damaged: it was set aside and a new one is started',
      data: { backup: backups[0] },
    })
    expect(JSON.stringify(log.records)).not.toContain(dir)
  })

  it('moves the file and its log files out of the way under one name', async () => {
    const dir = await harness.tempDir()
    const path = join(dir, 'library.db')
    writeFileSync(path, 'main file')
    writeFileSync(`${path}-wal`, 'write-ahead log')
    writeFileSync(`${path}-shm`, 'shared memory')

    const target = setDatabaseAside(path, () => CLOCK_START)

    expect(basename(target)).toBe('library.corrupt-2026-11-28T12-00-00-000Z.db')
    expect(readdirSync(dir).sort()).toEqual([
      'library.corrupt-2026-11-28T12-00-00-000Z.db',
      'library.corrupt-2026-11-28T12-00-00-000Z.db-shm',
      'library.corrupt-2026-11-28T12-00-00-000Z.db-wal',
    ])
    expect(readFileSync(target, 'utf8')).toBe('main file')
    expect(readFileSync(`${target}-wal`, 'utf8')).toBe('write-ahead log')
    expect(readFileSync(`${target}-shm`, 'utf8')).toBe('shared memory')
  })

  it('moves only the files that are there', async () => {
    const dir = await harness.tempDir()
    const path = join(dir, 'library.db')
    writeFileSync(path, 'main file')

    setDatabaseAside(path, () => CLOCK_START)

    expect(readdirSync(dir)).toEqual(['library.corrupt-2026-11-28T12-00-00-000Z.db'])
  })

  it('does not let the log of the damaged file into the new database', async () => {
    const first = await harness.open()
    for (const name of ['a', 'b', 'c']) {
      first.library.createRecording({ filePath: first.file(`${name}.webm`) })
    }
    // The first three recordings go into the main file, the fourth stays in the `-wal` file, as
    // after a crash. A copy of the files while the database is open is what a crash leaves behind.
    harness.raw(first.path).pragma('wal_checkpoint(TRUNCATE)')
    first.library.createRecording({ filePath: first.file('d.webm') })
    const dir = await harness.tempDir()
    copyFileSync(first.path, join(dir, 'library.db'))
    copyFileSync(`${first.path}-wal`, join(dir, 'library.db-wal'))
    // Page 1 is not in the log, so SQLite reads it from the damaged main file.
    const fd = openSync(join(dir, 'library.db'), 'r+')
    writeSync(fd, Buffer.from('not sqlite!!!!!!!'))
    closeSync(fd)

    const second = await harness.open({ dir })

    // Had the old log stayed next to the new file, SQLite would have replayed it into it.
    expect(second.library.info().recordings).toBe(0)
    expect(harness.raw(second.path).pragma('quick_check', { simple: true })).toBe('ok')
    const backups = readdirSync(dir).filter((name) => name.startsWith('library.corrupt-'))
    expect(backups.some((name) => name.endsWith('.db'))).toBe(true)
  })

  it('keeps every damaged file it sets aside, even in the same millisecond', async () => {
    const dir = await harness.tempDir()
    const path = join(dir, 'library.db')
    const open = (): void => {
      writeFileSync(path, GARBAGE)
      openLibrary({ path, logger: rawMemoryLogger().logger, now: () => CLOCK_START }).close()
    }

    open()
    open()

    expect(readdirSync(dir).sort()).toEqual([
      'library.corrupt-2026-11-28T12-00-00-000Z-1.db',
      'library.corrupt-2026-11-28T12-00-00-000Z.db',
      'library.db',
    ])
  })

  it('sets aside a database that was cut short, which is damage that SQLite finds by itself', async () => {
    const first = await harness.open()
    first.library.createRecording({ filePath: first.file('a.webm') })
    first.library.close()
    truncateSync(first.path, Math.floor(statSync(first.path).size / 2))

    const second = await harness.open({ dir: first.dir })

    expect(second.library.info().recordings).toBe(0)
    expect(
      readdirSync(first.dir).filter((name) => name.startsWith('library.corrupt-')),
    ).toHaveLength(1)
  })

  it('opens an empty file as the new database it is, without setting anything aside', async () => {
    const dir = await harness.tempDir()
    writeFileSync(join(dir, 'library.db'), '')

    const { library } = await harness.open({ dir })

    expect(library.info().schemaVersion).toBe(bundled.length)
    expect(readdirSync(dir).filter((name) => name.includes('corrupt'))).toEqual([])
  })

  it('reports STO_E_DB_OPEN and leaves the file where it is when asked not to reset', async () => {
    const dir = await harness.tempDir()
    const path = join(dir, 'library.db')
    writeFileSync(path, GARBAGE)

    const error = thrown(() =>
      openLibraryDatabase({ path, logger: rawMemoryLogger().logger, onCorrupt: 'throw' }),
    )

    expect(error.code).toBe('STO_E_DB_OPEN')
    expect(error.details).toEqual({ reason: 'corrupt' })
    expect(error.message).not.toContain(dir)
    expect(readdirSync(dir)).toEqual(['library.db'])
    expect(statSync(path).size).toBe(GARBAGE.length)
  })

  it('reports a path that is a folder as STO_E_DB_OPEN, and does not call it damage', async () => {
    const dir = await harness.tempDir()
    const path = join(dir, 'library.db')
    mkdirSync(path)

    const error = thrown(() => openLibraryDatabase({ path, logger: rawMemoryLogger().logger }))

    expect(error.code).toBe('STO_E_DB_OPEN')
    expect(error.details).toEqual({ reason: 'other' })
    expect(readdirSync(dir)).toEqual(['library.db'])
    expect(statSync(path).isDirectory()).toBe(true)
  })

  it('tells damage from the failures that must not reset anything', () => {
    for (const code of [
      'SQLITE_NOTADB',
      'SQLITE_CORRUPT',
      'SQLITE_CORRUPT_VTAB',
      'SQLITE_CORRUPT_INDEX',
    ]) {
      expect(isCorruption(Object.assign(new Error('x'), { code })), code).toBe(true)
    }
    for (const code of [
      'SQLITE_BUSY',
      'SQLITE_LOCKED',
      'SQLITE_CANTOPEN',
      'SQLITE_READONLY',
      'SQLITE_PERM',
      'SQLITE_FULL',
      'SQLITE_IOERR',
      'SQLITE_CONSTRAINT_UNIQUE',
      'ENOENT',
    ]) {
      expect(isCorruption(Object.assign(new Error('x'), { code })), code).toBe(false)
    }
    expect(isCorruption(new Error('no code'))).toBe(false)
    expect(isCorruption(null)).toBe(false)
    expect(isCorruption('SQLITE_NOTADB')).toBe(false)
    expect(isCorruption({ code: 7 })).toBe(false)
  })
})
