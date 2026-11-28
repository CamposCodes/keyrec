import { execFile } from 'node:child_process'
import { access, readdir, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, sep } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it, vi } from 'vitest'
import { makeTmpDir } from './helpers/tmpdir'

const run = promisify(execFile)

// Sample test of the `integration` project (tests/integration/**): real files and a real child
// process, no mocks. It also tests the helper.

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

describe('makeTmpDir', () => {
  it('makes an empty, absolute, canonical directory under the system temp folder', async () => {
    const dir = await makeTmpDir()

    expect(isAbsolute(dir.path)).toBe(true)
    expect(dir.path.startsWith((await realpath(tmpdir())) + sep)).toBe(true)
    expect(await realpath(dir.path)).toBe(dir.path)
    expect(await readdir(dir.path)).toEqual([])
  })

  it('makes a different directory every time, named after the prefix', async () => {
    const one = await makeTmpDir('keyrec-sample-')
    const two = await makeTmpDir('keyrec-sample-')

    expect(one.path).not.toBe(two.path)
    expect(one.path).toContain('keyrec-sample-')
  })

  it('joins paths and writes files, creating the folders on the way', async () => {
    const dir = await makeTmpDir()

    const file = await dir.write(join('session', 'chunks', '0001.webm'), Uint8Array.of(1, 2, 3))
    await dir.write('note.txt', 'hello')

    expect(file).toBe(dir.join('session', 'chunks', '0001.webm'))
    expect([...(await readFile(file))]).toEqual([1, 2, 3])
    expect(await readFile(dir.join('note.txt'), 'utf8')).toBe('hello')
  })

  it('lets a real child process work on the files', async () => {
    const dir = await makeTmpDir()
    const input = await dir.write('input.txt', 'chunk 1\nchunk 2\n')

    const { stdout } = await run(process.execPath, [
      '-e',
      'const fs = require("node:fs"); const [file] = process.argv.slice(1); ' +
        'fs.writeFileSync(file + ".count", String(fs.readFileSync(file, "utf8").split("\\n").length - 1)); ' +
        'console.log("done")',
      input,
    ])

    expect(stdout.trim()).toBe('done')
    expect(await readFile(`${input}.count`, 'utf8')).toBe('2')
  })

  it('removes the directory on request, and twice is fine', async () => {
    const dir = await makeTmpDir()
    await dir.write('a/b/c.txt', 'x')

    await dir.remove()
    await dir.remove()

    expect(await exists(dir.path)).toBe(false)
  })
})

describe('removal when the test ends', () => {
  const left: string[] = []

  it('creates a directory with a file in it', async () => {
    const dir = await makeTmpDir()
    await dir.write('deep/file.bin', 'x')
    left.push(dir.path)

    expect(await exists(dir.path)).toBe(true)
  })

  it('finds that directory gone, with everything in it', async () => {
    expect(left).toHaveLength(1)
    expect(await exists(left[0] ?? '')).toBe(false)
  })

  it('keeps the directory when KEYREC_KEEP_TMP=1', async () => {
    vi.stubEnv('KEYREC_KEEP_TMP', '1')
    const dir = await makeTmpDir()
    left.push(dir.path)

    expect(await exists(dir.path)).toBe(true)
  })

  it('finds the kept directory still there, and cleans it up itself', async () => {
    vi.unstubAllEnvs()
    const kept = left[1] ?? ''
    try {
      expect(await exists(kept)).toBe(true)
    } finally {
      await rm(kept, { recursive: true, force: true })
    }
  })
})
