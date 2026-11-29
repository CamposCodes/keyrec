import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ZodError } from 'zod'
import type { NewSegment, Recording } from '../../../src/main/services/library'
import { CLOCK_START, useLibraryHarness, type Harness } from './helpers'

// The transcripts of the library (STO-02): what is stored when a transcript is saved, how it is
// replaced and removed, and that the search index follows every change. The search itself is in
// search.test.ts.

const harness = useLibraryHarness()

async function openStill(): Promise<Harness> {
  return harness.open({ now: () => CLOCK_START })
}

function make(h: Harness, name: string): Recording {
  return h.library.createRecording({ filePath: h.file(join(name, 'video.webm')), title: name })
}

function seg(text: string, startMs = 0, endMs = 1_000): NewSegment {
  return { startMs, endMs, text }
}

/** What the index finds for `word`, as the titles of the recordings. */
function found(h: Harness, word: string): string[] {
  return h.library.search(word).hits.map((hit) => hit.recording.title)
}

/** The text that is stored for a recording: what the search index reads. */
function storedText(h: Harness, recordingId: string): unknown {
  return harness
    .raw(h.path)
    .prepare('SELECT text FROM transcripts WHERE recording_id = ?')
    .pluck()
    .get(recordingId)
}

describe('saveTranscript', () => {
  it('stores the facts of the run and counts its words', async () => {
    const h = await openStill()
    const recording = make(h, 'talk')

    const info = h.library.saveTranscript(recording.id, {
      model: 'small',
      language: 'pt',
      jsonPath: h.file('talk/transcript.json'),
      createdAt: 1_700_000_000_000,
      segments: [seg('Bom dia a todos.', 0, 2_000), seg('Vamos começar.', 2_000, 4_321)],
    })

    expect(info).toEqual({
      recordingId: recording.id,
      status: 'done',
      model: 'small',
      language: 'pt',
      durationMs: 4_321,
      wordCount: 6,
      createdAt: 1_700_000_000_000,
      jsonPath: h.file('talk/transcript.json'),
      error: null,
    })
    expect(h.library.getTranscriptInfo(recording.id)).toEqual(info)
    expect(h.library.getRecording(recording.id)?.transcript).toEqual(info)
  })

  it('has the time of the call, no language and no path when it is not told', async () => {
    const h = await openStill()
    const recording = make(h, 'bare')

    const info = h.library.saveTranscript(recording.id, { model: 'tiny', segments: [seg('one')] })

    expect(info).toMatchObject({
      createdAt: CLOCK_START,
      language: null,
      jsonPath: null,
      error: null,
    })
  })

  it('takes the duration it is given, rounded, and otherwise the end of the last segment', async () => {
    const h = await openStill()
    const given = make(h, 'given')
    const derived = make(h, 'derived')

    const a = h.library.saveTranscript(given.id, {
      model: 'base',
      durationMs: 90_000.6,
      segments: [seg('x', 0, 5)],
    })
    const b = h.library.saveTranscript(derived.id, {
      model: 'base',
      segments: [seg('x', 0, 1_000.4), seg('y', 1_000, 7_654.5), seg('z', 8_000, 8_000)],
    })

    expect(a?.durationMs).toBe(90_001)
    expect(b?.durationMs).toBe(8_000)
  })

  it('joins the segments into one line of text, with no blanks that were not there', async () => {
    const h = await openStill()
    const recording = make(h, 'clean')

    h.library.saveTranscript(recording.id, {
      model: 'base',
      segments: [
        seg('  Hello   there,\n how are\tyou?  '),
        seg(''),
        seg('   \u0000\u0007  '),
        seg('Fine,\u{a0}thanks.'),
      ],
    })

    expect(storedText(h, recording.id)).toBe('Hello there, how are you? Fine, thanks.')
    expect(h.library.getTranscriptInfo(recording.id)?.wordCount).toBe(7)
  })

  it('cuts a segment that is longer than 2000 characters', async () => {
    const h = await openStill()
    const recording = make(h, 'long')

    h.library.saveTranscript(recording.id, {
      model: 'base',
      segments: [seg('word '.repeat(1_000))],
    })

    expect(String(storedText(h, recording.id)).length).toBeLessThanOrEqual(2_000)
    expect(h.library.getTranscriptInfo(recording.id)?.wordCount).toBeLessThanOrEqual(400)
  })

  it('cannot be made to mark a match: the characters that mark one are removed from the text', async () => {
    const h = await openStill()
    const recording = make(h, 'forged')

    h.library.saveTranscript(recording.id, {
      model: 'base',
      segments: [seg('a fake \u0002match\u0003 and the real zeppelin')],
    })

    const [hit] = h.library.search('zeppelin').hits
    expect(hit?.snippet.filter((part) => part.match).map((part) => part.text)).toEqual(['zeppelin'])
    expect(hit?.snippet.map((part) => part.text).join('')).toBe(
      'a fake match and the real zeppelin',
    )
  })

  it('takes the Transcript of TRX-03 as it is, and drops what the library does not keep', async () => {
    const h = await openStill()
    const recording = make(h, 'trx')
    const transcript = {
      version: 1,
      recordingId: recording.id,
      model: 'base',
      language: 'en',
      detectedLanguageProb: 0.97,
      translated: false,
      durationMs: 3_000,
      createdAt: '2026-11-28T12:00:00.000Z',
      segments: [
        {
          id: 0,
          startMs: 0,
          endMs: 1_500,
          text: ' Hello',
          words: [{ text: 'Hello', startMs: 0, endMs: 900, p: 0.9 }],
        },
        { id: 1, startMs: 1_500, endMs: 3_000, text: ' world', speaker: 'me' },
      ],
    }

    const info = h.library.saveTranscript(recording.id, {
      model: transcript.model,
      language: transcript.language,
      durationMs: transcript.durationMs,
      createdAt: Date.parse(transcript.createdAt),
      segments: transcript.segments,
    })

    expect(info).toMatchObject({ model: 'base', language: 'en', durationMs: 3_000, wordCount: 2 })
    expect(storedText(h, recording.id)).toBe('Hello world')
  })

  it('replaces the transcript it had, and the index forgets the old words', async () => {
    const h = await openStill()
    const recording = make(h, 'again')
    h.library.saveTranscript(recording.id, {
      model: 'tiny',
      segments: [seg('the first version mentions aardvark')],
    })
    expect(found(h, 'aardvark')).toEqual(['again'])

    const second = h.library.saveTranscript(recording.id, {
      model: 'large',
      language: 'en',
      segments: [seg('the second version mentions platypus')],
    })

    expect(second).toMatchObject({ model: 'large', language: 'en', wordCount: 5 })
    expect(found(h, 'aardvark')).toEqual([])
    expect(found(h, 'platypus')).toEqual(['again'])
    expect(h.library.info().transcripts).toBe(1)
    expect(h.library.listHistory().map((entry) => entry.event)).toEqual([
      'transcript.saved',
      'transcript.saved',
      'recording.created',
    ])
  })

  it('stores a failed run with its code, no text, and nothing to find', async () => {
    const h = await openStill()
    const recording = make(h, 'failed')

    const info = h.library.saveTranscript(recording.id, {
      model: 'base',
      status: 'error',
      error: 'TRX_E_WHISPER_FAILED',
      segments: [],
    })

    expect(info).toMatchObject({
      status: 'error',
      error: 'TRX_E_WHISPER_FAILED',
      wordCount: 0,
      durationMs: 0,
    })
    expect(storedText(h, recording.id)).toBe('')
    expect(h.library.listHistory()[0]).toMatchObject({
      event: 'transcript.failed',
      meta: { model: 'base', words: 0 },
    })
  })

  it('stores a silent recording: done, with no words', async () => {
    const h = await openStill()
    const recording = make(h, 'silent')

    const info = h.library.saveTranscript(recording.id, { model: 'base', segments: [] })

    expect(info).toMatchObject({ status: 'done', wordCount: 0, durationMs: 0 })
  })

  it('answers undefined, and stores nothing, for a recording that is not there or was deleted', async () => {
    const h = await openStill()
    const gone = make(h, 'gone')
    h.library.deleteRecording(gone.id)

    expect(
      h.library.saveTranscript('nope', { model: 'base', segments: [seg('hello')] }),
    ).toBeUndefined()
    expect(
      h.library.saveTranscript(gone.id, { model: 'base', segments: [seg('hello')] }),
    ).toBeUndefined()
    expect(h.library.info().transcripts).toBe(0)
  })

  it('refuses what a caller must not send, and keeps the transcript it had', async () => {
    const h = await openStill()
    const recording = make(h, 'keep')
    h.library.saveTranscript(recording.id, { model: 'base', segments: [seg('original words')] })

    const bad: unknown[] = [
      { model: '', segments: [] },
      { model: 'base' },
      { model: 'base', segments: 'text' },
      { model: 'base', segments: [{ startMs: -1, endMs: 5, text: 'x' }] },
      { model: 'base', segments: [{ startMs: 0, endMs: Number.POSITIVE_INFINITY, text: 'x' }] },
      { model: 'base', segments: [{ startMs: 0, endMs: 5 }] },
      { model: 'base', error: 'TRX_E_WHISPER_FAILED', segments: [] },
      { model: 'base', status: 'error', segments: [seg('text of a run that failed')] },
      { model: 'base', status: 'running', segments: [] },
      { model: 'base', jsonPath: 'relative/transcript.json', segments: [] },
      { model: 'base', language: '', segments: [] },
    ]
    for (const input of bad) {
      expect(
        () => h.library.saveTranscript(recording.id, input as never),
        JSON.stringify(input),
      ).toThrow(ZodError)
    }

    expect(storedText(h, recording.id)).toBe('original words')
  })

  it('refuses more text than a talk can have', async () => {
    const h = await openStill()
    const recording = make(h, 'huge')
    const segments = Array.from({ length: 5_001 }, () => seg('x'.repeat(1_999)))

    expect(() => h.library.saveTranscript(recording.id, { model: 'base', segments })).toThrow(
      RangeError,
    )
    expect(h.library.getTranscriptInfo(recording.id)).toBeUndefined()
  })
})

describe('getTranscriptInfo and deleteTranscript', () => {
  it('says undefined when there is no transcript, or the recording was deleted', async () => {
    const h = await openStill()
    const bare = make(h, 'bare')
    const gone = make(h, 'gone')
    h.library.saveTranscript(gone.id, { model: 'base', segments: [seg('x')] })
    h.library.deleteRecording(gone.id)

    expect(h.library.getTranscriptInfo(bare.id)).toBeUndefined()
    expect(h.library.getTranscriptInfo(gone.id)).toBeUndefined()
    expect(h.library.getTranscriptInfo('nope')).toBeUndefined()
  })

  it('removes the transcript and its search entries, once', async () => {
    const h = await openStill()
    const recording = make(h, 'drop')
    h.library.saveTranscript(recording.id, { model: 'base', segments: [seg('some zeppelin text')] })
    expect(found(h, 'zeppelin')).toEqual(['drop'])

    expect(h.library.deleteTranscript(recording.id)).toBe(true)
    expect(h.library.deleteTranscript(recording.id)).toBe(false)
    expect(h.library.deleteTranscript('nope')).toBe(false)

    expect(found(h, 'zeppelin')).toEqual([])
    expect(h.library.getRecording(recording.id)?.transcript).toBeNull()
    expect(
      h.library.listHistory().filter((entry) => entry.event === 'transcript.deleted'),
    ).toHaveLength(1)
  })
})

describe('the search index', () => {
  it('is whole after a mix of saves, replacements, deletions and purges', async () => {
    const h = await harness.open()
    const recordings = ['a', 'b', 'c', 'd', 'e'].map((name) => make(h, name))
    for (const [index, recording] of recordings.entries()) {
      h.library.saveTranscript(recording.id, {
        model: 'base',
        segments: [seg(`transcript number ${index} about subject${index} and shared words`)],
      })
    }
    h.library.saveTranscript(recordings[0]?.id ?? '', {
      model: 'base',
      segments: [seg('replaced text')],
    })
    h.library.deleteTranscript(recordings[1]?.id ?? '')
    h.library.deleteRecording(recordings[2]?.id ?? '')
    h.library.deleteRecording(recordings[3]?.id ?? '', { purge: true })

    const db = harness.raw(h.path)
    // FTS5's own check, which also compares the index with the table it indexes.
    expect(() => {
      db.exec("INSERT INTO transcripts_fts (transcripts_fts, rank) VALUES ('integrity-check', 1)")
    }).not.toThrow()
    expect(found(h, 'subject4')).toEqual(['e'])
    expect(found(h, 'shared')).toEqual(['e'])
    expect(found(h, 'subject1')).toEqual([])
    expect(found(h, 'subject2')).toEqual([])
    expect(found(h, 'subject3')).toEqual([])
    expect(found(h, 'replaced')).toEqual(['a'])
    expect(found(h, 'subject0')).toEqual([])
  })

  it('has no entry for a transcript that a cascade removed', async () => {
    const h = await harness.open()
    const recording = make(h, 'cascade')
    h.library.saveTranscript(recording.id, { model: 'base', segments: [seg('findable zeppelin')] })

    // Straight SQL, around the service: the foreign key removes the transcript, the trigger the entry.
    const db = harness.raw(h.path)
    db.pragma('foreign_keys = ON')
    db.prepare('DELETE FROM recordings WHERE id = ?').run(recording.id)

    expect(found(h, 'zeppelin')).toEqual([])
    expect(() => {
      db.exec("INSERT INTO transcripts_fts (transcripts_fts, rank) VALUES ('integrity-check', 1)")
    }).not.toThrow()
  })

  it('follows a change of the text that was made around the service', async () => {
    const h = await harness.open()
    const recording = make(h, 'edited')
    h.library.saveTranscript(recording.id, { model: 'base', segments: [seg('before the edit')] })

    const db = harness.raw(h.path)
    db.prepare("UPDATE transcripts SET text = 'after the change' WHERE recording_id = ?").run(
      recording.id,
    )
    db.prepare("UPDATE transcripts SET json_path = '/somewhere.json' WHERE recording_id = ?").run(
      recording.id,
    )

    expect(found(h, 'before')).toEqual([])
    expect(found(h, 'change')).toEqual(['edited'])
    expect(() => {
      db.exec("INSERT INTO transcripts_fts (transcripts_fts, rank) VALUES ('integrity-check', 1)")
    }).not.toThrow()
  })
})

describe('the history', () => {
  it('lists the newest entries first, and the entries of one recording', async () => {
    const h = await harness.open()
    const a = make(h, 'a')
    const b = make(h, 'b')
    h.library.recordEvent('retention.trashed', a.id, { files: 2 })
    h.library.recordEvent('reconcile.run')

    const all = h.library.listHistory()
    const ofA = h.library.listHistory({ recordingId: a.id })

    expect(all.map((entry) => entry.event)).toEqual([
      'reconcile.run',
      'retention.trashed',
      'recording.created',
      'recording.created',
    ])
    expect(all[0]).toMatchObject({ recordingId: null, meta: null })
    expect(all[1]).toMatchObject({ recordingId: a.id, meta: { files: 2 } })
    expect(ofA.map((entry) => entry.event)).toEqual(['retention.trashed', 'recording.created'])
    expect(h.library.listHistory({ recordingId: b.id })).toHaveLength(1)
    expect(h.library.listHistory({ limit: 2 })).toHaveLength(2)
    expect(all.map((entry) => entry.id)).toEqual([4, 3, 2, 1])
    expect(all[0]?.ts).toBeGreaterThan(all[3]?.ts ?? Number.POSITIVE_INFINITY)
  })

  it('refuses an event that is not dotted lower case words, and a meta that is too big', async () => {
    const h = await openStill()
    const recording = make(h, 'a')

    for (const event of [
      '',
      'Retention.Trashed',
      'two words',
      'a..b',
      '.a',
      'a.',
      '1a',
      'x'.repeat(65),
    ]) {
      expect(() => {
        h.library.recordEvent(event, recording.id)
      }, JSON.stringify(event)).toThrow(ZodError)
    }
    expect(() => {
      h.library.recordEvent('some.event', recording.id, { blob: 'x'.repeat(5_000) })
    }).toThrow(RangeError)
    expect(h.library.listHistory()).toHaveLength(1)
  })

  it('refuses an entry about a recording that does not exist', async () => {
    const h = await openStill()

    expect(() => {
      h.library.recordEvent('some.event', 'nope')
    }).toThrow(expect.objectContaining({ code: 'SQLITE_CONSTRAINT_FOREIGNKEY' }))
  })

  it('shows no meta for what is not an object', async () => {
    const h = await openStill()
    harness
      .raw(h.path)
      .prepare(
        "INSERT INTO history (ts, event, meta_json) VALUES (1, 'x.y', '[1,2]'), (2, 'x.z', '\"text\"')",
      )
      .run()

    expect(h.library.listHistory().map((entry) => entry.meta)).toEqual([null, null])
  })

  it('refuses a limit that is out of range', async () => {
    const h = await openStill()

    expect(() => h.library.listHistory({ limit: 0 })).toThrow(ZodError)
    expect(() => h.library.listHistory({ limit: 1_001 })).toThrow(ZodError)
    expect(() => h.library.listHistory({ recordingId: '../x' })).toThrow(ZodError)
  })
})
