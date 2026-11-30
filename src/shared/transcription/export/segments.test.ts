import { describe, expect, it } from 'vitest'
import type { Segment } from '../types'
import { PARAGRAPH_GAP_MS, buildParagraphs, spokenSegments } from './segments'
import { makeSegment } from './transcript.testkit'

// The segments as the exporters read them, and the paragraphs of the text and Markdown exports
// (TRX-08).

describe('spokenSegments', () => {
  it('drops the segments that have no text once it is cleaned', () => {
    const segments = [
      makeSegment(0, 1000, 'Olá'),
      makeSegment(1000, 2000, ' \n\t '),
      makeSegment(2000, 3000, ''),
      makeSegment(3000, 4000, '\u{0}\u{feff}'),
    ]

    expect(spokenSegments(segments).map((segment) => segment.text)).toEqual(['Olá'])
  })

  it('cleans the text', () => {
    const [segment] = spokenSegments([makeSegment(0, 1000, '  um\n dois\u{0} ')])

    expect(segment?.text).toBe('um dois')
  })

  it('puts the segments in the order of their start, and keeps the order of two that start together', () => {
    const segments = [
      makeSegment(5000, 6000, 'c'),
      makeSegment(0, 1000, 'a1'),
      makeSegment(0, 2000, 'a2'),
      makeSegment(2000, 3000, 'b'),
    ]

    expect(spokenSegments(segments).map((segment) => segment.text)).toEqual(['a1', 'a2', 'b', 'c'])
  })

  it('does not change what it is given', () => {
    const segments: Segment[] = [makeSegment(5000, 6000, ' b '), makeSegment(0, 1000, ' a ')]
    const before = structuredClone(segments)

    spokenSegments(segments)

    expect(segments).toEqual(before)
  })

  it('keeps the other fields of a segment', () => {
    const words = [{ text: 'a', startMs: 0, endMs: 10, p: 0.5 }]
    const [segment] = spokenSegments([makeSegment(0, 10, 'a', { speaker: 'me', words, id: 7 })])

    expect(segment).toEqual({ id: 7, startMs: 0, endMs: 10, text: 'a', speaker: 'me', words })
  })
})

describe('buildParagraphs', () => {
  it('joins segments that follow each other into one paragraph', () => {
    const paragraphs = buildParagraphs([
      makeSegment(0, 2000, 'Olá, pessoal.'),
      makeSegment(2000, 4000, 'Vamos começar.'),
      makeSegment(4500, 6000, 'Primeiro ponto.'),
    ])

    expect(paragraphs).toEqual([
      {
        startMs: 0,
        endMs: 6000,
        speaker: undefined,
        text: 'Olá, pessoal. Vamos começar. Primeiro ponto.',
      },
    ])
  })

  it('starts a new paragraph at a pause of 2 s or more, and not at one just under it', () => {
    expect(PARAGRAPH_GAP_MS).toBe(2000)

    const under = buildParagraphs([makeSegment(0, 1000, 'a'), makeSegment(2999, 4000, 'b')])
    const exact = buildParagraphs([makeSegment(0, 1000, 'a'), makeSegment(3000, 4000, 'b')])

    expect(under.map((paragraph) => paragraph.text)).toEqual(['a b'])
    expect(exact.map((paragraph) => paragraph.text)).toEqual(['a', 'b'])
    expect(exact[1]?.startMs).toBe(3000)
  })

  it('starts a new paragraph when the speaker changes, with or without a pause', () => {
    const paragraphs = buildParagraphs([
      makeSegment(0, 1000, 'a', { speaker: 'me' }),
      makeSegment(1000, 2000, 'b', { speaker: 'me' }),
      makeSegment(2000, 3000, 'c', { speaker: 'others' }),
      makeSegment(3000, 4000, 'd'),
      makeSegment(4000, 5000, 'e', { speaker: 'me' }),
    ])

    expect(paragraphs.map(({ speaker, text }) => [speaker, text])).toEqual([
      ['me', 'a b'],
      ['others', 'c'],
      [undefined, 'd'],
      ['me', 'e'],
    ])
  })

  it('counts overlapping segments of one speaker as no gap, and keeps the latest end', () => {
    const paragraphs = buildParagraphs([
      makeSegment(0, 10_000, 'long', { speaker: 'me' }),
      makeSegment(2000, 3000, 'inside', { speaker: 'me' }),
      makeSegment(11_000, 12_000, 'next', { speaker: 'me' }),
    ])

    expect(paragraphs).toHaveLength(1)
    expect(paragraphs[0]).toMatchObject({ startMs: 0, endMs: 12_000, text: 'long inside next' })
  })

  it('measures the pause from the end of the whole paragraph, not of its last segment', () => {
    const paragraphs = buildParagraphs([
      makeSegment(0, 10_000, 'long'),
      makeSegment(2000, 3000, 'inside'),
      makeSegment(11_500, 12_000, 'soon after'),
    ])

    expect(paragraphs.map((paragraph) => paragraph.text)).toEqual(['long inside soon after'])
  })

  it('gives no paragraphs for no speech', () => {
    expect(buildParagraphs([])).toEqual([])
    expect(buildParagraphs([makeSegment(0, 1000, '  ')])).toEqual([])
  })
})
