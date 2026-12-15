import { appendFileSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { isKeyrecError, KeyrecError } from '../../shared/errors'
import { COPY_CHUNK_BYTES, copyIntoFolder } from './copy'

const folders: string[] = []
afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true })
})

async function workspace(size: number) {
  const dir = await mkdtemp(join(tmpdir(), 'keyrec-import-copy-'))
  folders.push(dir)
  const source = join(dir, 'original.mp4')
  const data = Buffer.alloc(size)
  for (let index = 0; index < size; index += 1) data[index] = index % 251
  await writeFile(source, data)
  return { dir, source, data, target: join(dir, 'copy', 'aula.mp4') }
}

const finalize = async (partial: string, target: string): Promise<string> => {
  await rename(partial, target)
  return target
}

describe('copyIntoFolder', () => {
  it('copies byte for byte, 1 MiB at a time, and reports the bytes as it goes', async () => {
    const { dir, source, data } = await workspace(COPY_CHUNK_BYTES * 2 + 123)
    const target = join(dir, 'aula.mp4')
    const seen: number[] = []

    const copied = await copyIntoFolder(source, target, {
      finalize,
      onProgress: (bytes, total) => {
        seen.push(bytes)
        expect(total).toBe(data.length)
      },
    })

    expect(copied).toBe(data.length)
    expect(await readFile(target)).toEqual(data)
    expect(seen).toEqual([COPY_CHUNK_BYTES, COPY_CHUNK_BYTES * 2, data.length])
    expect(await readdir(dir)).toEqual(['aula.mp4', 'original.mp4'])
  })

  it('a cancel leaves no .partial and rejects with an AbortError', async () => {
    const { dir, source } = await workspace(COPY_CHUNK_BYTES * 3)
    const controller = new AbortController()

    const work = copyIntoFolder(source, join(dir, 'aula.mp4'), {
      finalize,
      signal: controller.signal,
      onProgress: () => {
        controller.abort()
      },
    })

    await expect(work).rejects.toMatchObject({ name: 'AbortError' })
    expect(await readdir(dir)).toEqual(['original.mp4'])
  })

  it('an abort for a reason that is a KeyrecError rejects with it', async () => {
    const { dir, source } = await workspace(COPY_CHUNK_BYTES * 3)
    const controller = new AbortController()
    const low = new KeyrecError('IMP_E_DISK_LOW')

    const work = copyIntoFolder(source, join(dir, 'aula.mp4'), {
      finalize,
      signal: controller.signal,
      onProgress: () => {
        controller.abort(low)
      },
    })

    await expect(work).rejects.toBe(low)
    expect(await readdir(dir)).toEqual(['original.mp4'])
  })

  it('IMP_E_COPY when the copy cannot be written, and the original is untouched', async () => {
    const { source, data, target } = await workspace(1000)

    const error = await copyIntoFolder(source, target, { finalize }).catch(
      (caught: unknown) => caught,
    )

    expect(isKeyrecError(error) && error.code).toBe('IMP_E_COPY')
    expect(await readFile(source)).toEqual(data)
  })

  it('IMP_E_COPY when the original changes size while it is copied, and nothing is left', async () => {
    const { dir, source } = await workspace(COPY_CHUNK_BYTES * 2)
    let grown = false

    const error = await copyIntoFolder(source, join(dir, 'aula.mp4'), {
      finalize,
      onProgress: () => {
        if (grown) return
        grown = true
        appendFileSync(source, Buffer.alloc(10))
      },
    }).catch((caught: unknown) => caught)

    expect(isKeyrecError(error) && error.code).toBe('IMP_E_COPY')
    expect(await readdir(dir)).toEqual(['original.mp4'])
  })
})
