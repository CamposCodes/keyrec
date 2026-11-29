import * as nodeFs from 'node:fs/promises'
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
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FaultyFs, fsError } from './faulty-fs.testkit'
import {
  createManifest,
  errnoOf,
  isTrackId,
  isUnfinishedState,
  MANIFEST_FILE,
  MANIFEST_MAX_BYTES,
  MANIFEST_TMP_FILE,
  manifestSchema,
  patchManifest,
  readManifest,
  SESSION_STATES,
  syncDirectory,
  TRACK_FILES,
  UNFINISHED_STATES,
  writeFully,
  writeManifest,
  type Manifest,
  type ManifestFs,
  type ManifestReadResult,
  type Sources,
  type WritableFile,
} from './manifest'

// These tests do real file I/O, and CI runners are busy.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'keyrec-manifest-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const SOURCES: Sources = {
  video: { kind: 'screen', label: 'Built-in display', width: 1920, height: 1080, frameRate: 30 },
  mic: true,
  systemAudio: false,
}

const STARTED_AT = 1_764_327_600_000

function fresh(): Manifest {
  return createManifest({
    sessionId: '2026-11-28T10-00-00Z-ab12cd',
    startedAt: STARTED_AT,
    sources: SOURCES,
    tracks: {
      video: { mimeType: 'video/webm;codecs=vp9,opus' },
      audio: { mimeType: 'audio/webm;codecs=opus' },
    },
  })
}

const manifestPath = (): string => join(dir, MANIFEST_FILE)
const tempPath = (): string => join(dir, MANIFEST_TMP_FILE)
const onDisk = (): unknown => JSON.parse(readFileSync(manifestPath(), 'utf8'))

/** The part of a failed read that a test looks at. */
function problemOf(result: ManifestReadResult): Extract<ManifestReadResult, { ok: false }> {
  if (result.ok) throw new Error('expected the manifest to have a problem')
  return result
}

describe('manifestSchema', () => {
  it('accepts a new manifest, also after a trip through JSON', () => {
    const manifest = fresh()
    expect(manifestSchema.parse(JSON.parse(JSON.stringify(manifest)))).toEqual(manifest)
  })

  it('accepts an audio-only session, an open pause and a recorded error', () => {
    const manifest = {
      ...fresh(),
      state: 'error_disk',
      lastChunkAt: STARTED_AT + 5_000,
      sources: { video: null, mic: true, systemAudio: true },
      tracks: { audio: { file: 'audio.part.webm', mimeType: 'audio/webm', bytes: 10, chunks: 2 } },
      pauses: [{ wallStart: STARTED_AT + 1, wallEnd: null, mediaOffset: 1_000 }],
      error: { code: 'CAP_E_DISK', at: STARTED_AT + 6_000 },
    }
    expect(manifestSchema.safeParse(manifest).success).toBe(true)
  })

  /** The video entry of the fixture, so that a case can change one field of it and nothing else. */
  const videoOf = (m: Manifest): NonNullable<Manifest['tracks']['video']> => {
    if (m.tracks.video === undefined) throw new Error('the fixture has a video track')
    return m.tracks.video
  }
  const withVideo = (m: Manifest, change: Record<string, unknown>): unknown => ({
    ...m,
    tracks: { ...m.tracks, video: { ...videoOf(m), ...change } },
  })
  const withPause = (m: Manifest, pause: Record<string, unknown>): unknown => ({
    ...m,
    pauses: [pause],
  })
  const withVideoSource = (m: Manifest, video: Record<string, unknown>): unknown => ({
    ...m,
    sources: { ...m.sources, video },
  })

  // Each case changes one thing and names the field that the schema must complain about ('' is the
  // manifest itself), so that a case cannot pass for another reason than its own.
  const mutations: [string, (manifest: Manifest) => unknown, string][] = [
    ['an unknown key', (m) => ({ ...m, extra: 1 }), ''],
    ['another schema version', (m) => ({ ...m, schemaVersion: 2 }), 'schemaVersion'],
    ['an unknown state', (m) => ({ ...m, state: 'done' }), 'state'],
    ['an empty session id', (m) => ({ ...m, sessionId: '' }), 'sessionId'],
    ['negative bytes', (m) => ({ ...m, bytes: -1 }), 'bytes'],
    ['a fractional chunk count', (m) => withVideo(m, { chunks: 1.5 }), 'tracks.video.chunks'],
    [
      'a time that is not a number',
      (m) => ({ ...m, startedAt: '2026-11-28T10:00:00Z' }),
      'startedAt',
    ],
    [
      'a time past the range of a Date',
      (m) => ({ ...m, startedAt: 8_640_000_000_000_001 }),
      'startedAt',
    ],
    ['no track', (m) => ({ ...m, tracks: {} }), 'tracks'],
    ['an unknown track', (m) => ({ ...m, tracks: { ...m.tracks, screen: videoOf(m) } }), 'tracks'],
    [
      'a track file inside a folder',
      (m) => withVideo(m, { file: 'a/b.webm' }),
      'tracks.video.file',
    ],
    [
      'a track file that goes up a folder',
      (m) => withVideo(m, { file: '..' }),
      'tracks.video.file',
    ],
    [
      'a Windows path as a track file',
      (m) => withVideo(m, { file: 'a\b.webm' }),
      'tracks.video.file',
    ],
    ['an empty track file', (m) => withVideo(m, { file: '' }), 'tracks.video.file'],
    ['a track without a mime type', (m) => withVideo(m, { mimeType: '' }), 'tracks.video.mimeType'],
    [
      'a pause without an offset',
      (m) => withPause(m, { wallStart: 1, wallEnd: 2 }),
      'pauses.0.mediaOffset',
    ],
    [
      'a pause end that is missing instead of null',
      (m) => withPause(m, { wallStart: 1, mediaOffset: 0 }),
      'pauses.0.wallEnd',
    ],
    [
      'more than 20,000 pauses',
      (m) => ({
        ...m,
        pauses: Array.from({ length: 20_001 }, () => ({
          wallStart: 1,
          wallEnd: 2,
          mediaOffset: 0,
        })),
      }),
      'pauses',
    ],
    [
      'an error with an unregistered code',
      (m) => ({ ...m, error: { code: 'CAP_E_NOPE', at: 1 } }),
      'error.code',
    ],
    ['an error without a time', (m) => ({ ...m, error: { code: 'CAP_E_DISK' } }), 'error.at'],
    [
      'a video source of an unknown kind',
      (m) => withVideoSource(m, { kind: 'tab' }),
      'sources.video.kind',
    ],
    [
      'a video source with a zero width',
      (m) => withVideoSource(m, { kind: 'screen', width: 0 }),
      'sources.video.width',
    ],
    [
      'a mic flag that is not a boolean',
      (m) => ({ ...m, sources: { ...m.sources, mic: 'yes' } }),
      'sources.mic',
    ],
  ]
  it.each(mutations)('rejects %s', (_name, mutate, field) => {
    const result = manifestSchema.safeParse(mutate(fresh()))
    if (result.success) throw new Error('the manifest was accepted')
    expect(result.error.issues.map((issue) => issue.path.join('.'))).toContain(field)
  })
})

describe('createManifest', () => {
  it('starts a session: recording, nothing written, no pauses, no error', () => {
    expect(fresh()).toEqual({
      schemaVersion: 1,
      sessionId: '2026-11-28T10-00-00Z-ab12cd',
      state: 'recording',
      startedAt: STARTED_AT,
      updatedAt: STARTED_AT,
      lastChunkAt: null,
      bytes: 0,
      sources: SOURCES,
      tracks: {
        video: {
          file: 'video.part.webm',
          mimeType: 'video/webm;codecs=vp9,opus',
          bytes: 0,
          chunks: 0,
        },
        audio: { file: 'audio.part.webm', mimeType: 'audio/webm;codecs=opus', bytes: 0, chunks: 0 },
      },
      pauses: [],
      error: null,
    })
  })

  it('holds only the tracks it is given', () => {
    const manifest = createManifest({
      sessionId: 's',
      startedAt: 1,
      sources: { video: null, mic: true, systemAudio: false },
      tracks: { audio: { mimeType: 'audio/webm' } },
    })
    expect(Object.keys(manifest.tracks)).toEqual(['audio'])
  })

  it('refuses input that does not make a manifest', () => {
    expect(() =>
      createManifest({ sessionId: 's', startedAt: 1, sources: SOURCES, tracks: {} }),
    ).toThrow()
  })
})

describe('patchManifest', () => {
  it('applies the state, sources, pauses and error, and stamps updatedAt', () => {
    const pauses = [{ wallStart: STARTED_AT + 10, wallEnd: null, mediaOffset: 4_000 }]
    const patched = patchManifest(
      fresh(),
      {
        state: 'paused',
        sources: { video: null, mic: false, systemAudio: true },
        pauses,
        error: { code: 'CAP_E_DISK_SLOW', at: STARTED_AT + 20 },
      },
      STARTED_AT + 30,
    )
    expect(patched).toMatchObject({
      state: 'paused',
      sources: { video: null, mic: false, systemAudio: true },
      pauses,
      error: { code: 'CAP_E_DISK_SLOW', at: STARTED_AT + 20 },
      updatedAt: STARTED_AT + 30,
    })
  })

  it('leaves alone what the patch does not name or leaves undefined', () => {
    const before = fresh()
    const patched = patchManifest(before, { state: undefined, pauses: undefined }, STARTED_AT + 1)
    expect(patched).toEqual({ ...before, updatedAt: STARTED_AT + 1 })
  })

  it('clears an error with null', () => {
    const failed = patchManifest(fresh(), { state: 'error', error: { code: 'CAP_E_DISK', at: 1 } })
    expect(patchManifest(failed, { error: null }).error).toBeNull()
  })

  it('shares nothing with its arguments', () => {
    const before = fresh()
    const pauses = [{ wallStart: 1, wallEnd: 2, mediaOffset: 3 }]
    const patched = patchManifest(before, { pauses })
    pauses.push({ wallStart: 4, wallEnd: 5, mediaOffset: 6 })
    expect(patched.pauses).toHaveLength(1)
    expect(patched).not.toBe(before)
    expect(patched.tracks).not.toBe(before.tracks)
    expect(before.pauses).toEqual([])
  })

  it('throws, and changes nothing, for a patch that does not make a valid manifest', () => {
    const before = fresh()
    const snapshot = structuredClone(before)
    expect(() =>
      patchManifest(before, { pauses: [{ wallStart: -1, wallEnd: null, mediaOffset: 0 }] }),
    ).toThrow()
    expect(before).toEqual(snapshot)
  })

  it('uses the clock when no time is given', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(STARTED_AT + 7))
      expect(patchManifest(fresh(), { state: 'stopping' }).updatedAt).toBe(STARTED_AT + 7)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('states and tracks', () => {
  it('lists the states in which only the .part files hold the recording', () => {
    expect(UNFINISHED_STATES).toEqual([
      'recording',
      'paused',
      'stopping',
      'finalizing',
      'error_disk',
      'error',
    ])
    for (const state of SESSION_STATES) {
      expect(isUnfinishedState(state)).toBe(!['finalized', 'recovered'].includes(state))
    }
  })

  it('knows the track ids and their files', () => {
    expect(isTrackId('video')).toBe(true)
    expect(isTrackId('audio')).toBe(true)
    expect(isTrackId('screen')).toBe(false)
    expect(isTrackId(undefined)).toBe(false)
    expect(TRACK_FILES).toEqual({ video: 'video.part.webm', audio: 'audio.part.webm' })
  })
})

describe('errnoOf', () => {
  it('reads the code of a system error', () => {
    expect(errnoOf(fsError('ENOSPC'))).toBe('ENOSPC')
    expect(errnoOf({ code: 'EIO' })).toBe('EIO')
  })

  it('is undefined for anything else', () => {
    for (const value of [
      undefined,
      null,
      'ENOSPC',
      42,
      new Error('x'),
      { code: 28 },
      { code: undefined },
    ]) {
      expect(errnoOf(value)).toBeUndefined()
    }
  })
})

describe('writeFully', () => {
  function sink(limit: number | ((call: number) => number)): {
    file: WritableFile
    calls: number[][]
  } {
    const calls: number[][] = []
    const file: WritableFile = {
      write: (_buffer, offset, length) => {
        const take =
          typeof limit === 'number'
            ? Math.min(limit, length)
            : Math.min(limit(calls.length), length)
        calls.push([offset, length, take])
        return Promise.resolve({ bytesWritten: take })
      },
      datasync: () => Promise.resolve(),
      sync: () => Promise.resolve(),
      close: () => Promise.resolve(),
    }
    return { file, calls }
  }

  it('writes in one call when the file takes everything', async () => {
    const { file, calls } = sink(Number.POSITIVE_INFINITY)
    await writeFully(file, new Uint8Array(10))
    expect(calls).toEqual([[0, 10, 10]])
  })

  it('goes on from where a short write stopped', async () => {
    const { file, calls } = sink(4)
    await writeFully(file, new Uint8Array(10))
    expect(calls).toEqual([
      [0, 10, 4],
      [4, 6, 4],
      [8, 2, 2],
    ])
  })

  it('does nothing for an empty buffer', async () => {
    const { file, calls } = sink(4)
    await writeFully(file, new Uint8Array(0))
    expect(calls).toEqual([])
  })

  it('reports a write that takes no bytes as a full disk instead of looping', async () => {
    const { file } = sink((call) => (call === 0 ? 3 : 0))
    await expect(writeFully(file, new Uint8Array(10))).rejects.toMatchObject({ code: 'ENOSPC' })
  })
})

describe('readManifest', () => {
  it('reads what writeManifest wrote', async () => {
    const manifest = fresh()
    await writeManifest(dir, manifest)
    expect(await readManifest(dir)).toEqual({ ok: true, manifest })
  })

  it('says `missing` for a folder without a manifest, without a folder, or that is a file', async () => {
    expect(problemOf(await readManifest(dir))).toMatchObject({ problem: 'missing' })
    expect(problemOf(await readManifest(join(dir, 'nowhere')))).toMatchObject({
      problem: 'missing',
    })
    writeFileSync(join(dir, 'a-file'), 'x')
    expect(problemOf(await readManifest(join(dir, 'a-file')))).toMatchObject({ problem: 'missing' })
  })

  it('says `unreadable` when the file cannot be read, and keeps the cause', async () => {
    writeFileSync(manifestPath(), '{}')
    const fs = new FaultyFs()
    const cause = fsError('EACCES', 'open')
    fs.inject({ kind: 'readFile' }, { error: cause })
    const problem = problemOf(await readManifest(dir, { fs }))
    expect(problem).toMatchObject({ problem: 'unreadable', cause })
  })

  it('refuses a file that is too large, without reading it', async () => {
    writeFileSync(manifestPath(), '{}')
    const huge: ManifestFs = {
      ...nodeFs,
      stat: () => Promise.resolve({ size: MANIFEST_MAX_BYTES + 1 }),
      readFile: () => Promise.reject(new Error('must not be read')),
    }
    expect(problemOf(await readManifest(dir, { fs: huge }))).toMatchObject({ problem: 'too-large' })
  })

  it('refuses a file that grew past the limit after it was measured', async () => {
    writeFileSync(manifestPath(), '{}')
    const grown: ManifestFs = {
      ...nodeFs,
      readFile: () => Promise.resolve('x'.repeat(MANIFEST_MAX_BYTES + 1)),
    }
    expect(problemOf(await readManifest(dir, { fs: grown }))).toMatchObject({
      problem: 'too-large',
    })
  })

  it('says `invalid-json` for text that is not JSON, such as a torn file', async () => {
    const text = JSON.stringify(fresh(), null, 2)
    writeFileSync(manifestPath(), text.slice(0, text.length / 2))
    expect(problemOf(await readManifest(dir))).toMatchObject({ problem: 'invalid-json' })
    writeFileSync(manifestPath(), '')
    expect(problemOf(await readManifest(dir))).toMatchObject({ problem: 'invalid-json' })
  })

  it('reads a file that starts with a byte order mark', async () => {
    writeFileSync(manifestPath(), String.fromCharCode(0xfeff) + JSON.stringify(fresh()))
    expect(await readManifest(dir)).toMatchObject({ ok: true })
  })

  it('says `unsupported-version` for another schema version, and names it', async () => {
    writeFileSync(manifestPath(), JSON.stringify({ ...fresh(), schemaVersion: 2 }))
    const problem = problemOf(await readManifest(dir))
    expect(problem.problem).toBe('unsupported-version')
    expect(problem.message).toContain('2')
  })

  it('says `invalid` for JSON that is not a manifest, and names the first fields at fault', async () => {
    writeFileSync(manifestPath(), JSON.stringify({ ...fresh(), bytes: -1, state: 'nope' }))
    const problem = problemOf(await readManifest(dir))
    expect(problem.problem).toBe('invalid')
    expect(problem.message).toContain('bytes')
    expect(problem.message).toContain('state')
    expect(problem.cause).toBeDefined()
  })

  it('counts the findings it does not list', async () => {
    writeFileSync(manifestPath(), JSON.stringify({ a: 1, b: 2, c: 3, d: 4, e: 5 }))
    expect(problemOf(await readManifest(dir)).message).toMatch(/\(and \d+ more\)/)
  })

  it.each([['null'], ['[]'], ['42'], ['"text"'], ['{"schemaVersion":"1"}']])(
    'says `invalid` for the JSON value %s',
    async (text) => {
      writeFileSync(manifestPath(), text)
      expect(problemOf(await readManifest(dir)).problem).toBe('invalid')
    },
  )

  it('ignores a temp file that a crash left behind', async () => {
    const manifest = fresh()
    await writeManifest(dir, manifest)
    writeFileSync(tempPath(), '{"half": ')
    expect(await readManifest(dir)).toEqual({ ok: true, manifest })
  })
})

describe('writeManifest', () => {
  /** What a successful write does to a folder, on a platform that does not flush folders. */
  const WRITE_STEPS = [
    `open ${MANIFEST_TMP_FILE} w`,
    (entry: string) => entry.startsWith(`write ${MANIFEST_TMP_FILE} `),
    `sync ${MANIFEST_TMP_FILE}`,
    `close ${MANIFEST_TMP_FILE}`,
    `rename ${MANIFEST_TMP_FILE} ${MANIFEST_FILE}`,
  ]

  function expectSteps(
    journal: readonly string[],
    steps: readonly (string | ((entry: string) => boolean))[],
  ): void {
    expect(journal).toHaveLength(steps.length)
    steps.forEach((step, index) => {
      const entry = journal[index] ?? ''
      if (typeof step === 'string') expect(entry).toBe(step)
      else expect(step(entry), entry).toBe(true)
    })
  }

  it('writes the whole text, flushes it, then renames it into place', async () => {
    const fs = new FaultyFs()
    await writeManifest(dir, fresh(), { fs, platform: 'win32' })
    expectSteps(fs.journal, WRITE_STEPS)
    expect(readdirSync(dir)).toEqual([MANIFEST_FILE])
    const text = readFileSync(manifestPath(), 'utf8')
    expect(text.endsWith('\n')).toBe(true)
    expect(JSON.parse(text)).toEqual(fresh())
  })

  it('replaces the previous manifest', async () => {
    await writeManifest(dir, fresh())
    const next = patchManifest(fresh(), { state: 'paused' }, STARTED_AT + 1)
    await writeManifest(dir, next)
    expect(onDisk()).toEqual(next)
    expect(readdirSync(dir)).toEqual([MANIFEST_FILE])
  })

  it.skipIf(process.platform === 'win32')('keeps the file to its owner', async () => {
    await writeManifest(dir, fresh())
    expect(statSync(manifestPath()).mode & 0o777).toBe(0o600)
  })

  it('leaves the old manifest in place, whole, until the rename; the new text is complete beforehand', async () => {
    const first = fresh()
    const second = patchManifest(first, { state: 'stopping' }, STARTED_AT + 1)
    await writeManifest(dir, first)

    const fs = new FaultyFs()
    const gate = fs.block({ kind: 'rename' })
    const writing = writeManifest(dir, second, { fs, platform: 'win32' })
    await gate.reached

    // Right before the rename: readers still get the old manifest, and the new one is ready.
    expect(await readManifest(dir)).toEqual({ ok: true, manifest: first })
    expect(JSON.parse(readFileSync(tempPath(), 'utf8'))).toEqual(second)
    expect(fs.synced.get(MANIFEST_TMP_FILE)).toBe(fs.written.get(MANIFEST_TMP_FILE))

    gate.release()
    await writing
    expect(await readManifest(dir)).toEqual({ ok: true, manifest: second })
  })

  it('completes a write that the file system cuts short', async () => {
    const fs = new FaultyFs()
    fs.inject({ kind: 'write' }, { short: 10 }, { times: 3 })
    await writeManifest(dir, fresh(), { fs, platform: 'win32' })
    expect(fs.journal.filter((entry) => entry.startsWith('write')).length).toBeGreaterThan(3)
    expect(onDisk()).toEqual(fresh())
  })

  it('rejects, before it touches the disk, a manifest that is not valid', async () => {
    const fs = new FaultyFs()
    await expect(
      writeManifest(dir, { ...fresh(), bytes: -5 }, { fs, platform: 'win32' }),
    ).rejects.toThrow()
    expect(fs.journal).toEqual([])
    expect(readdirSync(dir)).toEqual([])
  })

  describe('when a step fails', () => {
    const steps: [string, Parameters<FaultyFs['inject']>[0], string][] = [
      ['opening the temp file', { kind: 'open' }, 'EACCES'],
      ['writing it', { kind: 'write' }, 'ENOSPC'],
      ['flushing it', { kind: 'sync' }, 'EIO'],
      ['closing it', { kind: 'close' }, 'EIO'],
      ['renaming it', { kind: 'rename' }, 'EPERM'],
    ]

    it.each(steps)(
      '%s: the previous manifest stays, whole, and no temp file is left',
      async (_name, match, code) => {
        const before = fresh()
        await writeManifest(dir, before)
        const fs = new FaultyFs()
        const error = fsError(code)
        fs.inject(match, { error })

        const next = patchManifest(before, { state: 'finalizing' }, STARTED_AT + 1)
        // 'linux': no retry of a rename, whatever the platform of the machine running the test.
        await expect(writeManifest(dir, next, { fs, platform: 'linux' })).rejects.toBe(error)

        expect(await readManifest(dir)).toEqual({ ok: true, manifest: before })
        expect(existsSync(tempPath())).toBe(false)
      },
    )

    it('with no manifest yet, leaves none rather than a torn one', async () => {
      const fs = new FaultyFs()
      fs.inject({ kind: 'sync' }, { error: fsError('EIO', 'fsync') })
      await expect(writeManifest(dir, fresh(), { fs, platform: 'linux' })).rejects.toMatchObject({
        code: 'EIO',
      })
      expect(readdirSync(dir)).toEqual([])
    })

    it('reports the failure of the write, not that of the clean-up after it', async () => {
      const fs = new FaultyFs()
      const writeError = fsError('ENOSPC')
      fs.inject({ kind: 'write' }, { error: writeError })
      fs.inject({ kind: 'close' }, { error: fsError('EIO', 'close') })
      fs.inject({ kind: 'rm' }, { error: fsError('EPERM', 'unlink') })
      await expect(writeManifest(dir, fresh(), { fs, platform: 'linux' })).rejects.toBe(writeError)
    })

    it('treats a write that takes no bytes as a full disk', async () => {
      const fs = new FaultyFs()
      fs.inject({ kind: 'write' }, { short: 0 })
      await expect(writeManifest(dir, fresh(), { fs, platform: 'linux' })).rejects.toMatchObject({
        code: 'ENOSPC',
      })
      expect(existsSync(tempPath())).toBe(false)
    })
  })

  describe('on Windows, where a scanner or an indexer can hold a file for a moment', () => {
    const sleep = vi.fn<(ms: number) => Promise<void>>(() => Promise.resolve())

    beforeEach(() => {
      sleep.mockClear()
    })

    it.each([['EPERM'], ['EACCES'], ['EBUSY']])(
      'retries a rename that fails with %s, with growing pauses',
      async (code) => {
        const fs = new FaultyFs()
        fs.inject({ kind: 'rename' }, { error: fsError(code, 'rename') }, { times: 3 })
        await writeManifest(dir, fresh(), { fs, platform: 'win32', sleep })
        expect(onDisk()).toEqual(fresh())
        expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([10, 20, 40])
        expect(fs.journal.filter((entry) => entry.startsWith('rename'))).toHaveLength(1)
      },
    )

    it('retries opening the temp file, too', async () => {
      const fs = new FaultyFs()
      fs.inject({ kind: 'open' }, { error: fsError('EBUSY', 'open') }, { times: 1 })
      await writeManifest(dir, fresh(), { fs, platform: 'win32', sleep })
      expect(onDisk()).toEqual(fresh())
      expect(sleep).toHaveBeenCalledTimes(1)
    })

    it('gives up after about a second and reports the last error', async () => {
      const before = fresh()
      await writeManifest(dir, before)
      const fs = new FaultyFs()
      const error = fsError('EPERM', 'rename')
      fs.inject({ kind: 'rename' }, { error })
      await expect(
        writeManifest(dir, patchManifest(before, { state: 'paused' }), {
          fs,
          platform: 'win32',
          sleep,
        }),
      ).rejects.toBe(error)
      expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([10, 20, 40, 80, 160, 200, 200, 200])
      expect(await readManifest(dir)).toEqual({ ok: true, manifest: before })
      expect(existsSync(tempPath())).toBe(false)
    })

    it('does not retry an error that waiting will not cure', async () => {
      const fs = new FaultyFs()
      fs.inject({ kind: 'rename' }, { error: fsError('ENOSPC', 'rename') })
      await expect(
        writeManifest(dir, fresh(), { fs, platform: 'win32', sleep }),
      ).rejects.toMatchObject({
        code: 'ENOSPC',
      })
      expect(sleep).not.toHaveBeenCalled()
    })

    it('does not retry an error that has no code', async () => {
      const fs = new FaultyFs()
      fs.inject({ kind: 'rename' }, { error: new Error('something odd') })
      await expect(writeManifest(dir, fresh(), { fs, platform: 'win32', sleep })).rejects.toThrow(
        'something odd',
      )
      expect(sleep).not.toHaveBeenCalled()
    })

    it('does not retry on other platforms', async () => {
      const fs = new FaultyFs()
      fs.inject({ kind: 'rename' }, { error: fsError('EPERM', 'rename') })
      await expect(
        writeManifest(dir, fresh(), { fs, platform: 'darwin', sleep }),
      ).rejects.toMatchObject({
        code: 'EPERM',
      })
      expect(sleep).not.toHaveBeenCalled()
    })

    it('waits with a real timer when no sleep is given', async () => {
      const fs = new FaultyFs()
      fs.inject({ kind: 'rename' }, { error: fsError('EPERM', 'rename') }, { times: 1 })
      const started = Date.now()
      await writeManifest(dir, fresh(), { fs, platform: 'win32' })
      expect(Date.now() - started).toBeGreaterThanOrEqual(5)
      expect(onDisk()).toEqual(fresh())
    })
  })
})

describe('syncDirectory', () => {
  /** A real file system whose handle for the folder is the one given, so that the calls can be seen. */
  function withFolderHandle(handle: WritableFile): FaultyFs {
    const base = {
      ...nodeFs,
      open: (path: string, flags: string, mode?: number): Promise<WritableFile> =>
        path === dir && flags === 'r' ? Promise.resolve(handle) : nodeFs.open(path, flags, mode),
    }
    return new FaultyFs(base)
  }

  function handle(overrides: Partial<WritableFile> = {}): { file: WritableFile; calls: string[] } {
    const calls: string[] = []
    const file: WritableFile = {
      write: () => Promise.resolve({ bytesWritten: 0 }),
      datasync: () => Promise.resolve(),
      sync: () => {
        calls.push('sync')
        return Promise.resolve()
      },
      close: () => {
        calls.push('close')
        return Promise.resolve()
      },
      ...overrides,
    }
    return { file, calls }
  }

  it('flushes and closes the folder', async () => {
    const { file, calls } = handle()
    await syncDirectory(dir, { fs: withFolderHandle(file), platform: 'linux' })
    expect(calls).toEqual(['sync', 'close'])
  })

  it('does nothing on Windows, where a folder cannot be opened', async () => {
    const fs = new FaultyFs()
    await syncDirectory(dir, { fs, platform: 'win32' })
    expect(fs.journal).toEqual([])
  })

  it('goes on when the folder cannot be opened', async () => {
    const fs = new FaultyFs()
    fs.inject({ kind: 'open' }, { error: fsError('EISDIR', 'open') })
    await expect(syncDirectory(dir, { fs, platform: 'linux' })).resolves.toBeUndefined()
  })

  it('goes on when the file system refuses to flush a folder, and still closes it', async () => {
    const { file, calls } = handle({
      sync: () => {
        calls.push('sync')
        return Promise.reject(fsError('EINVAL', 'fsync'))
      },
    })
    await expect(
      syncDirectory(dir, { fs: withFolderHandle(file), platform: 'linux' }),
    ).resolves.toBeUndefined()
    expect(calls).toEqual(['sync', 'close'])
  })

  it('goes on when closing the folder fails', async () => {
    const { file } = handle({ close: () => Promise.reject(fsError('EIO', 'close')) })
    await expect(
      syncDirectory(dir, { fs: withFolderHandle(file), platform: 'linux' }),
    ).resolves.toBeUndefined()
  })

  it('uses the real file system when none is given, and goes on if it cannot flush a folder', async () => {
    // On Windows this is an error from the real open, which is swallowed; elsewhere it works.
    await expect(syncDirectory(dir, { platform: 'linux' })).resolves.toBeUndefined()
  })

  it('is part of every manifest write on platforms that can do it', async () => {
    const { file, calls } = handle()
    await writeManifest(dir, fresh(), { fs: withFolderHandle(file), platform: 'linux' })
    expect(calls).toEqual(['sync', 'close'])
  })
})
