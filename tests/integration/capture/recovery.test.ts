import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => process.cwd() } }))

import {
  manifestDurationMs,
  recoverAll,
  scanForRecoverable,
} from '../../../src/main/capture/recovery'
import {
  createManifest,
  patchManifest,
  readManifest,
  writeManifest,
} from '../../../src/main/capture/manifest'
import { createFfmpegLocator } from '../../../src/main/ffmpeg/locate'
import { createFfmpegService } from '../../../src/main/ffmpeg/service'
import { createMemoryLogger } from '../../../src/main/log'
import { openLibrary, type LibraryService } from '../../../src/main/services/library'
import { MEDIA, stubLaunch } from '../../unit/stubs/helpers'
import { makeTmpDir, type TmpDir } from '../helpers/tmpdir'

// CAP-12: the startup scan and the recovery of an interrupted session, with the ffmpeg stub.

const libraries: LibraryService[] = []
afterEach(() => {
  for (const library of libraries.splice(0)) library.close()
})

function ffmpeg(mode = 'ok') {
  return createFfmpegService({
    locator: createFfmpegLocator({
      override: { ffmpeg: stubLaunch('ffmpeg', { mode }), ffprobe: stubLaunch('ffprobe') },
    }),
  })
}

async function session(root: TmpDir, name: string, state: 'recording' | 'finalized') {
  const dir = root.join('2026-11', name)
  const started = Date.now() - 10_000
  const manifest = createManifest({
    sessionId: name,
    startedAt: started,
    sources: { video: { kind: 'screen' }, mic: true, systemAudio: false },
    tracks: { video: { mimeType: 'video/webm' }, audio: { mimeType: 'audio/webm' } },
  })
  await root.write(`2026-11/${name}/placeholder`, '')
  await copyFile(join(MEDIA, 'truncated.webm'), join(dir, 'video.part.webm'))
  await copyFile(join(MEDIA, 'sample.webm'), join(dir, 'audio.part.webm'))
  await writeManifest(dir, patchManifest({ ...manifest, lastChunkAt: started + 8_000 }, { state }))
  await writeFile(join(dir, 'manifest.json.tmp'), '{torn')
  return dir
}

describe('crash recovery', () => {
  it('finds only the unfinished sessions, and ignores a stray manifest.json.tmp', async () => {
    const root = await makeTmpDir('keyrec-recovery-')
    const crashed = await session(root, 'KEYREC_A', 'recording')
    await session(root, 'KEYREC_B', 'finalized')
    const found = await scanForRecoverable([root.path])
    expect(found.map((item) => item.dir)).toEqual([crashed])
    expect(manifestDurationMs((found[0] as (typeof found)[number]).manifest)).toBe(8_000)
  })

  it('remuxes the .part files, marks the session recovered and adds it to the library', async () => {
    const root = await makeTmpDir('keyrec-recovery-')
    const dir = await session(root, 'KEYREC_C', 'recording')
    const library = openLibrary({
      path: root.join('library.db'),
      logger: createMemoryLogger().logger,
    })
    libraries.push(library)
    const [result] = await recoverAll([root.path], { ffmpeg: ffmpeg(), library: () => library })
    expect(result).toMatchObject({
      recovered: true,
      videoPath: join(dir, 'video.webm'),
      wavPath: join(dir, 'audio-16k.wav'),
    })
    expect(result?.durationMs).toBeGreaterThan(0)
    expect((await readFile(join(dir, 'video.webm'))).length).toBeGreaterThan(0)
    expect(await readManifest(dir)).toMatchObject({ ok: true, manifest: { state: 'recovered' } })
    const recording = library.getRecording(result?.recordingId ?? '')
    expect(recording).toMatchObject({ filePath: join(dir, 'video.webm'), title: 'KEYREC_C' })
    expect(await scanForRecoverable([root.path])).toEqual([])
  })

  it('does not mark a session recovered when nothing is readable', async () => {
    const root = await makeTmpDir('keyrec-recovery-')
    const dir = await session(root, 'KEYREC_D', 'recording')
    const [result] = await recoverAll([root.path], { ffmpeg: ffmpeg('fail') })
    expect(result).toMatchObject({ recovered: false })
    expect(await readManifest(dir)).toMatchObject({ ok: true, manifest: { state: 'recording' } })
  })
})
