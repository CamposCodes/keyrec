import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { payloadSize } from '../../../src/main/capture/chunks.testkit'
import {
  isUnfinishedState,
  MANIFEST_FILE,
  MANIFEST_TMP_FILE,
  manifestSchema,
  patchManifest,
  readManifest,
  writeManifest,
} from '../../../src/main/capture/manifest'
import { makeTmpDir } from '../helpers/tmpdir'
import {
  acknowledged,
  DEFAULT_CHILD,
  inspectSession,
  runChild,
  type ChildConfig,
  type CrashPoint,
} from './helpers/session'

// CAP-03, acceptance criterion "Kill mid-write leaves a valid manifest" (docs/plan/BACKLOG.md), with
// real files and a real process that is killed. The ChunkWriter runs in a child (helpers/writer-child.ts)
// that writes chunk after chunk of two tracks. A test either kills it from outside (SIGKILL after so
// many chunks) or tells it to die at an exact call, then looks at the folder it left (inspectSession):
//  - the manifest is there, valid, and never claims more than the files hold;
//  - each track file is chunk 0, 1, 2 ... in order and complete, except that the very end may be cut;
//  - every chunk the child said it had written is in its file (a killed process loses nothing that
//    the OS had accepted), and the session is in a state that recovery looks for (CAP-12).

// Starting and killing processes is slow on a busy machine (a shared CI runner, a laptop that is
// also compiling), so these tests are given a lot of room. A crash point that is never reached fails
// with a clear message after 45 s (see waitForExit) instead of hanging.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 })

const SOURCE_FILES = ['audio.part.webm', MANIFEST_FILE, MANIFEST_TMP_FILE, 'video.part.webm']

async function start(extra: Partial<ChildConfig> = {}) {
  const tmp = await makeTmpDir()
  const dir = tmp.join('2026-11-28T10-00-00Z-ab12cd')
  const config: ChildConfig = { ...DEFAULT_CHILD, dir, ...extra }
  return { tmp, dir, config, child: runChild(config) }
}

describe('a writer that is not killed', () => {
  it('finishes a session that is whole: every chunk in order, all of it recorded in the manifest', async () => {
    const { dir, child } = await start({ chunks: 40, minBytes: 100, maxBytes: 20_000 })
    await child.waitFor(
      (messages) => messages.some((m) => m.type === 'closed'),
      'the child to close',
    )
    expect(await child.exited).toEqual({ code: 0, signal: null })

    const report = await inspectSession(dir, acknowledged(child.messages))
    expect(report.files).toEqual(['audio.part.webm', MANIFEST_FILE, 'video.part.webm'])
    expect(report.manifest.state).toBe('finalizing')
    expect(report.tracks.video?.parsed).toMatchObject({ complete: 40, tailBytes: 0 })
    expect(report.tracks.audio?.parsed).toMatchObject({ complete: 40, tailBytes: 0 })
    // Everything is durable: the manifest accounts for every byte of both files.
    expect(report.manifest.bytes).toBe(
      (report.tracks.video?.size ?? 0) + (report.tracks.audio?.size ?? 0),
    )
    expect(report.manifest.tracks.video?.chunks).toBe(40)
  })
})

describe('SIGKILL from outside', () => {
  // A big manifest (about 150 KB) and a short interval make the manifest being written most of the
  // time, so that a kill is likely to land in the middle of writing it.
  it.each([1, 3, 8, 20, 45, 90])(
    'killed after %i chunks were written: the manifest is valid and the files are whole up to the last chunk',
    async (chunksWritten) => {
      const { dir, child } = await start({ pauses: 1_500, syncIntervalMs: 8, seed: chunksWritten })
      await child.waitFor(
        (messages) => messages.filter((m) => m.type === 'written').length >= chunksWritten,
        `${String(chunksWritten)} chunks to be written`,
      )
      await child.kill()
      expect(child.messages.some((m) => m.type === 'closed')).toBe(false)

      const report = await inspectSession(dir, acknowledged(child.messages))
      // The writer never got to close, so the session is one that recovery has to pick up.
      expect(report.manifest.state).toBe('recording')
      expect(isUnfinishedState(report.manifest.state)).toBe(true)
      // The folder holds what a crash can leave and nothing else.
      expect(report.files.every((name) => SOURCE_FILES.includes(name))).toBe(true)

      // A stray temp file does not stand in the way of the next write: it is overwritten, and the
      // manifest that comes out is the one that was asked for.
      const next = patchManifest(
        report.manifest,
        { state: 'stopping' },
        report.manifest.updatedAt + 1,
      )
      await writeManifest(dir, next)
      expect(await readManifest(dir)).toEqual({ ok: true, manifest: next })
      expect(await readdir(dir)).not.toContain(MANIFEST_TMP_FILE)
    },
  )
})

describe('a process that dies at an exact call', () => {
  /** Runs the child to its crash and returns what it left. */
  async function crashAt(crash: CrashPoint, extra: Partial<ChildConfig> = {}) {
    const run = await start({ crash, ...extra })
    const exit = await run.child.waitForExit()
    // It was killed from inside: no clean exit, and it did not get to close.
    expect(exit).not.toEqual({ code: 0, signal: null })
    expect(run.child.messages.some((m) => m.type === 'closed')).toBe(false)
    return run
  }

  it('in the middle of a chunk: the file ends with the first half of it, and the manifest is untouched', async () => {
    const { dir, child, config } = await crashAt({ at: 'torn-chunk', nth: 6 }, { seed: 7 })

    const report = await inspectSession(dir, acknowledged(child.messages))
    const video = report.tracks.video
    const length = 13 + payloadSize(config.seed, 'video', 6, config.minBytes, config.maxBytes)
    // Chunks 0 to 5 are whole, and chunk 6 is cut where the write was cut.
    expect(video?.parsed).toMatchObject({ complete: 6, tailBytes: Math.floor(length / 2) })
    expect(report.manifest.state).toBe('recording')
  })

  it('between the flush of the files and the manifest that records it: the manifest is behind the files, never ahead', async () => {
    const { dir, child } = await crashAt({ at: 'after-flush', nth: 1 })

    const report = await inspectSession(dir, acknowledged(child.messages))
    expect(report.manifest.tracks.video?.bytes).toBe(0)
    expect(report.tracks.video?.size).toBeGreaterThan(0)
    expect(report.manifest.state).toBe('recording')
  })

  it('with the next manifest complete but not yet renamed: the old one is published, the new one waits in the temp file', async () => {
    const { dir, child } = await crashAt({ at: 'before-rename', nth: 1 })

    const report = await inspectSession(dir, acknowledged(child.messages))
    expect(report.files).toContain(MANIFEST_TMP_FILE)
    // The published manifest is still the first one.
    expect(report.manifest.bytes).toBe(0)

    // The one that waits is whole, newer, and has not claimed more than the flushed files hold either.
    const waiting = manifestSchema.parse(
      JSON.parse(await readFile(join(dir, MANIFEST_TMP_FILE), 'utf8')),
    )
    expect(waiting.updatedAt).toBeGreaterThanOrEqual(report.manifest.updatedAt)
    expect(waiting.bytes).toBeGreaterThan(0)
    expect(waiting.tracks.video?.bytes ?? 0).toBeLessThanOrEqual(report.tracks.video?.size ?? 0)

    // Writing the next manifest replaces the temp file.
    await writeManifest(dir, waiting)
    expect(await readManifest(dir)).toEqual({ ok: true, manifest: waiting })
    expect(await readdir(dir)).not.toContain(MANIFEST_TMP_FILE)
  })

  it('in the middle of writing the next manifest: the temp file is torn, the published one is whole', async () => {
    const { dir, child } = await crashAt({ at: 'torn-manifest', nth: 1 })

    const report = await inspectSession(dir, acknowledged(child.messages))
    expect(report.files).toContain(MANIFEST_TMP_FILE)
    const torn = await readFile(join(dir, MANIFEST_TMP_FILE), 'utf8')
    expect(torn).toHaveLength(50)
    expect(() => {
      JSON.parse(torn)
    }).toThrow()
    expect(report.manifest.state).toBe('recording')

    // The torn file is overwritten by the next manifest, which is then published whole.
    await writeManifest(
      dir,
      patchManifest(report.manifest, { state: 'paused' }, report.manifest.updatedAt + 1),
    )
    expect(await readManifest(dir)).toMatchObject({ ok: true, manifest: { state: 'paused' } })
    expect(await readdir(dir)).not.toContain(MANIFEST_TMP_FILE)
  })

  it('before the first manifest is complete: no part file exists yet, so there is nothing to lose and nothing to recover', async () => {
    const { dir, child } = await crashAt({ at: 'torn-manifest', nth: 0 })

    expect(child.messages.some((m) => m.type === 'open')).toBe(false)
    expect(await readdir(dir)).toEqual([MANIFEST_TMP_FILE])
    expect(await readManifest(dir)).toMatchObject({ ok: false, problem: 'missing' })
  })
})
