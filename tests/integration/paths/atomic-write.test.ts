import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, stat, symlink, writeFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { KeyrecError } from '../../../src/shared/errors'
import { createMemoryLogger } from '../../../src/main/log'
import { AtomicFiles, nodeFileOps, type FileOps } from '../../../src/main/services/paths-fs'
import { makeTmpDir } from '../helpers/tmpdir'

// STO-03, the atomic write and the rename on finalize, on the real file system. The steps and the
// failures are tested over a file system in memory in src/main/services/paths-fs.test.ts; what only the real
// one shows is here: that a reader never sees a torn file, that the target is untouched until the
// rename, that a rename really replaces, and that Windows lets all this happen. The same code with a
// process that is killed in the middle is in atomic-write.kill.test.ts.

function atomicOver(files: FileOps = nodeFileOps): AtomicFiles {
  return new AtomicFiles({
    files,
    platform: process.platform,
    sleep: (ms) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms)
      }),
    logger: createMemoryLogger('paths').logger,
  })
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

const sha256 = (data: Uint8Array | string): string =>
  createHash('sha256').update(data).digest('hex')

describe('writeFile on the real file system', () => {
  it('writes text and bytes as given, and leaves nothing else in the folder', async () => {
    const tmp = await makeTmpDir()
    const atomic = atomicOver()
    const text = 'Reunião de planejamento – São Paulo ✓\n'
    const bytes = randomBytes(8 * 1024 * 1024)

    await atomic.write(tmp.join('notes.txt'), text)
    await atomic.write(tmp.join('video.bin'), bytes)

    expect(await readFile(tmp.join('notes.txt'), 'utf8')).toBe(text)
    // No byte order mark, whatever the platform.
    expect((await readFile(tmp.join('notes.txt')))[0]).not.toBe(0xef)
    expect(sha256(await readFile(tmp.join('video.bin')))).toBe(sha256(bytes))
    expect((await readdir(tmp.path)).sort()).toEqual(['notes.txt', 'video.bin'])
  })

  it('writes an empty file', async () => {
    const tmp = await makeTmpDir()

    await atomicOver().write(tmp.join('empty.srt'), '')

    expect((await stat(tmp.join('empty.srt'))).size).toBe(0)
    expect(await readdir(tmp.path)).toEqual(['empty.srt'])
  })

  it('replaces a file that is there', async () => {
    const tmp = await makeTmpDir()
    await writeFile(tmp.join('notes.txt'), 'old and long text')

    await atomicOver().write(tmp.join('notes.txt'), 'new')

    expect(await readFile(tmp.join('notes.txt'), 'utf8')).toBe('new')
    expect(await readdir(tmp.path)).toEqual(['notes.txt'])
  })

  it('leaves the target as it was until the rename, when the new file is already whole in its .partial', async () => {
    const tmp = await makeTmpDir()
    const target = tmp.join('notes.txt')
    await writeFile(target, 'the version before')
    const reached = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    const files: FileOps = {
      ...nodeFileOps,
      rename: async (from, to) => {
        reached.resolve(undefined)
        await release.promise
        await nodeFileOps.rename(from, to)
      },
    }

    const writing = atomicOver(files).write(target, 'the new version')
    await reached.promise

    // Here a reader of the target sees the old file, and the new one is complete next to it.
    expect(await readFile(target, 'utf8')).toBe('the version before')
    expect(await readFile(`${target}.partial`, 'utf8')).toBe('the new version')
    release.resolve(undefined)
    await writing
    expect(await readFile(target, 'utf8')).toBe('the new version')
    expect(await readdir(tmp.path)).toEqual(['notes.txt'])
  })

  it('is read whole, in order, by a reader that never stops', async () => {
    const tmp = await makeTmpDir()
    const target = tmp.join('versions.txt')
    const atomic = atomicOver()
    const versions = 30
    const body = (version: number): string =>
      `${String(version)}:${'x'.repeat(version * 3_000)}:${String(version)}`
    await atomic.write(target, body(1))

    const control = { writing: true }
    const seen: number[] = []
    let torn = 0
    let unreadable = 0
    const reader = (async () => {
      while (control.writing) {
        try {
          const text = await readFile(target, 'utf8')
          const match = /^(\d+):(x+):(\d+)$/.exec(text)
          if (
            match === null ||
            match[1] !== match[3] ||
            (match[2] ?? '').length !== Number(match[1]) * 3_000
          ) {
            torn += 1
          } else {
            seen.push(Number(match[1]))
          }
        } catch {
          // A file that is locked for a moment, on Windows, is not a torn read.
          unreadable += 1
        }
        // A pause between reads leaves the rename a moment: a reader that holds the file open without
        // a break can outlast the retries of the rename on a slow Windows runner (CI, EPERM), which no
        // reader of the app does.
        await new Promise<void>((resolve) => setTimeout(resolve, 15))
      }
    })()

    for (let version = 2; version <= versions; version += 1) {
      await atomic.write(target, body(version))
      // A moment between versions, so that the reader sees several of them on a fast disk too.
      await new Promise<void>((resolve) => setTimeout(resolve, 5))
    }
    control.writing = false
    await reader

    expect(torn).toBe(0)
    expect(seen.length).toBeGreaterThan(3)
    expect(seen).toEqual([...seen].sort((a, b) => a - b))
    expect(unreadable).toBeLessThan(seen.length)
    expect(await readFile(target, 'utf8')).toBe(body(versions))
    expect(await readdir(tmp.path)).toEqual(['versions.txt'])
  })

  it('takes writes to the same file one after the other, and the last one wins', async () => {
    const tmp = await makeTmpDir()
    const target = tmp.join('notes.txt')
    const atomic = atomicOver()

    await Promise.all(
      Array.from({ length: 25 }, (_, index) => atomic.write(target, `write ${String(index)}`)),
    )

    expect(await readFile(target, 'utf8')).toBe('write 24')
    expect(await readdir(tmp.path)).toEqual(['notes.txt'])
  })

  it('writes to many files at once', async () => {
    const tmp = await makeTmpDir()
    const atomic = atomicOver()

    await Promise.all(
      Array.from({ length: 40 }, (_, index) =>
        atomic.write(tmp.join(`file-${String(index)}.json`), `{"n":${String(index)}}`),
      ),
    )

    const names = await readdir(tmp.path)
    expect(names).toHaveLength(40)
    expect(names.some((name) => name.endsWith('.partial'))).toBe(false)
    expect(await readFile(tmp.join('file-17.json'), 'utf8')).toBe('{"n":17}')
  })

  describe('and what goes wrong', () => {
    it('a full disk halfway through leaves the old file, and no .partial', async () => {
      const tmp = await makeTmpDir()
      const target = tmp.join('notes.txt')
      await writeFile(target, 'the version before')
      const files: FileOps = {
        ...nodeFileOps,
        open: async (path, flags) => {
          const file = await nodeFileOps.open(path, flags)
          return {
            writeFile: async (data) => {
              await file.writeFile(
                typeof data === 'string' ? data.slice(0, 4) : data.subarray(0, 4),
              )
              throw Object.assign(new Error('ENOSPC: no space left on device, write'), {
                code: 'ENOSPC',
              })
            },
            sync: () => file.sync(),
            close: () => file.close(),
          }
        },
      }

      const failure = await failureOf(atomicOver(files).write(target, 'the new version'))

      expect(failure.code).toBe('STO_E_FINALIZE')
      expect(failure.details).toMatchObject({ errno: 'ENOSPC' })
      expect(await readFile(target, 'utf8')).toBe('the version before')
      expect(await readdir(tmp.path)).toEqual(['notes.txt'])
    })

    it('a folder where the file should go fails with STO_E_FINALIZE, and takes its .partial away', async () => {
      const tmp = await makeTmpDir()
      await mkdir(tmp.join('notes.txt'))

      const failure = await failureOf(atomicOver().write(tmp.join('notes.txt'), 'x'))

      expect(failure.code).toBe('STO_E_FINALIZE')
      expect(await readdir(tmp.path)).toEqual(['notes.txt'])
      expect((await stat(tmp.join('notes.txt'))).isDirectory()).toBe(true)
    })

    it('a folder that is not there fails with STO_E_FINALIZE and ENOENT', async () => {
      const tmp = await makeTmpDir()

      const failure = await failureOf(atomicOver().write(tmp.join('nowhere', 'notes.txt'), 'x'))

      expect(failure.code).toBe('STO_E_FINALIZE')
      expect(failure.details).toMatchObject({ errno: 'ENOENT' })
    })

    it('a path with ".." in it is refused before anything is written', async () => {
      const tmp = await makeTmpDir()
      await mkdir(tmp.join('inner'))

      const failure = await failureOf(atomicOver().write(`${tmp.path}/inner/../escape.txt`, 'x'))

      expect(failure.code).toBe('STO_E_PATH_INVALID')
      expect(await readdir(tmp.path)).toEqual(['inner'])
    })

    it('does not write through a link that was planted where the .partial goes', async () => {
      const tmp = await makeTmpDir()
      const victim = tmp.join('victim.txt')
      await writeFile(victim, 'must not change')
      try {
        await symlink(victim, tmp.join('notes.txt.partial'), 'file')
      } catch {
        // Windows lets only an administrator or a developer make a link to a file: nothing to plant.
        return
      }

      await atomicOver().write(tmp.join('notes.txt'), 'the new version')

      expect(await readFile(victim, 'utf8')).toBe('must not change')
      expect(await readFile(tmp.join('notes.txt'), 'utf8')).toBe('the new version')
      expect((await readdir(tmp.path)).sort()).toEqual(['notes.txt', 'victim.txt'])
    })
  })
})

describe('finalize on the real file system', () => {
  it('gives the file that a producer wrote its name, and the .partial is gone', async () => {
    const tmp = await makeTmpDir()
    const output = randomBytes(2 * 1024 * 1024)
    // Written as ffmpeg would: a program of its own writes the file, and only then does the app finalize it.
    await writeFile(tmp.join('video.webm.partial'), output)
    expect(await readdir(tmp.path)).toEqual(['video.webm.partial'])

    const final = await atomicOver().finalize(tmp.join('video.webm.partial'))

    expect(final).toBe(tmp.join('video.webm'))
    expect(sha256(await readFile(final))).toBe(sha256(output))
    expect(await readdir(tmp.path)).toEqual(['video.webm'])
  })

  it('replaces a file that has the name, in one step', async () => {
    const tmp = await makeTmpDir()
    await writeFile(tmp.join('video.webm'), 'an older run')
    await writeFile(tmp.join('video.webm.partial'), 'this run')

    await atomicOver().finalize(tmp.join('video.webm.partial'))

    expect(await readFile(tmp.join('video.webm'), 'utf8')).toBe('this run')
    expect(await readdir(tmp.path)).toEqual(['video.webm'])
  })

  it('takes a name of its own in the same folder', async () => {
    const tmp = await makeTmpDir()
    await writeFile(tmp.join('work.partial'), 'x')

    expect(await atomicOver().finalize(tmp.join('work.partial'), tmp.join('talk.mkv'))).toBe(
      tmp.join('talk.mkv'),
    )

    expect(await readdir(tmp.path)).toEqual(['talk.mkv'])
  })

  it('keeps the .partial when it cannot finish, with the file that was there untouched', async () => {
    const tmp = await makeTmpDir()
    await mkdir(tmp.join('video.webm'))
    await writeFile(tmp.join('video.webm.partial'), 'what the producer made')

    const failure = await failureOf(atomicOver().finalize(tmp.join('video.webm.partial')))

    expect(failure.code).toBe('STO_E_FINALIZE')
    expect(await readFile(tmp.join('video.webm.partial'), 'utf8')).toBe('what the producer made')
  })

  it('says STO_E_FILE_MISSING for a .partial that is not there', async () => {
    const tmp = await makeTmpDir()

    const failure = await failureOf(atomicOver().finalize(tmp.join('video.webm.partial')))

    expect(failure.code).toBe('STO_E_FILE_MISSING')
  })

  it('does not finish a folder', async () => {
    const tmp = await makeTmpDir()
    await mkdir(tmp.join('video.webm.partial'))

    const failure = await failureOf(atomicOver().finalize(tmp.join('video.webm.partial')))

    expect(failure.code).toBe('STO_E_PATH_INVALID')
  })
})

describe('nodeFileOps', () => {
  it('speaks the same errors as the system', async () => {
    const tmp = await makeTmpDir()
    await writeFile(tmp.join('a'), 'x')

    await expect(nodeFileOps.makeFolder(tmp.path)).rejects.toMatchObject({ code: 'EEXIST' })
    await expect(nodeFileOps.open(tmp.join('a'), 'wx')).rejects.toMatchObject({ code: 'EEXIST' })
    await expect(nodeFileOps.open(tmp.join('missing'), 'r+')).rejects.toMatchObject({
      code: 'ENOENT',
    })
    await expect(nodeFileOps.stat(tmp.join('missing'))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(nodeFileOps.realpath(tmp.join('missing'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
    await expect(nodeFileOps.readText(tmp.join('missing'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
    await expect(nodeFileOps.readFolder(tmp.join('missing'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
  })

  it('makes folders, lists them, removes a file that is not there without a word, and flushes a folder', async () => {
    const tmp = await makeTmpDir()

    await nodeFileOps.makeFolders(tmp.join('a', 'b', 'c'))
    await nodeFileOps.makeFolders(tmp.join('a', 'b', 'c'))
    await nodeFileOps.makeFolder(tmp.join('a', 'd'))
    await writeFile(tmp.join('a', 'file.txt'), 'x')
    await nodeFileOps.remove(tmp.join('a', 'not-there.txt'))
    await nodeFileOps.syncFolder(tmp.join('a'))
    await nodeFileOps.syncFolder(tmp.join('not-there'))

    const entries = (await nodeFileOps.readFolder(tmp.join('a'))).map((entry) => [
      entry.name,
      entry.isDirectory(),
      entry.isFile(),
    ])
    expect(entries.sort()).toEqual([
      ['b', true, false],
      ['d', true, false],
      ['file.txt', false, true],
    ])
    expect(await nodeFileOps.readText(tmp.join('a', 'file.txt'))).toBe('x')
    await nodeFileOps.remove(tmp.join('a', 'file.txt'))
    expect((await nodeFileOps.readFolder(tmp.join('a'))).map((entry) => entry.name).sort()).toEqual(
      ['b', 'd'],
    )
    expect((await nodeFileOps.stat(tmp.join('a'))).isDirectory()).toBe(true)
  })

  it('opens a file to flush it, and refuses to write over what is there when it creates one', async () => {
    const tmp = await makeTmpDir()
    await writeFile(tmp.join('a.partial'), 'data')

    const file = await nodeFileOps.open(tmp.join('a.partial'), 'r+')
    await file.sync()
    await file.close()
    const created = await nodeFileOps.open(tmp.join('b'), 'wx')
    await created.writeFile('hello')
    await created.close()

    expect(await readFile(tmp.join('a.partial'), 'utf8')).toBe('data')
    expect(await readFile(tmp.join('b'), 'utf8')).toBe('hello')
  })
})
