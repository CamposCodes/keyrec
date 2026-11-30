import { describe, expect, it } from 'vitest'
import { KeyrecError } from '../../shared/errors'
import { createMemoryLogger } from '../log'
import { AtomicFiles, errnoOf } from './paths-fs'
import { MemoryFiles, fsError } from './paths.testkit'

// The atomic write of PathsService (STO-03), step by step, over a file system in memory that can be made
// to fail at any call. The real file system, and a real crash, are in tests/integration/paths.

function setup(platform: NodeJS.Platform = 'linux') {
  const files = new MemoryFiles(platform)
  const sleeps: number[] = []
  const log = createMemoryLogger('paths')
  const atomic = new AtomicFiles({
    files,
    platform,
    sleep: (ms) => {
      sleeps.push(ms)
      return Promise.resolve()
    },
    logger: log.logger,
  })
  return { files, sleeps, log, atomic }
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

describe('errnoOf', () => {
  it('reads the code of a system error, and nothing else', () => {
    expect(errnoOf(fsError('ENOSPC'))).toBe('ENOSPC')
    expect(errnoOf({ code: 'EBUSY' })).toBe('EBUSY')
    expect(errnoOf(new Error('x'))).toBeUndefined()
    expect(errnoOf({ code: 5 })).toBeUndefined()
    expect(errnoOf(null)).toBeUndefined()
    expect(errnoOf('ENOENT')).toBeUndefined()
  })
})

describe('AtomicFiles.write', () => {
  const target = '/rec/notes.txt'

  it('writes to a .partial, flushes it, and only then gives it its name', async () => {
    const { files, atomic } = setup()
    files.addFolder('/rec')

    await atomic.write(target, 'hello')

    expect(files.journal).toEqual([
      'open notes.txt.partial wx',
      'writeFile notes.txt.partial 5',
      'sync notes.txt.partial',
      'close notes.txt.partial',
      'rename notes.txt.partial notes.txt',
      'syncFolder rec',
    ])
    expect(files.tree()).toEqual([target])
    expect(files.read(target)).toBe('hello')
  })

  it('writes text as UTF-8 without a byte order mark, and bytes as they are', async () => {
    const { files, atomic } = setup()
    files.addFolder('/rec')

    await atomic.write(target, 'héllo ✓')
    expect(files.readBytes(target)).toEqual(new Uint8Array(Buffer.from('héllo ✓', 'utf8')))

    await atomic.write('/rec/bytes.bin', Uint8Array.of(0xff, 0x00, 0x7f))
    expect(files.readBytes('/rec/bytes.bin')).toEqual(Uint8Array.of(0xff, 0x00, 0x7f))
  })

  it('writes nothing as a file of no bytes', async () => {
    const { files, atomic } = setup()
    files.addFolder('/rec')

    await atomic.write(target, '')

    expect(files.read(target)).toBe('')
    expect(files.tree()).toEqual([target])
  })

  it('replaces a file that is there, as a whole', async () => {
    const { files, atomic } = setup()
    files.addFile(target, 'old and long text')

    await atomic.write(target, 'new')

    expect(files.read(target)).toBe('new')
    expect(files.tree()).toEqual([target])
  })

  it('starts again over a .partial that a crash left', async () => {
    const { files, atomic } = setup()
    files.addFile('/rec/notes.txt.partial', 'torn by a cra')
    files.addFile(target, 'the version before')

    await atomic.write(target, 'whole')

    expect(files.read(target)).toBe('whole')
    expect(files.tree()).toEqual([target])
  })

  describe('when a step fails', () => {
    const steps = [
      ['open', fsError('EACCES')],
      ['writeFile', fsError('ENOSPC', 'write')],
      ['sync', fsError('EIO', 'fsync')],
      ['close', fsError('EIO', 'close')],
      ['rename', fsError('EBUSY', 'rename')],
    ] as const

    it.each(steps)(
      'at %s it raises STO_E_FINALIZE with the system error behind it, and leaves the old file and no .partial',
      async (call, error) => {
        const { files, atomic } = setup()
        files.addFile(target, 'the version before')
        files.fail(call, error)

        const failure = await failureOf(atomic.write(target, 'the new version'))

        expect(failure.code).toBe('STO_E_FINALIZE')
        expect(failure.cause).toBe(error)
        expect(failure.details).toEqual({ step: 'write', errno: errnoOf(error) })
        // The message crosses the IPC boundary: it holds no path.
        expect(failure.message).not.toContain('/rec')
        expect(files.read(target)).toBe('the version before')
        expect(files.tree()).toEqual([target])
      },
    )

    it('with a full disk halfway through the data, the half is not what the file becomes', async () => {
      const { files, atomic } = setup()
      files.addFile(target, 'the version before')
      files.fail('writeFile', fsError('ENOSPC', 'write'), { torn: 4 })

      const failure = await failureOf(atomic.write(target, 'the new version'))

      expect(failure.details).toMatchObject({ errno: 'ENOSPC' })
      expect(files.read(target)).toBe('the version before')
      expect(files.tree()).toEqual([target])
    })

    it('does not close a file twice when the close is what failed', async () => {
      const { files, atomic } = setup()
      files.fail('close', fsError('EIO', 'close'), { times: 1 })

      await failureOf(atomic.write(target, 'x'))

      // A second close would have worked, and been written down.
      expect(files.journal.filter((line) => line.startsWith('close'))).toEqual([])
    })

    it('still reports the first error when the clean-up fails too, and says so in the log', async () => {
      const { files, atomic, log } = setup()
      files.addFolder('/rec')
      files.fail('rename', fsError('EBUSY', 'rename'))
      files.fail('remove', fsError('EPERM', 'unlink'), { after: 1 })

      const failure = await failureOf(atomic.write(target, 'x'))

      expect(failure.details).toMatchObject({ errno: 'EBUSY' })
      expect(log.records.map((record) => record.msg)).toContain(
        'A file in progress could not be removed after a failure',
      )
    })

    it('does not flush the folder for a rename that did not happen', async () => {
      const { files, atomic } = setup()
      files.addFolder('/rec')
      files.fail('rename', fsError('EBUSY', 'rename'))

      await failureOf(atomic.write(target, 'x'))

      expect(files.journal.filter((line) => line.startsWith('syncFolder'))).toEqual([])
    })

    it('says that a folder that is not there is the problem, not a missing file', async () => {
      const { atomic } = setup()

      const failure = await failureOf(atomic.write('/nowhere/notes.txt', 'x'))

      expect(failure.code).toBe('STO_E_FINALIZE')
      expect(failure.details).toMatchObject({ errno: 'ENOENT' })
    })

    it('cannot put a file over a folder', async () => {
      const { files, atomic } = setup()
      files.addFolder('/rec/notes.txt')

      const failure = await failureOf(atomic.write(target, 'x'))

      expect(failure.code).toBe('STO_E_FINALIZE')
      expect(files.tree()).toEqual([])
    })
  })

  describe('the paths it accepts', () => {
    it.each([
      ['rec/notes.txt', 'not-absolute'],
      ['/rec/../etc/notes.txt', 'dot-segment'],
      ['/rec/notes\0.txt', 'nul'],
      ['', 'empty'],
      ['/rec/notes.txt.partial', 'partial-name'],
    ])('refuses %j (%s) before it touches the disk', async (path, reason) => {
      const { files, atomic } = setup()

      const failure = await failureOf(atomic.write(path, 'x'))

      expect(failure.code).toBe('STO_E_PATH_INVALID')
      expect(failure.details).toEqual({ reason })
      expect(files.journal).toEqual([])
    })

    it('refuses the names that Windows keeps for devices, which would write to the device', async () => {
      const { files, atomic } = setup('win32')
      files.addFolder('C:\\rec')

      for (const path of ['C:\\rec\\NUL', 'C:\\rec\\com1.txt', 'C:\\rec\\aux.srt']) {
        const failure = await failureOf(atomic.write(path, 'x'))
        expect(failure.details, path).toEqual({ reason: 'reserved-name' })
      }
      expect(files.journal).toEqual([])
    })

    it('refuses a hidden data stream and the \\\\?\\ form on Windows', async () => {
      const { atomic } = setup('win32')

      expect((await failureOf(atomic.write('C:\\rec\\a.txt:stream', 'x'))).details).toEqual({
        reason: 'stream',
      })
      expect((await failureOf(atomic.write('\\\\?\\C:\\rec\\a.txt', 'x'))).details).toEqual({
        reason: 'device-namespace',
      })
    })
  })

  describe('on Windows, where a rename fails for a moment while a scanner has the file', () => {
    const winTarget = 'C:\\rec\\notes.txt'

    it('repeats the rename with growing waits until it works', async () => {
      const { files, sleeps, atomic } = setup('win32')
      files.addFolder('C:\\rec')
      files.fail('rename', fsError('EPERM', 'rename'), { times: 3 })

      await atomic.write(winTarget, 'hello')

      expect(sleeps).toEqual([10, 20, 40])
      expect(files.read(winTarget)).toBe('hello')
      expect(files.tree()).toEqual([winTarget])
    })

    it('also repeats the creation of the .partial, and takes EACCES and EBUSY for the same thing', async () => {
      const { files, sleeps, atomic } = setup('win32')
      files.addFolder('C:\\rec')
      files.fail('open', fsError('EBUSY'), { times: 1 })
      files.fail('rename', fsError('EACCES', 'rename'), { times: 1 })

      await atomic.write(winTarget, 'hello')

      expect(sleeps).toEqual([10, 10])
      expect(files.read(winTarget)).toBe('hello')
    })

    it('gives up after about a second, and says what the system said', async () => {
      const { files, sleeps, atomic } = setup('win32')
      files.addFolder('C:\\rec')
      files.addFile(winTarget, 'the version before')
      files.fail('rename', fsError('EPERM', 'rename'))

      const failure = await failureOf(atomic.write(winTarget, 'new'))

      expect(sleeps).toEqual([10, 20, 40, 80, 160, 200, 200, 200])
      expect(failure.code).toBe('STO_E_FINALIZE')
      expect(failure.details).toMatchObject({ errno: 'EPERM' })
      expect(files.read(winTarget)).toBe('the version before')
      expect(files.tree()).toEqual([winTarget])
    })

    it('does not repeat what is not about a lock', async () => {
      const { files, sleeps, atomic } = setup('win32')
      files.addFolder('C:\\rec')
      files.fail('rename', fsError('ENOSPC', 'rename'))

      const failure = await failureOf(atomic.write(winTarget, 'x'))

      expect(sleeps).toEqual([])
      expect(failure.details).toMatchObject({ errno: 'ENOSPC' })
    })
  })

  it('does not repeat a refusal on macOS or Linux, where EPERM and EACCES are real', async () => {
    for (const platform of ['linux', 'darwin'] as const) {
      const { files, sleeps, atomic } = setup(platform)
      files.addFolder('/rec')
      files.fail('rename', fsError('EPERM', 'rename'), { times: 1 })

      const failure = await failureOf(atomic.write('/rec/notes.txt', 'x'))

      expect(sleeps, platform).toEqual([])
      expect(failure.details, platform).toMatchObject({ errno: 'EPERM' })
    }
  })

  describe('writes to the same file', () => {
    it('go one after the other, never mixed, and the last one wins', async () => {
      const { files, atomic } = setup()
      files.addFolder('/rec')

      await Promise.all([
        atomic.write(target, 'first'),
        atomic.write(target, 'second'),
        atomic.write(target, 'third'),
      ])

      const once = [
        'open notes.txt.partial wx',
        'writeFile notes.txt.partial 5',
        'sync notes.txt.partial',
        'close notes.txt.partial',
        'rename notes.txt.partial notes.txt',
        'syncFolder rec',
      ]
      // 'first' and 'third' are five letters, 'second' is six: the sizes tell the writes apart.
      expect(files.journal).toEqual([
        ...once,
        ...once.map((line) => line.replace('5', '6')),
        ...once,
      ])
      expect(files.read(target)).toBe('third')
      expect(files.tree()).toEqual([target])
    })

    it('are queued also when the names differ only by case, where the system ignores it', async () => {
      const { files, atomic } = setup('win32')
      // The file system in memory tells the spellings apart, which a real Windows one does not.
      files.addFolder('C:\\rec').addFolder('c:\\REC')

      await Promise.all([
        atomic.write('C:\\rec\\Notes.txt', 'first'),
        atomic.write('c:\\REC\\notes.TXT', 'second'),
      ])

      const at = (prefix: string): number[] =>
        files.journal.flatMap((line, index) => (line.startsWith(prefix) ? [index] : []))
      const opens = at('open')
      const renames = at('rename')
      expect(opens).toHaveLength(2)
      expect(renames).toHaveLength(2)
      // The second one opens its file after the first one has renamed its own: nothing overlapped.
      expect(opens[1]).toBeGreaterThan(renames[0] ?? Number.POSITIVE_INFINITY)
    })

    it('do not wait for a write to another file', async () => {
      const { files, atomic } = setup()
      files.addFolder('/rec')
      files.fail('rename', fsError('EBUSY', 'rename'), { path: '/rec/a.txt' })

      const results = await Promise.allSettled([
        atomic.write('/rec/a.txt', 'a'),
        atomic.write('/rec/b.txt', 'b'),
      ])

      expect(results.map((result) => result.status)).toEqual(['rejected', 'fulfilled'])
      expect(files.read('/rec/b.txt')).toBe('b')
    })

    it('go on after one of them failed', async () => {
      const { files, atomic } = setup()
      files.addFolder('/rec')
      files.fail('rename', fsError('EBUSY', 'rename'), { times: 1 })

      const results = await Promise.allSettled([
        atomic.write(target, 'first'),
        atomic.write(target, 'second'),
      ])

      expect(results.map((result) => result.status)).toEqual(['rejected', 'fulfilled'])
      expect(files.read(target)).toBe('second')
      expect(files.tree()).toEqual([target])
    })
  })
})

describe('AtomicFiles.finalize', () => {
  const partial = '/rec/video.webm.partial'
  const target = '/rec/video.webm'

  it('flushes a file that someone else wrote and gives it its name, in the same folder', async () => {
    const { files, atomic } = setup()
    files.addFile(partial, 'the output of ffmpeg')

    const final = await atomic.finalize(partial)

    expect(final).toBe(target)
    expect(files.journal).toEqual([
      'open video.webm.partial r+',
      'sync video.webm.partial',
      'close video.webm.partial',
      'rename video.webm.partial video.webm',
      'syncFolder rec',
    ])
    expect(files.tree()).toEqual([target])
    expect(files.read(target)).toBe('the output of ffmpeg')
  })

  it('replaces a file that has the name', async () => {
    const { files, atomic } = setup()
    files.addFile(target, 'an older run')
    files.addFile(partial, 'this run')

    await atomic.finalize(partial)

    expect(files.read(target)).toBe('this run')
    expect(files.tree()).toEqual([target])
  })

  it('takes a name of its own, in the same folder', async () => {
    const { files, atomic } = setup()
    files.addFile('/rec/work.partial', 'x')

    expect(await atomic.finalize('/rec/work.partial', '/rec/video.mkv')).toBe('/rec/video.mkv')
    expect(files.tree()).toEqual(['/rec/video.mkv'])
  })

  it('finishes a file of no bytes: whether that is a result is for the caller to say', async () => {
    const { files, atomic } = setup()
    files.addFile('/rec/empty.srt.partial', '')

    await atomic.finalize('/rec/empty.srt.partial')

    expect(files.read('/rec/empty.srt')).toBe('')
  })

  it.each([
    ['/rec/video.webm', undefined, 'not-partial'],
    ['/rec/video.webm.partial', '/rec/other.webm.partial', 'partial-name'],
    ['/rec/video.webm.partial', '/elsewhere/video.webm', 'other-folder'],
    ['/rec/video.webm.partial', '/rec/sub/video.webm', 'other-folder'],
    ['rec/video.webm.partial', undefined, 'not-absolute'],
    ['/rec/../x/video.webm.partial', undefined, 'dot-segment'],
    ['/rec/.partial', undefined, 'not-partial'],
  ] as const)('refuses %j to %j (%s) and touches nothing', async (from, to, reason) => {
    const { files, atomic } = setup()
    files.addFile('/rec/video.webm.partial', 'x')

    const failure = await failureOf(atomic.finalize(from, to))

    expect(failure.code).toBe('STO_E_PATH_INVALID')
    expect(failure.details).toEqual({ reason })
    expect(files.journal).toEqual([])
    expect(files.tree()).toEqual(['/rec/video.webm.partial'])
  })

  it('says STO_E_FILE_MISSING for a .partial that is not there', async () => {
    const { atomic } = setup()

    const failure = await failureOf(atomic.finalize(partial))

    expect(failure.code).toBe('STO_E_FILE_MISSING')
  })

  it('says STO_E_FILE_MISSING when the .partial goes between the check and the rename', async () => {
    const { files, atomic } = setup()
    files.addFile(partial, 'x')
    files.fail('rename', fsError('ENOENT', 'rename'))

    const failure = await failureOf(atomic.finalize(partial))

    expect(failure.code).toBe('STO_E_FILE_MISSING')
  })

  it('refuses a .partial that is a folder', async () => {
    const { files, atomic } = setup()
    files.addFolder(partial)

    const failure = await failureOf(atomic.finalize(partial))

    expect(failure.code).toBe('STO_E_PATH_INVALID')
    expect(failure.details).toEqual({ reason: 'not-a-file' })
  })

  it('keeps the .partial when the rename fails: it is the only copy of what was made', async () => {
    const { files, atomic } = setup()
    files.addFile(partial, 'the output of ffmpeg')
    files.addFile(target, 'an older run')
    files.fail('rename', fsError('EBUSY', 'rename'))

    const failure = await failureOf(atomic.finalize(partial))

    expect(failure.code).toBe('STO_E_FINALIZE')
    expect(failure.details).toEqual({ step: 'finalize', errno: 'EBUSY' })
    expect(files.read(partial)).toBe('the output of ffmpeg')
    expect(files.read(target)).toBe('an older run')
  })

  it('does not fail because the flush cannot be made: the rename is what matters', async () => {
    const { files, atomic, log } = setup()
    files.addFile(partial, 'x')
    files.fail('open', fsError('EACCES'), { path: '.partial' })

    expect(await atomic.finalize(partial)).toBe(target)

    expect(files.tree()).toEqual([target])
    expect(log.records.map((record) => record.msg)).toContain(
      'A file could not be flushed before it was put in place',
    )
  })

  it('closes the file that it flushed even when the flush failed', async () => {
    const { files, atomic } = setup()
    files.addFile(partial, 'x')
    files.fail('sync', fsError('EIO', 'fsync'))

    await atomic.finalize(partial)

    expect(files.journal).toContain('close video.webm.partial')
  })

  it('repeats the rename on Windows, as the write does', async () => {
    const { files, sleeps, atomic } = setup('win32')
    files.addFile('C:\\rec\\video.webm.partial', 'x')
    files.fail('rename', fsError('EBUSY', 'rename'), { times: 2 })

    expect(await atomic.finalize('C:\\rec\\video.webm.partial')).toBe('C:\\rec\\video.webm')

    expect(sleeps).toEqual([10, 20])
  })
})
