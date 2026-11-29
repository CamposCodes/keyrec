import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ZodError } from 'zod'
import type { SearchHit } from '../../../src/main/services/library'
import { MAX_QUERY_WORDS } from '../../../src/main/services/library/search'
import { CLOCK_START, useLibraryHarness, type Harness } from './helpers'

// The full-text search of the library (STO-02) on a real database: what a person can type, what
// comes back, in which order, and that nothing they type can break the query. The seeded data is
// searched in seed.test.ts.

const harness = useLibraryHarness()

interface Talk {
  title: string
  text: string
  createdAt?: number
  status?: 'recording' | 'finalized' | 'missing'
}

/** Adds a recording with a transcript that says `text`. */
function add(h: Harness, talk: Talk): string {
  const recording = h.library.createRecording({
    filePath: h.file(join(talk.title, 'video.webm')),
    title: talk.title,
    createdAt: talk.createdAt ?? CLOCK_START,
    status: talk.status ?? 'finalized',
  })
  h.library.saveTranscript(recording.id, {
    model: 'base',
    language: 'en',
    segments: [{ startMs: 0, endMs: 1_000, text: talk.text }],
  })
  return recording.id
}

const titles = (hits: readonly SearchHit[]): string[] => hits.map((hit) => hit.recording.title)

/** The quotation of a hit as one string, and the words that are marked in it. */
const quote = (hit: SearchHit | undefined): string =>
  hit?.snippet.map((part) => part.text).join('') ?? ''
const marked = (hit: SearchHit | undefined): string[] =>
  hit?.snippet.filter((part) => part.match).map((part) => part.text) ?? []

describe('what is found', () => {
  it('finds the recordings whose transcript has the word, whatever the case', async () => {
    const h = await harness.open()
    add(h, { title: 'launch', text: 'The launch budget was approved.' })
    add(h, { title: 'other', text: 'Nothing about money here.' })

    expect(titles(h.library.search('budget').hits)).toEqual(['launch'])
    expect(titles(h.library.search('BuDgEt').hits)).toEqual(['launch'])
    expect(titles(h.library.search('  budget  ').hits)).toEqual(['launch'])
  })

  it('does not care about accents, in the query or in the text', async () => {
    const h = await harness.open()
    add(h, { title: 'pt', text: 'Vamos falar do lançamento e do orçamento, com um café.' })
    add(h, { title: 'plain', text: 'We drink cafe and talk about the launch.' })

    expect(titles(h.library.search('lancamento').hits)).toEqual(['pt'])
    expect(titles(h.library.search('LANÇAMENTO').hits)).toEqual(['pt'])
    expect(titles(h.library.search('orcamento').hits)).toEqual(['pt'])
    expect(titles(h.library.search('café').hits).sort()).toEqual(['plain', 'pt'])
    expect(titles(h.library.search('cafe').hits).sort()).toEqual(['plain', 'pt'])
  })

  it('takes the last word as the beginning of a word, and only the last', async () => {
    const h = await harness.open()
    add(h, { title: 'a', text: 'The launch budget and the finance team.' })

    expect(titles(h.library.search('budg').hits)).toEqual(['a'])
    expect(titles(h.library.search('finance budg').hits)).toEqual(['a'])
    // "budg" is not a word of the text, so it does not match when it is not the last word.
    expect(titles(h.library.search('budg finance').hits)).toEqual([])
    expect(titles(h.library.search('budgets').hits)).toEqual([])
  })

  it('wants every word, anywhere in the transcript, in any order', async () => {
    const h = await harness.open()
    add(h, {
      title: 'both',
      text: 'Bom dia. O orçamento está aprovado. Mais tarde falamos do lançamento.',
    })
    add(h, { title: 'one', text: 'Só o orçamento foi discutido.' })

    expect(titles(h.library.search('orçamento lançamento').hits)).toEqual(['both'])
    expect(titles(h.library.search('lançamento orçamento').hits)).toEqual(['both'])
    expect(titles(h.library.search('orçamento').hits).sort()).toEqual(['both', 'one'])
    expect(titles(h.library.search('orçamento inexistente').hits)).toEqual([])
  })

  it('finds a word with an apostrophe or a hyphen, in the form it was said', async () => {
    const h = await harness.open()
    add(h, { title: 'a', text: "I don't think we should re-use the well-known screens." })

    expect(titles(h.library.search("don't").hits)).toEqual(['a'])
    expect(titles(h.library.search('re-use').hits)).toEqual(['a'])
    expect(titles(h.library.search('well-known').hits)).toEqual(['a'])
    expect(titles(h.library.search('well known').hits)).toEqual(['a'])
    expect(titles(h.library.search('reuse').hits)).toEqual([])
  })

  it('finds numbers and mixed words', async () => {
    const h = await harness.open()
    add(h, { title: 'a', text: 'In Q4 of 2026 the roadmap grew by 42 items.' })

    expect(titles(h.library.search('Q4').hits)).toEqual(['a'])
    expect(titles(h.library.search('2026').hits)).toEqual(['a'])
    expect(titles(h.library.search('42 items').hits)).toEqual(['a'])
  })

  it('looks at no more than the first words of a long query', async () => {
    const h = await harness.open()
    const words = Array.from({ length: MAX_QUERY_WORDS }, (_, n) => `word${n}`)
    add(h, { title: 'a', text: words.join(' ') })

    expect(titles(h.library.search(`${words.join(' ')} thirteenth absent`).hits)).toEqual(['a'])
  })

  it('does not find a recording that is deleted, and finds one whose file is missing', async () => {
    const h = await harness.open()
    const gone = add(h, { title: 'gone', text: 'obsolete notes' })
    add(h, { title: 'lost', text: 'obsolete notes about a lost file', status: 'missing' })
    add(h, { title: 'live', text: 'obsolete notes', status: 'recording' })
    h.library.deleteRecording(gone)

    const hits = h.library.search('obsolete').hits

    expect(titles(hits).sort()).toEqual(['live', 'lost'])
    expect(hits.find((hit) => hit.recording.title === 'lost')?.recording.status).toBe('missing')
  })

  it('says nothing for a word that nobody said, and for an empty library', async () => {
    const h = await harness.open()

    expect(h.library.search('anything')).toEqual({ hits: [], hasMore: false })

    add(h, { title: 'a', text: 'some words' })
    expect(h.library.search('absent')).toEqual({ hits: [], hasMore: false })
  })
})

describe('what a person can type', () => {
  it.each([
    '',
    '   ',
    '?!',
    '"',
    '""',
    '-',
    '*',
    '()',
    '^',
    ':',
    '...',
    '\u0000',
    '\n\t',
    '(',
    '"unbalanced',
    'AND',
    'OR',
    'NOT',
    'NEAR',
    'NEAR(a b)',
    'a AND',
    'OR a',
    'title:foo',
    'text:budget',
    '-budget',
    '^budget',
    'budget*',
    'bud*get',
    '(budget OR finance)',
    '{text}: budget',
    "'; DROP TABLE recordings; --",
    '"; DROP TABLE recordings; --',
    'x'.repeat(5_000),
    '\u{1F600} \u{1F680}',
  ])('does not throw for %j', async (query) => {
    const h = await harness.open()
    add(h, { title: 'a', text: 'The budget AND the finance, OR not NEAR here.' })

    expect(() => h.library.search(query)).not.toThrow()
    expect(h.library.info().recordings).toBe(1)
  })

  it('finds nothing when the text has no word in it', async () => {
    const h = await harness.open()
    add(h, { title: 'a', text: 'The budget is approved.' })

    for (const query of ['', '   ', '?!', '"', '-', '*', '()', '...']) {
      expect(h.library.search(query), JSON.stringify(query)).toEqual({ hits: [], hasMore: false })
    }
  })

  it('searches for operators as the words they are', async () => {
    const h = await harness.open()
    add(h, {
      title: 'words',
      text: 'The words AND, OR, NOT and NEAR are operators in some engines.',
    })
    add(h, { title: 'plain', text: 'A budget and a plan, or nothing.' })
    add(h, { title: 'colon', text: 'The text budget grew.' })

    expect(titles(h.library.search('AND').hits).sort()).toEqual(['plain', 'words'])
    expect(titles(h.library.search('near').hits)).toEqual(['words'])
    // Not "budget AND finance" as a boolean, but the three words, all of which have to be there.
    expect(titles(h.library.search('budget AND plan').hits)).toEqual(['plain'])
    expect(titles(h.library.search('budget OR finance').hits)).toEqual([])
    // A minus, a caret and a star mean nothing: they are not words, and the word is still searched.
    expect(titles(h.library.search('-budget').hits).sort()).toEqual(['colon', 'plain'])
    expect(titles(h.library.search('^budget').hits).sort()).toEqual(['colon', 'plain'])
    expect(titles(h.library.search('budget*').hits).sort()).toEqual(['colon', 'plain'])
    // A column filter is not one either: `text:budget` is the two words, next to each other, as in
    // "don't" (the colon splits them like an apostrophe does).
    expect(titles(h.library.search('text:budget').hits)).toEqual(['colon'])
  })

  it('keeps the quotes a person types out of the query language', async () => {
    const h = await harness.open()
    add(h, { title: 'a', text: 'He said "ship it" and left.' })

    expect(titles(h.library.search('"ship it"').hits)).toEqual(['a'])
    expect(titles(h.library.search('ship" it').hits)).toEqual(['a'])
    expect(titles(h.library.search('"ship').hits)).toEqual(['a'])
  })

  it('does not run what looks like SQL', async () => {
    const h = await harness.open()
    add(h, { title: 'a', text: 'Robert has a table of students.' })

    h.library.search("Robert'); DROP TABLE recordings;--")

    expect(h.library.info().recordings).toBe(1)
  })
})

describe('the order and the pages', () => {
  it('puts the best match first: a word said often in a short talk before one said once in a long one', async () => {
    const h = await harness.open()
    add(h, {
      title: 'once-in-long',
      text: `budget ${'filler words about other things '.repeat(40)}`,
    })
    add(h, { title: 'often-in-short', text: 'budget budget budget budget' })
    add(h, { title: 'twice', text: 'The budget is large, the budget is real, and that is all.' })

    expect(titles(h.library.search('budget').hits)).toEqual([
      'often-in-short',
      'twice',
      'once-in-long',
    ])
  })

  it('puts the newer recording first among equal matches, and the larger id first among equal times', async () => {
    const h = await harness.open()
    const text = 'exactly the same words'
    add(h, { title: 'older', text, createdAt: 100 })
    add(h, { title: 'newer', text, createdAt: 300 })
    add(h, { title: 'middle-a', text, createdAt: 200 })
    add(h, { title: 'middle-b', text, createdAt: 200 })

    expect(titles(h.library.search('same').hits)).toEqual([
      'newer',
      'middle-b',
      'middle-a',
      'older',
    ])
  })

  it('pages, says whether there is another page, and does not repeat or skip a recording', async () => {
    const h = await harness.open()
    for (let n = 1; n <= 5; n += 1)
      add(h, { title: `talk-${n}`, text: 'shared topic', createdAt: n })

    const first = h.library.search('topic', { limit: 2 })
    const second = h.library.search('topic', { limit: 2, offset: 2 })
    const third = h.library.search('topic', { limit: 2, offset: 4 })
    const beyond = h.library.search('topic', { limit: 2, offset: 6 })

    expect(titles(first.hits)).toEqual(['talk-5', 'talk-4'])
    expect(first.hasMore).toBe(true)
    expect(titles(second.hits)).toEqual(['talk-3', 'talk-2'])
    expect(second.hasMore).toBe(true)
    expect(titles(third.hits)).toEqual(['talk-1'])
    expect(third.hasMore).toBe(false)
    expect(beyond).toEqual({ hits: [], hasMore: false })
  })

  it('says there is no more when the page is exactly the rest', async () => {
    const h = await harness.open()
    for (let n = 1; n <= 4; n += 1)
      add(h, { title: `talk-${n}`, text: 'shared topic', createdAt: n })

    expect(h.library.search('topic', { limit: 4 }).hasMore).toBe(false)
    expect(h.library.search('topic', { limit: 3 }).hasMore).toBe(true)
    expect(h.library.search('topic', { limit: 2, offset: 2 }).hasMore).toBe(false)
  })

  it('gives 20 results by default, and refuses a limit that is out of range', async () => {
    const h = await harness.open()
    for (let n = 1; n <= 25; n += 1)
      add(h, { title: `talk-${n}`, text: 'shared topic', createdAt: n })

    const page = h.library.search('topic')

    expect(page.hits).toHaveLength(20)
    expect(page.hasMore).toBe(true)
    expect(() => h.library.search('topic', { limit: 0 })).toThrow(ZodError)
    expect(() => h.library.search('topic', { limit: 101 })).toThrow(ZodError)
    expect(() => h.library.search('topic', { offset: -1 })).toThrow(ZodError)
  })
})

describe('what a result holds', () => {
  it('gives the whole recording, with the facts of its transcript', async () => {
    const h = await harness.open()
    const id = add(h, { title: 'talk', text: 'a few words about zeppelins' })

    const [hit] = h.library.search('zeppelins').hits

    expect(hit?.recording).toEqual(h.library.getRecording(id))
    expect(hit?.recording.transcript).toMatchObject({ model: 'base', language: 'en', wordCount: 5 })
  })

  it('quotes the transcript and marks the words that matched, as they are written there', async () => {
    const h = await harness.open()
    add(h, { title: 'pt', text: 'Vamos falar do lançamento do produto.' })

    const [hit] = h.library.search('lancamento').hits

    expect(marked(hit)).toEqual(['lançamento'])
    expect(quote(hit)).toBe('Vamos falar do lançamento do produto.')
    expect(hit?.snippet).toEqual([
      { text: 'Vamos falar do ', match: false },
      { text: 'lançamento', match: true },
      { text: ' do produto.', match: false },
    ])
  })

  it('marks every word of the query that it shows, and the ones that begin a word', async () => {
    const h = await harness.open()
    add(h, { title: 'a', text: 'The budget for hiring was approved by finance.' })

    const [hit] = h.library.search('hiring budg').hits

    expect(marked(hit).sort()).toEqual(['budget', 'hiring'])
  })

  it('quotes the passage that matches, with an ellipsis where it cut, when the transcript is long', async () => {
    const h = await harness.open()
    const before = 'filler '.repeat(150)
    const after = ' padding'.repeat(150)
    add(h, { title: 'long', text: `${before}the unique zeppelin appeared${after}` })

    const [hit] = h.library.search('zeppelin').hits
    const text = quote(hit)

    expect(marked(hit)).toEqual(['zeppelin'])
    expect(text).toContain('the unique zeppelin appeared')
    expect(text.startsWith('…')).toBe(true)
    expect(text.endsWith('…')).toBe(true)
    expect(text.length).toBeLessThan(300)
  })

  it('gives text, not markup: a transcript with HTML in it comes back as it is', async () => {
    const h = await harness.open()
    add(h, {
      title: 'html',
      text: 'Say <script>alert(1)</script> and the word zeppelin &amp; more',
    })

    const [hit] = h.library.search('zeppelin').hits

    expect(quote(hit)).toBe('Say <script>alert(1)</script> and the word zeppelin &amp; more')
    expect(marked(hit)).toEqual(['zeppelin'])
  })

  it('pairs each recording with its own passage when several match', async () => {
    const h = await harness.open()
    const unique = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot']
    for (const [index, word] of unique.entries()) {
      add(h, { title: `talk-${word}`, text: `common phrase then ${word}`, createdAt: index })
    }
    // Recordings with no match in between, so that the ids of the matching ones are not consecutive.
    add(h, { title: 'no-match', text: 'something else entirely', createdAt: 99 })

    const { hits } = h.library.search('common')

    expect(hits).toHaveLength(unique.length)
    for (const hit of hits) {
      const word = hit.recording.title.replace('talk-', '')
      expect(quote(hit), hit.recording.title).toBe(`common phrase then ${word}`)
      expect(marked(hit)).toEqual(['common'])
    }
  })

  it('finds the transcript of a recording that came before others in the database', async () => {
    const h = await harness.open()
    // Recordings whose ids sort the other way from their transcripts' ids.
    h.library.createRecording({
      id: 'zzz-first-made',
      filePath: h.file('1.webm'),
      title: 'made first',
    })
    h.library.createRecording({
      id: 'aaa-made-last',
      filePath: h.file('2.webm'),
      title: 'made last',
    })
    h.library.saveTranscript('zzz-first-made', {
      model: 'base',
      segments: [{ startMs: 0, endMs: 1, text: 'the first one' }],
    })
    h.library.saveTranscript('aaa-made-last', {
      model: 'base',
      segments: [{ startMs: 0, endMs: 1, text: 'the last one' }],
    })

    expect(quote(h.library.search('first').hits[0])).toBe('the first one')
    expect(h.library.search('first').hits).toHaveLength(1)
    expect(quote(h.library.search('last').hits[0])).toBe('the last one')
    expect(h.library.search('last').hits).toHaveLength(1)
  })
})
