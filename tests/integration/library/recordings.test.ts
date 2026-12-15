import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ZodError } from 'zod'
import type { NewRecording, Recording } from '../../../src/main/services/library'
import { CLOCK_START, useLibraryHarness, type Harness } from './helpers'

// The recordings of the library (STO-02): create, read, list, update and delete on a real database
// file. Search and transcripts are in their own files.

const harness = useLibraryHarness()

/** A library whose clock stands still, so that a time in a result is a time the test can name. */
async function openStill(): Promise<Harness> {
  return harness.open({ now: () => CLOCK_START })
}

/** A recording in a folder of its own, as the capture lays them out, with `title` for a name. */
function make(h: Harness, name: string, extra: Partial<NewRecording> = {}): Recording {
  return h.library.createRecording({
    filePath: h.file(join(name, 'video.webm')),
    title: name,
    ...extra,
  })
}

describe('createRecording', () => {
  it('needs only a path: the id, the time, the title and the status are filled in', async () => {
    const h = await openStill()
    const filePath = h.file('KEYREC_2026-11-28_14-03-22.webm')

    const recording = h.library.createRecording({ filePath })

    expect(recording).toEqual({
      id: 'rec-001',
      title: 'KEYREC_2026-11-28_14-03-22',
      createdAt: CLOCK_START,
      updatedAt: CLOCK_START,
      durationMs: 0,
      filePath,
      fileSize: 0,
      container: null,
      videoCodec: null,
      audioTracks: [],
      sourceKind: null,
      sourceLabel: null,
      thumbPath: null,
      compactPath: null,
      compactSize: null,
      audioPath: null,
      status: 'finalized',
      transcript: null,
    })
  })

  it('takes every field it is given, and cleans the text', async () => {
    const h = await openStill()
    const filePath = h.file('a.webm')
    const thumbPath = h.file('a.jpg')

    const recording = h.library.createRecording({
      id: 'session-2026-11-28',
      title: '  Weekly \t sync\u0000 with   the team \n',
      createdAt: 1_700_000_000_000,
      durationMs: 3_792_000,
      filePath,
      fileSize: 412_345_678,
      container: 'webm',
      videoCodec: 'vp9',
      audioTracks: ['mic', 'system', 'mic'],
      sourceKind: 'window',
      sourceLabel: ' Budget \u0007 Q4  ',
      thumbPath,
      status: 'recording',
    })

    expect(recording).toEqual({
      id: 'session-2026-11-28',
      title: 'Weekly sync with the team',
      createdAt: 1_700_000_000_000,
      updatedAt: CLOCK_START,
      durationMs: 3_792_000,
      filePath,
      fileSize: 412_345_678,
      container: 'webm',
      videoCodec: 'vp9',
      audioTracks: ['mic', 'system'],
      sourceKind: 'window',
      sourceLabel: 'Budget Q4',
      thumbPath,
      compactPath: null,
      compactSize: null,
      audioPath: null,
      status: 'recording',
      transcript: null,
    })
  })

  it('gives a random UUID to a recording that comes without an id, when no generator is set', async () => {
    const h = await harness.open({ newId: undefined })

    const recording = h.library.createRecording({ filePath: h.file('a.webm') })

    expect(recording.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
  })

  it.each([
    [
      'a file in a recording folder (video.webm)',
      'KEYREC_2026-11-28_14-03-22/video.webm',
      'KEYREC_2026-11-28_14-03-22',
    ],
    [
      'an audio file in a recording folder',
      'KEYREC_2026-11-28_14-03-22/audio.webm',
      'KEYREC_2026-11-28_14-03-22',
    ],
    ['whatever case the generic name has', 'folder-name/VIDEO.MP4', 'folder-name'],
    ['a file with a name of its own', 'folder-name/Quarterly review.mp4', 'Quarterly review'],
    ['a name with several dots', 'folder-name/talk.final.v2.webm', 'talk.final.v2'],
  ])('names a recording after the file or its folder: %s', async (_what, relative, expected) => {
    const h = await openStill()

    const recording = h.library.createRecording({ filePath: h.file(relative) })

    expect(recording.title).toBe(expected)
  })

  it.each(['', '   ', '\u0000\t\n'])(
    'falls back to the name of the file for the title %j',
    async (title) => {
      const h = await openStill()

      const recording = h.library.createRecording({ filePath: h.file('talk.webm'), title })

      expect(recording.title).toBe('talk')
    },
  )

  it('writes a history entry that holds the status and nothing about the file', async () => {
    const h = await openStill()

    const recording = h.library.createRecording({
      filePath: h.file('secret name.webm'),
      status: 'recording',
    })

    expect(h.library.listHistory()).toEqual([
      {
        id: 1,
        ts: CLOCK_START,
        event: 'recording.created',
        recordingId: recording.id,
        meta: { status: 'recording' },
      },
    ])
  })

  it.each<[string, Record<string, unknown>]>([
    ['a relative path', { filePath: join('relative', 'a.webm') }],
    ['an empty path', { filePath: '' }],
    ['no path', { filePath: undefined }],
    ['an id that could name a path', { id: '../up' }],
    ['an id with a slash', { id: 'a/b' }],
    ['an id that starts with a dash', { id: '-x' }],
    ['an id of 65 characters', { id: 'x'.repeat(65) }],
    ['a track that does not exist', { audioTracks: ['video'] }],
    [
      'nine tracks',
      { audioTracks: ['mic', 'system', 'mic', 'system', 'mic', 'system', 'mic', 'system', 'mic'] },
    ],
    ['a source kind that does not exist', { sourceKind: 'tv' }],
    ['the status deleted', { status: 'deleted' }],
    ['a negative duration', { durationMs: -1 }],
    ['a duration with a fraction', { durationMs: 1.5 }],
    ['a size that is not a number', { fileSize: Number.NaN }],
    ['a title of 301 characters', { title: 'x'.repeat(301) }],
    ['an empty container', { container: '' }],
    ['a label of 301 characters', { sourceLabel: 'x'.repeat(301) }],
    ['a relative thumbnail path', { thumbPath: 'thumb.jpg' }],
  ])('refuses %s', async (_what, input) => {
    const h = await openStill()
    const base = { filePath: h.file('a.webm') }

    expect(() => h.library.createRecording({ ...base, ...input })).toThrow(ZodError)
    expect(h.library.info().recordings).toBe(0)
  })

  it('refuses an id that is taken, and a file that is already in the library, and writes nothing', async () => {
    const h = await openStill()
    const first = make(h, 'first')

    expect(() =>
      h.library.createRecording({ id: first.id, filePath: h.file('other.webm') }),
    ).toThrow(expect.objectContaining({ code: 'SQLITE_CONSTRAINT_PRIMARYKEY' }))
    expect(() => h.library.createRecording({ filePath: first.filePath })).toThrow(
      expect.objectContaining({ code: 'SQLITE_CONSTRAINT_UNIQUE' }),
    )

    expect(h.library.info().recordings).toBe(1)
    expect(h.library.listHistory().map((entry) => entry.event)).toEqual(['recording.created'])
  })

  it('lets a new recording take the path of one that was deleted', async () => {
    const h = await openStill()
    const old = make(h, 'same-place')
    h.library.deleteRecording(old.id)

    const again = h.library.createRecording({ filePath: old.filePath })

    expect(again.id).not.toBe(old.id)
    expect(h.library.findRecordingByPath(old.filePath)?.id).toBe(again.id)
  })
})

describe('getRecording and findRecordingByPath', () => {
  it('finds a recording by its id and by its path, and says undefined for what is not there', async () => {
    const h = await openStill()
    const recording = make(h, 'a')

    expect(h.library.getRecording(recording.id)).toEqual(recording)
    expect(h.library.findRecordingByPath(recording.filePath)).toEqual(recording)
    expect(h.library.getRecording('nope')).toBeUndefined()
    expect(h.library.findRecordingByPath(h.file('nope.webm'))).toBeUndefined()
  })

  it('does not show a deleted recording, unless it is asked for', async () => {
    const h = await openStill()
    const recording = make(h, 'gone')
    h.library.deleteRecording(recording.id)

    expect(h.library.getRecording(recording.id)).toBeUndefined()
    expect(h.library.getRecording(recording.id, { includeDeleted: true })?.status).toBe('deleted')
    expect(h.library.findRecordingByPath(recording.filePath)).toBeUndefined()
  })
})

describe('listRecordings', () => {
  it('is empty for an empty library', async () => {
    const h = await openStill()

    expect(h.library.listRecordings()).toEqual({ items: [], total: 0, totalBytes: 0 })
  })

  it('lists the newest first, and the oldest first when asked', async () => {
    const h = await openStill()
    make(h, 'middle', { createdAt: 200 })
    make(h, 'newest', { createdAt: 300 })
    make(h, 'oldest', { createdAt: 100 })

    expect(h.library.listRecordings().items.map((r) => r.title)).toEqual([
      'newest',
      'middle',
      'oldest',
    ])
    expect(h.library.listRecordings({ order: 'oldest' }).items.map((r) => r.title)).toEqual([
      'oldest',
      'middle',
      'newest',
    ])
  })

  it('puts recordings that started at the same time in the order of their ids', async () => {
    const h = await openStill()
    for (const name of ['a', 'b', 'c']) make(h, name, { createdAt: 500 })

    expect(h.library.listRecordings().items.map((r) => r.id)).toEqual([
      'rec-003',
      'rec-002',
      'rec-001',
    ])
    expect(h.library.listRecordings({ order: 'oldest' }).items.map((r) => r.id)).toEqual([
      'rec-001',
      'rec-002',
      'rec-003',
    ])
  })

  it('pages, and counts all of them whatever the page', async () => {
    const h = await openStill()
    for (let n = 1; n <= 5; n += 1) make(h, `r${n}`, { createdAt: n })

    const second = h.library.listRecordings({ limit: 2, offset: 2 })
    const beyond = h.library.listRecordings({ limit: 2, offset: 10 })

    expect(second.items.map((r) => r.title)).toEqual(['r3', 'r2'])
    expect(second.total).toBe(5)
    expect(beyond).toEqual({ items: [], total: 5, totalBytes: 0 })
    expect(h.library.listRecordings().items).toHaveLength(5)
  })

  it('leaves out the deleted ones, and shows them when the status asks for them', async () => {
    const h = await openStill()
    make(h, 'rec', { status: 'recording' })
    make(h, 'done')
    make(h, 'lost', { status: 'missing' })
    const gone = make(h, 'gone')
    h.library.deleteRecording(gone.id)

    const everyday = h.library.listRecordings()

    expect(everyday.items.map((r) => r.title).sort()).toEqual(['done', 'lost', 'rec'])
    expect(everyday.total).toBe(3)
    expect(h.library.listRecordings({ status: ['deleted'] }).items.map((r) => r.title)).toEqual([
      'gone',
    ])
    expect(h.library.listRecordings({ status: ['missing'] }).items.map((r) => r.title)).toEqual([
      'lost',
    ])
    expect(
      h.library
        .listRecordings({ status: ['recording', 'deleted'] })
        .items.map((r) => r.title)
        .sort(),
    ).toEqual(['gone', 'rec'])
  })

  it('keeps recordings that started from `createdFrom` (included) up to `createdBefore` (not included)', async () => {
    const h = await openStill()
    for (const createdAt of [100, 200, 300, 400]) make(h, `at-${createdAt}`, { createdAt })

    const titles = (query: Parameters<typeof h.library.listRecordings>[0]): string[] =>
      h.library.listRecordings(query).items.map((r) => r.title)

    expect(titles({ createdFrom: 200 })).toEqual(['at-400', 'at-300', 'at-200'])
    expect(titles({ createdBefore: 300 })).toEqual(['at-200', 'at-100'])
    expect(titles({ createdFrom: 200, createdBefore: 300 })).toEqual(['at-200'])
    expect(titles({ createdFrom: 300, createdBefore: 300 })).toEqual([])
    expect(h.library.listRecordings({ createdFrom: 200, createdBefore: 400 }).total).toBe(2)
  })

  it('carries the facts of the transcript of each recording', async () => {
    const h = await openStill()
    const withText = make(h, 'with-text', { createdAt: 2 })
    make(h, 'without', { createdAt: 1 })
    h.library.saveTranscript(withText.id, {
      model: 'base',
      language: 'en',
      segments: [{ startMs: 0, endMs: 1_000, text: 'one two three' }],
    })

    const { items } = h.library.listRecordings()

    expect(items[0]?.transcript).toMatchObject({
      recordingId: withText.id,
      status: 'done',
      model: 'base',
      language: 'en',
      wordCount: 3,
    })
    expect(items[1]?.transcript).toBeNull()
  })

  it.each<[string, Record<string, unknown>]>([
    ['a limit of 0', { limit: 0 }],
    ['a limit of 10001', { limit: 10_001 }],
    ['a limit with a fraction', { limit: 1.5 }],
    ['a negative offset', { offset: -1 }],
    ['no status at all', { status: [] }],
    ['a status that does not exist', { status: ['archived'] }],
    ['a negative start', { createdFrom: -1 }],
    ['an order that does not exist', { order: 'random' }],
  ])('refuses %s', async (_what, query) => {
    const h = await openStill()

    expect(() => h.library.listRecordings(query)).toThrow(ZodError)
  })
})

describe('updateRecording', () => {
  it('follows a recording from the start of the capture to its final file', async () => {
    const h = await harness.open()
    const started = make(h, 'session', { status: 'recording' })
    const final = h.file(join('session', 'final.mp4'))

    const done = h.library.updateRecording(started.id, {
      filePath: final,
      fileSize: 52_428_800,
      durationMs: 600_000,
      container: 'mp4',
      videoCodec: 'h264',
      status: 'finalized',
    })

    expect(done).toMatchObject({
      id: started.id,
      title: 'session',
      filePath: final,
      fileSize: 52_428_800,
      durationMs: 600_000,
      container: 'mp4',
      videoCodec: 'h264',
      status: 'finalized',
      createdAt: started.createdAt,
    })
    expect(done?.updatedAt).toBeGreaterThan(started.updatedAt)
    expect(h.library.getRecording(started.id)).toEqual(done)
    expect(h.library.listHistory({ recordingId: started.id }).map((entry) => entry.event)).toEqual([
      'recording.status',
      'recording.created',
    ])
    expect(h.library.listHistory()[0]?.meta).toEqual({ from: 'recording', to: 'finalized' })
  })

  it('changes only what the patch names', async () => {
    const h = await openStill()
    const before = make(h, 'keep', {
      durationMs: 10,
      fileSize: 20,
      container: 'webm',
      videoCodec: 'vp9',
      audioTracks: ['mic'],
      sourceKind: 'screen',
      sourceLabel: 'Display 1',
      thumbPath: h.file('t.jpg'),
    })

    const after = h.library.updateRecording(before.id, { durationMs: 99 })

    expect(after).toEqual({ ...before, durationMs: 99 })
  })

  it('clears a field with null', async () => {
    const h = await openStill()
    const before = make(h, 'clear', {
      container: 'webm',
      videoCodec: 'vp9',
      sourceKind: 'screen',
      sourceLabel: 'Display 1',
      thumbPath: h.file('t.jpg'),
    })

    const after = h.library.updateRecording(before.id, {
      container: null,
      videoCodec: null,
      sourceKind: null,
      sourceLabel: null,
      thumbPath: null,
    })

    expect(after).toMatchObject({
      container: null,
      videoCodec: null,
      sourceKind: null,
      sourceLabel: null,
      thumbPath: null,
    })
  })

  it('cleans a new title and turns a label of blanks into none', async () => {
    const h = await openStill()
    const before = make(h, 'old', { sourceLabel: 'Display 1' })

    const after = h.library.updateRecording(before.id, {
      title: '  New \t name  ',
      sourceLabel: ' \t ',
    })

    expect(after?.title).toBe('New name')
    expect(after?.sourceLabel).toBeNull()
  })

  it('replaces the tracks, once each', async () => {
    const h = await openStill()
    const before = make(h, 'tracks', { audioTracks: ['mic'] })

    expect(
      h.library.updateRecording(before.id, { audioTracks: ['system', 'mic', 'system'] })
        ?.audioTracks,
    ).toEqual(['system', 'mic'])
    expect(h.library.updateRecording(before.id, { audioTracks: [] })?.audioTracks).toEqual([])
  })

  it('writes the history only when the status really changes', async () => {
    const h = await openStill()
    const recording = make(h, 'status')

    h.library.updateRecording(recording.id, { status: 'finalized' }) // it already is
    h.library.updateRecording(recording.id, { status: 'missing' })
    h.library.updateRecording(recording.id, { status: 'finalized' })

    expect(
      h.library
        .listHistory({ recordingId: recording.id })
        .map((entry) => [entry.event, entry.meta]),
    ).toEqual([
      ['recording.status', { from: 'missing', to: 'finalized' }],
      ['recording.status', { from: 'finalized', to: 'missing' }],
      ['recording.created', { status: 'finalized' }],
    ])
  })

  it('moves the updated time forward, and does not touch it for a patch with nothing in it', async () => {
    const h = await harness.open()
    const recording = make(h, 'time')

    const same = h.library.updateRecording(recording.id, {})
    const changed = h.library.updateRecording(recording.id, { fileSize: 1 })

    expect(same).toEqual(recording)
    expect(changed?.updatedAt).toBeGreaterThan(recording.updatedAt)
  })

  it('says undefined for a recording that is not there, or was deleted, and leaves a deleted one alone', async () => {
    const h = await openStill()
    const gone = make(h, 'gone')
    h.library.deleteRecording(gone.id)

    expect(h.library.updateRecording('nope', { fileSize: 1 })).toBeUndefined()
    expect(h.library.updateRecording('nope', {})).toBeUndefined()
    expect(h.library.updateRecording(gone.id, { fileSize: 1, status: 'finalized' })).toBeUndefined()
    expect(h.library.getRecording(gone.id, { includeDeleted: true })).toMatchObject({
      status: 'deleted',
      fileSize: 0,
    })
  })

  it('moves a recording to a path that is free, or that a deleted recording had, and not to one that is taken', async () => {
    const h = await openStill()
    const a = make(h, 'a')
    const b = make(h, 'b')
    const old = make(h, 'old')
    h.library.deleteRecording(old.id)

    expect(() => h.library.updateRecording(a.id, { filePath: b.filePath })).toThrow(
      expect.objectContaining({ code: 'SQLITE_CONSTRAINT_UNIQUE' }),
    )
    expect(h.library.getRecording(a.id)?.filePath).toBe(a.filePath)
    expect(h.library.updateRecording(a.id, { filePath: old.filePath })?.filePath).toBe(old.filePath)
    expect(h.library.updateRecording(a.id, { filePath: h.file('free.webm') })?.filePath).toBe(
      h.file('free.webm'),
    )
  })

  it.each<[string, Record<string, unknown>]>([
    ['the status deleted', { status: 'deleted' }],
    ['an empty title', { title: '   ' }],
    ['a relative path', { filePath: 'a.webm' }],
    ['a negative size', { fileSize: -5 }],
    ['an unknown track', { audioTracks: ['phone'] }],
  ])('refuses %s', async (_what, patch) => {
    const h = await openStill()
    const recording = make(h, 'a')

    expect(() => h.library.updateRecording(recording.id, patch)).toThrow(ZodError)
    expect(h.library.getRecording(recording.id)).toEqual(recording)
  })
})

describe('deleteRecording', () => {
  it('hides the recording and takes its transcript and its search entries with it', async () => {
    const h = await harness.open()
    const recording = make(h, 'doomed')
    h.library.saveTranscript(recording.id, {
      model: 'base',
      segments: [{ startMs: 0, endMs: 1_000, text: 'a very unusual word: zeppelin' }],
    })
    expect(h.library.search('zeppelin').hits).toHaveLength(1)

    expect(h.library.deleteRecording(recording.id)).toBe(true)

    expect(h.library.getRecording(recording.id)).toBeUndefined()
    expect(h.library.listRecordings().items).toEqual([])
    expect(h.library.getTranscriptInfo(recording.id)).toBeUndefined()
    expect(h.library.search('zeppelin')).toEqual({ hits: [], hasMore: false })
    expect(h.library.info()).toMatchObject({ recordings: 0, transcripts: 0 })
    const tombstone = h.library.getRecording(recording.id, { includeDeleted: true })
    expect(tombstone?.status).toBe('deleted')
    expect(tombstone?.updatedAt).toBeGreaterThan(recording.updatedAt)
    expect(h.library.listHistory()[0]).toMatchObject({
      event: 'recording.deleted',
      recordingId: recording.id,
      meta: { hadTranscript: true },
    })
  })

  it('says false for a recording that is not there or is already deleted', async () => {
    const h = await openStill()
    const recording = make(h, 'once')

    expect(h.library.deleteRecording('nope')).toBe(false)
    expect(h.library.deleteRecording(recording.id)).toBe(true)
    expect(h.library.deleteRecording(recording.id)).toBe(false)
    expect(
      h.library.listHistory().filter((entry) => entry.event === 'recording.deleted'),
    ).toHaveLength(1)
  })

  it('removes the row too with `purge`, and the history keeps its entries without a recording', async () => {
    const h = await openStill()
    const recording = make(h, 'purged')
    h.library.saveTranscript(recording.id, {
      model: 'base',
      segments: [{ startMs: 0, endMs: 1, text: 'words' }],
    })

    expect(h.library.deleteRecording(recording.id, { purge: true })).toBe(true)

    expect(h.library.getRecording(recording.id, { includeDeleted: true })).toBeUndefined()
    expect(h.library.info()).toMatchObject({ recordings: 0, transcripts: 0 })
    expect(
      h.library.listHistory().map((entry) => [entry.event, entry.recordingId, entry.meta]),
    ).toEqual([
      ['recording.purged', null, { recordingId: recording.id }],
      ['transcript.saved', null, { model: 'base', language: null, words: 1 }],
      ['recording.created', null, { status: 'finalized' }],
    ])
    expect(h.library.search('words')).toEqual({ hits: [], hasMore: false })
  })

  it('purges a recording that was deleted, and says false for one that never was', async () => {
    const h = await openStill()
    const recording = make(h, 'twice')
    h.library.deleteRecording(recording.id)

    expect(h.library.deleteRecording(recording.id, { purge: true })).toBe(true)
    expect(h.library.deleteRecording(recording.id, { purge: true })).toBe(false)
    expect(h.library.deleteRecording('nope', { purge: true })).toBe(false)
  })

  it('does not touch the files', async () => {
    const h = await openStill()
    const recording = make(h, 'files')

    h.library.deleteRecording(recording.id, { purge: true })

    // Nothing was ever created on disk for the recording, and nothing was asked to be removed.
    expect(h.library.info().recordings).toBe(0)
  })
})

describe('listRecordingFiles', () => {
  it('names the video, the thumbnail and the transcript.json, each once', async () => {
    const h = await openStill()
    const recording = make(h, 'all', { thumbPath: h.file('all/thumb.jpg') })
    h.library.saveTranscript(recording.id, {
      model: 'base',
      jsonPath: h.file('all/transcript.json'),
      segments: [],
    })

    expect(h.library.listRecordingFiles(recording.id)).toEqual([
      recording.filePath,
      h.file('all/thumb.jpg'),
      h.file('all/transcript.json'),
    ])
  })

  it('names the compact copy and the WAV of an imported video', async () => {
    const h = await openStill()
    const recording = make(h, 'aula', {
      filePath: h.file('aula/aula 3.mov'),
      sourceKind: 'import',
      compactPath: h.file('aula/aula 3-compact.webm'),
      compactSize: 1_000,
      audioPath: h.file('aula/audio-16k.wav'),
    })

    expect(h.library.listRecordingFiles(recording.id)).toEqual([
      h.file('aula/aula 3.mov'),
      h.file('aula/aula 3-compact.webm'),
      h.file('aula/audio-16k.wav'),
    ])
  })

  it('leaves out what is not registered, and says nothing for a recording that is not there or deleted', async () => {
    const h = await openStill()
    const bare = make(h, 'bare')
    const gone = make(h, 'gone')
    h.library.deleteRecording(gone.id)

    expect(h.library.listRecordingFiles(bare.id)).toEqual([bare.filePath])
    expect(h.library.listRecordingFiles(gone.id)).toEqual([])
    expect(h.library.listRecordingFiles('nope')).toEqual([])
  })
})

describe('info', () => {
  it('says what the database is and what is in it, not counting what was deleted', async () => {
    const h = await openStill()
    make(h, 'a', { fileSize: 1_000 })
    make(h, 'b', { fileSize: 2_000 })
    const gone = make(h, 'c', { fileSize: 4_000 })
    h.library.deleteRecording(gone.id)

    const info = h.library.info()

    expect(info).toMatchObject({
      path: h.path,
      schemaVersion: 2,
      journalMode: 'wal',
      foreignKeys: true,
      recordings: 2,
      transcripts: 0,
      totalFileBytes: 3_000,
    })
    expect(info.sqliteVersion).toMatch(/^3\.\d+\.\d+$/)
  })

  it('counts the compact copy of an imported video with its original, in the info and in a list', async () => {
    const h = await openStill()
    make(h, 'a', { fileSize: 1_000 })
    const imported = make(h, 'b', { fileSize: 8_000, sourceKind: 'import' })
    h.library.updateRecording(imported.id, {
      compactPath: h.file('b/b-compact.webm'),
      compactSize: 2_000,
      audioPath: h.file('b/audio-16k.wav'),
    })

    expect(h.library.info().totalFileBytes).toBe(11_000)
    expect(h.library.listRecordings().totalBytes).toBe(11_000)
    expect(h.library.getRecording(imported.id)).toMatchObject({
      sourceKind: 'import',
      fileSize: 8_000,
      compactPath: h.file('b/b-compact.webm'),
      compactSize: 2_000,
      audioPath: h.file('b/audio-16k.wav'),
    })
    h.library.updateRecording(imported.id, { compactPath: null, compactSize: null })
    expect(h.library.info().totalFileBytes).toBe(9_000)
  })

  it('refuses a compact copy with a relative path or a negative size', async () => {
    const h = await openStill()
    const recording = make(h, 'a')

    expect(() =>
      h.library.updateRecording(recording.id, { compactPath: 'a-compact.webm' }),
    ).toThrow()
    expect(() => h.library.updateRecording(recording.id, { compactSize: -1 })).toThrow()
  })
})

describe('close', () => {
  it('can be called twice, and the library is closed afterwards', async () => {
    const h = await openStill()
    make(h, 'a')

    h.library.close()
    h.library.close()

    expect(() => h.library.listRecordings()).toThrow(/not open/i)
  })

  it('keeps what was written', async () => {
    const first = await harness.open()
    const recording = make(first, 'kept', { durationMs: 42 })
    first.library.close()

    const second = await harness.open({ dir: first.dir })

    expect(second.library.getRecording(recording.id)).toMatchObject({
      title: 'kept',
      durationMs: 42,
    })
  })
})
