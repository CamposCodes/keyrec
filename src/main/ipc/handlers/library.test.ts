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
import {
  createPathsService,
  setPathsService,
  type PathsService,
  type ShellActions,
} from '../../services/paths'
import { MemoryFiles, createFakeShell } from '../../services/paths.testkit'
import { CallLog } from '../../testing/log'
import { installShellSeam } from '../../testing/seams/shell'
import { clearRecovered, noteRecovered } from '../../capture/recovery-notice'
import handlers from './library'

// The handlers of the `library` domain (STO-02, and STO-03 for open, reveal and trash), run the way
// production runs them: through the router (the sender is checked, the request is parsed, the response is
// checked against its schema), with a real library on an in-memory database behind them. The actions on
// files go through a PathsService over a file system in memory and a fake `shell`; the same flows on the
// real file system are in tests/integration/paths.

const registry = buildRegistry({ './library.ts': libraryDomain.contract })
const APP_URL = `${APP_ORIGIN}/index.html`
const dir = join(process.cwd(), 'recordings')

type Listener = (event: InvokeEventLike, ...args: unknown[]) => Promise<unknown>

let router: IpcRouter | undefined
let listeners: Map<string, Listener>
let library: LibraryService
let logger: { warn: Mock<IpcLogger['warn']>; error: Mock<IpcLogger['error']> }
let files: MemoryFiles
let shell: ReturnType<typeof createFakeShell>

const HOME = process.platform === 'win32' ? 'C:\\Users\\nobody' : '/home/nobody'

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

  files = new MemoryFiles(process.platform)
  shell = createFakeShell()
  // What the system does when it works: a file that is moved to the trash is not there any more.
  shell.trashItem.mockImplementation((path) => files.remove(path))
  setPathsService(pathsOver(shell))
})

afterEach(() => {
  router?.dispose()
  router = undefined
  closeLibrary()
  setPathsService(undefined)
  clearRecovered()
})

/** A PathsService whose library folder is `dir`, over the file system in memory and the given shell. */
function pathsOver(actions: ShellActions): PathsService {
  return createPathsService({
    platform: process.platform,
    files,
    shell: actions,
    outputDirSetting: () => dir,
    videosDir: () => join(HOME, 'Videos'),
    homeDir: () => HOME,
    userDataDir: () => join(HOME, 'userData'),
    logger: createMemoryLogger('paths').logger,
  })
}

/**
 * A recording with the three files that the library holds for one, which exist in the file system in
 * memory: the video, a thumbnail and the transcript.json of a finished transcript.
 */
function addFullTalk(title: string): { id: string; video: string; thumb: string; json: string } {
  const video = join(dir, title, 'video.webm')
  const thumb = join(dir, title, 'thumb.jpg')
  const json = join(dir, title, 'transcript.json')
  files.addFile(video, 'video bytes').addFile(thumb, 'jpeg bytes').addFile(json, '{}')
  const recording = library.createRecording({
    filePath: video,
    thumbPath: thumb,
    title,
    audioTracks: ['mic'],
  })
  library.saveTranscript(recording.id, {
    model: 'base',
    language: 'en',
    jsonPath: json,
    segments: [{ startMs: 0, endMs: 1_000, text: 'hello' }],
  })
  return { id: recording.id, video, thumb, json }
}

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
  it('answer on the eight channels of the contract', () => {
    expect(router?.channels).toEqual([
      'library.list',
      'library.get',
      'library.search',
      'library.open',
      'library.reveal',
      'library.trash',
      'library.takeRecovered',
      'library.discardRecovered',
    ])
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

    it('counts and sizes every recording that matches, not only the page (totalCount, totalBytes)', async () => {
      for (let n = 1; n <= 5; n += 1) {
        library.createRecording({
          filePath: join(dir, `sized-${String(n)}`, 'video.webm'),
          createdAt: n * 100,
          fileSize: n * 1_000,
        })
      }
      const gone = library.createRecording({
        filePath: join(dir, 'gone', 'video.webm'),
        fileSize: 1_000_000,
      })
      library.deleteRecording(gone.id)

      const page = await invoke('library.list', { limit: 2 })
      const ranged = await invoke('library.list', { createdFrom: 200, createdBefore: 400 })

      expect(page).toMatchObject({ total: 5, totalCount: 5, totalBytes: 15_000 })
      expect((page as { items: unknown[] }).items).toHaveLength(2)
      expect(ranged).toMatchObject({ totalCount: 2, totalBytes: 5_000 })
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
      expect(await invoke('library.list')).toEqual({
        items: [],
        total: 0,
        totalCount: 0,
        totalBytes: 0,
      })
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

  describe('library.open', () => {
    it('opens the file of the recording in the system, and says that it was opened', async () => {
      const talk = addFullTalk('talk')

      expect(await invoke('library.open', { id: talk.id })).toEqual({ opened: true })

      expect(shell.openPath).toHaveBeenCalledExactlyOnceWith(talk.video)
    })

    it('says opened: false when the system says that it could not, and rejects nothing', async () => {
      const talk = addFullTalk('talk')
      shell.openPath.mockResolvedValueOnce('There is no application for this file')

      expect(await invoke('library.open', { id: talk.id })).toEqual({ opened: false })
    })

    it('takes the file from the library, so that a page cannot choose it', async () => {
      const talk = addFullTalk('talk')
      files.addFile(join(dir, 'other', 'video.webm'), 'x')

      for (const request of [
        { id: talk.id, path: join(dir, 'other', 'video.webm') },
        { id: talk.id, filePath: join(dir, 'other', 'video.webm') },
        { path: join(dir, 'other', 'video.webm') },
      ]) {
        const error = await failure(invoke('library.open', request))
        expect(error.code, JSON.stringify(request)).toBe('IPC_E_PAYLOAD')
      }
      expect(shell.openPath).not.toHaveBeenCalled()
    })

    it('answers STO_E_FILE_MISSING for a recording that is not there, and for one that was deleted', async () => {
      const talk = addFullTalk('talk')
      library.deleteRecording(talk.id)

      for (const id of ['nope', talk.id]) {
        const error = await failure(invoke('library.open', { id }))
        expect(error.code, id).toBe('STO_E_FILE_MISSING')
      }
      expect(shell.openPath).not.toHaveBeenCalled()
    })

    it('answers STO_E_FILE_MISSING when the file of the recording is gone', async () => {
      const talk = addFullTalk('talk')
      await files.remove(talk.video)

      const error = await failure(invoke('library.open', { id: talk.id }))

      expect(error.code).toBe('STO_E_FILE_MISSING')
      expect(decodeIpcError(error)?.code).toBe('STO_E_FILE_MISSING')
      expect(shell.openPath).not.toHaveBeenCalled()
    })

    it('answers STO_E_PATH_OUTSIDE_ROOT for a file that is not in a library folder', async () => {
      const outside = join(HOME, 'Documents', 'video.webm')
      files.addFile(outside, 'x')
      const recording = library.createRecording({ filePath: outside, title: 'elsewhere' })

      const error = await failure(invoke('library.open', { id: recording.id }))

      expect(error.code).toBe('STO_E_PATH_OUTSIDE_ROOT')
      expect(shell.openPath).not.toHaveBeenCalled()
    })

    it('answers STO_E_PATH_INVALID for a file of a type that would run, wherever it is', async () => {
      const program = join(dir, 'tricky', 'video.exe')
      files.addFile(program, 'MZ')
      const recording = library.createRecording({ filePath: program, title: 'tricky' })

      const error = await failure(invoke('library.open', { id: recording.id }))

      expect(error.code).toBe('STO_E_PATH_INVALID')
      expect(shell.openPath).not.toHaveBeenCalled()
    })

    it('never puts a path in what it answers, or in what it says when it fails', async () => {
      const talk = addFullTalk('talk')
      const missing = library.createRecording({ filePath: join(dir, 'gone', 'video.webm') })

      const answer = JSON.stringify(await invoke('library.open', { id: talk.id }))
      const error = await failure(invoke('library.open', { id: missing.id }))

      expect(answer).not.toContain(dir)
      expect(error.message).not.toContain(dir)
      expect(error.message).not.toContain('gone')
    })
  })

  describe('library.reveal', () => {
    it('shows the file of the recording in the file manager', async () => {
      const talk = addFullTalk('talk')

      expect(await invoke('library.reveal', { id: talk.id })).toBeUndefined()

      expect(shell.showItemInFolder).toHaveBeenCalledExactlyOnceWith(talk.video)
    })

    it('shows a file of any type, because showing a file runs nothing', async () => {
      const program = join(dir, 'tricky', 'video.exe')
      files.addFile(program, 'MZ')
      const recording = library.createRecording({ filePath: program, title: 'tricky' })

      await invoke('library.reveal', { id: recording.id })

      expect(shell.showItemInFolder).toHaveBeenCalledExactlyOnceWith(program)
    })

    it('fails as open does: no such recording, a file that is gone, a file outside the folders', async () => {
      const talk = addFullTalk('talk')
      await files.remove(talk.video)
      const outside = join(HOME, 'Documents', 'video.webm')
      files.addFile(outside, 'x')
      const elsewhere = library.createRecording({ filePath: outside, title: 'elsewhere' })

      expect((await failure(invoke('library.reveal', { id: 'nope' }))).code).toBe(
        'STO_E_FILE_MISSING',
      )
      expect((await failure(invoke('library.reveal', { id: talk.id }))).code).toBe(
        'STO_E_FILE_MISSING',
      )
      expect((await failure(invoke('library.reveal', { id: elsewhere.id }))).code).toBe(
        'STO_E_PATH_OUTSIDE_ROOT',
      )
      expect(shell.showItemInFolder).not.toHaveBeenCalled()
    })

    it('refuses a request that carries a path', async () => {
      const talk = addFullTalk('talk')

      const error = await failure(invoke('library.reveal', { id: talk.id, path: talk.video }))

      expect(error.code).toBe('IPC_E_PAYLOAD')
      expect(shell.showItemInFolder).not.toHaveBeenCalled()
    })
  })

  describe('library.discardRecovered', () => {
    /** A recording that the recovery of this run brought back, with what the crash left beside it. */
    function addRecovered(title: string): { id: string; files: string[] } {
      const session = join(dir, title)
      const names = ['video.part.webm', 'audio.part.webm', 'manifest.json', 'audio-16k.wav']
      for (const name of names) files.addFile(join(session, name), 'x')
      const talk = addFullTalk(title)
      noteRecovered([
        {
          dir: session,
          recovered: true,
          videoPath: talk.video,
          wavPath: join(session, 'audio-16k.wav'),
          durationMs: 8_000,
          truncated: true,
          recordingId: talk.id,
        },
      ])
      return {
        id: talk.id,
        files: [talk.video, talk.thumb, talk.json, ...names.map((name) => join(session, name))],
      }
    }

    it('moves the partial and what the recovery made of it to the trash, and drops the recording', async () => {
      const recovered = addRecovered('crash')
      const kept = addTalk('kept', 'words', 500)

      expect(await invoke('library.discardRecovered', { id: recovered.id })).toBeUndefined()

      expect(shell.trashItem.mock.calls.map(([path]) => path).sort()).toEqual(
        recovered.files.sort(),
      )
      expect(files.tree()).toEqual([])
      expect(await invoke('library.get', { id: recovered.id })).toBeNull()
      expect(await invoke('library.list')).toMatchObject({ total: 1, items: [{ id: kept }] })
    })

    it('refuses a recording that this run did not recover, and leaves its files', async () => {
      const talk = addFullTalk('older')

      const error = await failure(invoke('library.discardRecovered', { id: talk.id }))

      expect(error.code).toBe('STO_E_FILE_MISSING')
      expect(shell.trashItem).not.toHaveBeenCalled()
      expect(await invoke('library.get', { id: talk.id })).not.toBeNull()
    })

    it('discards once: a second call finds no such recording', async () => {
      const recovered = addRecovered('crash')
      await invoke('library.discardRecovered', { id: recovered.id })

      const error = await failure(invoke('library.discardRecovered', { id: recovered.id }))

      expect(error.code).toBe('STO_E_FILE_MISSING')
    })
  })

  describe('library.trash', () => {
    it('moves the video, the thumbnail and the transcript.json to the trash, and takes the recording out of the library', async () => {
      const talk = addFullTalk('talk')
      const kept = addTalk('kept', 'words', 500)

      expect(await invoke('library.trash', { id: talk.id })).toBeUndefined()

      expect(shell.trashItem.mock.calls.map(([path]) => path)).toEqual([
        talk.video,
        talk.thumb,
        talk.json,
      ])
      expect(files.tree()).toEqual([])
      expect(await invoke('library.get', { id: talk.id })).toBeNull()
      expect(await invoke('library.list')).toMatchObject({ total: 1, items: [{ id: kept }] })
      expect(await invoke('library.search', { query: 'hello' })).toEqual({
        hits: [],
        hasMore: false,
      })
    })

    it('leaves an entry in the history of the library, and a tombstone that no channel shows', async () => {
      const talk = addFullTalk('talk')

      await invoke('library.trash', { id: talk.id })

      expect(library.listHistory({ recordingId: talk.id }).map((entry) => entry.event)).toContain(
        'recording.deleted',
      )
      expect(library.getRecording(talk.id, { includeDeleted: true })?.status).toBe('deleted')
    })

    it('does not delete for good: nothing but the trash is asked', async () => {
      const talk = addFullTalk('talk')
      // A trash that keeps what it is given, as the real one does.
      shell.trashItem.mockImplementation(() => Promise.resolve())

      await invoke('library.trash', { id: talk.id })

      expect(files.tree().sort()).toEqual([talk.video, talk.thumb, talk.json].sort())
      expect(files.journal.filter((line) => line.startsWith('remove'))).toEqual([])
    })

    it('handles a recording that has only a video', async () => {
      const video = join(dir, 'plain', 'video.webm')
      files.addFile(video, 'x')
      const recording = library.createRecording({ filePath: video, title: 'plain' })

      await invoke('library.trash', { id: recording.id })

      expect(shell.trashItem.mock.calls.map(([path]) => path)).toEqual([video])
      expect(await invoke('library.get', { id: recording.id })).toBeNull()
    })

    it('removes a recording whose files are all gone, which is what a person asks for', async () => {
      const talk = addFullTalk('talk')
      for (const file of [talk.video, talk.thumb, talk.json]) await files.remove(file)

      expect(await invoke('library.trash', { id: talk.id })).toBeUndefined()

      expect(shell.trashItem).not.toHaveBeenCalled()
      expect(await invoke('library.get', { id: talk.id })).toBeNull()
    })

    it('moves what is there when part of the recording is gone', async () => {
      const talk = addFullTalk('talk')
      await files.remove(talk.thumb)

      await invoke('library.trash', { id: talk.id })

      expect(shell.trashItem.mock.calls.map(([path]) => path)).toEqual([talk.video, talk.json])
      expect(await invoke('library.get', { id: talk.id })).toBeNull()
    })

    it('answers STO_E_FILE_MISSING for a recording that is not there, and for a second try', async () => {
      const talk = addFullTalk('talk')

      expect((await failure(invoke('library.trash', { id: 'nope' }))).code).toBe(
        'STO_E_FILE_MISSING',
      )

      await invoke('library.trash', { id: talk.id })
      expect((await failure(invoke('library.trash', { id: talk.id }))).code).toBe(
        'STO_E_FILE_MISSING',
      )
    })

    it('keeps the recording when the system cannot move a file, so that the person can try again', async () => {
      const talk = addFullTalk('talk')
      shell.trashItem
        .mockImplementationOnce((path) => files.remove(path))
        .mockRejectedValueOnce(new Error('the video is playing'))

      const error = await failure(invoke('library.trash', { id: talk.id }))

      expect(error.code).toBe('STO_E_TRASH_FAILED')
      expect(decodeIpcError(error)?.code).toBe('STO_E_TRASH_FAILED')
      expect(await invoke('library.get', { id: talk.id })).toMatchObject({ id: talk.id })

      // The second try finds the video gone, and moves the rest.
      shell.trashItem.mockImplementation((path) => files.remove(path))
      expect(await invoke('library.trash', { id: talk.id })).toBeUndefined()
      expect(await invoke('library.get', { id: talk.id })).toBeNull()
      expect(files.tree()).toEqual([])
    })

    it('moves nothing and keeps the recording when one of its files is not in a library folder', async () => {
      const talk = addFullTalk('talk')
      const outside = join(HOME, 'Documents', 'thumb.jpg')
      files.addFile(outside, 'x')
      library.updateRecording(talk.id, { thumbPath: outside })

      const error = await failure(invoke('library.trash', { id: talk.id }))

      expect(error.code).toBe('STO_E_PATH_OUTSIDE_ROOT')
      expect(shell.trashItem).not.toHaveBeenCalled()
      expect(await invoke('library.get', { id: talk.id })).toMatchObject({ id: talk.id })
      expect(files.has(outside)).toBe(true)
      expect(files.has(talk.video)).toBe(true)
    })

    it('refuses a request that carries a path, and a request without an id', async () => {
      const talk = addFullTalk('talk')

      for (const request of [{ id: talk.id, path: talk.video }, {}, undefined, { id: '../x' }]) {
        const error = await failure(invoke('library.trash', request))
        expect(error.code, JSON.stringify(request)).toBe('IPC_E_PAYLOAD')
      }
      expect(shell.trashItem).not.toHaveBeenCalled()
    })
  })

  describe('the shell seam of the tests (TEST-02)', () => {
    it('sees the calls of the three channels, and nothing reaches the system', async () => {
      // An object whose functions would really start a program, open a file manager or move a file.
      const real = {
        openPath: vi.fn<(path: string) => Promise<string>>(() =>
          Promise.reject(new Error('a program was started')),
        ),
        showItemInFolder: vi.fn<(path: string) => void>(() => {
          throw new Error('a file manager was opened')
        }),
        trashItem: vi.fn<(path: string) => Promise<void>>(() =>
          Promise.reject(new Error('a file was moved')),
        ),
        openExternal: vi.fn<(url: string) => Promise<void>>(() =>
          Promise.reject(new Error('a browser was started')),
        ),
      }
      const seam = installShellSeam(real, new CallLog())
      setPathsService(pathsOver(real))
      const talk = addFullTalk('talk')

      try {
        expect(await invoke('library.open', { id: talk.id })).toEqual({ opened: true })
        await invoke('library.reveal', { id: talk.id })
        await invoke('library.trash', { id: talk.id })

        expect(seam.handle.calls().map((call) => [call.method, call.args])).toEqual([
          ['openPath', [talk.video]],
          ['showItemInFolder', [talk.video]],
          ['trashItem', [talk.video]],
          ['trashItem', [talk.thumb]],
          ['trashItem', [talk.json]],
        ])
      } finally {
        seam.dispose()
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
        ['library.open', { id: 'abc' }],
        ['library.reveal', { id: 'abc' }],
        ['library.trash', { id: 'abc' }],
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

      expect(await invoke('library.list')).toEqual({
        items: [],
        total: 0,
        totalCount: 0,
        totalBytes: 0,
      })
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
