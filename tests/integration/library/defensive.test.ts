import Database from 'better-sqlite3'
import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openLibraryDatabase } from '../../../src/main/services/library'
import { isKeyrecError, type KeyrecError } from '../../../src/shared/errors'
import { CLOCK_START, rawMemoryLogger, useLibraryHarness } from './helpers'

// What the library does when the database is not what the service would have written, and when the
// system under it misbehaves: a value it does not know, a check that fails, a pragma that is refused.

const harness = useLibraryHarness()

afterEach(() => {
  vi.restoreAllMocks()
})

/** Makes the next `db.pragma(source)` answer `answer` instead of asking SQLite, once or always. */
function answerPragma(source: string, answer: unknown, { once = false } = {}): void {
  const original = Database.prototype.pragma
  let used = false
  vi.spyOn(Database.prototype, 'pragma').mockImplementation(function (
    this: Database.Database,
    command: string,
    options?: Database.PragmaOptions,
  ) {
    if (command === source && !(once && used)) {
      used = true
      return answer
    }
    return original.call(this, command, options)
  })
}

function failPragma(source: string): void {
  const original = Database.prototype.pragma
  vi.spyOn(Database.prototype, 'pragma').mockImplementation(function (
    this: Database.Database,
    command: string,
    options?: Database.PragmaOptions,
  ) {
    if (command === source) throw new Error(`refused: ${source}`)
    return original.call(this, command, options)
  })
}

describe('a database that something else wrote', () => {
  it('shows a source kind it does not know as none, and leaves out a track it does not know', async () => {
    const h = await harness.open()
    const recording = h.library.createRecording({
      filePath: h.file('a.webm'),
      sourceKind: 'screen',
    })

    harness
      .raw(h.path)
      .prepare('UPDATE recordings SET source_kind = ?, audio_tracks = ? WHERE id = ?')
      .run('hologram', JSON.stringify(['mic', 'phone', 7, null]), recording.id)

    expect(h.library.getRecording(recording.id)).toMatchObject({
      sourceKind: null,
      audioTracks: ['mic'],
    })
  })

  it('reads tracks that are not JSON, or not a list, as none', async () => {
    const h = await harness.open()
    const a = h.library.createRecording({ filePath: h.file('a.webm'), audioTracks: ['mic'] })
    const b = h.library.createRecording({ filePath: h.file('b.webm'), audioTracks: ['mic'] })
    const db = harness.raw(h.path)
    // The schema forbids both, so the check is switched off on this connection to write them.
    db.pragma('ignore_check_constraints = ON')
    db.prepare('UPDATE recordings SET audio_tracks = ? WHERE id = ?').run('not json at all', a.id)
    db.prepare('UPDATE recordings SET audio_tracks = ? WHERE id = ?').run('{"mic":true}', b.id)

    expect(h.library.getRecording(a.id)?.audioTracks).toEqual([])
    expect(h.library.getRecording(b.id)?.audioTracks).toEqual([])
  })

  it('refuses to guess at a recording status that is none of the four', async () => {
    const h = await harness.open()
    const recording = h.library.createRecording({ filePath: h.file('a.webm') })
    const db = harness.raw(h.path)
    db.pragma('ignore_check_constraints = ON')
    db.prepare('UPDATE recordings SET status = ? WHERE id = ?').run('archived', recording.id)

    expect(() => h.library.getRecording(recording.id)).toThrow(
      /unexpected recording status: archived/,
    )
    expect(() => h.library.listRecordings()).not.toThrow() // `archived` is not in the default filter
    expect(() => h.library.listRecordings({ status: ['finalized'] })).not.toThrow()
  })

  it('refuses to guess at a transcript status that is neither done nor error', async () => {
    const h = await harness.open()
    const recording = h.library.createRecording({ filePath: h.file('a.webm') })
    h.library.saveTranscript(recording.id, {
      model: 'base',
      segments: [{ startMs: 0, endMs: 1, text: 'words' }],
    })
    const db = harness.raw(h.path)
    db.pragma('ignore_check_constraints = ON')
    db.prepare('UPDATE transcripts SET status = ? WHERE recording_id = ?').run('half', recording.id)

    expect(() => h.library.getTranscriptInfo(recording.id)).toThrow(
      /unexpected transcript status: half/,
    )
    expect(() => h.library.getRecording(recording.id)).toThrow(/unexpected transcript status: half/)
  })

  it('shows the meta of a history entry that is not JSON as none', async () => {
    const h = await harness.open()
    const db = harness.raw(h.path)
    db.pragma('ignore_check_constraints = ON')
    db.prepare(
      "INSERT INTO history (ts, event, meta_json) VALUES (1, 'odd.entry', '{not json')",
    ).run()

    expect(h.library.listHistory()[0]).toMatchObject({ event: 'odd.entry', meta: null })
  })
})

describe('when SQLite or the disk does not do what is asked', () => {
  it('says so in the log and goes on when write-ahead logging is refused', async () => {
    answerPragma('journal_mode = WAL', 'delete')

    const h = await harness.open()

    const warning = h.log.records.find((record) => record.level === 'warn')
    expect(warning).toMatchObject({
      msg: 'The library database could not turn on write-ahead logging',
      data: { journalMode: 'delete' },
    })
    expect(h.library.info().journalMode).toBe('delete')
    expect(h.library.createRecording({ filePath: h.file('a.webm') }).id).toBe('rec-001')
  })

  it('does not call the journal mode of a memory database a problem', () => {
    const memory = rawMemoryLogger()

    openLibraryDatabase({ path: ':memory:', logger: memory.logger }).close()

    expect(memory.records.filter((record) => record.level === 'warn')).toEqual([])
  })

  it('treats a failed integrity check like damage: sets the file aside and starts again', async () => {
    const first = await harness.open()
    first.library.createRecording({ filePath: first.file('a.webm') })
    first.library.close()
    answerPragma('quick_check', 'row 3 missing from index recordings_created_at', { once: true })

    const second = await harness.open({ dir: first.dir })

    expect(second.library.info().recordings).toBe(0)
    expect(
      readdirSync(first.dir).filter((name) => name.startsWith('library.corrupt-')),
    ).toHaveLength(1)
    const failure = second.log.records.find((record) => record.level === 'error')
    expect(failure?.code).toBe('STO_E_DB_OPEN')
  })

  it('reports the failure of a migration after a reset, with its reason, and keeps the damaged file', async () => {
    const dir = await harness.tempDir()
    const path = join(dir, 'library.db')
    writeFileSync(path, 'This is not a SQLite database. '.repeat(300))
    const broken = { version: 1, name: 'broken', sql: 'CREATE TABLE a (x); SELECT * FROM nowhere;' }

    let error: KeyrecError | undefined
    try {
      openLibraryDatabase({
        path,
        migrations: [broken],
        logger: rawMemoryLogger().logger,
        now: () => CLOCK_START,
      })
    } catch (thrown) {
      if (isKeyrecError(thrown)) error = thrown
    }

    expect(error?.code).toBe('STO_E_DB_OPEN')
    expect(error?.details).toEqual({ reason: 'failed' })
    expect(readdirSync(dir).filter((name) => name.startsWith('library.corrupt-'))).toHaveLength(1)
  })

  it('closes the database even when the last optimization is refused, and says so', async () => {
    const h = await harness.open()
    h.library.createRecording({ filePath: h.file('a.webm') })
    failPragma('optimize')

    expect(() => {
      h.library.close()
    }).not.toThrow()

    expect(h.log.records.find((record) => record.level === 'warn')).toMatchObject({
      msg: 'The library database could not be optimized before closing',
    })
    expect(() => h.library.listRecordings()).toThrow(/not open/i)
    // Nothing is left holding the file: another connection finds the recording.
    expect(harness.raw(h.path).prepare('SELECT count(*) FROM recordings').pluck().get()).toBe(1)
  })
})
