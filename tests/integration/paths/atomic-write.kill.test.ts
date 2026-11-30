import { fork } from 'node:child_process'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { createMemoryLogger } from '../../../src/main/log'
import { AtomicFiles, nodeFileOps } from '../../../src/main/services/paths-fs'
import { makeTmpDir } from '../helpers/tmpdir'

// STO-03, "a crash never leaves a half file that looks complete": the atomic write runs in a child process
// (helpers/write-child.ts) that ends itself with SIGKILL at a chosen point, on the real file system. The
// parent then looks at the folder: the target is the old file, byte for byte, whatever the child had
// done, and what the crash left is a `.partial`, which a new write replaces and `finalize` can complete.

// Starting and killing processes is slow on a busy machine, so these tests are given a lot of room.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 })

const CHILD_SCRIPT = join(import.meta.dirname, 'helpers', 'write-child.ts')
// Lets Node follow the app's extensionless imports in the child. It belongs to the crash tests of CAP-03.
const HOOK_URL = pathToFileURL(
  join(import.meta.dirname, '..', 'capture', 'helpers', 'register-ts.mjs'),
).href

interface Exit {
  readonly code: number | null
  readonly signal: NodeJS.Signals | null
}

/** Runs the child and resolves when it has exited, or fails after 45 s. */
async function runChild(config: {
  target: string
  data: string
  crash: 'mid-write' | 'before-rename' | 'none'
}): Promise<{ exit: Exit; stderr: string }> {
  const child = fork(CHILD_SCRIPT, [], {
    execArgv: ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--import', HOOK_URL],
    env: { ...process.env, KEYREC_CHILD: JSON.stringify(config) },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  })
  let stderr = ''
  child.stderr?.setEncoding('utf8')
  child.stderr?.on('data', (text: string) => {
    stderr = (stderr + text).slice(-4_000)
  })
  const exited = new Promise<Exit>((resolve) => {
    child.once('exit', (code, signal) => {
      resolve({ code, signal })
    })
  })
  onTestFinished(async () => {
    child.kill('SIGKILL')
    await exited
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`The child had not exited after 45 s.\n${stderr}`))
    }, 45_000)
  })
  try {
    return { exit: await Promise.race([exited, timeout]), stderr }
  } finally {
    clearTimeout(timer)
  }
}

function atomic(): AtomicFiles {
  return new AtomicFiles({
    files: nodeFileOps,
    platform: process.platform,
    sleep: (ms) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms)
      }),
    logger: createMemoryLogger('paths').logger,
  })
}

const OLD = 'the version before, which must survive'
const NEW = `${'the new version, '.repeat(2_000)}and its end`

describe('a write that is killed', () => {
  it('works when it is not killed (the child is a fair test of the real thing)', async () => {
    const tmp = await makeTmpDir()
    const target = tmp.join('transcript.json')
    await writeFile(target, OLD)

    const { exit, stderr } = await runChild({ target, data: NEW, crash: 'none' })

    expect(exit, stderr).toEqual({ code: 0, signal: null })
    expect(await readFile(target, 'utf8')).toBe(NEW)
    expect(await readdir(tmp.path)).toEqual(['transcript.json'])
  })

  it('halfway through the data leaves the old file whole, and a .partial with the half', async () => {
    const tmp = await makeTmpDir()
    const target = tmp.join('transcript.json')
    await writeFile(target, OLD)

    const { exit, stderr } = await runChild({ target, data: NEW, crash: 'mid-write' })

    // Killed: by the signal where there are signals, and by exit code 1 where Node ends a process with TerminateProcess.
    expect(exit.code === null || exit.code === 1, stderr).toBe(true)
    expect(await readFile(target, 'utf8')).toBe(OLD)
    expect((await readdir(tmp.path)).sort()).toEqual(['transcript.json', 'transcript.json.partial'])
    const half = await readFile(`${target}.partial`, 'utf8')
    expect(half).toBe(NEW.slice(0, half.length))
    expect(half.length).toBe(Math.floor(Buffer.byteLength(NEW) / 2))
  })

  it('before a file exists leaves no file, and no half one', async () => {
    const tmp = await makeTmpDir()
    const target = tmp.join('transcript.json')

    const { exit, stderr } = await runChild({ target, data: NEW, crash: 'mid-write' })

    expect(exit.code === null || exit.code === 1, stderr).toBe(true)
    // The file that people open is not there at all: no reader can take the half for the whole.
    expect((await readdir(tmp.path)).sort()).toEqual(['transcript.json.partial'])
  })

  it('and the next write starts again over what the crash left', async () => {
    const tmp = await makeTmpDir()
    const target = tmp.join('transcript.json')
    await writeFile(target, OLD)
    await runChild({ target, data: NEW, crash: 'mid-write' })

    await atomic().write(target, 'a fresh start')

    expect(await readFile(target, 'utf8')).toBe('a fresh start')
    expect(await readdir(tmp.path)).toEqual(['transcript.json'])
  })

  it('just before the rename leaves the old file whole and a .partial that is complete, which finalize puts in place', async () => {
    const tmp = await makeTmpDir()
    const target = tmp.join('video.webm')
    await writeFile(target, OLD)

    const { exit, stderr } = await runChild({ target, data: NEW, crash: 'before-rename' })

    expect(exit.code === null || exit.code === 1, stderr).toBe(true)
    expect(await readFile(target, 'utf8')).toBe(OLD)
    expect(await readFile(`${target}.partial`, 'utf8')).toBe(NEW)

    // Recovery (STO-04) takes it from here: the .partial is the whole file, so it gets its name.
    expect(await atomic().finalize(`${target}.partial`)).toBe(target)

    expect(await readFile(target, 'utf8')).toBe(NEW)
    expect(await readdir(tmp.path)).toEqual(['video.webm'])
  })
})
