import { readFile } from 'node:fs/promises'
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KeyrecError } from '../../shared/errors'
import { createMemoryLogger, type MemoryLogger } from '../log'
import {
  ChunkWriter,
  DEFAULT_CRITICAL_QUEUED_BYTES,
  DEFAULT_SYNC_INTERVAL_MS,
  DEFAULT_WARN_QUEUED_BYTES,
  type BackpressureEvent,
  type ChunkWriterOptions,
} from './chunk-writer'
import {
  concat,
  makeChunk,
  makeChunks,
  parseChunks,
  payloadSize,
  randomSequence,
} from './chunks.testkit'
import { FaultyFs, fsError, type FsOp } from './faulty-fs.testkit'
import {
  createManifest,
  MANIFEST_FILE,
  MANIFEST_TMP_FILE,
  manifestSchema,
  readManifest,
  TRACK_FILES,
  TRACK_IDS,
  type Manifest,
  type Sources,
  type TrackId,
} from './manifest'

// These tests do real file I/O (and some of them real flushes), and CI runners are busy.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

const STARTED_AT = 1_764_327_600_000

const SOURCES: Sources = {
  video: { kind: 'screen', label: 'Built-in display', width: 1920, height: 1080, frameRate: 30 },
  mic: true,
  systemAudio: false,
}

const TRACKS = {
  video: { mimeType: 'video/webm;codecs=vp9,opus' },
  audio: { mimeType: 'audio/webm;codecs=opus' },
} as const

let root: string
let dir: string
let memory: MemoryLogger
let writers: ChunkWriter[]
let time: number

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'keyrec-writer-'))
  dir = join(root, '2026-11-28T10-00-00Z-ab12cd')
  memory = createMemoryLogger('test')
  writers = []
  time = STARTED_AT
})

afterEach(async () => {
  vi.useRealTimers()
  // Writers go first: on Windows a folder with an open file cannot be removed.
  await Promise.all(writers.map((writer) => writer.close()))
  rmSync(root, { recursive: true, force: true })
})

/** A writer for the session folder, with a timer that never fires by itself (60 s) unless a test says so. */
async function open(overrides: Partial<ChunkWriterOptions> = {}): Promise<ChunkWriter> {
  const writer = await ChunkWriter.open({
    dir,
    sources: SOURCES,
    tracks: TRACKS,
    startedAt: STARTED_AT,
    syncIntervalMs: 60_000,
    log: memory.logger,
    now: () => time,
    ...overrides,
  })
  writers.push(writer)
  return writer
}

const partPath = (track: TrackId): string => join(dir, TRACK_FILES[track])
const partBytes = (track: TrackId): Uint8Array => new Uint8Array(readFileSync(partPath(track)))

/** A part file as it is right now, or nothing if it does not exist yet. */
async function readPart(track: TrackId): Promise<Uint8Array> {
  try {
    return new Uint8Array(await readFile(partPath(track)))
  } catch {
    return new Uint8Array(0)
  }
}

async function manifestOnDisk(): Promise<Manifest> {
  const result = await readManifest(dir)
  if (!result.ok) throw new Error(`the manifest on disk is not valid: ${result.message}`)
  return result.manifest
}

async function until(condition: () => boolean, what: string, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise<void>((resolve) => setTimeout(resolve, 2))
  }
}

/** Settles when a call that matches `predicate` has finished, so that a test can wait for a checkpoint. */
function opDone(fs: FaultyFs, predicate: (op: FsOp) => boolean): Promise<void> {
  return new Promise((resolve) => {
    const previous = fs.after
    fs.after = (op) => {
      void previous?.(op)
      if (predicate(op)) {
        fs.after = previous
        resolve()
      }
    }
  })
}

const isManifestRename = (op: FsOp): boolean =>
  op.kind === 'rename' && basename(op.path) === MANIFEST_FILE

/** The journal from `from` on, without the sizes of the writes. */
const steps = (fs: FaultyFs, from = 0): string[] =>
  fs.journal.slice(from).map((entry) => entry.replace(/^(write \S+) \d+$/, '$1'))

const sum = (chunks: readonly Uint8Array[]): number =>
  chunks.reduce((total, chunk) => total + chunk.byteLength, 0)

const record =
  (message: string): ((entry: { msg: string }) => boolean) =>
  (entry) =>
    entry.msg.includes(message)

describe('defaults', () => {
  it('flushes every 5 s and raises the backpressure marks at 64 MiB and 256 MiB', () => {
    expect(DEFAULT_SYNC_INTERVAL_MS).toBe(5_000)
    expect(DEFAULT_WARN_QUEUED_BYTES).toBe(64 * 1024 * 1024)
    expect(DEFAULT_CRITICAL_QUEUED_BYTES).toBe(256 * 1024 * 1024)
  })

  it('works with the real file system, the real clock and the app logger when given none', async () => {
    const before = Date.now()
    const writer = await ChunkWriter.open({ dir, sources: SOURCES, tracks: TRACKS })
    writers.push(writer)
    await writer.write('video', makeChunk('video', 0, 10))
    const summary = await writer.close({ state: 'finalizing' })
    expect(summary.manifest.startedAt).toBeGreaterThanOrEqual(before)
    expect(summary.manifest.startedAt).toBeLessThanOrEqual(Date.now())
    expect(summary.manifestWritten).toBe(true)
    expect(partBytes('video')).toEqual(makeChunk('video', 0, 10))
  })
})

describe('ChunkWriter.open', () => {
  it('creates the folder, writes the manifest first, then opens each part file for appending', async () => {
    const fs = new FaultyFs()
    const writer = await open({ fs, platform: 'win32' })

    const manifestAt = fs.journal.indexOf(`rename ${MANIFEST_TMP_FILE} ${MANIFEST_FILE}`)
    const videoAt = fs.journal.indexOf('open video.part.webm ax')
    const audioAt = fs.journal.indexOf('open audio.part.webm ax')
    expect(fs.journal[0]).toBe(`mkdir ${basename(dir)}`)
    expect(manifestAt).toBeGreaterThan(0)
    expect(videoAt).toBeGreaterThan(manifestAt)
    expect(audioAt).toBeGreaterThan(videoAt)

    expect(readdirSync(dir).sort()).toEqual(['audio.part.webm', MANIFEST_FILE, 'video.part.webm'])
    expect(statSync(partPath('video')).size).toBe(0)
    expect(writer.dir).toBe(dir)
    expect(writer.sessionId).toBe(basename(dir))
    expect(await manifestOnDisk()).toEqual(
      createManifest({
        sessionId: basename(dir),
        startedAt: STARTED_AT,
        sources: SOURCES,
        tracks: TRACKS,
      }),
    )
  })

  it.skipIf(process.platform === 'win32')(
    'keeps the folder and the files to their owner',
    async () => {
      await open()
      expect(statSync(dir).mode & 0o777).toBe(0o700)
      for (const name of [MANIFEST_FILE, ...Object.values(TRACK_FILES)]) {
        expect(statSync(join(dir, name)).mode & 0o777).toBe(0o600)
      }
    },
  )

  it('opens only the tracks it is given', async () => {
    await open({ tracks: { audio: TRACKS.audio } })
    expect(readdirSync(dir).sort()).toEqual(['audio.part.webm', MANIFEST_FILE])
    expect(Object.keys((await manifestOnDisk()).tracks)).toEqual(['audio'])
  })

  const badOptions: [string, Partial<ChunkWriterOptions>, RegExp][] = [
    ['a relative folder', { dir: 'relative/session' }, /absolute/],
    ['no track', { tracks: {} }, /at least one track/],
    ['an unknown track', { tracks: { screen: TRACKS.video } as never }, /Unknown track "screen"/],
    ['a zero interval', { syncIntervalMs: 0 }, /syncIntervalMs/],
    ['a negative interval', { syncIntervalMs: -5 }, /syncIntervalMs/],
    ['an interval that is not a number', { syncIntervalMs: Number.NaN }, /syncIntervalMs/],
    ['an infinite interval', { syncIntervalMs: Number.POSITIVE_INFINITY }, /syncIntervalMs/],
    ['a zero warning mark', { warnQueuedBytes: 0 }, /marks/],
    [
      'a warning mark above the critical one',
      { warnQueuedBytes: 10, criticalQueuedBytes: 5 },
      /marks/,
    ],
  ]
  it.each(badOptions)(
    'throws a TypeError for %s, and touches nothing',
    async (_name, overrides, message) => {
      const fs = new FaultyFs()
      await expect(open({ fs, ...overrides })).rejects.toThrow(message)
      await expect(open({ fs, ...overrides })).rejects.toBeInstanceOf(TypeError)
      expect(fs.journal).toEqual([])
    },
  )

  it('refuses a folder that already holds a manifest, and leaves it alone', async () => {
    const fs = new FaultyFs()
    await fs.mkdir(dir, { recursive: true, mode: 0o700 })
    writeFileSync(join(dir, MANIFEST_FILE), 'keep me')
    const error = await open({ fs }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(KeyrecError)
    expect(error).toMatchObject({
      code: 'CAP_E_DISK',
      details: { operation: 'open', errno: 'EEXIST' },
    })
    expect(readFileSync(join(dir, MANIFEST_FILE), 'utf8')).toBe('keep me')
    expect(readdirSync(dir)).toEqual([MANIFEST_FILE])
  })

  it('refuses a part file that already exists, and leaves it alone, but removes what it made', async () => {
    const fs = new FaultyFs()
    await fs.mkdir(dir, { recursive: true, mode: 0o700 })
    writeFileSync(partPath('video'), 'old data')
    await expect(open({ fs })).rejects.toMatchObject({
      code: 'CAP_E_DISK',
      details: { operation: 'open', errno: 'EEXIST' },
    })
    expect(readFileSync(partPath('video'), 'utf8')).toBe('old data')
    // The folder was there before, so it is not removed either.
    expect(readdirSync(dir)).toEqual(['video.part.webm'])
  })

  it('removes everything it made when a later file cannot be opened', async () => {
    const fs = new FaultyFs()
    fs.inject({ kind: 'open', file: 'audio.part.webm' }, { error: fsError('EACCES', 'open') })
    await expect(open({ fs })).rejects.toMatchObject({
      code: 'CAP_E_DISK',
      details: { errno: 'EACCES' },
    })
    expect(existsSync(dir)).toBe(false)
    // The file that had been opened was closed first, so that Windows can delete it.
    expect(fs.journal).toContain('close video.part.webm')
    expect(fs.journal).toContain('rm video.part.webm')
  })

  it('reports a folder that cannot be created', async () => {
    const fs = new FaultyFs()
    const cause = fsError('EACCES', 'mkdir')
    fs.inject({ kind: 'mkdir' }, { error: cause })
    const error = await open({ fs }).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code: 'CAP_E_DISK', cause })
    expect(existsSync(dir)).toBe(false)
  })

  it('reports a failure to look for a manifest, which is not the same as there being none', async () => {
    const fs = new FaultyFs()
    fs.inject({ kind: 'stat' }, { error: fsError('EIO', 'stat') })
    await expect(open({ fs })).rejects.toMatchObject({
      code: 'CAP_E_DISK',
      details: { errno: 'EIO' },
    })
    expect(existsSync(dir)).toBe(false)
  })

  it('reports a first manifest that cannot be written, and removes the folder it made', async () => {
    const fs = new FaultyFs()
    fs.inject({ kind: 'write' }, { error: fsError('ENOSPC') })
    await expect(open({ fs, platform: 'linux' })).rejects.toMatchObject({
      code: 'CAP_E_DISK',
      details: { operation: 'open', errno: 'ENOSPC' },
    })
    expect(existsSync(dir)).toBe(false)
  })

  it('leaves a folder that it cannot empty, instead of failing twice', async () => {
    const fs = new FaultyFs()
    fs.inject({ kind: 'open', file: 'audio.part.webm' }, { error: fsError('EACCES', 'open') })
    fs.inject({ kind: 'rm' }, { error: fsError('EPERM', 'unlink') })
    fs.inject({ kind: 'rmdir' }, { error: fsError('ENOTEMPTY', 'rmdir') })
    await expect(open({ fs })).rejects.toMatchObject({
      code: 'CAP_E_DISK',
      details: { errno: 'EACCES' },
    })
  })
})

describe('ChunkWriter.write', () => {
  it('puts the chunks of each track in the file in the order they were passed, without awaiting them', async () => {
    const writer = await open()
    const video = makeChunks('video', 80, (index) => payloadSize(7, 'video', index, 1, 5_000))
    const audio = makeChunks('audio', 80, (index) => payloadSize(7, 'audio', index, 1, 300))
    const pending: Promise<void>[] = []
    video.forEach((chunk, index) => {
      pending.push(writer.write('video', chunk))
      const other = audio[index]
      if (other !== undefined) pending.push(writer.write('audio', other))
    })
    await Promise.all(pending)
    await writer.close()

    expect(Buffer.compare(partBytes('video'), concat(video))).toBe(0)
    expect(Buffer.compare(partBytes('audio'), concat(audio))).toBe(0)
    expect(parseChunks(partBytes('video'), 'video')).toMatchObject({ complete: 80, tailBytes: 0 })
  })

  it('keeps the order when the file system finishes its calls at uneven speeds', async () => {
    const fs = new FaultyFs()
    const random = randomSequence(42)
    fs.before = () => new Promise<void>((resolve) => setTimeout(resolve, Math.floor(random() * 3)))
    const writer = await open({ fs })
    const video = makeChunks('video', 60, (index) => payloadSize(1, 'video', index, 1, 400))
    const audio = makeChunks('audio', 60, (index) => payloadSize(1, 'audio', index, 1, 400))
    await Promise.all([
      ...video.map((chunk) => writer.write('video', chunk)),
      ...audio.map((chunk) => writer.write('audio', chunk)),
    ])
    await writer.close()
    expect(Buffer.compare(partBytes('video'), concat(video))).toBe(0)
    expect(Buffer.compare(partBytes('audio'), concat(audio))).toBe(0)
  })

  it('does not make one track wait for the other', async () => {
    const fs = new FaultyFs()
    const writer = await open({ fs })
    const gate = fs.block({ kind: 'write', file: 'video.part.webm' })
    const video = makeChunk('video', 0, 100)
    const audio = makeChunk('audio', 0, 20)

    const videoDone = writer.write('video', video)
    await gate.reached
    await writer.write('audio', audio) // settles although the video write is stuck
    expect(writer.stats().queuedBytes).toBe(video.byteLength)
    expect(partBytes('audio')).toEqual(audio)

    gate.release()
    await videoDone
    expect(writer.stats().queuedBytes).toBe(0)
  })

  it('takes a Buffer, an ArrayBuffer and a view that does not start at zero, and writes only the view', async () => {
    const writer = await open()
    const backing = new Uint8Array([0, 8, 9, 0])
    await writer.write('video', Buffer.from([1, 2, 3, 4, 5]))
    await writer.write('video', new Uint8Array([6, 7]).buffer)
    await writer.write('video', backing.subarray(1, 3))
    expect([...partBytes('video')]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
  })

  it('ignores an empty chunk', async () => {
    const fs = new FaultyFs()
    const writer = await open({ fs })
    const before = fs.journal.length
    await writer.write('video', new Uint8Array(0))
    expect(fs.journal.length).toBe(before)
    expect(writer.stats().tracks.video?.appendedChunks).toBe(0)
  })

  it('rejects, and does not throw, for a track or a chunk it cannot use', async () => {
    const writer = await open({ tracks: { audio: TRACKS.audio } })
    const chunk = makeChunk('audio', 0, 4)
    const cases: [() => Promise<void>, RegExp][] = [
      [() => writer.write('video', chunk), /no "video" track/],
      [() => writer.write('screen' as TrackId, chunk), /no "screen" track/],
      [() => writer.write(Symbol('audio') as unknown as TrackId, chunk), /no \(symbol\) track/],
      [
        () => writer.write('audio', 'text' as unknown as Uint8Array),
        /Uint8Array or an ArrayBuffer/,
      ],
      [() => writer.write('audio', null as unknown as Uint8Array), /Uint8Array or an ArrayBuffer/],
    ]
    for (const [call, message] of cases) {
      let pending: Promise<void> | undefined
      expect(() => {
        pending = call()
      }).not.toThrow()
      await expect(pending).rejects.toThrow(message)
      await expect(pending).rejects.toBeInstanceOf(TypeError)
    }
    expect(partBytes('audio').byteLength).toBe(0)
  })

  it('names a long track name in part only', async () => {
    const writer = await open()
    await expect(
      writer.write('x'.repeat(500) as TrackId, makeChunk('video', 0, 1)),
    ).rejects.toThrow(new RegExp(`"${'x'.repeat(40)}"`))
  })

  it('completes a write that the file system cuts short', async () => {
    const fs = new FaultyFs()
    fs.inject({ kind: 'write', file: 'video.part.webm' }, { short: 7 }, { times: 5 })
    const writer = await open({ fs })
    const chunk = makeChunk('video', 0, 87) // 100 bytes
    await writer.write('video', chunk)
    expect(partBytes('video')).toEqual(chunk)
    expect(fs.journal.filter((entry) => entry.startsWith('write video.part.webm'))).toHaveLength(6)
    expect(writer.stats().tracks.video).toMatchObject({ appendedBytes: 100, appendedChunks: 1 })
  })

  it('counts a write that takes no bytes as a full disk, instead of looping', async () => {
    const fs = new FaultyFs()
    fs.inject({ kind: 'write', file: 'video.part.webm' }, { short: 0 })
    const writer = await open({ fs })
    const error = await writer
      .write('video', makeChunk('video', 0, 20))
      .catch((caught: unknown) => caught)
    expect(error).toMatchObject({
      code: 'CAP_E_DISK',
      details: { operation: 'write', track: 'video', chunk: 0, errno: 'ENOSPC' },
    })
    expect(writer.error).toBe(error)
  })

  it('does not leave an unhandled rejection behind when nobody awaits a failed write', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason)
    }
    process.on('unhandledRejection', onUnhandled)
    try {
      const fs = new FaultyFs()
      fs.inject({ kind: 'write', file: 'video.part.webm', nth: 0 }, { error: fsError('ENOSPC') })
      const writer = await open({ fs })
      void writer.write('video', makeChunk('video', 0, 10)) // fails
      void writer.write('video', makeChunk('video', 1, 10)) // rejected from the queue
      await until(() => writer.error !== undefined, 'the failure')
      void writer.write('video', makeChunk('video', 2, 10)) // rejected at once
      void writer.write('screen' as TrackId, makeChunk('video', 3, 10)) // rejected at once
      void writer.flush()
      void writer.update({ state: 'paused' })
      await new Promise<void>((resolve) => setTimeout(resolve, 30))
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
    expect(unhandled).toEqual([])
  })

  it('reports what is queued, written and durable', async () => {
    const writer = await open()
    const first = makeChunk('video', 0, 87)
    const second = makeChunk('audio', 0, 37)
    time = STARTED_AT + 1_000
    await writer.write('audio', second)
    time = STARTED_AT + 2_000
    await writer.write('video', first)
    expect(writer.stats()).toEqual({
      queuedBytes: 0,
      appendedBytes: 150,
      durableBytes: 0,
      tracks: {
        video: { appendedBytes: 100, appendedChunks: 1, durableBytes: 0 },
        audio: { appendedBytes: 50, appendedChunks: 1, durableBytes: 0 },
      },
      lastChunkAt: STARTED_AT + 2_000,
      pressure: 'ok',
    })

    time = STARTED_AT + 3_000
    await writer.write('audio', makeChunk('audio', 1, 37))
    expect(writer.stats().lastChunkAt).toBe(STARTED_AT + 3_000)

    await writer.flush()
    expect(writer.stats()).toMatchObject({ appendedBytes: 200, durableBytes: 200 })
  })
})

describe('durability', () => {
  it('flushes the tracks that have new data on each interval, and only then writes the manifest', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const fs = new FaultyFs()
    const writer = await open({ fs, syncIntervalMs: 5_000, platform: 'win32' })
    const opened = fs.journal.length

    time = STARTED_AT + 1_234
    const chunk = makeChunk('video', 0, 87)
    await writer.write('video', chunk) // the audio track gets nothing
    await vi.advanceTimersByTimeAsync(4_999)
    expect(steps(fs, opened)).toEqual(['write video.part.webm'])

    const written = opDone(fs, isManifestRename)
    await vi.advanceTimersByTimeAsync(1)
    await written
    expect(steps(fs, opened)).toEqual([
      'write video.part.webm',
      'datasync video.part.webm',
      `open ${MANIFEST_TMP_FILE} w`,
      `write ${MANIFEST_TMP_FILE}`,
      `sync ${MANIFEST_TMP_FILE}`,
      `close ${MANIFEST_TMP_FILE}`,
      `rename ${MANIFEST_TMP_FILE} ${MANIFEST_FILE}`,
    ])

    const manifest = await manifestOnDisk()
    expect(manifest).toMatchObject({ bytes: 100, lastChunkAt: STARTED_AT + 1_234 })
    expect(manifest.tracks.video).toMatchObject({ bytes: 100, chunks: 1 })
    expect(manifest.tracks.audio).toMatchObject({ bytes: 0, chunks: 0 })
  })

  it('does nothing on an interval when nothing has changed', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const fs = new FaultyFs()
    const writer = await open({ fs, syncIntervalMs: 5_000 })
    await writer.write('video', makeChunk('video', 0, 10))
    const written = opDone(fs, isManifestRename)
    await vi.advanceTimersByTimeAsync(5_000)
    await written
    // The checkpoint goes on after the rename on Linux and macOS: the folder is flushed too, so the
    // count is taken once it is over.
    await new Promise<void>((resolve) => setTimeout(resolve, 20))

    const settled = fs.journal.length
    await vi.advanceTimersByTimeAsync(20_000)
    await new Promise<void>((resolve) => setTimeout(resolve, 20))
    expect(fs.journal.length).toBe(settled)
  })

  it('does not start a checkpoint while the previous one is still running', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const fs = new FaultyFs()
    const writer = await open({ fs, syncIntervalMs: 5_000 })
    await writer.write('video', makeChunk('video', 0, 10))
    const gate = fs.block({ kind: 'datasync', file: 'video.part.webm' })

    await vi.advanceTimersByTimeAsync(5_000)
    await gate.reached
    await vi.advanceTimersByTimeAsync(15_000) // three more intervals while the flush is stuck
    const written = opDone(fs, isManifestRename)
    gate.release()
    await written

    expect(fs.journal.filter((entry) => entry.startsWith('datasync'))).toHaveLength(1)
    expect(fs.journal.filter((entry) => entry.startsWith('rename'))).toHaveLength(2) // open + one checkpoint
  })

  it('never lets the manifest claim bytes that a flush has not covered, in a long mixed run', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    // The order of the calls is what is checked here, so the physical flush is left out: hundreds of
    // them would take seconds on some systems. (Tests of the real flush: tests/integration/capture.)
    const fs = new FaultyFs(undefined, { realFlush: false })
    let checked = 0
    // Right before each manifest is renamed into place, its temp file is complete: read it and
    // compare its claims with what a power cut would leave (the bytes that a flush covered).
    fs.before = async (op) => {
      if (op.kind !== 'rename' || basename(op.path) !== MANIFEST_FILE) return
      const manifest = manifestSchema.parse(JSON.parse(await readFile(op.from, 'utf8')))
      let total = 0
      for (const id of TRACK_IDS) {
        const entry = manifest.tracks[id]
        if (entry === undefined) continue
        total += entry.bytes
        expect(entry.bytes, `${id} bytes in the manifest`).toBeLessThanOrEqual(
          fs.synced.get(TRACK_FILES[id]) ?? 0,
        )
        // Whole chunks only: the count never runs ahead of the file either. (The very first
        // manifest is written before the part files exist, which is why a missing file reads as empty.)
        const onDisk = parseChunks(await readPart(id), id)
        expect(entry.chunks, `${id} chunks in the manifest`).toBeLessThanOrEqual(onDisk.complete)
      }
      expect(manifest.bytes).toBe(total)
      checked += 1
    }

    const writer = await open({ fs, syncIntervalMs: 5_000 })
    const random = randomSequence(2026)
    const counts = { video: 0, audio: 0 }
    for (let step = 0; step < 150; step += 1) {
      const track: TrackId = random() < 0.5 ? 'video' : 'audio'
      const index = counts[track]
      counts[track] += 1
      time += 100
      void writer.write(track, makeChunk(track, index, Math.floor(random() * 3_000)))
      const roll = random()
      if (roll < 0.1) await writer.flush()
      else if (roll < 0.2) await writer.update({ state: random() < 0.5 ? 'paused' : 'recording' })
      else if (roll < 0.3) await vi.advanceTimersByTimeAsync(5_000)
    }
    await writer.close({ state: 'finalizing' })

    expect(checked).toBeGreaterThan(10)
    for (const id of TRACK_IDS) {
      expect(parseChunks(partBytes(id), id)).toMatchObject({ complete: counts[id], tailBytes: 0 })
    }
    expect((await manifestOnDisk()).tracks.video?.chunks).toBe(counts.video)
  })
})

describe('update and flush', () => {
  it('update() applies the patch and makes everything written so far durable first', async () => {
    const fs = new FaultyFs()
    const writer = await open({ fs, platform: 'win32' })
    const chunk = makeChunk('video', 0, 87)
    void writer.write('video', chunk) // not awaited: update() must still cover it
    const before = fs.journal.length
    time = STARTED_AT + 5_000
    await writer.update({
      state: 'paused',
      pauses: [{ wallStart: STARTED_AT + 4_000, wallEnd: null, mediaOffset: 1_234 }],
    })

    const flushed = fs.journal.indexOf('datasync video.part.webm', before)
    const renamed = fs.journal.indexOf(`rename ${MANIFEST_TMP_FILE} ${MANIFEST_FILE}`, before)
    expect(flushed).toBeGreaterThan(before - 1)
    expect(renamed).toBeGreaterThan(flushed)
    expect(await manifestOnDisk()).toMatchObject({
      state: 'paused',
      bytes: 100,
      updatedAt: STARTED_AT + 5_000,
      pauses: [{ wallStart: STARTED_AT + 4_000, wallEnd: null, mediaOffset: 1_234 }],
    })
  })

  it('keeps nothing of the array that the caller passed', async () => {
    const writer = await open()
    const pauses = [{ wallStart: 1, wallEnd: 2, mediaOffset: 3 }]
    await writer.update({ pauses })
    pauses.push({ wallStart: 4, wallEnd: 5, mediaOffset: 6 })
    await writer.flush()
    expect(writer.snapshot().pauses).toHaveLength(1)
    expect((await manifestOnDisk()).pauses).toHaveLength(1)
  })

  it('rejects with an Error even when a patch throws something else', async () => {
    const writer = await open()
    const hostile = {
      get state(): never {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- the point of the test
        throw 'not an error'
      },
    }
    const rejection = await writer.update(hostile).catch((caught: unknown) => caught)
    expect(rejection).toBeInstanceOf(Error)
    expect(rejection).toHaveProperty('message', 'not an error')
    expect(writer.error).toBeUndefined()
  })

  it('rejects a patch that would make an invalid manifest, changes nothing and goes on', async () => {
    const writer = await open()
    await expect(
      writer.update({ pauses: [{ wallStart: -1, wallEnd: null, mediaOffset: 0 }] }),
    ).rejects.toThrow()
    expect(writer.snapshot().pauses).toEqual([])
    expect(writer.error).toBeUndefined()
    await writer.update({ state: 'paused' })
    expect((await manifestOnDisk()).state).toBe('paused')
  })

  it('flush() waits for every chunk queued before it', async () => {
    const writer = await open()
    const chunks = makeChunks('video', 20, (index) => payloadSize(5, 'video', index, 1, 900))
    chunks.forEach((chunk) => void writer.write('video', chunk))
    await writer.flush()
    expect(writer.stats()).toMatchObject({ queuedBytes: 0, durableBytes: sum(chunks) })
    expect(await manifestOnDisk()).toMatchObject({ bytes: sum(chunks) })
  })

  it('flush() with nothing new does not touch the disk', async () => {
    const fs = new FaultyFs()
    const writer = await open({ fs })
    const before = fs.journal.length
    await writer.flush()
    expect(fs.journal.length).toBe(before)
  })

  it('snapshot() is a copy', async () => {
    const writer = await open()
    const copy = writer.snapshot()
    copy.pauses.push({ wallStart: 1, wallEnd: 2, mediaOffset: 3 })
    copy.state = 'error'
    expect(writer.snapshot().pauses).toEqual([])
    expect(writer.snapshot().state).toBe('recording')
  })
})

describe('failures', () => {
  const FAIL_AT = 3

  /** Eight chunks of the video track, queued at once, the fourth of which hits a full disk. */
  async function failingRun(extra: Partial<ChunkWriterOptions> = {}): Promise<{
    writer: ChunkWriter
    fs: FaultyFs
    chunks: Uint8Array[]
    settled: PromiseSettledResult<void>[]
    errors: KeyrecError[]
    cause: Error
  }> {
    const fs = new FaultyFs()
    const cause = fsError('ENOSPC')
    fs.inject({ kind: 'write', file: 'video.part.webm', nth: FAIL_AT }, { error: cause })
    const writer = await open({ fs, ...extra })
    const errors: KeyrecError[] = []
    writer.onError((error) => errors.push(error))
    const chunks = makeChunks('video', 8, (index) => 40 + index)
    const settled = await Promise.allSettled(chunks.map((chunk) => writer.write('video', chunk)))
    return { writer, fs, chunks, settled, errors, cause }
  }

  it('ENOSPC at chunk N: the earlier chunks are in the file, whole and in order; N and all after it reject with CAP_E_DISK', async () => {
    const { writer, chunks, settled, errors, cause } = await failingRun()

    expect(settled.slice(0, FAIL_AT).every((result) => result.status === 'fulfilled')).toBe(true)
    expect(partBytes('video')).toEqual(concat(chunks.slice(0, FAIL_AT)))
    expect(parseChunks(partBytes('video'), 'video')).toMatchObject({
      complete: FAIL_AT,
      tailBytes: 0,
    })

    const [error] = errors
    expect(errors).toHaveLength(1)
    expect(error).toBeInstanceOf(KeyrecError)
    expect(error).toMatchObject({
      code: 'CAP_E_DISK',
      cause,
      details: { operation: 'write', track: 'video', chunk: FAIL_AT, errno: 'ENOSPC' },
    })
    expect(error?.message).toContain('ENOSPC')
    for (const result of settled.slice(FAIL_AT)) {
      expect(result.status).toBe('rejected')
      if (result.status === 'rejected') expect(result.reason).toBe(error)
    }
    expect(writer.error).toBe(error)
    expect(writer.stats().queuedBytes).toBe(0)
  })

  it('stops for good: the other track, flush(), update() and later chunks reject with the same error and the disk is left alone', async () => {
    const { writer, fs, errors } = await failingRun()
    const journal = fs.journal.length

    await expect(writer.write('audio', makeChunk('audio', 0, 10))).rejects.toBe(errors[0])
    await expect(writer.write('video', makeChunk('video', 9, 10))).rejects.toBe(errors[0])
    await expect(writer.flush()).rejects.toBe(errors[0])
    await expect(writer.update({ state: 'paused' })).rejects.toBe(errors[0])
    expect(fs.journal.length).toBe(journal)
    expect(errors).toHaveLength(1)
  })

  it('stays quiet about backpressure once it has failed', async () => {
    const events: BackpressureEvent[] = []
    const fs = new FaultyFs()
    fs.inject({ kind: 'write', file: 'video.part.webm', nth: 1 }, { error: fsError('ENOSPC') })
    const writer = await open({ fs, warnQueuedBytes: 100, criticalQueuedBytes: 100_000 })
    writer.onBackpressure((event) => events.push(event))
    const results = makeChunks('video', 6, () => 200).map((chunk) => writer.write('video', chunk))
    await Promise.allSettled(results)
    // `warn` came when the queue grew. The drain after the failure is not announced as `ok`.
    expect(events.map((event) => event.level)).toEqual(['warn'])
    expect(writer.stats().pressure).toBe('warn')
  })

  it('close() after the failure flushes what is on disk and records error_disk in the manifest', async () => {
    time = STARTED_AT + 9_000
    const { writer, fs, errors } = await failingRun()
    const summary = await writer.close()

    expect(summary.error).toBe(errors[0])
    expect(summary.manifestWritten).toBe(true)
    expect(summary.manifest).toMatchObject({
      state: 'error_disk',
      error: { code: 'CAP_E_DISK', at: STARTED_AT + 9_000 },
    })
    const onDisk = await manifestOnDisk()
    expect(onDisk).toEqual(summary.manifest)
    expect(onDisk.tracks.video?.bytes).toBe(statSync(partPath('video')).size)
    expect(fs.journal).toContain('close video.part.webm')
    expect(fs.journal).toContain('close audio.part.webm')
    expect(writer.close()).toBe(writer.close())
  })

  it('close() after the failure resolves even when the disk refuses the flush and the manifest', async () => {
    const { writer, fs } = await failingRun()
    fs.inject({ kind: 'datasync' }, { error: fsError('EIO', 'fsync') })
    fs.inject({ kind: 'rename' }, { error: fsError('EIO', 'rename') })
    const summary = await writer.close()

    expect(summary.manifestWritten).toBe(false)
    expect(summary.error?.code).toBe('CAP_E_DISK')
    // The manifest that is on disk is the one from before the failure, and still valid.
    expect(await manifestOnDisk()).toMatchObject({ state: 'recording', bytes: 0 })
    expect(memory.records.some(record('flushing after the failure did not work'))).toBe(true)
  })

  it('a checkpoint that was queued before the failure rejects with it instead of touching the disk', async () => {
    const fs = new FaultyFs()
    const writer = await open({ fs })
    await writer.write('video', makeChunk('video', 0, 30))
    fs.inject({ kind: 'datasync' }, { error: fsError('EIO', 'fsync') })

    const first = writer.flush()
    const second = writer.flush() // passed the check at the door: nothing had failed yet
    await expect(first).rejects.toMatchObject({ code: 'CAP_E_DISK' })
    await expect(second).rejects.toBe(writer.error)
    expect(fs.journal.filter((entry) => entry.startsWith('datasync'))).toHaveLength(0) // none succeeded
  })

  it('a flush that waits behind the chunk that fails rejects with that failure', async () => {
    const fs = new FaultyFs()
    fs.inject({ kind: 'write', file: 'video.part.webm', nth: 0 }, { error: fsError('ENOSPC') })
    const writer = await open({ fs })
    const written = writer.write('video', makeChunk('video', 0, 30))
    const flushed = writer.flush()
    await expect(written).rejects.toMatchObject({ code: 'CAP_E_DISK' })
    await expect(flushed).rejects.toBe(writer.error)
  })

  it('an error without a code is still a failure of the disk: [datasync, no errno]', async () => {
    const fs = new FaultyFs()
    const writer = await open({ fs })
    await writer.write('video', makeChunk('video', 0, 30))
    fs.inject({ kind: 'datasync' }, { error: new Error('something odd') })
    const error = await writer.flush().catch((caught: unknown) => caught)
    expect(error).toMatchObject({
      code: 'CAP_E_DISK',
      details: { operation: 'datasync', track: 'video' },
    })
    expect((error as Error).message).toContain('[datasync, no errno]')
  })

  it('a failed flush is a failure: CAP_E_DISK from the datasync, once', async () => {
    const fs = new FaultyFs()
    const writer = await open({ fs })
    const errors: KeyrecError[] = []
    writer.onError((error) => errors.push(error))
    await writer.write('video', makeChunk('video', 0, 30))
    fs.inject({ kind: 'datasync' }, { error: fsError('EIO', 'fsync') })

    await expect(writer.flush()).rejects.toMatchObject({
      code: 'CAP_E_DISK',
      details: { operation: 'datasync', track: 'video', errno: 'EIO' },
    })
    expect(errors).toHaveLength(1)
    await expect(writer.write('video', makeChunk('video', 1, 30))).rejects.toBe(errors[0])
  })

  it('goes on, once, without fdatasync on a file system that has none', async () => {
    const fs = new FaultyFs()
    let attempts = 0
    // Rules apply in the order they were added: count the call, then fail it.
    fs.inject({ kind: 'datasync' }, { run: () => void (attempts += 1) })
    fs.inject({ kind: 'datasync' }, { error: fsError('EINVAL', 'fdatasync') })
    const writer = await open({ fs })

    await writer.write('video', makeChunk('video', 0, 30))
    await writer.flush()
    await writer.write('video', makeChunk('video', 1, 30))
    await writer.flush()

    expect(attempts).toBe(1)
    expect(writer.error).toBeUndefined()
    expect(await manifestOnDisk()).toMatchObject({ bytes: 86 })
    expect(memory.records.filter(record('cannot flush files'))).toHaveLength(1)
  })

  describe('when only the manifest cannot be written', () => {
    it('keeps recording, reports it to whoever asked, and catches up at the next checkpoint', async () => {
      const fs = new FaultyFs()
      // The first rename is the first manifest, at open. 'linux': no retry of a rename.
      fs.inject({ kind: 'rename', nth: 1 }, { error: fsError('EPERM', 'rename') })
      const writer = await open({ fs, platform: 'linux' })
      await writer.write('video', makeChunk('video', 0, 30))

      await expect(writer.flush()).rejects.toMatchObject({
        code: 'CAP_E_DISK',
        details: { operation: 'manifest', errno: 'EPERM' },
      })
      expect(writer.error).toBeUndefined()
      expect(memory.records.filter(record('could not be written, trying again'))).toHaveLength(1)

      await writer.write('video', makeChunk('video', 1, 30))
      await writer.flush()
      expect(await manifestOnDisk()).toMatchObject({ bytes: 86 })
      expect(memory.records.some(record('is being written again'))).toBe(true)
    })

    it('an error without a code is not the disk: the recording goes on', async () => {
      const fs = new FaultyFs()
      const writer = await open({ fs, platform: 'linux' })
      await writer.write('video', makeChunk('video', 0, 30))
      fs.inject({ kind: 'rename' }, { error: new Error('something odd') }, { times: 1 })
      await expect(writer.flush()).rejects.toMatchObject({ code: 'CAP_E_DISK' })
      expect(writer.error).toBeUndefined()
      await writer.flush()
      expect(await manifestOnDisk()).toMatchObject({ bytes: 43 })
    })

    it('does not fill the log: the first failure and every twelfth are warnings, the rest are debug lines', async () => {
      const fs = new FaultyFs()
      const writer = await open({ fs, platform: 'linux' })
      await writer.write('video', makeChunk('video', 0, 30))
      fs.inject({ kind: 'rename' }, { error: fsError('EPERM', 'rename') })
      for (let attempt = 0; attempt < 13; attempt += 1) await writer.flush().catch(() => undefined)

      const failures = memory.records.filter(record('could not be written, trying again'))
      expect(failures).toHaveLength(13)
      expect(failures.filter((entry) => entry.level === 'warn')).toHaveLength(2)
      expect(failures.filter((entry) => entry.level === 'debug')).toHaveLength(11)
    })

    it('is the end of the recording when it is the disk that is full', async () => {
      const fs = new FaultyFs()
      const writer = await open({ fs, platform: 'linux' })
      const errors: KeyrecError[] = []
      writer.onError((error) => errors.push(error))
      await writer.write('video', makeChunk('video', 0, 30))
      fs.inject({ kind: 'write', file: MANIFEST_TMP_FILE }, { error: fsError('ENOSPC') })

      await expect(writer.flush()).rejects.toMatchObject({
        code: 'CAP_E_DISK',
        details: { operation: 'manifest', errno: 'ENOSPC' },
      })
      expect(errors).toHaveLength(1)
      expect(writer.error).toBe(errors[0])
    })
  })

  describe('on the interval', () => {
    it('a manifest that fails to write is tried again on the next interval, without a fuss', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      const fs = new FaultyFs()
      fs.inject({ kind: 'rename', nth: 1 }, { error: fsError('EPERM', 'rename') })
      const writer = await open({ fs, syncIntervalMs: 5_000, platform: 'linux' })
      await writer.write('video', makeChunk('video', 0, 30))

      await vi.advanceTimersByTimeAsync(5_000)
      await until(
        () => memory.records.some(record('a checkpoint did not complete')),
        'the first tick',
      )
      expect(writer.error).toBeUndefined()

      const written = opDone(fs, isManifestRename)
      await vi.advanceTimersByTimeAsync(5_000)
      await written
      expect(await manifestOnDisk()).toMatchObject({ bytes: 43 })
    })

    it('a failure of the files is reported once, by the event, and not as a failed checkpoint', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      const fs = new FaultyFs()
      fs.inject({ kind: 'datasync' }, { error: fsError('EIO', 'fsync') })
      const writer = await open({ fs, syncIntervalMs: 5_000 })
      const errors: KeyrecError[] = []
      writer.onError((error) => errors.push(error))
      await writer.write('video', makeChunk('video', 0, 30))

      await vi.advanceTimersByTimeAsync(5_000)
      await until(() => errors.length > 0, 'the error event')
      await vi.advanceTimersByTimeAsync(20_000) // a failed writer is left alone by the timer
      expect(errors).toHaveLength(1)
      expect(memory.records.some(record('a checkpoint did not complete'))).toBe(false)
    })
  })

  describe('listeners', () => {
    it('a listener that throws is logged and does not keep the others from hearing', async () => {
      const fs = new FaultyFs()
      fs.inject({ kind: 'write', file: 'video.part.webm' }, { error: fsError('ENOSPC') })
      const writer = await open({ fs })
      const heard: string[] = []
      writer.onError(() => {
        throw new Error('listener bug')
      })
      writer.onError((error) => heard.push(error.code))
      await writer.write('video', makeChunk('video', 0, 10)).catch(() => undefined)
      expect(heard).toEqual(['CAP_E_DISK'])
      expect(memory.records.some(record('an error listener threw'))).toBe(true)
    })

    it('an unsubscribed listener hears nothing', async () => {
      const fs = new FaultyFs()
      fs.inject({ kind: 'write', file: 'video.part.webm' }, { error: fsError('ENOSPC') })
      const writer = await open({ fs })
      const heard: string[] = []
      const unsubscribe = writer.onError((error) => heard.push(error.code))
      unsubscribe()
      await writer.write('video', makeChunk('video', 0, 10)).catch(() => undefined)
      expect(heard).toEqual([])
    })
  })
})

describe('backpressure', () => {
  /** Holds each video write until the test releases it by index, so that the queue can be stepped down. */
  function steppedDisk(): { fs: FaultyFs; release: (index: number) => Promise<void> } {
    const fs = new FaultyFs()
    const gates = new Map<number, () => void>()
    fs.before = (op) => {
      if (op.kind === 'write' && basename(op.path) === 'video.part.webm') {
        return new Promise<void>((resolve) => gates.set(op.call, resolve))
      }
      return undefined
    }
    const release = async (index: number): Promise<void> => {
      await until(() => gates.has(index), `write ${String(index)} to arrive`)
      gates.get(index)?.()
    }
    return { fs, release }
  }

  const MARKS = { warnQueuedBytes: 100, criticalQueuedBytes: 400 }
  const chunk60 = (index: number): Uint8Array => makeChunk('video', index, 47) // 60 bytes

  it('says warn, then critical (CAP_E_DISK_SLOW), and steps back down with slack: critical, warn, ok', async () => {
    const { fs, release } = steppedDisk()
    const writer = await open({ fs, ...MARKS })
    const events: BackpressureEvent[] = []
    writer.onBackpressure((event) => events.push(event))

    const results = Array.from({ length: 8 }, (_, index) => writer.write('video', chunk60(index)))
    expect(events).toEqual([
      { level: 'warn', queuedBytes: 120 },
      { level: 'critical', queuedBytes: 420, code: 'CAP_E_DISK_SLOW' },
    ])

    for (const [index, result] of results.entries()) {
      await release(index)
      await result
    }
    expect(events).toEqual([
      { level: 'warn', queuedBytes: 120 },
      { level: 'critical', queuedBytes: 420, code: 'CAP_E_DISK_SLOW' },
      { level: 'warn', queuedBytes: 180 },
      { level: 'ok', queuedBytes: 0 },
    ])
    expect(writer.stats().pressure).toBe('ok')
    expect(parseChunks(partBytes('video'), 'video').complete).toBe(8)
  })

  it('goes straight to critical when one chunk is enough', async () => {
    const { fs, release } = steppedDisk()
    const writer = await open({ fs, ...MARKS })
    const events: BackpressureEvent[] = []
    writer.onBackpressure((event) => events.push(event))
    const result = writer.write('video', makeChunk('video', 0, 487)) // 500 bytes
    expect(events).toEqual([{ level: 'critical', queuedBytes: 500, code: 'CAP_E_DISK_SLOW' }])
    await release(0)
    await result
    expect(events.at(-1)).toEqual({ level: 'ok', queuedBytes: 0 })
  })

  it('does not flip back at the mark it crossed, so a queue that hovers does not flap', async () => {
    const { fs, release } = steppedDisk()
    const writer = await open({ fs, ...MARKS })
    const events: BackpressureEvent[] = []
    writer.onBackpressure((event) => events.push(event))

    const first = writer.write('video', chunk60(0))
    const second = writer.write('video', chunk60(1)) // 120: warn
    await release(0)
    await first // 60: below the mark, but not below half of it
    const third = writer.write('video', chunk60(2)) // 120 again
    expect(events.map((event) => event.level)).toEqual(['warn'])

    await release(1)
    await second
    await release(2)
    await third // 0
    expect(events.map((event) => event.level)).toEqual(['warn', 'ok'])
  })

  it('logs each change of level', async () => {
    const { fs, release } = steppedDisk()
    const writer = await open({ fs, ...MARKS })
    const results = Array.from({ length: 8 }, (_, index) => writer.write('video', chunk60(index)))
    for (const [index, result] of results.entries()) {
      await release(index)
      await result
    }
    const levels = memory.records
      .filter((entry) => entry.scope === 'test' && /queuing|keep up|drained/.test(entry.msg))
      .map((entry) => [entry.level, entry.msg, entry.code])
    expect(levels).toEqual([
      ['warn', 'chunks are queuing up for the disk', undefined],
      ['warn', 'the disk cannot keep up', 'CAP_E_DISK_SLOW'],
      ['warn', 'chunks are queuing up for the disk', undefined],
      ['info', 'the write queue has drained', undefined],
    ])
  })

  it('logs a listener that throws and lets the others hear; an unsubscribed one hears nothing', async () => {
    const { fs, release } = steppedDisk()
    const writer = await open({ fs, ...MARKS })
    const heard: string[] = []
    writer.onBackpressure(() => {
      throw new Error('listener bug')
    })
    writer.onBackpressure((event) => heard.push(event.level))
    const unsubscribe = writer.onBackpressure(() => heard.push('unsubscribed'))
    unsubscribe()

    const results = [writer.write('video', chunk60(0)), writer.write('video', chunk60(1))]
    expect(heard).toEqual(['warn'])
    expect(memory.records.some(record('a backpressure listener threw'))).toBe(true)
    for (const [index, result] of results.entries()) {
      await release(index)
      await result
    }
  })
})

describe('close', () => {
  it('writes what is queued, flushes it, records the final state, then closes the files', async () => {
    const fs = new FaultyFs()
    const writer = await open({ fs, platform: 'win32' })
    const chunks = makeChunks('video', 50, (index) => payloadSize(3, 'video', index, 1, 2_000))
    const pending = chunks.map((chunk) => writer.write('video', chunk)) // not awaited
    const opened = fs.journal.length

    time = STARTED_AT + 8_000
    const summary = await writer.close({ state: 'finalizing' })
    await Promise.all(pending)

    expect(summary).toMatchObject({ error: undefined, manifestWritten: true })
    expect(summary.manifest).toMatchObject({
      state: 'finalizing',
      bytes: sum(chunks),
      updatedAt: STARTED_AT + 8_000,
    })
    expect(Buffer.compare(partBytes('video'), concat(chunks))).toBe(0)
    expect(await manifestOnDisk()).toEqual(summary.manifest)

    const after = steps(fs, opened)
    const lastWrite = after.lastIndexOf('write video.part.webm')
    const flush = after.indexOf('datasync video.part.webm')
    const rename = after.indexOf(`rename ${MANIFEST_TMP_FILE} ${MANIFEST_FILE}`)
    const closes = [after.indexOf('close video.part.webm'), after.indexOf('close audio.part.webm')]
    expect(lastWrite).toBeLessThan(flush)
    expect(flush).toBeLessThan(rename)
    expect(Math.min(...closes)).toBeGreaterThan(rename)
  })

  it('stops the timer', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const writer = await open({ syncIntervalMs: 5_000 })
    expect(vi.getTimerCount()).toBe(1)
    await writer.close()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('leaves the state alone unless it is told one, and does not rewrite a manifest that is current', async () => {
    const fs = new FaultyFs()
    const writer = await open({ fs })
    const opened = fs.journal.length
    const summary = await writer.close()
    expect(summary.manifest.state).toBe('recording')
    expect(steps(fs, opened)).toEqual(['close video.part.webm', 'close audio.part.webm'])

    const other = await open({ dir: join(root, 'paused') })
    await other.update({ state: 'paused' })
    expect((await other.close()).manifest.state).toBe('paused')
  })

  it('rejects a chunk, flush() and update() that come after it', async () => {
    const writer = await open()
    await writer.close()
    await expect(writer.write('video', makeChunk('video', 0, 5))).rejects.toThrow(/closed/)
    await expect(writer.flush()).rejects.toThrow(/closed/)
    await expect(writer.update({ state: 'paused' })).rejects.toThrow(/closed/)
  })

  it('rejects a chunk that comes while it is closing', async () => {
    const fs = new FaultyFs()
    const writer = await open({ fs })
    const gate = fs.block({ kind: 'write', file: 'video.part.webm' })
    const first = writer.write('video', makeChunk('video', 0, 20))
    await gate.reached
    const closing = writer.close()
    await expect(writer.write('video', makeChunk('video', 1, 20))).rejects.toThrow(/closed/)
    gate.release()
    await first
    await closing
    expect(parseChunks(partBytes('video'), 'video').complete).toBe(1)
  })

  it('is the same call when made twice: the files are closed once', async () => {
    const fs = new FaultyFs()
    const writer = await open({ fs })
    const first = writer.close({ state: 'finalizing' })
    const second = writer.close({ state: 'error' })
    expect(second).toBe(first)
    expect((await second).manifest.state).toBe('finalizing')
    expect(fs.journal.filter((entry) => entry.startsWith('close video'))).toHaveLength(1)
  })

  it('waits for a write that is still under way', async () => {
    const fs = new FaultyFs()
    const writer = await open({ fs })
    const gate = fs.block({ kind: 'write', file: 'video.part.webm' })
    const pending = writer.write('video', makeChunk('video', 0, 40))
    await gate.reached

    let finished = false
    const closing = writer.close().then((summary) => {
      finished = true
      return summary
    })
    await new Promise<void>((resolve) => setTimeout(resolve, 30))
    expect(finished).toBe(false)

    gate.release()
    await pending
    expect((await closing).manifest.bytes).toBe(53)
    expect(partBytes('video')).toEqual(makeChunk('video', 0, 40))
  })

  it('logs a file that will not close and goes on to close the other', async () => {
    const fs = new FaultyFs()
    fs.inject({ kind: 'close', file: 'video.part.webm' }, { error: fsError('EIO', 'close') })
    const writer = await open({ fs })
    await expect(writer.close()).resolves.toMatchObject({ manifestWritten: true })
    expect(fs.journal).toContain('close audio.part.webm')
    const logged = memory.records.find(record('closing a recording file failed'))
    expect(logged).toMatchObject({ level: 'warn', data: { track: 'video' } })
  })

  it('logs a final state that is not one and keeps the old one', async () => {
    const writer = await open()
    const summary = await writer.close({ state: 'nonsense' as never })
    expect(summary.manifest.state).toBe('recording')
    expect(memory.records.some(record('the final state was not applied'))).toBe(true)
  })
})

describe('logging', () => {
  it('names the session, never its path, even when nothing redacts the log', async () => {
    const bare = createMemoryLogger('test', {
      redactor: { string: (text) => text, value: (value) => value, addRoot: () => undefined },
    })
    memory = bare
    const fs = new FaultyFs()
    fs.inject({ kind: 'write', file: 'video.part.webm', nth: 1 }, { error: fsError('ENOSPC') })
    const writer = await open({ fs })
    await Promise.allSettled([
      writer.write('video', makeChunk('video', 0, 10)),
      writer.write('video', makeChunk('video', 1, 10)),
    ])
    await writer.close()

    expect(bare.records.length).toBeGreaterThan(2)
    const text = JSON.stringify(bare.records)
    expect(text).not.toContain(dir)
    expect(text).not.toContain(root)
    for (const entry of bare.records) {
      if (entry.data?.session !== undefined) expect(entry.data.session).toBe(basename(dir))
    }
    const failure = bare.records.find(record('writing the recording failed'))
    expect(failure).toMatchObject({
      level: 'error',
      code: 'CAP_E_DISK',
      data: { operation: 'write', track: 'video', chunk: 1, errno: 'ENOSPC' },
    })
  })

  it('logs the opening and the closing, and nothing per chunk or per checkpoint at info', async () => {
    const writer = await open()
    for (let index = 0; index < 10; index += 1) {
      await writer.write('video', makeChunk('video', index, 20))
      await writer.flush()
    }
    await writer.close({ state: 'finalizing' })
    expect(
      memory.records.filter((entry) => entry.level !== 'debug').map((entry) => entry.msg),
    ).toEqual(['recording session opened', 'recording session closed'])
  })
})
