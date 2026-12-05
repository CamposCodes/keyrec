import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ZodError } from 'zod'
import {
  createManifest,
  MANIFEST_FILE,
  manifestSchema,
  patchManifest,
  readManifest,
  writeManifest,
} from '../../../src/main/capture/manifest'
import { makeTmpDir } from '../helpers/tmpdir'

// CAP-03: the manifest is replaced atomically, on the real file system. A reader that polls while
// the file is rewritten again and again must only ever see a whole version, and never an older one
// after a newer one.

describe('the manifest while it is rewritten', () => {
  it('is read whole, in order, by a reader that never stops', async () => {
    const tmp = await makeTmpDir()
    await tmp.write('session/.keep', '') // makes the folder; writeManifest does not
    const dir = tmp.join('session')
    const base = createManifest({
      sessionId: 'session',
      startedAt: 1_764_327_600_000,
      sources: { video: null, mic: true, systemAudio: false },
      tracks: { audio: { mimeType: 'audio/webm' } },
    })
    await writeManifest(dir, base)

    const versions = 60
    // An object, not a variable: the compiler would take the reader below, which runs at once, to
    // see `writing` as always true.
    const control = { writing: true }
    const seen: number[] = []
    let torn = 0
    let unreadable = 0

    const reader = (async () => {
      // `readFile` is used rather than `readManifest`, so that a half file would show as a parse error.
      while (control.writing) {
        try {
          const text = await readFile(join(dir, MANIFEST_FILE), 'utf8')
          seen.push(manifestSchema.parse(JSON.parse(text)).updatedAt)
        } catch (error) {
          // A system error (a file that is locked for a moment, on Windows) is not a torn read.
          if (error instanceof SyntaxError || error instanceof ZodError) torn += 1
          else unreadable += 1
        }
        // A reader that never lets go of the file can keep a Windows rename from going through for
        // longer than the writer is willing to retry, which is not what is being tested here (a 2 ms
        // pause was too short on the GitHub Windows runner: EPERM).
        await new Promise<void>((resolve) => setTimeout(resolve, 15))
      }
    })()

    for (let version = 1; version <= versions; version += 1) {
      // Each version is bigger than the one before, so that the write of it takes longer.
      const pauses = Array.from({ length: version * 20 }, (_, index) => ({
        wallStart: index,
        wallEnd: index + 1,
        mediaOffset: index,
      }))
      await writeManifest(dir, patchManifest(base, { pauses }, base.startedAt + version))
      // A moment between versions, so that the reader sees several of them on a fast disk too.
      await new Promise<void>((resolve) => setTimeout(resolve, 5))
    }
    control.writing = false
    await reader

    expect(torn).toBe(0)
    expect(seen.length).toBeGreaterThan(5)
    expect(seen).toEqual([...seen].sort((a, b) => a - b))
    expect(unreadable).toBeLessThan(seen.length)
    const last = await readManifest(dir)
    expect(last).toMatchObject({ ok: true, manifest: { updatedAt: base.startedAt + versions } })
  })
})
