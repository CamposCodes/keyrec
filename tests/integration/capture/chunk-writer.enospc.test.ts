import { describe, expect, it } from 'vitest'
import { KeyrecError } from '../../../src/shared/errors'
import { ChunkWriter } from '../../../src/main/capture/chunk-writer'
import { makeChunks, payloadSize } from '../../../src/main/capture/chunks.testkit'
import { FaultyFs, fsError } from '../../../src/main/capture/faulty-fs.testkit'
import {
  isUnfinishedState,
  MANIFEST_TMP_FILE,
  type Sources,
} from '../../../src/main/capture/manifest'
import { makeTmpDir } from '../helpers/tmpdir'
import { inspectSession } from './helpers/session'

// CAP-03, acceptance criteria "ENOSPC -> CAP_E_DISK" and "Writes in order" (docs/plan/BACKLOG.md), on
// real files: the real file system, with real flushes, and a disk that fills up at a chosen chunk.
// Fault injection is the only thing between the writer and the disk (faulty-fs.testkit.ts).

const SOURCES: Sources = { video: { kind: 'screen' }, mic: true, systemAudio: false }
const TRACKS = { video: { mimeType: 'video/webm' }, audio: { mimeType: 'audio/webm' } } as const
const CHUNKS = 20

const video = makeChunks('video', CHUNKS, (index) => payloadSize(5, 'video', index, 50, 3_000))
const audio = makeChunks('audio', CHUNKS, (index) => payloadSize(5, 'audio', index, 50, 800))

async function openWriter(fs: FaultyFs) {
  const tmp = await makeTmpDir()
  const dir = tmp.join('2026-11-28T10-00-00Z-ab12cd')
  const writer = await ChunkWriter.open({
    dir,
    sources: SOURCES,
    tracks: TRACKS,
    fs,
    syncIntervalMs: 20,
  })
  const errors: KeyrecError[] = []
  writer.onError((error) => errors.push(error))
  return { dir, writer, errors }
}

/** Queues every chunk of both tracks at once, the way the IPC handler does, and waits for all. */
function writeAll(writer: ChunkWriter): Promise<PromiseSettledResult<void>[]> {
  return Promise.allSettled([
    ...video.map((chunk) => writer.write('video', chunk)),
    ...audio.map((chunk) => writer.write('audio', chunk)),
  ])
}

describe('a disk that fills up at chunk N', () => {
  it.each([0, 1, 7, CHUNKS - 1])(
    'ENOSPC at video chunk %i: CAP_E_DISK, the chunks before it are in the file in order, none after it, and the session is recoverable',
    async (failAt) => {
      const fs = new FaultyFs()
      const cause = fsError('ENOSPC')
      fs.inject({ kind: 'write', file: 'video.part.webm', nth: failAt }, { error: cause })
      const { dir, writer, errors } = await openWriter(fs)

      const results = await writeAll(writer)
      const summary = await writer.close()

      // One error, typed, with the code and the place.
      expect(errors).toHaveLength(1)
      expect(errors[0]).toBeInstanceOf(KeyrecError)
      expect(errors[0]).toMatchObject({
        code: 'CAP_E_DISK',
        cause,
        details: { operation: 'write', track: 'video', chunk: failAt, errno: 'ENOSPC' },
      })
      expect(summary.error).toBe(errors[0])
      // The video chunks before the failing one were written, and it and the later ones were not.
      const videoResults = results.slice(0, CHUNKS)
      expect(videoResults.slice(0, failAt).every((result) => result.status === 'fulfilled')).toBe(
        true,
      )
      for (const result of videoResults.slice(failAt)) {
        expect(result).toMatchObject({ status: 'rejected', reason: errors[0] })
      }

      // On disk: chunks 0 .. failAt - 1, whole and in order, and not one byte more.
      const report = await inspectSession(dir)
      expect(report.tracks.video?.parsed).toMatchObject({ complete: failAt, tailBytes: 0 })
      // The audio track holds an unbroken run from its first chunk, however far it got.
      expect(report.tracks.audio?.parsed.tailBytes).toBe(0)

      // The manifest says what happened, and recovery will find the session.
      expect(summary.manifestWritten).toBe(true)
      expect(report.manifest.state).toBe('error_disk')
      expect(report.manifest.error).toMatchObject({ code: 'CAP_E_DISK' })
      expect(isUnfinishedState(report.manifest.state)).toBe(true)
      // What was flushed before the failure is claimed, no more.
      expect(report.manifest.tracks.video?.bytes).toBe(report.tracks.video?.size)
    },
  )

  it('the n-th chunk written, counted from 1 over both tracks, as the test seam says (enospc@chunk:N)', async () => {
    const fs = new FaultyFs()
    fs.failChunk(7)
    const { dir, writer, errors } = await openWriter(fs)

    await writeAll(writer)
    const summary = await writer.close()

    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatchObject({
      code: 'CAP_E_DISK',
      details: { operation: 'write', errno: 'ENOSPC' },
    })
    // Six chunks were written before it, whichever track they belong to, and nothing after it. The
    // writes of the manifest (the first one is at open, before any chunk) are not counted.
    const report = await inspectSession(dir)
    const whole =
      (report.tracks.video?.parsed.complete ?? 0) + (report.tracks.audio?.parsed.complete ?? 0)
    expect(whole).toBe(6)
    expect(summary.manifest.state).toBe('error_disk')
  })

  it('after a write that took only half of a chunk: the file ends with that half, and the manifest does not claim it', async () => {
    const fs = new FaultyFs()
    const failAt = 5
    const half = 30
    fs.inject({ kind: 'write', file: 'video.part.webm', nth: failAt }, { short: half })
    fs.inject(
      { kind: 'write', file: 'video.part.webm', nth: failAt + 1 },
      { error: fsError('ENOSPC') },
    )
    const { dir, writer, errors } = await openWriter(fs)

    await writeAll(writer)
    const summary = await writer.close()

    expect(errors[0]).toMatchObject({
      code: 'CAP_E_DISK',
      details: { chunk: failAt, errno: 'ENOSPC' },
    })
    const report = await inspectSession(dir)
    expect(report.tracks.video?.parsed).toMatchObject({ complete: failAt, tailBytes: half })
    expect(summary.manifest.state).toBe('error_disk')
    // Whole chunks only: the torn half is in the file for recovery to cut, not in the manifest.
    expect(report.manifest.tracks.video?.chunks).toBe(failAt)
    expect(report.manifest.tracks.video?.bytes).toBe(report.tracks.video?.parsed.completeBytes)
  })

  it('when the disk fills while the manifest is written: the files are kept whole, and the manifest is recorded once there is room', async () => {
    const fs = new FaultyFs()
    // The first manifest is written at open. The second, at the first checkpoint, hits a full disk
    // once; the retry at close finds the room that the person made.
    fs.inject({ kind: 'write', file: MANIFEST_TMP_FILE, nth: 1 }, { error: fsError('ENOSPC') })
    const { dir, writer, errors } = await openWriter(fs)

    await Promise.all(video.map((chunk) => writer.write('video', chunk)))
    await writer.flush().catch(() => undefined)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatchObject({
      code: 'CAP_E_DISK',
      details: { operation: 'manifest', errno: 'ENOSPC' },
    })
    await expect(writer.write('video', video[0] ?? new Uint8Array(1))).rejects.toBe(errors[0])

    const summary = await writer.close()
    expect(summary.manifestWritten).toBe(true)
    const report = await inspectSession(dir)
    expect(report.manifest).toMatchObject({ state: 'error_disk', error: { code: 'CAP_E_DISK' } })
    expect(report.tracks.video?.parsed).toMatchObject({ complete: CHUNKS, tailBytes: 0 })
    expect(report.manifest.tracks.video?.chunks).toBe(CHUNKS)
  })

  it('a writer that did not fail writes every chunk, in order (the same run with no fault)', async () => {
    const { dir, writer, errors } = await openWriter(new FaultyFs())

    const results = await writeAll(writer)
    const summary = await writer.close({ state: 'finalizing' })

    expect(results.every((result) => result.status === 'fulfilled')).toBe(true)
    expect(errors).toEqual([])
    const report = await inspectSession(dir)
    expect(report.tracks.video?.parsed).toMatchObject({ complete: CHUNKS, tailBytes: 0 })
    expect(report.tracks.audio?.parsed).toMatchObject({ complete: CHUNKS, tailBytes: 0 })
    expect(summary.manifest.state).toBe('finalizing')
    expect(report.manifest.tracks.video?.chunks).toBe(CHUNKS)
    expect(report.manifest.tracks.audio?.chunks).toBe(CHUNKS)
  })
})
