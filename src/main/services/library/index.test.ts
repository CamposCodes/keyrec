import Database from 'better-sqlite3'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isKeyrecError } from '../../../shared/errors'
import { createMemoryLogger } from '../../log'
import {
  closeLibrary,
  getLibrary,
  LIBRARY_FILE,
  MEMORY,
  openLibrary,
  requireLibrary,
  setActiveLibrary,
  type Migration,
} from './index'

// The entry point of the library services: the service that is open for the whole app, and opening
// one.

function open(): ReturnType<typeof openLibrary> {
  return openLibrary({ path: MEMORY, logger: createMemoryLogger('library').logger })
}

afterEach(() => {
  closeLibrary()
  vi.restoreAllMocks()
})

describe('the active library', () => {
  it('is not there until one is set, and requireLibrary then says STO_E_DB_OPEN', () => {
    expect(getLibrary()).toBeUndefined()

    let thrown: unknown
    try {
      requireLibrary()
    } catch (error) {
      thrown = error
    }

    expect(isKeyrecError(thrown)).toBe(true)
    expect(thrown).toMatchObject({ code: 'STO_E_DB_OPEN' })
    expect((thrown as Error).message).toMatch(/not open/)
  })

  it('is the service that was set, for getLibrary and requireLibrary alike', () => {
    const service = open()

    setActiveLibrary(service)

    expect(getLibrary()).toBe(service)
    expect(requireLibrary()).toBe(service)
  })

  it('is closed and forgotten by closeLibrary, which can be called again', () => {
    const service = open()
    setActiveLibrary(service)

    closeLibrary()
    closeLibrary()

    expect(getLibrary()).toBeUndefined()
    expect(() => requireLibrary()).toThrow(expect.objectContaining({ code: 'STO_E_DB_OPEN' }))
    expect(() => service.listRecordings()).toThrow(/not open/i)
  })

  it('can be replaced, and setActiveLibrary(undefined) forgets it without closing it', () => {
    const first = open()
    const second = open()

    setActiveLibrary(first)
    setActiveLibrary(second)
    expect(requireLibrary()).toBe(second)
    setActiveLibrary(undefined)

    expect(getLibrary()).toBeUndefined()
    expect(first.listRecordings()).toEqual({ items: [], total: 0, totalBytes: 0 })
    first.close()
    second.close()
  })
})

describe('openLibrary', () => {
  it('gives a working service on a database, and does not make it the active one', () => {
    const service = open()

    const recording = service.createRecording({ filePath: join(process.cwd(), 'a.webm') })

    expect(service.getRecording(recording.id)).toEqual(recording)
    expect(getLibrary()).toBeUndefined()
    service.close()
  })

  it('names the database file', () => {
    expect(LIBRARY_FILE).toBe('library.db')
  })

  it('closes the database again when the service cannot be made on it', () => {
    const close = vi.spyOn(Database.prototype, 'close')
    // A migration that makes none of the tables that the service prepares its statements on.
    const migrations: Migration[] = [
      { version: 1, name: 'unrelated', sql: 'CREATE TABLE other (x);' },
    ]

    expect(() =>
      openLibrary({ path: MEMORY, migrations, logger: createMemoryLogger('library').logger }),
    ).toThrow(/no such table/)

    expect(close).toHaveBeenCalledTimes(1)
  })
})
