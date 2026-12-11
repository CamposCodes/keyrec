import { join } from 'node:path'
import { createActor } from 'xstate'
import { describe, expect, it, vi } from 'vitest'
import { ChunkWriter } from '../../../src/main/capture/chunk-writer'
import { readManifest } from '../../../src/main/capture/manifest'
import { CaptureService, type CaptureServiceOptions } from '../../../src/main/capture/service'
import { KeyrecError } from '../../../src/shared/errors'
import { recordingMachine } from '../../../src/shared/machine/recordingMachine'
import { makeTmpDir } from '../helpers/tmpdir'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => process.cwd() } }))

// The ⋯ menu of the pill (recording.setMicMuted, recording.addMarker, recording.discard) over a real
// ChunkWriter in a temporary folder, a recorder double and the real machine. Also the Format and
// Quality of Settings (capture.format, capture.quality) where finishing acts on them.

async function recording(options: CaptureServiceOptions = {}, startedAt = 10_000) {
  const dir = await makeTmpDir('keyrec-pill-')
  const writer = await ChunkWriter.open({
    dir: dir.path,
    sources: { video: { kind: 'screen' }, mic: true, systemAudio: false },
    tracks: { video: { mimeType: 'video/webm' }, audio: { mimeType: 'audio/webm' } },
  })
  const actor = createActor(recordingMachine).start()
  actor.send({ type: 'ready' })
  actor.send({ type: 'prepared' })
  let clock = startedAt
  const capture = {
    start: vi.fn(() => Promise.resolve({ startedAt })),
    stop: vi.fn(() => Promise.resolve({ stoppedAt: clock, complete: true })),
    cancel: vi.fn(() => Promise.resolve()),
    pause: vi.fn(() => Promise.resolve(clock)),
    resume: vi.fn(() => Promise.resolve(clock)),
    setGain: vi.fn(() => Promise.resolve()),
  }
  const trashFiles = vi.fn<(paths: readonly string[]) => Promise<void>>(() => Promise.resolve())
  const ffmpeg = { remux: vi.fn(), wav16k: vi.fn() }
  const service = new CaptureService(actor, capture, writer, ffmpeg, {
    trashFiles,
    now: () => clock,
    ...options,
  })
  await service.start()
  return {
    dir,
    writer,
    actor,
    capture,
    trashFiles,
    service,
    at: (ms: number) => {
      clock = ms
    },
  }
}

describe('setMicMuted', () => {
  it('takes the microphone gain to 0 and back, and the machine follows', async () => {
    const r = await recording()
    await r.service.setMicMuted(true)
    expect(r.capture.setGain).toHaveBeenLastCalledWith('mic', 0)
    expect(r.actor.getSnapshot().context.micMuted).toBe(true)
    await r.service.setMicMuted(true)
    expect(r.capture.setGain).toHaveBeenCalledOnce()
    await r.service.setMicMuted(false)
    expect(r.capture.setGain).toHaveBeenLastCalledWith('mic', 1)
    expect(r.actor.getSnapshot().context.micMuted).toBe(false)
    await r.writer.close({ state: 'finalized' })
  })

  it('does nothing without a microphone, or once nothing records', async () => {
    const noMic = await recording({ hasMic: false })
    await noMic.service.setMicMuted(true)
    expect(noMic.capture.setGain).not.toHaveBeenCalled()
    expect(noMic.actor.getSnapshot().context.micMuted).toBe(false)
    await noMic.writer.close({ state: 'finalized' })

    const r = await recording()
    await r.service.discard()
    await r.service.setMicMuted(true)
    expect(r.capture.setGain).not.toHaveBeenCalled()
  })
})

describe('setSystemMuted (Mute system, DESIGN_SPEC 4.4)', () => {
  it('takes the system audio gain to 0 and back, apart from the mic, and the machine follows', async () => {
    const r = await recording()
    await r.service.setSystemMuted(true)
    expect(r.capture.setGain).toHaveBeenLastCalledWith('system', 0)
    expect(r.actor.getSnapshot().context.systemMuted).toBe(true)
    expect(r.actor.getSnapshot().context.micMuted).toBe(false)
    await r.service.setSystemMuted(true)
    expect(r.capture.setGain).toHaveBeenCalledOnce()
    await r.service.setSystemMuted(false)
    expect(r.capture.setGain).toHaveBeenLastCalledWith('system', 1)
    expect(r.actor.getSnapshot().context.systemMuted).toBe(false)
    await r.writer.close({ state: 'finalized' })
  })

  it('does nothing without system audio, or once nothing records', async () => {
    const noSystem = await recording({ hasSystemAudio: false })
    await noSystem.service.setSystemMuted(true)
    expect(noSystem.capture.setGain).not.toHaveBeenCalled()
    expect(noSystem.actor.getSnapshot().context.systemMuted).toBe(false)
    await noSystem.writer.close({ state: 'finalized' })

    const r = await recording()
    await r.service.discard()
    await r.service.setSystemMuted(true)
    expect(r.capture.setGain).not.toHaveBeenCalled()
  })
})

describe('addMarker', () => {
  it('writes the time of the media into the manifest, pauses left out', async () => {
    const r = await recording({}, 10_000)
    r.at(12_500)
    expect(await r.service.addMarker()).toEqual({ atMs: 2_500 })
    r.at(13_000)
    await r.service.togglePause()
    r.at(20_000)
    expect(await r.service.addMarker()).toEqual({ atMs: 3_000 })
    await r.service.togglePause()
    r.at(21_000)
    expect(await r.service.addMarker()).toEqual({ atMs: 4_000 })
    expect(await readManifest(r.dir.path)).toMatchObject({
      ok: true,
      manifest: {
        markers: [
          { atMs: 2_500, wallAt: 12_500 },
          { atMs: 3_000, wallAt: 20_000 },
          { atMs: 4_000, wallAt: 21_000 },
        ],
      },
    })
    await r.writer.close({ state: 'finalized' })
  })

  it('answers null when nothing records', async () => {
    const r = await recording()
    await r.service.discard()
    expect(await r.service.addMarker()).toBeNull()
  })
})

describe('discard', () => {
  it('cancels, finalizes nothing, moves the session files to the trash and goes back to Idle', async () => {
    const r = await recording()
    const discarding = r.service.discard()
    expect(r.service.stop(false)).toBe(discarding)
    await discarding
    expect(r.capture.cancel).toHaveBeenCalledOnce()
    expect(r.capture.stop).not.toHaveBeenCalled()
    const trashed = r.trashFiles.mock.calls[0]?.[0] ?? []
    expect(trashed).toEqual(
      expect.arrayContaining([
        join(r.dir.path, 'video.part.webm'),
        join(r.dir.path, 'audio.part.webm'),
        join(r.dir.path, 'manifest.json'),
      ]),
    )
    expect(r.actor.getSnapshot().value).toBe('idle')
    // The trash of this test keeps the files: the manifest says the session did not finish.
    expect(await readManifest(r.dir.path)).toMatchObject({ ok: true, manifest: { state: 'error' } })
  })

  it('fails with the trash error and keeps the files when the trash refuses', async () => {
    const refused = new KeyrecError('STO_E_TRASH_FAILED')
    const r = await recording({ trashFiles: () => Promise.reject(refused) })
    await expect(r.service.discard()).rejects.toBe(refused)
    expect(r.actor.getSnapshot().value).toBe('error')
    expect(r.actor.getSnapshot().context.error).toBe('STO_E_TRASH_FAILED')
  })

  it('goes on when the recorder cannot be cancelled', async () => {
    const r = await recording()
    r.capture.cancel.mockRejectedValueOnce(new Error('gone'))
    await r.service.discard()
    expect(r.actor.getSnapshot().value).toBe('idle')
  })

  it('does nothing when nothing records', async () => {
    const dir = await makeTmpDir('keyrec-pill-')
    const writer = await ChunkWriter.open({
      dir: dir.path,
      sources: { video: { kind: 'screen' }, mic: true, systemAudio: false },
      tracks: { video: { mimeType: 'video/webm' } },
    })
    const actor = createActor(recordingMachine).start()
    actor.send({ type: 'ready' })
    const trashFiles = vi.fn(() => Promise.resolve())
    const capture = {
      start: vi.fn(),
      stop: vi.fn(),
      cancel: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      setGain: vi.fn(),
    }
    const service = new CaptureService(actor, capture, writer, undefined, { trashFiles })
    await service.discard()
    expect(trashFiles).not.toHaveBeenCalled()
    expect(capture.cancel).not.toHaveBeenCalled()
    expect(actor.getSnapshot().value).toBe('idle')
    await writer.close({ state: 'finalized' })
  })
})

describe('the Format and Quality of Settings', () => {
  async function finished(
    output: CaptureServiceOptions['output'],
    exportMp4: ReturnType<typeof vi.fn>,
  ) {
    const dir = await makeTmpDir('keyrec-format-')
    const writer = await ChunkWriter.open({
      dir: dir.path,
      sources: { video: { kind: 'screen' }, mic: false, systemAudio: false },
      tracks: { video: { mimeType: 'video/webm' } },
    })
    const actor = createActor(recordingMachine).start()
    actor.send({ type: 'ready' })
    actor.send({ type: 'prepared' })
    const capture = {
      start: vi.fn(() => Promise.resolve({ startedAt: Date.now() - 1000 })),
      stop: vi.fn(async () => {
        await writer.write('video', Uint8Array.from([1, 2, 3]))
        return { stoppedAt: Date.now(), complete: true }
      }),
      cancel: vi.fn(() => Promise.resolve()),
      pause: vi.fn(),
      resume: vi.fn(),
      setGain: vi.fn(),
    }
    const ffmpeg = {
      remux: vi.fn((job: { output: string }) => Promise.resolve({ output: job.output })),
      wav16k: vi.fn(),
      exportMp4,
    }
    const service = new CaptureService(actor, capture, writer, ffmpeg as never, {
      output,
      library: () => undefined,
      transcribeByDefault: () => false,
    })
    await service.start()
    await service.stop(false)
    return { dir, actor }
  }

  it('webm: the remux is the recording, and nothing is exported', async () => {
    const exportMp4 = vi.fn()
    const { dir, actor } = await finished({ format: 'webm', quality: 'high' }, exportMp4)
    expect(exportMp4).not.toHaveBeenCalled()
    expect(actor.getSnapshot().context.videoPath).toBe(join(dir.path, 'video.webm'))
  })

  it('mp4: the remux is exported at the quality of Settings, and the MP4 is the recording', async () => {
    const exportMp4 = vi.fn((job: { output: string }) => Promise.resolve({ output: job.output }))
    const { dir, actor } = await finished({ format: 'mp4', quality: 'low' }, exportMp4)
    expect(exportMp4).toHaveBeenCalledWith(
      expect.objectContaining({
        input: join(dir.path, 'video.webm'),
        output: join(dir.path, 'video.mp4'),
        quality: 'low',
      }),
    )
    expect(actor.getSnapshot().context.videoPath).toBe(join(dir.path, 'video.mp4'))
  })

  it('mp4: an export that fails leaves the WebM as the recording', async () => {
    const exportMp4 = vi.fn(() => Promise.reject(new Error('no encoder')))
    const { dir, actor } = await finished({ format: 'mp4', quality: 'high' }, exportMp4)
    expect(actor.getSnapshot().value).toBe('done')
    expect(actor.getSnapshot().context.videoPath).toBe(join(dir.path, 'video.webm'))
  })
})
