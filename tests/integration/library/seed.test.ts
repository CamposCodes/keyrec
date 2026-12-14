import { describe, expect, it } from 'vitest'
import type { SearchHit } from '../../../src/main/services/library'
import { useLibraryHarness } from './helpers'

// The library on a real database that holds tests/fixtures/library/seed.sql (STO-02): 20 recordings,
// the transcripts of 18 of them, one of each of the awkward kinds. What the seed holds is written
// in the header of that file; these tests are the other half of it.

const harness = useLibraryHarness()

/** The id of recording number `n` of the seed. */
const id = (n: number): string => `5eed0000-0000-4000-8000-${String(n).padStart(12, '0')}`

/** The numbers (1 to 20) of the recordings in a result, in its order. */
function numbers(items: readonly { id: string }[]): number[] {
  return items.map((item) => Number(item.id.slice(-12)))
}

const hitNumbers = (hits: readonly SearchHit[]): number[] =>
  numbers(hits.map((hit) => hit.recording))

describe('the seeded library', () => {
  it('holds 20 recordings: 16 finalized, 2 missing, 1 recording and 1 deleted', async () => {
    const h = await harness.openSeeded()
    const all = h.library.listRecordings({
      status: ['recording', 'finalized', 'missing', 'deleted'],
      limit: 100,
    })

    expect(all.total).toBe(20)
    const count = (status: string): number =>
      all.items.filter((item) => item.status === status).length
    expect([count('finalized'), count('missing'), count('recording'), count('deleted')]).toEqual([
      16, 2, 1, 1,
    ])
    expect(h.library.info()).toMatchObject({ schemaVersion: 2, recordings: 19, transcripts: 18 })
    expect(h.library.listHistory()).toEqual([])
  })

  it('has the search index filled by the triggers, and whole', async () => {
    const h = await harness.openSeeded()

    const db = harness.raw(h.path)
    const indexed = db
      .prepare("SELECT count(*) FROM transcripts_fts WHERE transcripts_fts MATCH 'the OR de OR of'")
      .pluck()
      .get()
    expect(indexed).toBeGreaterThan(10)
    expect(() => {
      db.exec("INSERT INTO transcripts_fts (transcripts_fts, rank) VALUES ('integrity-check', 1)")
    }).not.toThrow()
  })

  it('opens again without migrating, with everything in it', async () => {
    const first = await harness.openSeeded()
    first.library.close()

    const second = await harness.open({ dir: first.dir })

    expect(second.log.records.map((record) => record.msg)).not.toContain(
      'Applied a library migration',
    )
    expect(second.library.info()).toMatchObject({ recordings: 19, transcripts: 18 })
  })
})

describe('listing the seed', () => {
  it('lists everything that is not deleted, the newest first, equal times by id', async () => {
    const h = await harness.openSeeded()

    const page = h.library.listRecordings({ limit: 100 })

    expect(page.total).toBe(19)
    // 16 and 17 started at the same millisecond: the larger id comes first, as in `ORDER BY ... id DESC`.
    expect(numbers(page.items)).toEqual([
      20, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1,
    ])
    expect(numbers(h.library.listRecordings({ limit: 100, order: 'oldest' }).items)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20,
    ])
  })

  it('pages through it', async () => {
    const h = await harness.openSeeded()

    const second = h.library.listRecordings({ limit: 5, offset: 5 })

    expect(numbers(second.items)).toEqual([14, 13, 12, 11, 10])
    expect(second.total).toBe(19)
  })

  it('filters by date and by status', async () => {
    const h = await harness.openSeeded()

    const november = h.library.listRecordings({ createdFrom: Date.UTC(2026, 10, 1), limit: 100 })
    const septemberAndOctober = h.library.listRecordings({
      createdFrom: Date.UTC(2026, 8, 1),
      createdBefore: Date.UTC(2026, 10, 1),
      order: 'oldest',
      limit: 100,
    })
    const deleted = h.library.listRecordings({ status: ['deleted'] })
    const unfinished = h.library.listRecordings({ status: ['recording', 'missing'], limit: 100 })

    expect(numbers(november.items)).toEqual([20, 18, 17, 16, 15, 14])
    expect(numbers(septemberAndOctober.items)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13])
    expect(deleted.items.map((item) => item.title)).toEqual(['Old demo (removed)'])
    expect(numbers(unfinished.items)).toEqual([20, 18, 6])
  })

  it('carries the transcript summary of the recordings that have one', async () => {
    const h = await harness.openSeeded()

    const { items } = h.library.listRecordings({ limit: 100 })

    const withTranscript = numbers(items.filter((item) => item.transcript !== null))
    expect(withTranscript.sort((a, b) => a - b)).toEqual([
      1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18,
    ])
    expect(items.find((item) => item.id === id(6))?.transcript).toBeNull()
    expect(items.find((item) => item.id === id(20))?.transcript).toBeNull()
  })
})

describe('reading single recordings of the seed', () => {
  it('reads a video recording with all its facts', async () => {
    const h = await harness.openSeeded()

    expect(h.library.getRecording(id(7))).toEqual({
      id: id(7),
      title: 'Planejamento do lançamento em São Paulo',
      createdAt: 1_791_374_400_000,
      updatedAt: 1_791_378_600_000,
      durationMs: 4_200_000,
      filePath: '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-07_12-00-00/video.mp4',
      fileSize: 512_345_678,
      container: 'mp4',
      videoCodec: 'h264',
      audioTracks: ['mic', 'system'],
      sourceKind: 'window',
      sourceLabel: 'Slides - lançamento.pptx',
      thumbPath: '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-07_12-00-00/thumb.jpg',
      compactPath: null,
      compactSize: null,
      audioPath: null,
      status: 'finalized',
      transcript: {
        recordingId: id(7),
        status: 'done',
        model: 'base',
        language: 'pt',
        durationMs: 4_200_000,
        wordCount: 40,
        createdAt: 1_791_378_720_000,
        jsonPath:
          '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-07_12-00-00/transcript.json',
        error: null,
      },
    })
  })

  it('reads an audio-only recording, a failed transcription, a missing file and one in progress', async () => {
    const h = await harness.openSeeded()

    expect(h.library.getRecording(id(12))).toMatchObject({
      title: 'Café avec François',
      container: 'webm',
      videoCodec: null,
      sourceKind: 'audio',
      sourceLabel: null,
      thumbPath: null,
      audioTracks: ['mic'],
      transcript: { language: 'fr', model: 'base', wordCount: 24 },
    })
    expect(h.library.getRecording(id(15))?.transcript).toMatchObject({
      status: 'error',
      error: 'TRX_E_WHISPER_FAILED',
      language: null,
      wordCount: 0,
      jsonPath: null,
    })
    expect(h.library.getRecording(id(6))).toMatchObject({ status: 'missing', transcript: null })
    expect(h.library.getRecording(id(20))).toMatchObject({
      status: 'recording',
      durationMs: 0,
      transcript: null,
      filePath:
        '/home/keyrec-test/Videos/KEYREC/2026-11/KEYREC_2026-11-27_12-00-00/video.part.webm',
    })
  })

  it('hides the deleted recording, and shows it when asked', async () => {
    const h = await harness.openSeeded()

    expect(h.library.getRecording(id(19))).toBeUndefined()
    expect(h.library.getRecording(id(19), { includeDeleted: true })?.status).toBe('deleted')
    expect(h.library.getTranscriptInfo(id(19))).toBeUndefined()
  })

  it('knows which files belong to a recording', async () => {
    const h = await harness.openSeeded()

    expect(h.library.listRecordingFiles(id(1))).toEqual([
      '/home/keyrec-test/Videos/KEYREC/2026-09/KEYREC_2026-09-02_09-00-00/video.webm',
      '/home/keyrec-test/Videos/KEYREC/2026-09/KEYREC_2026-09-02_09-00-00/thumb.jpg',
      '/home/keyrec-test/Videos/KEYREC/2026-09/KEYREC_2026-09-02_09-00-00/transcript.json',
    ])
    expect(h.library.listRecordingFiles(id(11))).toEqual([
      '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-21_08-00-00/audio.webm',
      '/home/keyrec-test/Videos/KEYREC/2026-10/KEYREC_2026-10-21_08-00-00/transcript.json',
    ])
    expect(h.library.listRecordingFiles(id(19))).toEqual([])
  })
})

describe('searching the seed', () => {
  it('finds Portuguese with or without the accents', async () => {
    const h = await harness.openSeeded()

    // "lançamento" in 4 and 7, and "lançamentos" in 13: the last word of a query is a beginning.
    for (const query of ['lançamento', 'lancamento', 'LANÇAMENTO', 'lanç']) {
      expect(
        hitNumbers(h.library.search(query).hits).sort((a, b) => a - b),
        query,
      ).toEqual([4, 7, 13])
    }
    expect(hitNumbers(h.library.search('orçamento').hits).sort((a, b) => a - b)).toEqual([4, 10])
    expect(hitNumbers(h.library.search('sao paulo').hits)).toEqual([7])
  })

  it('wants every word, said anywhere in the talk', async () => {
    const h = await harness.openSeeded()

    // Recording 4 says both, in different sentences; 7 and 13 only the first, and 10 only the second.
    expect(hitNumbers(h.library.search('orcamento lancamento').hits)).toEqual([4])
    expect(hitNumbers(h.library.search('lancamento orcamento').hits)).toEqual([4])
    expect(hitNumbers(h.library.search('lancamento budget').hits)).toEqual([])
  })

  it('finds English words, and the ones with an apostrophe, a hyphen or a digit', async () => {
    const h = await harness.openSeeded()

    expect(hitNumbers(h.library.search('budget').hits).sort((a, b) => a - b)).toEqual([2, 3, 11])
    expect(hitNumbers(h.library.search('roadmap').hits).sort((a, b) => a - b)).toEqual([3, 9])
    expect(hitNumbers(h.library.search("don't").hits)).toEqual([5])
    expect(hitNumbers(h.library.search('re-use').hits)).toEqual([5])
    expect(hitNumbers(h.library.search('well-known').hits)).toEqual([2])
    expect(hitNumbers(h.library.search('Q4').hits)).toEqual([5])
    expect(hitNumbers(h.library.search('2027').hits)).toEqual([3])
  })

  it('finds words with diacritics and in other languages', async () => {
    const h = await harness.openSeeded()

    expect(hitNumbers(h.library.search('cafe').hits).sort((a, b) => a - b)).toEqual([7, 12])
    expect(hitNumbers(h.library.search('café').hits).sort((a, b) => a - b)).toEqual([7, 12])
    expect(hitNumbers(h.library.search('francois').hits)).toEqual([12])
    expect(hitNumbers(h.library.search('naive').hits)).toEqual([14])
    expect(hitNumbers(h.library.search('zurich').hits)).toEqual([16])
  })

  it('finds the words of the query language as words, and does not break on them', async () => {
    const h = await harness.openSeeded()

    expect(hitNumbers(h.library.search('NEAR').hits)).toEqual([8])
    expect(hitNumbers(h.library.search('"ship it"').hits)).toEqual([8])
    expect(hitNumbers(h.library.search('Prefix* matching').hits)).toEqual([8])
    expect(hitNumbers(h.library.search('column:filter').hits)).toEqual([8])
    expect(hitNumbers(h.library.search('-minus').hits)).toEqual([8])
    expect(hitNumbers(h.library.search('NOT AND OR').hits)).toEqual([8])
  })

  it('ranks the talk that says the word most often first', async () => {
    const h = await harness.openSeeded()

    // 17 says "deploy" four times, 18 once (it is the recording whose file is missing).
    const { hits } = h.library.search('deploy')

    expect(hitNumbers(hits)).toEqual([17, 18])
    expect(hits[1]?.recording.status).toBe('missing')
    expect(hits[0]?.snippet.filter((part) => part.match).map((part) => part.text)).toContain(
      'deploy',
    )
  })

  it('never shows the deleted recording, though its transcript is still in the database', async () => {
    const h = await harness.openSeeded()
    const db = harness.raw(h.path)

    expect(
      db.prepare("SELECT count(*) FROM transcripts WHERE text LIKE '%obsolete%'").pluck().get(),
    ).toBe(1)
    expect(
      db
        .prepare("SELECT count(*) FROM transcripts_fts WHERE transcripts_fts MATCH 'obsolete'")
        .pluck()
        .get(),
    ).toBe(1)
    expect(h.library.search('obsolete')).toEqual({ hits: [], hasMore: false })
    expect(h.library.search('removed library')).toEqual({ hits: [], hasMore: false })
  })

  it('finds a recording whose file is missing, and says so', async () => {
    const h = await harness.openSeeded()

    const [hit] = h.library.search('vanished').hits

    expect(hit?.recording).toMatchObject({ title: 'Release checklist', status: 'missing' })
    expect(hit?.snippet.filter((part) => part.match).map((part) => part.text)).toEqual(['vanished'])
  })

  it('finds nothing in the transcript that failed', async () => {
    const h = await harness.openSeeded()

    expect(h.library.getRecording(id(15))?.transcript?.status).toBe('error')
    expect(hitNumbers(h.library.search('failed').hits)).toEqual([])
    expect(
      harness
        .raw(h.path)
        .prepare('SELECT length(text) FROM transcripts WHERE recording_id = ?')
        .pluck()
        .get(id(15)),
    ).toBe(0)
  })

  it('pages a result that covers most of the library, without repeats or gaps', async () => {
    const h = await harness.openSeeded()

    const everything = h.library.search('the', { limit: 100 })
    const pages = [0, 4, 8].map((offset) => h.library.search('the', { limit: 4, offset }))

    // The word "the" is in the 11 English transcripts that were not deleted.
    expect(everything.hits).toHaveLength(11)
    expect(everything.hasMore).toBe(false)
    expect(pages.map((page) => page.hits.length)).toEqual([4, 4, 3])
    expect(pages.map((page) => page.hasMore)).toEqual([true, true, false])
    expect(pages.flatMap((page) => hitNumbers(page.hits))).toEqual(hitNumbers(everything.hits))
  })
})

describe('changing the seeded library through the service', () => {
  it('finds the transcript that is added to a recording that had none', async () => {
    const h = await harness.openSeeded()
    expect(hitNumbers(h.library.search('zeppelin').hits)).toEqual([])

    h.library.saveTranscript(id(6), {
      model: 'base',
      language: 'en',
      segments: [{ startMs: 0, endMs: 2_000, text: 'We watched a zeppelin over the lake.' }],
    })

    expect(hitNumbers(h.library.search('zeppelin').hits)).toEqual([6])
    expect(h.library.search('zeppelin').hits[0]?.recording.status).toBe('missing')
  })

  it('stops finding a recording that is deleted, and the others stay', async () => {
    const h = await harness.openSeeded()

    h.library.deleteRecording(id(4))

    expect(hitNumbers(h.library.search('lancamento').hits).sort((a, b) => a - b)).toEqual([7, 13])
    expect(hitNumbers(h.library.search('orcamento').hits)).toEqual([10])
    expect(h.library.info()).toMatchObject({ recordings: 18, transcripts: 17 })
  })

  it('finishes the recording that was in progress', async () => {
    const h = await harness.openSeeded()

    const done = h.library.updateRecording(id(20), {
      status: 'finalized',
      durationMs: 123_000,
      fileSize: 9_876_543,
      filePath: '/home/keyrec-test/Videos/KEYREC/2026-11/KEYREC_2026-11-27_12-00-00/video.webm',
    })

    expect(done).toMatchObject({ status: 'finalized', durationMs: 123_000, fileSize: 9_876_543 })
    expect(numbers(h.library.listRecordings({ status: ['recording'] }).items)).toEqual([])
  })

  it('refuses to register a file that a recording of the seed has', async () => {
    const h = await harness.openSeeded()

    expect(() =>
      h.library.createRecording({
        filePath: '/home/keyrec-test/Videos/KEYREC/2026-09/KEYREC_2026-09-02_09-00-00/video.webm',
      }),
    ).toThrow(expect.objectContaining({ code: 'SQLITE_CONSTRAINT_UNIQUE' }))
    // The file of the deleted recording is free.
    expect(
      h.library.createRecording({
        filePath: '/home/keyrec-test/Videos/KEYREC/2026-11/KEYREC_2026-11-20_10-00-00/video.webm',
      }).status,
    ).toBe('finalized')
  })
})
