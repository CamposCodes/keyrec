import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createActor } from 'xstate'
import { expect, it, vi } from 'vitest'
import { CaptureService } from '../../../src/main/capture/service'
import { ChunkWriter } from '../../../src/main/capture/chunk-writer'
import { FaultyFs } from '../../../src/main/capture/faulty-fs.testkit'
import { readManifest } from '../../../src/main/capture/manifest'
import { createFfmpegLocator } from '../../../src/main/ffmpeg/locate'
import { createFfmpegService } from '../../../src/main/ffmpeg/service'
import { recordingMachine } from '../../../src/shared/machine/recordingMachine'
import { MEDIA, stubLaunch } from '../../unit/stubs/helpers'
import { makeTmpDir } from '../helpers/tmpdir'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => process.cwd() } }))

it.each(['ok', 'fail:wav16k'])(
  'flushes the final chunks and persists the outcome (%s)',
  async (mode) => {
    const dir = await makeTmpDir('keyrec-finalize-')
    const writer = await ChunkWriter.open({
      dir: dir.path,
      sources: { video: { kind: 'screen' }, mic: true, systemAudio: false },
      tracks: { video: { mimeType: 'video/webm' }, audio: { mimeType: 'audio/webm' } },
    })
    const actor = createActor(recordingMachine).start()
    actor.send({ type: 'ready' })
    actor.send({ type: 'prepared' })
    const capture = {
      pause: vi.fn(() => Promise.resolve(Date.now())),
      resume: vi.fn(() => Promise.resolve(Date.now())),
      start: vi.fn(() => Promise.resolve({ startedAt: Date.now() - 1000 })),
      stop: vi.fn(async () => {
        const bytes = await readFile(join(MEDIA, 'sample.webm'))
        await writer.write('video', bytes)
        await writer.write('audio', bytes)
        return { stoppedAt: Date.now(), complete: false }
      }),
      cancel: vi.fn(() => Promise.resolve()),
      setGain: vi.fn(() => Promise.resolve()),
    }
    const ffmpeg = createFfmpegService({
      locator: createFfmpegLocator({
        override: { ffmpeg: stubLaunch('ffmpeg', { mode }), ffprobe: stubLaunch('ffprobe') },
      }),
    })
    const service = new CaptureService(actor, capture, writer, ffmpeg)
    await service.start()
    expect(capture.start).toHaveBeenCalledWith(writer)
    expect(actor.getSnapshot().value).toBe('recording')
    const stopping = service.stop(true)
    expect(service.stop(true)).toBe(stopping)
    if (mode === 'ok') {
      await stopping
      expect(actor.getSnapshot().value).toBe('transcribing')
      expect(actor.getSnapshot().context).toMatchObject({
        videoPath: dir.join('video.webm'),
        wavPath: dir.join('audio-16k.wav'),
        partial: true,
      })
      expect(await readManifest(dir.path)).toMatchObject({
        ok: true,
        manifest: { state: 'finalized' },
      })
    } else {
      await expect(stopping).rejects.toThrow()
      expect(actor.getSnapshot().value).toBe('error')
      expect(await readManifest(dir.path)).toMatchObject({ ok: true, manifest: { state: 'error' } })
      expect((await readFile(dir.join('audio.part.webm'))).length).toBeGreaterThan(0)
    }
    expect(capture.stop).toHaveBeenCalledOnce()
    actor.stop()
  },
)

it('preserves the completed chunks and disk error when the recorder also fails to stop', async () => {
  const dir = await makeTmpDir('keyrec-disk-error-')
  const fs = new FaultyFs()
  fs.failChunk(2)
  const writer = await ChunkWriter.open({
    dir: dir.path,
    fs,
    sources: { video: { kind: 'screen' }, mic: false, systemAudio: false },
    tracks: { video: { mimeType: 'video/webm' } },
  })
  const actor = createActor(recordingMachine).start()
  actor.send({ type: 'ready' })
  actor.send({ type: 'prepared' })
  const ffmpeg = { remux: vi.fn(), wav16k: vi.fn() }
  const service = new CaptureService(
    actor,
    {
      start: () => Promise.resolve({ startedAt: Date.now() }),
      stop: () => Promise.reject(new Error('recorder disconnected')),
      cancel: () => Promise.reject(new Error('recorder unavailable')),
      pause: vi.fn(),
      resume: vi.fn(),
      setGain: vi.fn(),
    },
    writer,
    ffmpeg,
  )
  await service.start()
  const bytes = await readFile(join(MEDIA, 'sample.webm'))
  await writer.write('video', bytes)
  await expect(writer.write('video', bytes)).rejects.toMatchObject({ code: 'CAP_E_DISK' })
  await expect(service.stop(false)).rejects.toMatchObject({ code: 'CAP_E_DISK' })
  expect(actor.getSnapshot().context.error).toBe('CAP_E_DISK')
  expect(await readManifest(dir.path)).toMatchObject({
    ok: true,
    manifest: { state: 'error_disk', error: { code: 'CAP_E_DISK' } },
  })
  expect(await readFile(dir.join('video.part.webm'))).toEqual(bytes)
  expect(ffmpeg.remux).not.toHaveBeenCalled()
  actor.stop()
})
