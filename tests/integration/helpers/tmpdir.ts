import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { onTestFinished } from 'vitest'

// A temporary directory for one integration test, removed when the test ends:
//
//   it('writes the chunks in order', async () => {
//     const dir = await makeTmpDir()
//     const writer = new ChunkWriter(dir.join('session'))
//     ...
//   })                                    // dir.path is gone after this
//
// Set KEYREC_KEEP_TMP=1 to keep the directories of a failing run for a look; each one is logged.
// Outside a test (in `beforeAll`) nothing is removed by itself: call `dir.remove()` in `afterAll`.

export interface TmpDir {
  /** Absolute path, with symlinks and Windows short (8.3) names resolved, so that it compares equal to a path the code under test resolves itself. */
  readonly path: string
  /** `path` joined with `parts`. */
  join(...parts: string[]): string
  /** Writes a file, creating its folders, and returns its absolute path. */
  write(relative: string, data: string | Uint8Array): Promise<string>
  /** Removes the directory and everything in it. Safe to call twice. */
  remove(): Promise<void>
}

export async function makeTmpDir(prefix = 'keyrec-it-'): Promise<TmpDir> {
  const path = await realpath(await mkdtemp(join(tmpdir(), prefix)))
  const remove = async (): Promise<void> => {
    // A child process that was just killed can still hold a handle on Windows for a moment.
    await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }

  try {
    onTestFinished(async () => {
      if (process.env.KEYREC_KEEP_TMP === '1') {
        console.info(`[keyrec] kept the temporary directory ${path}`)
        return
      }
      await remove()
    })
  } catch {
    // Not inside a test: the caller removes it.
  }

  return {
    path,
    join: (...parts) => join(path, ...parts),
    async write(relative, data) {
      const file = join(path, relative)
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, data)
      return file
    },
    remove,
  }
}
