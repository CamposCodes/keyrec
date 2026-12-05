import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary. PathsService
// reads `app` and `shell` when it needs them, so the mock only has to answer then.
const electron = vi.hoisted(() => ({
  app: { getPath: vi.fn<(name: string) => string>() },
  shell: {
    openPath: vi.fn<(path: string) => Promise<string>>(),
    showItemInFolder: vi.fn<(path: string) => void>(),
    trashItem: vi.fn<(path: string) => Promise<void>>(),
  },
}))

vi.mock('electron', () => electron)

import { KeyrecError } from '../../shared/errors'
import { createMemoryLogger } from '../log'
import { CallLog } from '../testing/log'
import { installShellSeam } from '../testing/seams/shell'
import {
  PathsService,
  ROOTS_FILE,
  createPathsService,
  getPathsService,
  partialPathFor,
  sanitizeFileName,
  setPathsService,
  type PathsServiceOptions,
} from './paths'
import { setSettingsService } from './settings'
import { createMemorySettingsService } from './settings.testkit'
import { MemoryFiles, createFakeShell, fsError } from './paths.testkit'

// PathsService (STO-03) over a file system in memory and a fake `shell`: what it accepts and refuses, which
// error it raises, and what it asks of the system. The same flows on the real file system, with real links
// and a real rename, are in tests/integration/paths.

interface Profile {
  readonly platform: NodeJS.Platform
  readonly home: string
  readonly videos: string
  readonly userData: string
  /** The default output folder. */
  readonly root: string
  readonly sep: string
}

const POSIX: Profile = {
  platform: 'linux',
  home: '/home/ann',
  videos: '/home/ann/Videos',
  userData: '/home/ann/.config/keyrec',
  root: '/home/ann/Videos/KEYREC',
  sep: '/',
}

const WINDOWS: Profile = {
  platform: 'win32',
  home: 'C:\\Users\\Ann',
  videos: 'C:\\Users\\Ann\\Videos',
  userData: 'C:\\Users\\Ann\\AppData\\Roaming\\KEYREC',
  root: 'C:\\Users\\Ann\\Videos\\KEYREC',
  sep: '\\',
}

interface Setup {
  readonly paths: PathsService
  readonly files: MemoryFiles
  readonly shell: ReturnType<typeof createFakeShell>
  readonly log: ReturnType<typeof createMemoryLogger>
  readonly profile: Profile
  readonly sleeps: number[]
  setSetting(folder: string | null): void
  /** Another service over the same files, as after a restart. */
  restart(options?: Partial<PathsServiceOptions>): PathsService
}

function setup(profile: Profile = POSIX, options: Partial<PathsServiceOptions> = {}): Setup {
  const files = new MemoryFiles(profile.platform)
  const shell = createFakeShell()
  // What the system does when it works: a file that is moved to the trash is not there any more.
  shell.trashItem.mockImplementation((path) => files.remove(path))
  const log = createMemoryLogger('paths')
  const sleeps: number[] = []
  let setting: string | null = null
  const make = (extra: Partial<PathsServiceOptions> = {}): PathsService =>
    createPathsService({
      platform: profile.platform,
      files,
      shell,
      outputDirSetting: () => setting,
      videosDir: () => profile.videos,
      homeDir: () => profile.home,
      userDataDir: () => profile.userData,
      now: () => new Date(2026, 10, 28, 14, 3, 22),
      sleep: (ms) => {
        sleeps.push(ms)
        return Promise.resolve()
      },
      logger: log.logger,
      ...options,
      ...extra,
    })
  return {
    paths: make(),
    files,
    shell,
    log,
    profile,
    sleeps,
    setSetting: (folder) => {
      setting = folder
    },
    restart: make,
  }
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

function failureOfSync(work: () => unknown): KeyrecError {
  try {
    work()
  } catch (error) {
    if (error instanceof KeyrecError) return error
    throw error
  }
  throw new Error('the call did not fail')
}

/** A recording in the default output folder, as `createRecordingFolder` lays it out. */
function recordingFile(
  s: Setup,
  name = 'video.webm',
  folder = 'KEYREC_2026-11-28_14-03-22',
): string {
  const path = [s.profile.root, '2026-11', folder, name].join(s.profile.sep)
  s.files.addFile(path, `bytes of ${name}`)
  return path
}

beforeEach(() => {
  electron.app.getPath.mockReset()
  electron.shell.openPath.mockReset()
  electron.shell.showItemInFolder.mockReset()
  electron.shell.trashItem.mockReset()
})

afterEach(() => {
  setPathsService(undefined)
  setSettingsService(undefined)
})

describe('the output folder', () => {
  it('is <Videos>/KEYREC unless the settings say another', () => {
    const { paths, setSetting } = setup()

    expect(paths.defaultOutputDir()).toBe('/home/ann/Videos/KEYREC')
    expect(paths.outputDir()).toBe('/home/ann/Videos/KEYREC')

    setSetting('/data/recordings/')
    expect(paths.outputDir()).toBe('/data/recordings')
    expect(paths.defaultOutputDir()).toBe('/home/ann/Videos/KEYREC')
  })

  it('is the same on Windows, with its own separators', () => {
    const { paths, setSetting } = setup(WINDOWS)

    expect(paths.outputDir()).toBe('C:\\Users\\Ann\\Videos\\KEYREC')

    setSetting('D:/Recordings/')
    expect(paths.outputDir()).toBe('D:\\Recordings')
  })

  it('takes the Videos folder from Electron, and falls back to ~/Videos where Electron has none', () => {
    const files = new MemoryFiles('linux')
    const options = { platform: 'linux', files, homeDir: () => '/home/ann' } as const

    electron.app.getPath.mockImplementation((name) => {
      if (name === 'videos') return '/media/Vídeos'
      throw new Error(`unexpected ${name}`)
    })
    expect(createPathsService(options).defaultOutputDir()).toBe('/media/Vídeos/KEYREC')

    electron.app.getPath.mockImplementation(() => {
      throw new Error("Failed to get 'videos' path")
    })
    expect(createPathsService(options).defaultOutputDir()).toBe('/home/ann/Videos/KEYREC')
  })

  describe('a setting that cannot be used', () => {
    it.each([
      ['relative/folder', 'not-absolute'],
      ['/data/../etc', 'dot-segment'],
      ['/data/rec\0', 'nul'],
      ['/', 'too-broad'],
      ['/home/ann', 'too-broad'],
      ['/home/ann/', 'too-broad'],
      ['/home', 'too-broad'],
    ])('is refused: %j (%s)', (folder, reason) => {
      const { paths, setSetting } = setup()
      setSetting(folder)

      const failure = failureOfSync(() => paths.outputDir())

      expect(failure.code).toBe('STO_E_PATH_INVALID')
      expect(failure.details).toEqual({ reason })
      expect(failure.message).not.toContain('/data')
    })

    it.each([
      ['C:\\', 'too-broad'],
      ['C:\\Users', 'too-broad'],
      ['C:\\Users\\Ann', 'too-broad'],
      ['\\\\server\\share', 'too-broad'],
      ['\\\\?\\C:\\Rec', 'device-namespace'],
      ['C:\\Rec\\NUL', 'reserved-name'],
      ['/data/rec', 'not-absolute'],
    ])('is refused on Windows: %j (%s)', (folder, reason) => {
      const { paths, setSetting } = setup(WINDOWS)
      setSetting(folder)

      expect(failureOfSync(() => paths.outputDir()).details).toEqual({ reason })
    })

    it('is not a library folder, but does not stop the old recordings from being reached', async () => {
      const s = setup()
      s.files
        .addFile('/old/recordings/video.webm', 'x')
        .addFile(
          `${POSIX.userData}/${ROOTS_FILE}`,
          JSON.stringify({ version: 1, roots: ['/old/recordings'] }),
        )
      s.setSetting('relative/folder')

      expect(await s.paths.roots()).toEqual(['/old/recordings'])
      expect(await s.paths.resolveLibraryFile('/old/recordings/video.webm')).toBe(
        '/old/recordings/video.webm',
      )
      expect(s.log.records.filter((record) => record.level === 'warn')).toHaveLength(1)
    })
  })

  it('still knows that a drive is too much when the system cannot say where the home folder is', () => {
    const { paths, setSetting } = setup(POSIX, {
      homeDir: () => {
        throw new Error('no home folder')
      },
    })

    setSetting('/data/recordings')
    expect(paths.outputDir()).toBe('/data/recordings')
    setSetting('/')
    expect(failureOfSync(() => paths.outputDir()).details).toEqual({ reason: 'too-broad' })
  })
})

describe('ensureOutputDir', () => {
  it('makes the folder, proves that it can be written, and removes the proof', async () => {
    const { paths, files } = setup()

    expect(await paths.ensureOutputDir()).toBe('/home/ann/Videos/KEYREC')

    expect(files.has('/home/ann/Videos/KEYREC')).toBe(true)
    expect(files.journal.slice(0, 4)).toEqual([
      'makeFolders KEYREC',
      expect.stringMatching(/^open \.keyrec-write-test-[0-9a-f]{8} wx$/),
      expect.stringMatching(/^close \.keyrec-write-test-[0-9a-f]{8}$/),
      expect.stringMatching(/^remove \.keyrec-write-test-[0-9a-f]{8}$/),
    ])
    expect(files.tree().filter((path) => path.includes('keyrec-write-test'))).toEqual([])
  })

  it('remembers the folder as a library folder, in the user data folder', async () => {
    const { paths, files } = setup()

    await paths.ensureOutputDir()

    expect(JSON.parse(files.read(`${POSIX.userData}/${ROOTS_FILE}`) ?? 'null')).toEqual({
      version: 1,
      roots: ['/home/ann/Videos/KEYREC'],
    })
  })

  it('does not write the list again for a folder it already knows', async () => {
    const { paths, files } = setup()

    await paths.ensureOutputDir()
    await paths.ensureOutputDir()
    await paths.ensureOutputDir()

    expect(files.journal.filter((line) => line.startsWith('rename library-roots'))).toHaveLength(1)
  })

  it('keeps the folder that was the output folder before, so that its recordings stay reachable', async () => {
    const s = setup()
    s.setSetting('/data/first')
    await s.paths.ensureOutputDir()
    s.setSetting('/data/second')
    await s.paths.ensureOutputDir()

    expect(await s.paths.roots()).toEqual(['/data/second', '/data/first'])
    expect(JSON.parse(s.files.read(`${POSIX.userData}/${ROOTS_FILE}`) ?? 'null')).toEqual({
      version: 1,
      roots: ['/data/second', '/data/first'],
    })
  })

  it('remembers across a restart', async () => {
    const s = setup()
    s.setSetting('/data/first')
    await s.paths.ensureOutputDir()
    s.setSetting('/data/second')

    expect(await s.restart().roots()).toEqual(['/data/second', '/data/first'])
  })

  it('remembers 16 folders at most, the newest first', async () => {
    const s = setup()
    for (let index = 0; index < 20; index += 1) {
      s.setSetting(`/data/r${String(index)}`)
      await s.paths.ensureOutputDir()
    }

    const roots = await s.paths.roots()

    expect(roots).toHaveLength(16)
    expect(roots[0]).toBe('/data/r19')
    expect(roots.at(-1)).toBe('/data/r4')
  })

  it('does not fail because the list could not be saved, and says so once', async () => {
    const s = setup()
    s.files.fail('rename', fsError('EBUSY', 'rename'), { path: ROOTS_FILE })
    s.setSetting('/data/first')
    await s.paths.ensureOutputDir()
    s.setSetting('/data/second')

    expect(await s.paths.ensureOutputDir()).toBe('/data/second')

    expect(
      s.log.records.filter(
        (record) => record.msg === 'The list of library folders could not be saved',
      ),
    ).toHaveLength(1)
    // It is still known for this run.
    expect(await s.paths.roots()).toEqual(['/data/second', '/data/first'])
  })

  describe('when the folder cannot be used', () => {
    it.each([
      ['makeFolders', fsError('EACCES', 'mkdir'), 'not-writable'],
      ['makeFolders', fsError('EPERM', 'mkdir'), 'not-writable'],
      ['makeFolders', fsError('EROFS', 'mkdir'), 'not-writable'],
      ['makeFolders', fsError('ENOENT', 'mkdir'), 'missing'],
      ['makeFolders', fsError('ENOTDIR', 'mkdir'), 'not-a-folder'],
      ['makeFolders', fsError('EEXIST', 'mkdir'), 'not-a-folder'],
      ['makeFolders', fsError('EIO', 'mkdir'), 'unusable'],
      ['open', fsError('EACCES'), 'not-writable'],
      ['close', fsError('EIO', 'close'), 'unusable'],
    ] as const)('%s fails with %s: STO_E_OUTPUT_NOT_WRITABLE, %s', async (call, error, reason) => {
      const { paths, files } = setup()
      files.fail(call, error)

      const failure = await failureOf(paths.ensureOutputDir())

      expect(failure.code).toBe('STO_E_OUTPUT_NOT_WRITABLE')
      expect(failure.details).toEqual({ reason, errno: error.code })
      expect(failure.cause).toBe(error)
      expect(failure.message).not.toContain('/home')
    })

    it('leaves no proof behind when closing it failed', async () => {
      const { paths, files } = setup()
      files.fail('close', fsError('EIO', 'close'))

      await failureOf(paths.ensureOutputDir())

      expect(files.tree()).toEqual([])
    })

    it('is a folder that is a file, say a typo that points at a document', async () => {
      const { paths, files, setSetting } = setup()
      files.addFile('/data/notes.txt', 'x')
      setSetting('/data/notes.txt')

      const failure = await failureOf(paths.ensureOutputDir())

      expect(failure.details).toMatchObject({ reason: 'not-a-folder' })
    })

    it('is not a reason to fail when the proof cannot be removed afterwards: it was written', async () => {
      const { paths, files, log } = setup()
      files.fail('remove', fsError('EPERM', 'unlink'), { path: '', times: 1 })

      expect(await paths.ensureOutputDir()).toBe('/home/ann/Videos/KEYREC')

      expect(log.records.map((record) => record.msg)).toContain(
        'A temporary file could not be removed',
      )
    })

    it('refuses an unusable setting before it touches the disk', async () => {
      const { paths, files, setSetting } = setup()
      setSetting('/')

      expect((await failureOf(paths.ensureOutputDir())).code).toBe('STO_E_PATH_INVALID')
      expect(files.journal).toEqual([])
    })
  })
})

describe('checkOutputFolder', () => {
  it('accepts a folder that is there and can be written, and changes nothing', async () => {
    const { paths, files } = setup()
    files.addFolder('/data/recordings')

    expect(await paths.checkOutputFolder('/data/recordings/')).toBe('/data/recordings')

    // No folder is made, and nothing is remembered: the caller decides whether this is the new folder.
    expect(files.journal.filter((line) => line.startsWith('makeFolders'))).toEqual([])
    expect(files.has(`${POSIX.userData}/${ROOTS_FILE}`)).toBe(false)
    expect(files.tree()).toEqual([])
  })

  it('does not make a folder that is not there', async () => {
    const { paths, files } = setup()

    const failure = await failureOf(paths.checkOutputFolder('/data/recordings'))

    expect(failure.code).toBe('STO_E_OUTPUT_NOT_WRITABLE')
    expect(failure.details).toMatchObject({ reason: 'missing' })
    expect(files.has('/data/recordings')).toBe(false)
  })

  it('refuses a file, and a folder that cannot be written', async () => {
    const { paths, files } = setup()
    files.addFile('/data/notes.txt', 'x').addFolder('/data/readonly')
    files.fail('open', fsError('EACCES'), { path: '' })

    expect((await failureOf(paths.checkOutputFolder('/data/notes.txt'))).details).toMatchObject({
      reason: 'not-a-folder',
    })
    expect((await failureOf(paths.checkOutputFolder('/data/readonly'))).details).toMatchObject({
      reason: 'not-writable',
    })
  })

  it.each([
    ['', 'empty'],
    ['recordings', 'not-absolute'],
    ['/data/../etc', 'dot-segment'],
    ['/', 'too-broad'],
    ['/home/ann', 'too-broad'],
    ['/home', 'too-broad'],
  ])('refuses %j (%s) before it asks the disk', async (folder, reason) => {
    const { paths, files } = setup()

    const failure = await failureOf(paths.checkOutputFolder(folder))

    expect(failure.code).toBe('STO_E_PATH_INVALID')
    expect(failure.details).toEqual({ reason })
    expect(files.journal).toEqual([])
  })

  it('knows the Windows ones: a drive is too much, a folder of the user is not', async () => {
    const { paths, files } = setup(WINDOWS)
    files.addFolder('C:\\Users\\Ann\\Videos').addFolder('D:\\')

    expect(await paths.checkOutputFolder('C:\\Users\\Ann\\Videos')).toBe('C:\\Users\\Ann\\Videos')
    expect((await failureOf(paths.checkOutputFolder('D:\\'))).details).toEqual({
      reason: 'too-broad',
    })
  })
})

describe('createRecordingFolder', () => {
  it('makes <output>/<month>/KEYREC_<date>_<time>, new and empty', async () => {
    const { paths, files } = setup()

    const folder = await paths.createRecordingFolder()

    expect(folder).toEqual({
      dir: '/home/ann/Videos/KEYREC/2026-11/KEYREC_2026-11-28_14-03-22',
      name: 'KEYREC_2026-11-28_14-03-22',
      root: '/home/ann/Videos/KEYREC',
    })
    expect(files.has(folder.dir)).toBe(true)
    expect(await files.readFolder(folder.dir)).toEqual([])
  })

  it('names it after the time it is given, and after the clock when it is not given one', async () => {
    const { paths } = setup()

    const given = await paths.createRecordingFolder(new Date(2027, 0, 5, 7, 8, 9))

    expect(given.dir).toBe('/home/ann/Videos/KEYREC/2027-01/KEYREC_2027-01-05_07-08-09')
  })

  it('works on Windows', async () => {
    const { paths } = setup(WINDOWS)

    const folder = await paths.createRecordingFolder()

    expect(folder.dir).toBe('C:\\Users\\Ann\\Videos\\KEYREC\\2026-11\\KEYREC_2026-11-28_14-03-22')
  })

  it('adds -2, -3 when two recordings start in the same second', async () => {
    const { paths } = setup()

    const names = [
      (await paths.createRecordingFolder()).name,
      (await paths.createRecordingFolder()).name,
      (await paths.createRecordingFolder()).name,
    ]

    expect(names).toEqual([
      'KEYREC_2026-11-28_14-03-22',
      'KEYREC_2026-11-28_14-03-22-2',
      'KEYREC_2026-11-28_14-03-22-3',
    ])
  })

  it('gives up when a hundred names are taken, rather than loop', async () => {
    const { paths, files } = setup()
    await paths.ensureOutputDir()
    files.fail('makeFolder', fsError('EEXIST', 'mkdir'))

    const failure = await failureOf(paths.createRecordingFolder())

    expect(failure.code).toBe('STO_E_OUTPUT_NOT_WRITABLE')
    expect(failure.details).toMatchObject({ reason: 'no-free-name' })
  })

  it('says what is wrong when the folder cannot be made', async () => {
    const { paths, files } = setup()
    await paths.ensureOutputDir()
    files.fail('makeFolder', fsError('EACCES', 'mkdir'))

    const failure = await failureOf(paths.createRecordingFolder())

    expect(failure.code).toBe('STO_E_OUTPUT_NOT_WRITABLE')
    expect(failure.details).toMatchObject({ reason: 'not-writable', errno: 'EACCES' })
  })

  it('makes a name that needs no change', async () => {
    const { paths } = setup()

    const { name } = await paths.createRecordingFolder()

    expect(sanitizeFileName(name)).toBe(name)
  })
})

describe('the library folders', () => {
  const rootsFile = `${POSIX.userData}/${ROOTS_FILE}`

  it('are the output folder, and the ones that were before it', async () => {
    const s = setup()
    s.files.addFile(rootsFile, JSON.stringify({ version: 1, roots: ['/old/a', '/old/b'] }))

    expect(await s.paths.roots()).toEqual(['/home/ann/Videos/KEYREC', '/old/a', '/old/b'])
  })

  it('count a folder once, however it is written', async () => {
    const s = setup(WINDOWS)
    s.files.addFile(
      `${WINDOWS.userData}\\${ROOTS_FILE}`,
      JSON.stringify({ version: 1, roots: ['c:/users/ann/videos/keyrec/', 'D:\\Old'] }),
    )

    expect(await s.paths.roots()).toEqual(['C:\\Users\\Ann\\Videos\\KEYREC', 'D:\\Old'])
  })

  it('are not asked for on a machine that has no list yet', async () => {
    const s = setup()

    expect(await s.paths.roots()).toEqual(['/home/ann/Videos/KEYREC'])
    expect(s.log.records).toEqual([])
  })

  describe('and a list that is not right', () => {
    it.each([
      ['is not JSON', 'not json {', 'The list of library folders is not JSON and was ignored'],
      [
        'is of another version',
        JSON.stringify({ version: 2, roots: ['/old/a'] }),
        'The list of library folders is not valid and was ignored',
      ],
      [
        'has the wrong shape',
        JSON.stringify({ version: 1, roots: 'old' }),
        'The list of library folders is not valid and was ignored',
      ],
      [
        'has more than it should',
        JSON.stringify({ version: 1, roots: [], extra: true }),
        'The list of library folders is not valid and was ignored',
      ],
    ])('that %s is ignored, and logged once', async (_name, text, message) => {
      const s = setup()
      s.files.addFile(rootsFile, text)

      expect(await s.paths.roots()).toEqual(['/home/ann/Videos/KEYREC'])
      expect(await s.paths.roots()).toEqual(['/home/ann/Videos/KEYREC'])

      expect(s.log.records.filter((record) => record.msg === message)).toHaveLength(1)
    })

    it('that cannot be read is ignored too, and logged', async () => {
      const s = setup()
      s.files.addFile(rootsFile, '{}')
      s.files.fail('readText', fsError('EACCES'))

      expect(await s.paths.roots()).toEqual(['/home/ann/Videos/KEYREC'])
      expect(s.log.records.map((record) => record.msg)).toContain(
        'The list of library folders could not be read',
      )
    })

    it('keeps the folders that can be library folders and drops the rest', async () => {
      const s = setup()
      s.files.addFile(
        rootsFile,
        JSON.stringify({
          version: 1,
          roots: ['/old/a', 'relative', '/', '/home/ann', '/old/../etc', '/old/b'],
        }),
      )

      expect(await s.paths.roots()).toEqual(['/home/ann/Videos/KEYREC', '/old/a', '/old/b'])
    })

    it('is replaced, not repaired, the next time a folder is remembered', async () => {
      const s = setup()
      s.files.addFile(rootsFile, 'not json {')

      await s.paths.ensureOutputDir()

      expect(JSON.parse(s.files.read(rootsFile) ?? 'null')).toEqual({
        version: 1,
        roots: ['/home/ann/Videos/KEYREC'],
      })
    })
  })
})

describe('resolveLibraryFile', () => {
  it('gives the real path of a file inside the output folder', async () => {
    const s = setup()
    const file = recordingFile(s)

    expect(await s.paths.resolveLibraryFile(file)).toBe(file)
  })

  it('gives the real path of a file inside a folder that was the output folder before', async () => {
    const s = setup()
    s.files
      .addFile('/old/a/video.webm', 'x')
      .addFile(`${POSIX.userData}/${ROOTS_FILE}`, JSON.stringify({ version: 1, roots: ['/old/a'] }))

    expect(await s.paths.resolveLibraryFile('/old/a/video.webm')).toBe('/old/a/video.webm')
  })

  describe('refuses what is not a path it can use, before it touches the disk', () => {
    it.each([
      ['', 'empty'],
      ['video.webm', 'not-absolute'],
      ['./video.webm', 'not-absolute'],
      ['~/Videos/KEYREC/video.webm', 'not-absolute'],
      ['/home/ann/Videos/KEYREC/../../../etc/passwd', 'dot-segment'],
      ['/home/ann/Videos/KEYREC/2026-11/../../../../etc/passwd', 'dot-segment'],
      ['/home/ann/Videos/KEYREC/video.webm\0.txt', 'nul'],
    ])('%j (%s)', async (path, reason) => {
      const s = setup()
      recordingFile(s)

      const failure = await failureOf(s.paths.resolveLibraryFile(path))

      expect(failure.code).toBe('STO_E_PATH_INVALID')
      expect(failure.details).toEqual({ reason })
      expect(failure.message).not.toContain('/home/ann')
      expect(s.files.journal).toEqual([])
    })

    it.each([
      ['\\\\?\\C:\\Users\\Ann\\Videos\\KEYREC\\video.webm', 'device-namespace'],
      ['C:\\Users\\Ann\\Videos\\KEYREC\\..\\..\\..\\Windows\\win.ini', 'dot-segment'],
      ['C:\\Users\\Ann\\Videos\\KEYREC\\video.webm:stream', 'stream'],
      ['C:\\Users\\Ann\\Videos\\KEYREC\\NUL', 'reserved-name'],
      ['C:\\Users\\Ann\\Videos\\KEYREC\\a?.webm', 'invalid-character'],
      ['\\Users\\Ann\\Videos\\KEYREC\\video.webm', 'not-absolute'],
    ])('on Windows: %j (%s)', async (path, reason) => {
      const s = setup(WINDOWS)

      const failure = await failureOf(s.paths.resolveLibraryFile(path))

      expect(failure.details).toEqual({ reason })
    })
  })

  it('refuses a file outside every library folder, and logs the folder, never the file', async () => {
    const s = setup()
    s.files.addFile('/etc/passwd', 'root:x:0:0')
    recordingFile(s)

    const failure = await failureOf(s.paths.resolveLibraryFile('/etc/passwd'))

    expect(failure.code).toBe('STO_E_PATH_OUTSIDE_ROOT')
    expect(failure.message).not.toContain('passwd')
    const warning = s.log.records.find((record) => record.code === 'STO_E_PATH_OUTSIDE_ROOT')
    expect(warning?.data).toEqual({ folder: '/etc' })
  })

  it('refuses a folder whose name only starts like a library folder', async () => {
    const s = setup()
    recordingFile(s)
    s.files.addFile('/home/ann/Videos/KEYREC-old/video.webm', 'x')
    s.files.addFile('/home/ann/Videos/KEYRECx', 'x')

    for (const path of ['/home/ann/Videos/KEYREC-old/video.webm', '/home/ann/Videos/KEYRECx']) {
      expect((await failureOf(s.paths.resolveLibraryFile(path))).code, path).toBe(
        'STO_E_PATH_OUTSIDE_ROOT',
      )
    }
  })

  it('refuses the library folder itself', async () => {
    const s = setup()
    recordingFile(s)

    const failure = await failureOf(s.paths.resolveLibraryFile('/home/ann/Videos/KEYREC'))

    expect(failure.code).toBe('STO_E_PATH_OUTSIDE_ROOT')
  })

  describe('and a link', () => {
    it('inside a library folder that leads out of it is refused: what counts is where the file is', async () => {
      const s = setup()
      recordingFile(s)
      s.files.addFile('/etc/passwd', 'root:x:0:0')
      s.files.addLink('/home/ann/Videos/KEYREC/2026-11/escape', '/etc')

      const failure = await failureOf(
        s.paths.resolveLibraryFile('/home/ann/Videos/KEYREC/2026-11/escape/passwd'),
      )

      expect(failure.code).toBe('STO_E_PATH_OUTSIDE_ROOT')
    })

    it('that is the file itself, and leads out, is refused too', async () => {
      const s = setup()
      recordingFile(s)
      s.files.addFile('/etc/passwd', 'root:x:0:0')
      s.files.addLink('/home/ann/Videos/KEYREC/video.webm', '/etc/passwd')

      const failure = await failureOf(
        s.paths.resolveLibraryFile('/home/ann/Videos/KEYREC/video.webm'),
      )

      expect(failure.code).toBe('STO_E_PATH_OUTSIDE_ROOT')
    })

    it('that stays inside is followed, and the real path is what is given back', async () => {
      const s = setup()
      const file = recordingFile(s)
      s.files.addLink(
        '/home/ann/Videos/KEYREC/latest',
        `${s.profile.root}/2026-11/KEYREC_2026-11-28_14-03-22`,
      )

      expect(await s.paths.resolveLibraryFile('/home/ann/Videos/KEYREC/latest/video.webm')).toBe(
        file,
      )
    })

    it('from outside, to a file inside, is a file inside', async () => {
      const s = setup()
      const file = recordingFile(s)
      s.files.addLink('/home/ann/shortcut.webm', file)

      expect(await s.paths.resolveLibraryFile('/home/ann/shortcut.webm')).toBe(file)
    })
  })

  describe('says what is wrong with a path that leads nowhere', () => {
    it('a file that is not there is STO_E_FILE_MISSING', async () => {
      const s = setup()
      recordingFile(s)

      const failure = await failureOf(
        s.paths.resolveLibraryFile('/home/ann/Videos/KEYREC/2026-11/gone/video.webm'),
      )

      expect(failure.code).toBe('STO_E_FILE_MISSING')
    })

    it('a path through a file is STO_E_FILE_MISSING too', async () => {
      const s = setup()
      const file = recordingFile(s)
      s.files.fail('realpath', fsError('ENOTDIR', 'realpath'), { path: 'video.webm/more' })

      expect((await failureOf(s.paths.resolveLibraryFile(`${file}/more`))).code).toBe(
        'STO_E_FILE_MISSING',
      )
    })

    it('a library folder that is not there (a drive that is not plugged in) holds no file', async () => {
      const s = setup()
      s.files.addFile(
        `${POSIX.userData}/${ROOTS_FILE}`,
        JSON.stringify({ version: 1, roots: ['/mnt/usb/rec'] }),
      )

      expect((await failureOf(s.paths.resolveLibraryFile('/mnt/usb/rec/video.webm'))).code).toBe(
        'STO_E_FILE_MISSING',
      )
      // ... and the folders that are there still work.
      expect(await s.paths.resolveLibraryFile(recordingFile(s))).toBe(recordingFile(s))
    })

    it('a folder is STO_E_PATH_INVALID, because only a file can be opened, shown or moved', async () => {
      const s = setup()
      recordingFile(s)

      const failure = await failureOf(
        s.paths.resolveLibraryFile(`${s.profile.root}/2026-11/KEYREC_2026-11-28_14-03-22`),
      )

      expect(failure.code).toBe('STO_E_PATH_INVALID')
      expect(failure.details).toEqual({ reason: 'not-a-file' })
    })

    it('a path that the system cannot resolve is STO_E_PATH_INVALID, with the system error as the cause', async () => {
      const s = setup()
      const file = recordingFile(s)
      const error = fsError('ELOOP', 'realpath')
      s.files.fail('realpath', error, { path: 'video.webm' })

      const failure = await failureOf(s.paths.resolveLibraryFile(file))

      expect(failure.code).toBe('STO_E_PATH_INVALID')
      expect(failure.details).toEqual({ reason: 'unresolvable' })
      expect(failure.cause).toBe(error)
    })

    it('a file that cannot be asked about is STO_E_PATH_INVALID too', async () => {
      const s = setup()
      const file = recordingFile(s)
      s.files.fail('stat', fsError('EIO', 'stat'), { path: 'video.webm' })

      expect((await failureOf(s.paths.resolveLibraryFile(file))).details).toEqual({
        reason: 'unresolvable',
      })
    })
  })

  it('ignores case where the system does', async () => {
    const s = setup(WINDOWS)
    // The system reports the file with the case that is on the disk, which is not the setting's.
    s.files.addFile('C:\\USERS\\ANN\\VIDEOS\\KEYREC\\2026-11\\a\\video.webm', 'x')
    s.files.addFolder('C:\\Users\\Ann\\Videos\\KEYREC')

    // `realpath` of the root answers with its own case, of the file with the disk's.
    expect(
      await s.paths.resolveLibraryFile('C:\\USERS\\ANN\\VIDEOS\\KEYREC\\2026-11\\a\\video.webm'),
    ).toBe('C:\\USERS\\ANN\\VIDEOS\\KEYREC\\2026-11\\a\\video.webm')
  })
})

describe('openOutputDir', () => {
  it('makes the output folder and opens it in the system', async () => {
    const s = setup()

    expect(await s.paths.openOutputDir()).toBe(true)

    expect(s.files.has('/home/ann/Videos/KEYREC')).toBe(true)
    expect(s.shell.openPath).toHaveBeenCalledExactlyOnceWith('/home/ann/Videos/KEYREC')
  })

  it('says false when the system could not open it, and logs what it said', async () => {
    const s = setup()
    s.shell.openPath.mockResolvedValueOnce('No file manager')

    expect(await s.paths.openOutputDir()).toBe(false)

    const warning = s.log.records.find(
      (record) => record.msg === 'The system could not open the output folder',
    )
    expect(warning?.data).toEqual({ reason: 'No file manager' })
  })
})

describe('openFile', () => {
  it('opens the real path in the system, and says that it did', async () => {
    const s = setup()
    const file = recordingFile(s)

    expect(await s.paths.openFile(file)).toBe(true)

    expect(s.shell.openPath).toHaveBeenCalledExactlyOnceWith(file)
  })

  it('hands the system the path that was checked, not the one it was given', async () => {
    const s = setup()
    const file = recordingFile(s)
    s.files.addLink(
      '/home/ann/Videos/KEYREC/latest',
      `${s.profile.root}/2026-11/KEYREC_2026-11-28_14-03-22`,
    )

    await s.paths.openFile('/home/ann/Videos/KEYREC/latest/video.webm')

    expect(s.shell.openPath).toHaveBeenCalledExactlyOnceWith(file)
  })

  it('opens the files that KEYREC writes, in any case', async () => {
    const s = setup()
    for (const name of [
      'a.WEBM',
      'b.mp4',
      'c.mkv',
      'd.wav',
      'e.srt',
      'f.vtt',
      'g.txt',
      'h.json',
      'i.jpg',
    ]) {
      expect(await s.paths.openFile(recordingFile(s, name)), name).toBe(true)
    }
  })

  it('says false when the system says that it could not, and logs what it said', async () => {
    const s = setup()
    const file = recordingFile(s)
    s.shell.openPath.mockResolvedValueOnce('There is no application for this file')

    expect(await s.paths.openFile(file)).toBe(false)

    const warning = s.log.records.find(
      (record) => record.msg === 'The system could not open a library file',
    )
    expect(warning?.data).toEqual({ reason: 'There is no application for this file' })
  })

  it('says false when the call itself fails', async () => {
    const s = setup()
    const file = recordingFile(s)
    s.shell.openPath.mockRejectedValueOnce(new Error('the shell is gone'))

    expect(await s.paths.openFile(file)).toBe(false)
  })

  describe('never runs a program, however it is named and wherever it is', () => {
    it.each([
      'video.exe',
      'video.bat',
      'video.cmd',
      'video.lnk',
      'video.ps1',
      'video.js',
      'video.sh',
      'video.command',
      'video.desktop',
      'video.AppImage',
      'video',
    ])('refuses %s inside the library folder', async (name) => {
      const s = setup()
      const file = recordingFile(s, name)

      const failure = await failureOf(s.paths.openFile(file))

      expect(failure.code).toBe('STO_E_PATH_INVALID')
      expect(failure.details).toEqual({ reason: 'not-openable' })
      expect(s.shell.openPath).not.toHaveBeenCalled()
    })

    it('looks at what the link leads to, not at its name', async () => {
      const s = setup()
      s.files.addFile('/home/ann/Videos/KEYREC/payload.exe', 'MZ')
      s.files.addLink('/home/ann/Videos/KEYREC/video.webm', '/home/ann/Videos/KEYREC/payload.exe')

      const failure = await failureOf(s.paths.openFile('/home/ann/Videos/KEYREC/video.webm'))

      expect(failure.details).toEqual({ reason: 'not-openable' })
      expect(s.shell.openPath).not.toHaveBeenCalled()
    })

    it('logs that it refused, with the type and not the name', async () => {
      const s = setup()
      const file = recordingFile(s, 'secret-plan.exe')

      await failureOf(s.paths.openFile(file))

      const warning = s.log.records.find((record) => record.msg.includes('type that is not opened'))
      expect(warning?.data).toEqual({ extension: '.exe' })
    })
  })

  it('does not ask the system about a file outside the library folders, or one that is not there', async () => {
    const s = setup()
    recordingFile(s)
    s.files.addFile('/etc/passwd.txt', 'x')

    expect((await failureOf(s.paths.openFile('/etc/passwd.txt'))).code).toBe(
      'STO_E_PATH_OUTSIDE_ROOT',
    )
    expect((await failureOf(s.paths.openFile(`${s.profile.root}/nowhere.webm`))).code).toBe(
      'STO_E_FILE_MISSING',
    )
    expect(s.shell.openPath).not.toHaveBeenCalled()
  })
})

describe('revealFile', () => {
  it('shows the real path in the file manager', async () => {
    const s = setup()
    const file = recordingFile(s)

    await s.paths.revealFile(file)

    expect(s.shell.showItemInFolder).toHaveBeenCalledExactlyOnceWith(file)
  })

  it('shows a file of any type, because showing runs nothing', async () => {
    const s = setup()
    const file = recordingFile(s, 'payload.exe')

    await s.paths.revealFile(file)

    expect(s.shell.showItemInFolder).toHaveBeenCalledExactlyOnceWith(file)
  })

  it('shows nothing that is outside the library folders, missing or not a file', async () => {
    const s = setup()
    recordingFile(s)
    s.files.addFile('/etc/passwd', 'x')

    expect((await failureOf(s.paths.revealFile('/etc/passwd'))).code).toBe(
      'STO_E_PATH_OUTSIDE_ROOT',
    )
    expect((await failureOf(s.paths.revealFile(`${s.profile.root}/gone.webm`))).code).toBe(
      'STO_E_FILE_MISSING',
    )
    expect((await failureOf(s.paths.revealFile('/home/ann/Videos/KEYREC/../../..'))).code).toBe(
      'STO_E_PATH_INVALID',
    )
    expect(s.shell.showItemInFolder).not.toHaveBeenCalled()
  })
})

describe('trashFiles', () => {
  function threeFiles(s: Setup): string[] {
    return [
      recordingFile(s, 'video.webm'),
      recordingFile(s, 'thumb.jpg'),
      recordingFile(s, 'transcript.json'),
    ]
  }

  it('moves each file to the trash, once, by its real path, and says how many', async () => {
    const s = setup()
    const files = threeFiles(s)

    expect(await s.paths.trashFiles(files)).toBe(3)

    expect(s.shell.trashItem.mock.calls.map(([path]) => path)).toEqual(files)
    expect(s.files.tree()).toEqual([])
  })

  it('moves a file once however many names lead to it', async () => {
    const s = setup()
    const [video] = threeFiles(s)
    s.files.addLink('/home/ann/Videos/KEYREC/link.webm', video ?? '')

    expect(
      await s.paths.trashFiles([video ?? '', '/home/ann/Videos/KEYREC/link.webm', video ?? '']),
    ).toBe(1)

    expect(s.shell.trashItem).toHaveBeenCalledTimes(1)
  })

  it('does not count a file that is not there, and does not fail for it', async () => {
    const s = setup()
    const [video, , json] = threeFiles(s)

    expect(
      await s.paths.trashFiles([video ?? '', `${s.profile.root}/gone/thumb.jpg`, json ?? '']),
    ).toBe(2)
  })

  it('has nothing to do for files that are all gone', async () => {
    const s = setup()
    recordingFile(s)

    expect(await s.paths.trashFiles([`${s.profile.root}/gone.webm`])).toBe(0)
    expect(await s.paths.trashFiles([])).toBe(0)
    expect(s.shell.trashItem).not.toHaveBeenCalled()
  })

  it('moves nothing at all when one of the paths is outside the library folders', async () => {
    const s = setup()
    const files = threeFiles(s)
    s.files.addFile('/home/ann/Documents/thesis.docx', 'x')

    const failure = await failureOf(
      s.paths.trashFiles([...files, '/home/ann/Documents/thesis.docx']),
    )

    expect(failure.code).toBe('STO_E_PATH_OUTSIDE_ROOT')
    expect(s.shell.trashItem).not.toHaveBeenCalled()
    expect(s.files.tree()).toContain(files[0])
  })

  it('moves nothing when one of the paths is not usable, or leads out through a link', async () => {
    const s = setup()
    const files = threeFiles(s)
    s.files.addFile('/etc/hosts', 'x').addLink('/home/ann/Videos/KEYREC/hosts', '/etc/hosts')

    expect((await failureOf(s.paths.trashFiles([...files, 'relative.webm']))).code).toBe(
      'STO_E_PATH_INVALID',
    )
    expect(
      (await failureOf(s.paths.trashFiles([...files, '/home/ann/Videos/KEYREC/hosts']))).code,
    ).toBe('STO_E_PATH_OUTSIDE_ROOT')
    expect(s.shell.trashItem).not.toHaveBeenCalled()
  })

  it('never deletes: the trash is the only thing it calls', async () => {
    const s = setup()
    const files = threeFiles(s)
    // A trash that keeps the files, as the real one keeps them for the person.
    s.shell.trashItem.mockImplementation(() => Promise.resolve())

    await s.paths.trashFiles(files)

    expect(s.files.tree()).toEqual([...files].sort())
    expect(s.files.journal.filter((line) => line.startsWith('remove'))).toEqual([])
  })

  describe('when the system cannot', () => {
    it('raises STO_E_TRASH_FAILED with the cause, and stops', async () => {
      const s = setup()
      const files = threeFiles(s)
      const error = new Error('the Recycle Bin is not available')
      s.shell.trashItem
        .mockImplementationOnce((path) => s.files.remove(path))
        .mockRejectedValueOnce(error)

      const failure = await failureOf(s.paths.trashFiles(files))

      expect(failure.code).toBe('STO_E_TRASH_FAILED')
      expect(failure.cause).toBe(error)
      expect(failure.message).not.toContain('/home')
      expect(s.shell.trashItem).toHaveBeenCalledTimes(2)
      const warning = s.log.records.find((record) => record.code === 'STO_E_TRASH_FAILED')
      expect(warning).toBeDefined()
    })

    it('picks up where it stopped when it is tried again, because what was moved is not there', async () => {
      const s = setup()
      const files = threeFiles(s)
      s.shell.trashItem
        .mockImplementationOnce((path) => s.files.remove(path))
        .mockRejectedValueOnce(new Error('in use'))
      await failureOf(s.paths.trashFiles(files))

      s.shell.trashItem.mockImplementation((path) => s.files.remove(path))

      expect(await s.paths.trashFiles(files)).toBe(2)
      expect(s.files.tree()).toEqual([])
    })

    it('takes a file that is gone by the time the system answers for done', async () => {
      const s = setup()
      const [video, thumb] = threeFiles(s)
      // Someone else took the first file out from under it: the trash call fails, the file is gone.
      s.shell.trashItem.mockImplementationOnce(async (path) => {
        await s.files.remove(path)
        throw new Error('ENOENT')
      })

      expect(await s.paths.trashFiles([video ?? '', thumb ?? ''])).toBe(1)
    })
  })
})

describe('writing a file', () => {
  it('writeFileAtomic writes to a .partial and renames it', async () => {
    const { paths, files } = setup()
    files.addFolder('/data')

    await paths.writeFileAtomic('/data/transcript.json', '{"ok":true}')

    expect(files.read('/data/transcript.json')).toBe('{"ok":true}')
    expect(files.journal).toContain('rename transcript.json.partial transcript.json')
    expect(files.tree()).toEqual(['/data/transcript.json'])
  })

  it('writeFileAtomic goes to a place that is not a library folder: an export goes where it was asked to', async () => {
    const { paths, files } = setup()
    files.addFolder('/home/ann/Desktop')

    await paths.writeFileAtomic(
      '/home/ann/Desktop/talk.srt',
      '1\n00:00:00,000 --> 00:00:01,000\nHi\n',
    )

    expect(files.tree()).toEqual(['/home/ann/Desktop/talk.srt'])
  })

  it('finalizePartial puts a finished file in place and says where', async () => {
    const { paths, files } = setup()
    const output = '/home/ann/Videos/KEYREC/2026-11/a/video.webm'
    files.addFile(partialPathFor(output), 'ffmpeg output')

    expect(await paths.finalizePartial(partialPathFor(output))).toBe(output)

    expect(files.read(output)).toBe('ffmpeg output')
    expect(files.tree()).toEqual([output])
  })

  it('finalizePartial takes the name that the file is to have', async () => {
    const { paths, files } = setup()
    files.addFile('/data/work.partial', 'x')

    expect(await paths.finalizePartial('/data/work.partial', '/data/talk.mkv')).toBe(
      '/data/talk.mkv',
    )
  })

  it('waits with a real timer on Windows, unless it is given another way to wait', async () => {
    vi.useFakeTimers()
    try {
      const s = setup(WINDOWS)
      const paths = s.restart({ sleep: undefined })
      s.files.addFolder('C:\\data')
      s.files.fail('rename', fsError('EPERM', 'rename'), { times: 1 })

      const writing = paths.writeFileAtomic('C:\\data\\notes.txt', 'x')
      await vi.advanceTimersByTimeAsync(10)
      await writing

      expect(s.files.read('C:\\data\\notes.txt')).toBe('x')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('listPartialFiles', () => {
  it('lists the files that were being written, newest first, where KEYREC writes them', async () => {
    const s = setup()
    const root = s.profile.root
    s.files
      .addFile(`${root}/loose.json.partial`, 'abc', 1_000)
      .addFile(
        `${root}/2026-11/KEYREC_2026-11-28_14-03-22/video.webm.partial`,
        'x'.repeat(2_000),
        3_000,
      )
      .addFile(`${root}/2026-11/KEYREC_2026-11-28_14-03-22/video.webm`, 'finished')
      .addFile(`${root}/2026-10/KEYREC_2026-10-01_09-00-00/transcript.json.partial`, '{', 2_000)
      // Too deep to be a place where KEYREC writes, a file in progress without a name, and a name
      // that only has the letters in it.
      .addFile(`${root}/2026-11/KEYREC_2026-11-28_14-03-22/more/deep.webm.partial`, 'x', 4_000)
      .addFile(`${root}/2026-11/.partial`, 'x', 5_000)
      .addFile(`${root}/2026-11/KEYREC_2026-11-28_14-03-22/notes.partial.txt`, 'x', 6_000)

    const found = await s.paths.listPartialFiles()

    expect(found).toEqual([
      {
        path: `${root}/2026-11/KEYREC_2026-11-28_14-03-22/video.webm.partial`,
        finalPath: `${root}/2026-11/KEYREC_2026-11-28_14-03-22/video.webm`,
        bytes: 2_000,
        modifiedAt: 3_000,
      },
      {
        path: `${root}/2026-10/KEYREC_2026-10-01_09-00-00/transcript.json.partial`,
        finalPath: `${root}/2026-10/KEYREC_2026-10-01_09-00-00/transcript.json`,
        bytes: 1,
        modifiedAt: 2_000,
      },
      {
        path: `${root}/loose.json.partial`,
        finalPath: `${root}/loose.json`,
        bytes: 3,
        modifiedAt: 1_000,
      },
    ])
  })

  it('looks in every library folder, and in none that is not there', async () => {
    const s = setup()
    s.files
      .addFile('/old/a/talk.srt.partial', 'x', 10)
      .addFile(
        `${POSIX.userData}/${ROOTS_FILE}`,
        JSON.stringify({ version: 1, roots: ['/old/a', '/mnt/missing'] }),
      )

    expect((await s.paths.listPartialFiles()).map((file) => file.path)).toEqual([
      '/old/a/talk.srt.partial',
    ])
  })

  it('does not follow a link out of the library folder', async () => {
    const s = setup()
    s.files.addFile('/elsewhere/x.partial', 'x', 10).addLink(`${s.profile.root}/out`, '/elsewhere')
    s.files.addFolder(s.profile.root)

    expect(await s.paths.listPartialFiles()).toEqual([])
  })

  it('is empty for a library with nothing in progress, and for a machine that has no folder yet', async () => {
    expect(await setup().paths.listPartialFiles()).toEqual([])
  })

  it('leaves out a file that was finished while it looked', async () => {
    const s = setup()
    s.files.addFile(`${s.profile.root}/a.srt.partial`, 'x', 10)
    s.files.fail('stat', fsError('ENOENT', 'stat'), { path: 'a.srt.partial' })

    expect(await s.paths.listPartialFiles()).toEqual([])
  })
})

describe('the service of the app', () => {
  it('is made on first use, is the same until it is replaced, and is made again after undefined', () => {
    const first = getPathsService()

    expect(first).toBeInstanceOf(PathsService)
    expect(getPathsService()).toBe(first)

    const replacement = createPathsService()
    setPathsService(replacement)
    expect(getPathsService()).toBe(replacement)

    setPathsService(undefined)
    expect(getPathsService()).not.toBe(replacement)
    expect(getPathsService()).not.toBe(first)
  })

  it('reads storage.outputDir from the settings service when it is asked', () => {
    const folder = process.platform === 'win32' ? 'D:\\Recordings' : '/data/recordings'
    electron.app.getPath.mockReturnValue(process.platform === 'win32' ? 'C:\\Videos' : '/videos')
    const paths = createPathsService({
      homeDir: () => (process.platform === 'win32' ? 'C:\\Home' : '/home/x'),
    })

    setSettingsService(
      createMemorySettingsService({ settings: { storage: { outputDir: folder } } }).service,
    )
    expect(paths.outputDir()).toBe(folder)

    const { service } = createMemorySettingsService({ settings: { storage: { outputDir: null } } })
    setSettingsService(service)
    expect(paths.outputDir()).toBe(paths.defaultOutputDir())
  })

  it('keeps its list of former output folders in the user data folder that Electron names', async () => {
    const userData =
      process.platform === 'win32' ? 'C:\\Users\\Ann\\AppData\\KEYREC' : '/home/ann/.config/keyrec'
    electron.app.getPath.mockImplementation((name) => (name === 'userData' ? userData : '/videos'))
    const files = new MemoryFiles(process.platform)
    const folder = process.platform === 'win32' ? 'D:\\Rec' : '/data/rec'
    const paths = createPathsService({
      files,
      outputDirSetting: () => folder,
      homeDir: () => (process.platform === 'win32' ? 'C:\\Users\\Ann' : '/home/ann'),
    })

    await paths.ensureOutputDir()

    expect(electron.app.getPath).toHaveBeenCalledWith('userData')
    const listed = files.tree().filter((path) => path.endsWith(ROOTS_FILE))
    expect(listed).toHaveLength(1)
    expect(listed[0]?.startsWith(userData)).toBe(true)
  })
})

describe("Electron's shell", () => {
  it('is looked up at every call, so that the shell seam of the tests, which replaces its functions, sees them', async () => {
    const s = setup()
    // No `shell` in the options: the service uses Electron's, which the mock above stands for.
    const paths = createPathsService({
      platform: 'linux',
      files: s.files,
      outputDirSetting: () => null,
      videosDir: () => POSIX.videos,
      homeDir: () => POSIX.home,
      userDataDir: () => POSIX.userData,
      logger: s.log.logger,
    })
    const file = recordingFile(s)
    electron.shell.openPath.mockResolvedValue('')
    electron.shell.trashItem.mockResolvedValue(undefined)

    await paths.openFile(file)
    expect(electron.shell.openPath).toHaveBeenCalledExactlyOnceWith(file)

    // The seam replaces the function on the object, after the service exists.
    const original = electron.shell.openPath
    const replaced = vi.fn<(path: string) => Promise<string>>(() => Promise.resolve(''))
    electron.shell.openPath = replaced
    try {
      await paths.openFile(file)
      expect(replaced).toHaveBeenCalledExactlyOnceWith(file)
      expect(original).toHaveBeenCalledTimes(1)
    } finally {
      electron.shell.openPath = original
    }

    await paths.revealFile(file)
    expect(electron.shell.showItemInFolder).toHaveBeenCalledExactlyOnceWith(file)
    await paths.trashFiles([file])
    expect(electron.shell.trashItem).toHaveBeenCalledExactlyOnceWith(file)
  })

  it('is seen by the shell seam of TEST-02, which records the calls and runs none of them', async () => {
    const s = setup()
    // An object whose functions would really open a program, show a folder or move a file.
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
    const { handle, dispose } = installShellSeam(real, new CallLog())
    const paths = s.restart({ shell: real })
    const video = recordingFile(s, 'video.webm')
    const thumb = recordingFile(s, 'thumb.jpg')

    try {
      expect(await paths.openFile(video)).toBe(true)
      await paths.revealFile(video)
      expect(await paths.trashFiles([video, thumb])).toBe(2)

      expect(handle.calls().map((call) => [call.method, call.args])).toEqual([
        ['openPath', [video]],
        ['showItemInFolder', [video]],
        ['trashItem', [video]],
        ['trashItem', [thumb]],
      ])
    } finally {
      dispose()
    }
  })
})
