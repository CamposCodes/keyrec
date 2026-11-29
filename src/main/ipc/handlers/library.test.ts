import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary.
const electron = vi.hoisted(() => ({
  ipcMain: { handle: vi.fn(), removeHandler: vi.fn() },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}))

vi.mock('electron', () => ({ ipcMain: electron.ipcMain, BrowserWindow: electron.BrowserWindow }))

import { createMemoryLogger } from '../../log'
import { startIpcRouter, type InvokeEventLike, type IpcLogger, type IpcRouter } from '../router'
import { APP_ORIGIN } from '../../security/protocol'
import { buildRegistry, decodeIpcError, IpcError } from '../../../shared/ipc/core'
import * as libraryDomain from '../../../shared/ipc/library'
import {
  MEMORY,
  openLibrary,
  setActiveLibrary,
  closeLibrary,
  type LibraryService,
} from '../../services/library'
import handlers from './library'

// The handlers of the `library` domain (STO-02), run the way production runs them: through the router
// (the sender is checked, the request is parsed, the response is checked against its schema), with a
// real library on an in-memory database behind them.

const registry = buildRegistry({ './library.ts': libraryDomain.contract })
const APP_URL = `${APP_ORIGIN}/index.html`
const dir = join(process.cwd(), 'recordings')

type Listener = (event: InvokeEventLike, ...args: unknown[]) => Promise<unknown>

let router: IpcRouter | undefined
let listeners: Map<string, Listener>
let library: LibraryService
let logger: { warn: Mock<IpcLogger['warn']>; error: Mock<IpcLogger['error']> }

function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
  const listener = listeners.get(channel)
  if (listener === undefined) throw new Error(`no handler for ${channel}`)
  return listener({ sender: { id: 1 }, senderFrame: { url: APP_URL } }, ...args)
}

async function failure(call: Promise<unknown>): Promise<IpcError> {
  try {
    await call
  } catch (error) {
    if (error instanceof IpcError) return error
    throw error
  }
  throw new Error('the call did not reject')
}

beforeEach(async () => {
  listeners = new Map()
  logger = { warn: vi.fn<IpcLogger['warn']>(), error: vi.fn<IpcLogger['error']>() }
  router = await startIpcRouter({
    registry,
    handlerFiles: { './handlers/library.ts': () => Promise.resolve({ default: handlers }) },
    ipc: {
      handle: (channel, listener) => {
        listeners.set(channel, listener)
      },
      removeHandler: (channel) => {
        listeners.delete(channel)
      },
    },
    logger,
    trustedOrigins: [APP_ORIGIN],
    windows: () => [],
  })
  library = openLibrary({
    path: MEMORY,
    logger: createMemoryLogger('library').logger,
    newId: (() => {
      let n = 0
      return () => `rec-${String(++n).padStart(3, '0')}`
    })(),
  })
  setActiveLibrary(library)
})

afterEach(() => {
  router?.dispose()
  router = undefined
  closeLibrary()
})

function addTalk(title: string, text: string, createdAt: number): string {
  const recording = library.createRecording({
    filePath: join(dir, title, 'video.webm'),
    title,
    createdAt,
    audioTracks: ['mic'],
  })
  library.saveTranscript(recording.id, {
    model: 'base',
    language: 'en',
    segments: [{ startMs: 0, endMs: 1_000, text }],
  })
  return recording.id
}

describe('the library handlers', () => {
  it('answer on the three channels of the contract', () => {
    expect(router?.channels).toEqual(['library.list', 'library.get', 'library.search'])
  })

  describe('library.list', () => {
    it('lists the recordings newest first, with a name of file and no path', async () => {
      addTalk('older', 'first talk', 100)
      addTalk('newer', 'second talk', 200)

      const answer = await invoke('library.list')

      expect(answer).toMatchObject({ total: 2, items: [{ title: 'newer' }, { title: 'older' }] })
      expect((answer as { items: { fileName: string }[] }).items[0]?.fileName).toBe('video.webm')
      expect(JSON.stringify(answer)).not.toContain(dir)
      expect(JSON.stringify(answer)).not.toContain('filePath')
    })

    it('takes the paging and the filters of the request', async () => {
      for (let n = 1; n <= 5; n += 1) addTalk(`talk-${n}`, 'words', n * 100)

      const page = (await invoke('library.list', { limit: 2, offset: 1, order: 'oldest' })) as {
        items: { title: string }[]
        total: number
      }
      const ranged = (await invoke('library.list', { createdFrom: 200, createdBefore: 400 })) as {
        items: { title: string }[]
      }

      expect(page.items.map((item) => item.title)).toEqual(['talk-2', 'talk-3'])
      expect(page.total).toBe(5)
      expect(ranged.items.map((item) => item.title)).toEqual(['talk-3', 'talk-2'])
    })

    it('never lists a deleted recording, and refuses a request that asks for them', async () => {
      const gone = addTalk('gone', 'words', 100)
      addTalk('kept', 'words', 200)
      library.deleteRecording(gone)

      expect(await invoke('library.list')).toMatchObject({ total: 1, items: [{ title: 'kept' }] })
      const error = await failure(invoke('library.list', { status: ['deleted'] }))
      expect(error.code).toBe('IPC_E_PAYLOAD')
    })

    it('is an empty page for an empty library', async () => {
      expect(await invoke('library.list')).toEqual({ items: [], total: 0 })
    })

    it('refuses a request that does not fit its schema, before it reaches the library', async () => {
      const spy = vi.spyOn(library, 'listRecordings')

      for (const request of [
        { limit: 0 },
        { limit: 201 },
        { status: [] },
        { extra: 1 },
        'all',
        null,
      ]) {
        const error = await failure(invoke('library.list', request))
        expect(error.code, JSON.stringify(request)).toBe('IPC_E_PAYLOAD')
      }
      expect(spy).not.toHaveBeenCalled()
    })
  })

  describe('library.get', () => {
    it('answers one recording with the facts of its transcript', async () => {
      const id = addTalk('talk', 'one two three', 100)

      expect(await invoke('library.get', { id })).toMatchObject({
        id,
        title: 'talk',
        fileName: 'video.webm',
        audioTracks: ['mic'],
        transcript: { status: 'done', model: 'base', language: 'en', wordCount: 3 },
      })
    })

    it('answers null for a recording that is not there, and for one that was deleted', async () => {
      const id = addTalk('gone', 'words', 100)
      library.deleteRecording(id)

      expect(await invoke('library.get', { id: 'nope' })).toBeNull()
      expect(await invoke('library.get', { id })).toBeNull()
    })

    it('refuses an id that is not an id', async () => {
      for (const request of [{ id: '../x' }, { id: '' }, {}, undefined]) {
        const error = await failure(invoke('library.get', request))
        expect(error.code, JSON.stringify(request)).toBe('IPC_E_PAYLOAD')
      }
    })
  })

  describe('library.search', () => {
    it('answers the recordings that match, each with the pieces of its quotation', async () => {
      addTalk('launch', 'The launch budget was approved.', 100)
      addTalk('other', 'Nothing here.', 200)

      const answer = (await invoke('library.search', { query: 'budget' })) as {
        hits: { recording: { title: string }; snippet: { text: string; match: boolean }[] }[]
        hasMore: boolean
      }

      expect(answer.hasMore).toBe(false)
      expect(answer.hits).toHaveLength(1)
      expect(answer.hits[0]?.recording.title).toBe('launch')
      expect(answer.hits[0]?.snippet).toEqual([
        { text: 'The launch ', match: false },
        { text: 'budget', match: true },
        { text: ' was approved.', match: false },
      ])
      expect(JSON.stringify(answer)).not.toContain(dir)
    })

    it('pages, and says whether there is another page', async () => {
      for (let n = 1; n <= 3; n += 1) addTalk(`talk-${n}`, 'shared topic', n)

      const first = (await invoke('library.search', { query: 'topic', limit: 2 })) as {
        hits: unknown[]
        hasMore: boolean
      }
      const second = (await invoke('library.search', { query: 'topic', limit: 2, offset: 2 })) as {
        hits: unknown[]
        hasMore: boolean
      }

      expect([first.hits.length, first.hasMore]).toEqual([2, true])
      expect([second.hits.length, second.hasMore]).toEqual([1, false])
    })

    it('answers nothing for a text with no word, and does not fail on the query language', async () => {
      addTalk('a', 'The budget and the plan.', 100)

      expect(await invoke('library.search', { query: '' })).toEqual({ hits: [], hasMore: false })
      expect(await invoke('library.search', { query: '"( OR AND -*' })).toEqual({
        hits: [],
        hasMore: false,
      })
      expect(await invoke('library.search', { query: 'budget OR plan' })).toEqual({
        hits: [],
        hasMore: false,
      })
    })

    it('refuses a query that is too long, and a limit that is out of range', async () => {
      for (const request of [
        { query: 'x'.repeat(201) },
        { query: 'x', limit: 101 },
        { query: 'x', offset: -1 },
        {},
      ]) {
        const error = await failure(invoke('library.search', request))
        expect(error.code, JSON.stringify(request)).toBe('IPC_E_PAYLOAD')
      }
    })
  })

  describe('while the library is not open', () => {
    it('answers STO_E_DB_OPEN, with the code the renderer reads, on every channel', async () => {
      closeLibrary()

      for (const [channel, request] of [
        ['library.list', undefined],
        ['library.get', { id: 'abc' }],
        ['library.search', { query: 'abc' }],
      ] as const) {
        const error = await failure(invoke(channel, request))
        expect(error.code, channel).toBe('STO_E_DB_OPEN')
        expect(decodeIpcError(error)?.code).toBe('STO_E_DB_OPEN')
      }
      // A coded failure is logged as a warning, and is not the "unexpected handler error" of a bug.
      expect(logger.error).not.toHaveBeenCalled()
    })

    it('recovers when a library is set again', async () => {
      closeLibrary()
      await failure(invoke('library.list'))

      setActiveLibrary(openLibrary({ path: MEMORY, logger: createMemoryLogger('library').logger }))

      expect(await invoke('library.list')).toEqual({ items: [], total: 0 })
    })
  })

  it('refuse a call from a page that is not the app, as every channel does', async () => {
    const listener = listeners.get('library.list')

    await expect(
      listener?.({ sender: { id: 1 }, senderFrame: { url: 'https://example.com/' } }),
    ).rejects.toMatchObject({ code: 'IPC_E_SENDER' })
    await expect(listener?.({ sender: { id: 1 }, senderFrame: null })).rejects.toMatchObject({
      code: 'IPC_E_SENDER',
    })
  })
})
