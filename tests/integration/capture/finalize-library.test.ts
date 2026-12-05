import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createActor } from 'xstate'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => process.cwd() } }))

import { ChunkWriter } from '../../../src/main/capture/chunk-writer'
import { CaptureService } from '../../../src/main/capture/service'
import { createFfmpegLocator } from '../../../src/main/ffmpeg/locate'
import { createFfmpegService } from '../../../src/main/ffmpeg/service'
import { createMemoryLogger } from '../../../src/main/log'
import { openLibrary, type LibraryService } from '../../../src/main/services/library'
import { recordingMachine } from '../../../src/shared/machine/recordingMachine'
import { MEDIA, stubLaunch } from '../../unit/stubs/helpers'
import { makeTmpDir } from '../helpers/tmpdir'

// The end of a session adds the recording to the library and sends `finalized` with its real id,
// and the transcription setting decides whether the machine goes on to `transcribing`.

const libraries: LibraryService[] = []
afterEach(() => {
  for (const library of libraries.splice(0)) library.close()
})

it.each([true, false])('registers the recording (transcribe by default: %s)', async (enabled) => {
  const dir = await makeTmpDir('keyrec-finalize-lib-')
  const session = dir.join('KEYREC_2026-11-28_14-03-22')
  await mkdir(session)
  const library = openLibrary({ path: dir.join('library.db'), logger: createMemoryLogger().logger })
  libraries.push(library)
  const writer = await ChunkWriter.open({
    dir: session,
    sources: { video: { kind: 'region' }, mic: true, systemAudio: true },
    tracks: { video: { mimeType: 'video/webm' }, audio: { mimeType: 'audio/webm' } },
  })
  const actor = createActor(recordingMachine).start()
  actor.send({ type: 'ready' })
  actor.send({ type: 'prepared' })
  const capture = {
    pause: vi.fn(() => Promise.resolve(Date.now())),
    resume: vi.fn(() => Promise.resolve(Date.now())),
    start: vi.fn(() => Promise.resolve({ startedAt: Date.now() - 2000 })),
    stop: vi.fn(async () => {
      const bytes = await readFile(join(MEDIA, 'sample.webm'))
      await writer.write('video', bytes)
      await writer.write('audio', bytes)
      return { stoppedAt: Date.now(), complete: true }
    }),
    cancel: vi.fn(() => Promise.resolve()),
    setGain: vi.fn(() => Promise.resolve()),
  }
  const ffmpeg = createFfmpegService({
    locator: createFfmpegLocator({
      override: { ffmpeg: stubLaunch('ffmpeg', { mode: 'ok' }), ffprobe: stubLaunch('ffprobe') },
    }),
  })
  const service = new CaptureService(actor, capture, writer, ffmpeg, {
    library: () => library,
    transcribeByDefault: () => enabled,
  })
  await service.start()
  await service.stop(false)
  const { context, value } = actor.getSnapshot()
  expect(value).toBe(enabled ? 'transcribing' : 'done')
  expect(context.recordingId).toEqual(expect.any(String))
  expect(library.getRecording(context.recordingId ?? '')).toMatchObject({
    title: 'KEYREC_2026-11-28_14-03-22',
    filePath: join(session, 'video.webm'),
    sourceKind: 'region',
    audioTracks: ['mic', 'system'],
    container: 'webm',
    status: 'finalized',
  })
  actor.stop()
})
