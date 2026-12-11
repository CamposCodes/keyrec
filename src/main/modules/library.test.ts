import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary.
const electron = vi.hoisted(() => {
  const state = { userData: '' }
  return {
    state,
    app: {
      isPackaged: false,
      getPath: vi.fn((name: string): string => {
        if (name !== 'userData') throw new Error(`no path for ${name}`)
        return state.userData
      }),
    },
    dialog: { showErrorBox: vi.fn() },
  }
})

vi.mock('electron', () => ({ app: electron.app, dialog: electron.dialog }))

import { collectModules, DEFAULT_ORDER } from '../lifecycle'
import { defaultHub, type LogRecord } from '../log'
import { closeLibrary, getLibrary, LIBRARY_FILE, requireLibrary } from '../services/library'
import libraryModule from './library'

let dir: string
let records: LogRecord[]
let detach: () => void

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'keyrec-library-module-'))
  electron.state.userData = join(dir, 'user-data')
  records = []
  detach = defaultHub.addSink({
    write: (record) => {
      records.push(record)
    },
  })
})

afterEach(async () => {
  await libraryModule.dispose?.()
  closeLibrary()
  detach()
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

const databasePath = (): string => join(electron.state.userData, LIBRARY_FILE)

// The first test of each block pays for cold work that the default 5 s does not cover once the
// whole suite runs (dozens of forks on Windows, with the virus scanner reading every file a fork
// opens): the native better-sqlite3 binding, the migrations and a new WAL database on disk. It is
// quick once warm, so the blocks get the integration project's 30 s instead of the default.
describe('the library module', { timeout: 30_000 }, () => {
  it('is a main module that runs before the ones with the default order', () => {
    expect(libraryModule.name).toBe('library')
    expect(libraryModule.order).toBeLessThan(DEFAULT_ORDER)
    expect(collectModules({ './modules/library.ts': { default: libraryModule } })).toEqual([
      libraryModule,
    ])
  })

  it('opens library.db in the user data folder and makes it the library of the app', async () => {
    await libraryModule.ready?.()

    expect(existsSync(databasePath())).toBe(true)
    expect(getLibrary()?.info()).toMatchObject({
      path: databasePath(),
      schemaVersion: 1,
      journalMode: 'wal',
      recordings: 0,
    })
    expect(requireLibrary()).toBe(getLibrary())
  })

  it('makes the user data folder when it is not there yet', async () => {
    electron.state.userData = join(dir, 'does', 'not', 'exist', 'yet')

    await libraryModule.ready?.()

    expect(existsSync(databasePath())).toBe(true)
  })

  it('keeps what was written, from one start to the next', async () => {
    await libraryModule.ready?.()
    const recording = requireLibrary().createRecording({
      filePath: join(dir, 'a.webm'),
      title: 'kept',
    })
    await libraryModule.dispose?.()

    await libraryModule.ready?.()

    expect(requireLibrary().getRecording(recording.id)?.title).toBe('kept')
  })

  it('closes the database when the app quits, and forgets it', async () => {
    await libraryModule.ready?.()
    const service = requireLibrary()
    service.createRecording({ filePath: join(dir, 'a.webm') })
    expect(existsSync(`${databasePath()}-wal`)).toBe(true)

    await libraryModule.dispose?.()

    expect(getLibrary()).toBeUndefined()
    expect(() => service.listRecordings()).toThrow(/not open/i)
    // The log of the write-ahead journal is folded into the file when the last connection closes.
    expect(existsSync(`${databasePath()}-wal`)).toBe(false)
  })

  it('can be disposed without having started, and twice', async () => {
    await expect(Promise.resolve(libraryModule.dispose?.())).resolves.toBeUndefined()
    await libraryModule.ready?.()
    await libraryModule.dispose?.()
    await expect(Promise.resolve(libraryModule.dispose?.())).resolves.toBeUndefined()
  })

  it('sets a damaged file aside and starts with an empty library', async () => {
    mkdirSync(electron.state.userData, { recursive: true })
    writeFileSync(databasePath(), 'this is not a database '.repeat(500))

    await libraryModule.ready?.()

    expect(getLibrary()?.info().recordings).toBe(0)
    expect(
      readdirSync(electron.state.userData).filter((name) => name.startsWith('library.corrupt-')),
    ).toHaveLength(1)
    expect(records.find((record) => record.level === 'error')).toMatchObject({
      scope: 'library',
      code: 'STO_E_DB_OPEN',
    })
  })

  describe('when the library cannot be opened', () => {
    beforeEach(() => {
      // A folder where the file should be: not damage, and not something to replace.
      mkdirSync(databasePath(), { recursive: true })
    })

    it('does not stop the app: ready returns, and the failure is logged with its code', async () => {
      await expect(Promise.resolve(libraryModule.ready?.())).resolves.toBeUndefined()

      const failure = records.find((record) => record.level === 'error')
      expect(failure).toMatchObject({
        scope: 'library',
        code: 'STO_E_DB_OPEN',
        msg: 'The library could not be opened: recordings and transcripts will not be listed',
      })
      expect(getLibrary()).toBeUndefined()
    })

    it('leaves requireLibrary to say STO_E_DB_OPEN to whoever needs the library', async () => {
      await libraryModule.ready?.()

      expect(() => requireLibrary()).toThrow(expect.objectContaining({ code: 'STO_E_DB_OPEN' }))
    })

    it('does not touch what is in the way', async () => {
      await libraryModule.ready?.()

      expect(readdirSync(electron.state.userData)).toEqual([LIBRARY_FILE])
    })
  })
})
