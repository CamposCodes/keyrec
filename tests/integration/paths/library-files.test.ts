import { randomUUID } from 'node:crypto'
import {
  chmod,
  mkdir,
  readdir,
  readFile,
  rename,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { basename, join, sep } from 'node:path'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'

// Always mock electron: an unmocked import tries to download the binary. PathsService reads `app` and
// `shell` only when no option replaces them, and the router needs `ipcMain` and `BrowserWindow`.
const electron = vi.hoisted(() => ({
  app: { getPath: vi.fn<(name: string) => string>() },
  ipcMain: { handle: vi.fn(), removeHandler: vi.fn() },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}))

vi.mock('electron', () => electron)

import { KeyrecError } from '../../../src/shared/errors'
import { buildRegistry, IpcError } from '../../../src/shared/ipc/core'
import * as libraryDomain from '../../../src/shared/ipc/library'
import handlers from '../../../src/main/ipc/handlers/library'
import {
  startIpcRouter,
  type InvokeEventLike,
  type IpcLogger,
  type IpcRouter,
} from '../../../src/main/ipc/router'
import { createMemoryLogger } from '../../../src/main/log'
import { APP_ORIGIN } from '../../../src/main/security/protocol'
import {
  closeLibrary,
  MEMORY,
  openLibrary,
  setActiveLibrary,
} from '../../../src/main/services/library'
import {
  createPathsService,
  ROOTS_FILE,
  setPathsService,
  type PathsService,
} from '../../../src/main/services/paths'
import { createFakeShell, type FakeShell } from '../../../src/main/services/paths.testkit'
import { makeTmpDir, type TmpDir } from '../helpers/tmpdir'

// STO-03, the library's files, on the real file system: what PathsService lets the library open, show or move
// to the trash, with real folders, real links and a real rename. Over a file system in memory the same
// rules are tested in src/main/services/paths.test.ts; what only the real one shows is here: that the
// real path is what is checked (a link that leads out is refused, and one that stays in is fine), that the
// case of a name does not matter on Windows and macOS, and that "trash" is a move that loses nothing.

interface World {
  readonly tmp: TmpDir
  /** The output folder, which exists. */
  readonly root: string
  /** A folder next to it that is not a library folder. */
  readonly outside: string
  /** Where the fake trash moves files to. */
  readonly trash: string
  readonly shell: FakeShell
  readonly paths: PathsService
  /** Another service over the same folders, as after a restart, with its own setting. */
  service(setting: string | null): PathsService
}

async function makeWorld(): Promise<World> {
  const tmp = await makeTmpDir('keyrec-paths-')
  const root = tmp.join('KEYREC')
  const outside = tmp.join('outside')
  const trash = tmp.join('trash')
  await Promise.all([mkdir(root), mkdir(outside), mkdir(trash)])
  const shell = createFakeShell()
  // What the system does when it works: the file is moved out of the way, not deleted.
  shell.trashItem.mockImplementation((path) =>
    rename(path, join(trash, `${randomUUID()}-${basename(path)}`)),
  )
  const service = (setting: string | null): PathsService =>
    createPathsService({
      shell,
      outputDirSetting: () => setting,
      videosDir: () => tmp.join('Videos'),
      homeDir: () => tmp.join('home'),
      userDataDir: () => tmp.join('userData'),
      logger: createMemoryLogger('paths').logger,
    })
  return { tmp, root, outside, trash, shell, paths: service(root), service }
}

async function failureOf(work: Promise<unknown>): Promise<KeyrecError> {
  try {
    await work
  } catch (error) {
    if (error instanceof KeyrecError) return error
    throw error
  }
  throw new Error('the call did not fail')
}

/** A recording as `createRecordingFolder` lays it out, with its file. */
async function recording(
  root: string,
  name = 'video.webm',
  folder = 'KEYREC_2026-11-28_14-03-22',
): Promise<string> {
  const dir = join(root, '2026-11', folder)
  await mkdir(dir, { recursive: true })
  const file = join(dir, name)
  await writeFile(file, `bytes of ${name}`)
  return file
}

afterEach(() => {
  setPathsService(undefined)
})

describe('the output folder on the real file system', () => {
  it('ensureOutputDir makes every folder it needs, leaves no proof behind, and remembers the folder', async () => {
    const w = await makeWorld()
    const folder = w.tmp.join('a', 'b', 'KEYREC')
    const paths = w.service(folder)

    expect(await paths.ensureOutputDir()).toBe(folder)

    expect(await readdir(folder)).toEqual([])
    expect(JSON.parse(await readFile(w.tmp.join('userData', ROOTS_FILE), 'utf8'))).toEqual({
      version: 1,
      roots: [folder],
    })
    expect(await readdir(w.tmp.join('userData'))).toEqual([ROOTS_FILE])
  })

  it('createRecordingFolder makes <output>/<month>/KEYREC_<time>, and a second one in the same second is -2', async () => {
    const w = await makeWorld()
    const at = new Date(2026, 10, 28, 14, 3, 22)

    const first = await w.paths.createRecordingFolder(at)
    const second = await w.paths.createRecordingFolder(at)

    expect(first.dir).toBe(join(w.root, '2026-11', 'KEYREC_2026-11-28_14-03-22'))
    expect(second.dir).toBe(join(w.root, '2026-11', 'KEYREC_2026-11-28_14-03-22-2'))
    expect((await stat(first.dir)).isDirectory()).toBe(true)
    expect(await readdir(first.dir)).toEqual([])
    expect((await readdir(join(w.root, '2026-11'))).sort()).toEqual([
      'KEYREC_2026-11-28_14-03-22',
      'KEYREC_2026-11-28_14-03-22-2',
    ])
  })

  it('checkOutputFolder takes a folder that is there, and refuses one that is not, a file, and a drive', async () => {
    const w = await makeWorld()
    await writeFile(w.tmp.join('notes.txt'), 'x')

    expect(await w.paths.checkOutputFolder(w.outside)).toBe(w.outside)
    expect(
      (await failureOf(w.paths.checkOutputFolder(w.tmp.join('nowhere')))).details,
    ).toMatchObject({
      reason: 'missing',
    })
    expect(
      (await failureOf(w.paths.checkOutputFolder(w.tmp.join('notes.txt')))).details,
    ).toMatchObject({
      reason: 'not-a-folder',
    })
    const root = w.tmp.path.slice(
      0,
      w.tmp.path.indexOf(process.platform === 'win32' ? '\\' : '/') + 1,
    )
    expect((await failureOf(w.paths.checkOutputFolder(root))).details).toEqual({
      reason: 'too-broad',
    })
    // Nothing was made, and nothing was left.
    expect(await readdir(w.outside)).toEqual([])
  })

  it.runIf(process.platform !== 'win32' && process.getuid?.() !== 0)(
    'checkOutputFolder refuses a folder that cannot be written (where permissions say so)',
    async () => {
      const w = await makeWorld()
      const readonly = w.tmp.join('readonly')
      await mkdir(readonly)
      await chmod(readonly, 0o500)

      const failure = await failureOf(w.paths.checkOutputFolder(readonly))

      expect(failure.code).toBe('STO_E_OUTPUT_NOT_WRITABLE')
      expect(failure.details).toMatchObject({ reason: 'not-writable' })
      await chmod(readonly, 0o700)
    },
  )
})

describe('opening, showing and trashing a library file', () => {
  it('opens the real path of a file inside the output folder', async () => {
    const w = await makeWorld()
    const file = await recording(w.root)

    expect(await w.paths.openFile(file)).toBe(true)

    expect(w.shell.openPath).toHaveBeenCalledExactlyOnceWith(file)
  })

  it('shows it, and moves it to the trash without losing it', async () => {
    const w = await makeWorld()
    const file = await recording(w.root)

    await w.paths.revealFile(file)
    expect(await w.paths.trashFiles([file])).toBe(1)

    expect(w.shell.showItemInFolder).toHaveBeenCalledExactlyOnceWith(file)
    // Moved, not deleted: it is in the trash, whole.
    const trashed = await readdir(w.trash)
    expect(trashed).toHaveLength(1)
    expect(await readFile(join(w.trash, trashed[0] ?? ''), 'utf8')).toBe('bytes of video.webm')
    await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('takes a file that is not there for missing, and a folder for what it is', async () => {
    const w = await makeWorld()
    const file = await recording(w.root)

    expect((await failureOf(w.paths.openFile(join(w.root, 'gone.webm')))).code).toBe(
      'STO_E_FILE_MISSING',
    )
    const folder = await failureOf(w.paths.revealFile(join(file, '..')))
    expect(folder.code).toBe('STO_E_PATH_INVALID')
    expect(folder.details).toEqual({ reason: 'not-a-file' })
  })

  it('never opens a program, even one that KEYREC does not know the origin of, in the output folder', async () => {
    const w = await makeWorld()
    const program = await recording(w.root, process.platform === 'win32' ? 'setup.exe' : 'setup.sh')

    const failure = await failureOf(w.paths.openFile(program))

    expect(failure.details).toEqual({ reason: 'not-openable' })
    expect(w.shell.openPath).not.toHaveBeenCalled()
    // Showing it runs nothing, so that is allowed.
    await w.paths.revealFile(program)
    expect(w.shell.showItemInFolder).toHaveBeenCalledTimes(1)
  })

  describe('and what is outside the library folders', () => {
    it('a file in another folder is refused, however it is reached', async () => {
      const w = await makeWorld()
      const secret = join(w.outside, 'secret.webm')
      await writeFile(secret, 'private')
      await recording(w.root)

      // `join` would apply the ".." and hide the attempt, so the paths are written out.
      const up = `${sep}..${sep}`
      const attempts = [
        { path: secret, code: 'STO_E_PATH_OUTSIDE_ROOT' },
        { path: `${w.root}${up}outside${sep}secret.webm`, code: 'STO_E_PATH_INVALID' },
        {
          path: `${w.root}${sep}2026-11${up}..${sep}outside${sep}secret.webm`,
          code: 'STO_E_PATH_INVALID',
        },
      ]
      for (const { path, code } of attempts) {
        const failure = await failureOf(w.paths.openFile(path))
        expect(failure.code, path).toBe(code)
        expect(failure.message).not.toContain('secret')
      }
      expect(w.shell.openPath).not.toHaveBeenCalled()
      expect(await readFile(secret, 'utf8')).toBe('private')
    })

    it('a folder whose name starts like the output folder is not inside it', async () => {
      const w = await makeWorld()
      await recording(w.root)
      const lookalike = `${w.root}-old`
      await mkdir(lookalike)
      await writeFile(join(lookalike, 'video.webm'), 'x')

      expect((await failureOf(w.paths.openFile(join(lookalike, 'video.webm')))).code).toBe(
        'STO_E_PATH_OUTSIDE_ROOT',
      )
    })

    it('a directory link that leads out of the folder is refused, and nothing is trashed through it', async () => {
      const w = await makeWorld()
      const inside = await recording(w.root)
      await writeFile(join(w.outside, 'secret.webm'), 'private')
      // A junction on Windows, which needs no privilege; a symbolic link elsewhere.
      await symlink(w.outside, join(w.root, '2026-11', 'escape'), 'junction')
      const through = join(w.root, '2026-11', 'escape', 'secret.webm')

      expect((await failureOf(w.paths.openFile(through))).code).toBe('STO_E_PATH_OUTSIDE_ROOT')
      expect((await failureOf(w.paths.revealFile(through))).code).toBe('STO_E_PATH_OUTSIDE_ROOT')
      expect((await failureOf(w.paths.trashFiles([inside, through]))).code).toBe(
        'STO_E_PATH_OUTSIDE_ROOT',
      )

      expect(w.shell.openPath).not.toHaveBeenCalled()
      expect(w.shell.showItemInFolder).not.toHaveBeenCalled()
      // The recording was not trashed either: one bad path stops the lot.
      expect(w.shell.trashItem).not.toHaveBeenCalled()
      expect(await readFile(inside, 'utf8')).toBe('bytes of video.webm')
      expect(await readFile(join(w.outside, 'secret.webm'), 'utf8')).toBe('private')
    })

    it('a link that leads to a file outside is refused where a file link can be made', async () => {
      const w = await makeWorld()
      await recording(w.root)
      const secret = join(w.outside, 'secret.webm')
      await writeFile(secret, 'private')
      const link = join(w.root, 'video-link.webm')
      try {
        await symlink(secret, link, 'file')
      } catch {
        // Windows lets only an administrator or a developer make a link to a file.
        return
      }

      expect((await failureOf(w.paths.openFile(link))).code).toBe('STO_E_PATH_OUTSIDE_ROOT')
      expect((await failureOf(w.paths.trashFiles([link]))).code).toBe('STO_E_PATH_OUTSIDE_ROOT')
      expect(await readFile(secret, 'utf8')).toBe('private')
    })

    it('a link that stays inside is followed, and the system gets the real path', async () => {
      const w = await makeWorld()
      const file = await recording(w.root)
      const folderLink = join(w.root, 'latest')
      await symlink(join(w.root, '2026-11', 'KEYREC_2026-11-28_14-03-22'), folderLink, 'junction')

      await w.paths.openFile(join(folderLink, 'video.webm'))

      expect(w.shell.openPath).toHaveBeenCalledExactlyOnceWith(file)
    })

    it('a file outside is not trashed when it comes with files that are inside', async () => {
      const w = await makeWorld()
      const inside = await recording(w.root)
      const outside = join(w.outside, 'thesis.docx')
      await writeFile(outside, 'x')

      expect((await failureOf(w.paths.trashFiles([inside, outside]))).code).toBe(
        'STO_E_PATH_OUTSIDE_ROOT',
      )

      expect(w.shell.trashItem).not.toHaveBeenCalled()
      expect(await readdir(w.trash)).toEqual([])
    })
  })

  it.runIf(process.platform === 'win32' || process.platform === 'darwin')(
    'ignores the case of a name, as the file system does',
    async () => {
      const w = await makeWorld()
      const file = await recording(w.root)

      const real = await w.paths.resolveLibraryFile(file.toUpperCase())

      expect(real.toLowerCase()).toBe(file.toLowerCase())
    },
  )

  it.runIf(process.platform === 'linux')(
    'keeps the case of a name, as the file system does',
    async () => {
      const w = await makeWorld()
      const file = await recording(w.root)

      expect((await failureOf(w.paths.resolveLibraryFile(file.toUpperCase()))).code).toBe(
        'STO_E_FILE_MISSING',
      )
    },
  )

  it.runIf(process.platform === 'win32')(
    'refuses the names that Windows keeps, and a hidden stream',
    async () => {
      const w = await makeWorld()
      const file = await recording(w.root)

      for (const path of [
        join(w.root, 'NUL'),
        join(w.root, 'com1.webm'),
        `${file}:hidden`,
        `\\\\?\\${file}`,
      ]) {
        expect((await failureOf(w.paths.openFile(path))).code, path).toBe('STO_E_PATH_INVALID')
      }
    },
  )
})

describe('the folders that were the output folder before', () => {
  it('keep their recordings reachable after the output folder is changed, and after a restart', async () => {
    const w = await makeWorld()
    const first = w.tmp.join('first')
    const second = w.tmp.join('second')
    const third = w.tmp.join('third')
    await mkdir(third)
    await writeFile(join(third, 'video.webm'), 'x')

    const paths = w.service(first)
    const old = await recording(await paths.ensureOutputDir())
    expect(await w.service(second).ensureOutputDir()).toBe(second)

    // The service of a new run, with the new setting, finds what was recorded in the first folder.
    const restarted = w.service(second)
    expect(await restarted.roots()).toEqual([second, first])
    expect(await restarted.openFile(old)).toBe(true)
    // A folder that never was one stays out.
    expect((await failureOf(restarted.openFile(join(third, 'video.webm')))).code).toBe(
      'STO_E_PATH_OUTSIDE_ROOT',
    )
  })

  it('are not a reason to fail when the folder is gone (a drive that was unplugged)', async () => {
    const w = await makeWorld()
    await mkdir(w.tmp.join('userData'), { recursive: true })
    await writeFile(
      w.tmp.join('userData', ROOTS_FILE),
      JSON.stringify({ version: 1, roots: [w.tmp.join('unplugged')] }),
    )
    const file = await recording(w.root)

    expect(await w.paths.openFile(file)).toBe(true)
    expect((await failureOf(w.paths.openFile(w.tmp.join('unplugged', 'video.webm')))).code).toBe(
      'STO_E_FILE_MISSING',
    )
  })
})

describe('listPartialFiles on the real file system', () => {
  it('lists what was being written, newest first, and does not look past a link', async () => {
    const w = await makeWorld()
    const folder = await recording(w.root)
    const dir = join(folder, '..')
    await writeFile(join(dir, 'video.webm.partial'), 'x'.repeat(100))
    await writeFile(join(w.root, 'old.json.partial'), '{')
    await utimes(join(w.root, 'old.json.partial'), new Date(2026, 0, 1), new Date(2026, 0, 1))
    await utimes(join(dir, 'video.webm.partial'), new Date(2026, 10, 28), new Date(2026, 10, 28))
    await writeFile(join(w.outside, 'elsewhere.srt.partial'), 'x')
    await symlink(w.outside, join(w.root, 'out'), 'junction')

    const found = await w.paths.listPartialFiles()

    expect(found.map((file) => [file.path, file.finalPath, file.bytes])).toEqual([
      [join(dir, 'video.webm.partial'), join(dir, 'video.webm'), 100],
      [join(w.root, 'old.json.partial'), join(w.root, 'old.json'), 1],
    ])
  })
})

describe('the three channels of the library on the real file system', () => {
  const APP_URL = `${APP_ORIGIN}/index.html`
  const registry = buildRegistry({ './library.ts': libraryDomain.contract })

  let router: IpcRouter | undefined

  afterEach(() => {
    router?.dispose()
    router = undefined
    closeLibrary()
  })

  async function connect(): Promise<(channel: string, ...args: unknown[]) => Promise<unknown>> {
    const listeners = new Map<
      string,
      (event: InvokeEventLike, ...args: unknown[]) => Promise<unknown>
    >()
    const logger: { warn: Mock<IpcLogger['warn']>; error: Mock<IpcLogger['error']> } = {
      warn: vi.fn<IpcLogger['warn']>(),
      error: vi.fn<IpcLogger['error']>(),
    }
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
    return (channel, ...args) => {
      const listener = listeners.get(channel)
      if (listener === undefined) throw new Error(`no handler for ${channel}`)
      return listener({ sender: { id: 1 }, senderFrame: { url: APP_URL } }, ...args)
    }
  }

  it('open, reveal and trash a recording with its video, thumbnail and transcript', async () => {
    const w = await makeWorld()
    setPathsService(w.paths)
    const invoke = await connect()
    const library = openLibrary({ path: MEMORY, logger: createMemoryLogger('library').logger })
    setActiveLibrary(library)
    const video = await recording(w.root, 'video.webm')
    const thumb = await recording(w.root, 'thumb.jpg')
    const json = await recording(w.root, 'transcript.json')
    const created = library.createRecording({ filePath: video, thumbPath: thumb, title: 'talk' })
    library.saveTranscript(created.id, {
      model: 'base',
      jsonPath: json,
      segments: [{ startMs: 0, endMs: 1_000, text: 'hello world' }],
    })

    expect(await invoke('library.open', { id: created.id })).toEqual({ opened: true })
    expect(await invoke('library.reveal', { id: created.id })).toBeUndefined()
    expect(w.shell.openPath).toHaveBeenCalledExactlyOnceWith(video)
    expect(w.shell.showItemInFolder).toHaveBeenCalledExactlyOnceWith(video)

    expect(await invoke('library.trash', { id: created.id })).toBeUndefined()

    // The three files are in the trash, whole, and are not in the library folder any more.
    expect((await readdir(w.trash)).map((name) => name.slice(37)).sort()).toEqual([
      'thumb.jpg',
      'transcript.json',
      'video.webm',
    ])
    for (const file of [video, thumb, json])
      await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await invoke('library.get', { id: created.id })).toBeNull()
    expect(await invoke('library.search', { query: 'hello' })).toEqual({ hits: [], hasMore: false })
  })

  it('refuse a recording whose file is not in a library folder, and say so with the code', async () => {
    const w = await makeWorld()
    setPathsService(w.paths)
    const invoke = await connect()
    const library = openLibrary({ path: MEMORY, logger: createMemoryLogger('library').logger })
    setActiveLibrary(library)
    const stray = join(w.outside, 'video.webm')
    await writeFile(stray, 'private')
    const created = library.createRecording({ filePath: stray, title: 'stray' })

    for (const channel of ['library.open', 'library.reveal', 'library.trash']) {
      let error: unknown
      try {
        await invoke(channel, { id: created.id })
      } catch (caught) {
        error = caught
      }
      expect(error, channel).toBeInstanceOf(IpcError)
      expect((error as IpcError).code, channel).toBe('STO_E_PATH_OUTSIDE_ROOT')
    }

    expect(await readFile(stray, 'utf8')).toBe('private')
    expect(await invoke('library.get', { id: created.id })).toMatchObject({ id: created.id })
    expect(w.shell.openPath).not.toHaveBeenCalled()
    expect(w.shell.trashItem).not.toHaveBeenCalled()
  })
})
