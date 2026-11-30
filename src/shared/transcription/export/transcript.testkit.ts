import type { Segment, Transcript, Word } from '../types'
import type { SpeakerLabels } from './options'

// Builders for the tests of the exporters (TRX-08): a transcript without the boilerplate, word
// times, the two sets of speaker labels, and a seeded random number generator. Not part of the app.

export const LABELS_EN: SpeakerLabels = { me: 'Me', others: 'Others' }
export const LABELS_PT: SpeakerLabels = { me: 'Eu', others: 'Outros' }

export const RECORDING_ID = '0b7e4c52-5a58-4b0a-9a35-2d6f6f3c1a11'

/** A valid transcript that holds `segments`; `overrides` change the rest. */
export function makeTranscript(
  segments: readonly Segment[],
  overrides: Partial<Transcript> = {},
): Transcript {
  return {
    version: 1,
    recordingId: RECORDING_ID,
    model: 'base',
    language: 'pt',
    translated: false,
    durationMs: segments.reduce((end, segment) => Math.max(end, segment.endMs), 0),
    createdAt: '2026-11-28T14:03:22.000Z',
    segments: [...segments],
    ...overrides,
  }
}

export function makeSegment(
  startMs: number,
  endMs: number,
  text: string,
  extra: Partial<Segment> = {},
): Segment {
  return { id: 0, startMs, endMs, text, ...extra }
}

/**
 * Word times for `text`, one entry per word, spread over `startMs` to `endMs` by the length of the
 * words, the way whisper's tokens follow each other. `pauses` maps the index of a word to a pause
 * in milliseconds before it, taken out of the time of the words.
 */
export function timedWords(
  text: string,
  startMs: number,
  endMs: number,
  pauses: Readonly<Record<number, number>> = {},
): Word[] {
  const words = text.split(' ')
  const gaps = words.map((_, index) => pauses[index] ?? 0)
  const spoken = endMs - startMs - gaps.reduce((sum, gap) => sum + gap, 0)
  const weight = words.reduce((sum, word) => sum + word.length, 0)
  let at = startMs
  return words.map((word, index) => {
    at += gaps[index] ?? 0
    const length = Math.round((spoken * word.length) / weight)
    const entry = { text: word, startMs: at, endMs: at + length, p: 0.9 }
    at += length
    return entry
  })
}

/** A small deterministic random number generator (mulberry32): the same seed, the same numbers. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296
  }
}

const LONG_SENTENCES =
  'Isso é uma frase longa que termina aqui. E aqui começa outra frase que também é bastante longa, mas não tanto assim.'
const COMMA_SENTENCE =
  'A transcrição automática precisa lidar com a sentuação, como coração, ação, informação e massão.'

/**
 * Transcripts of every kind that the exporters have to read, for the tests that hold each format
 * to the same rules: no speech, plain, with speakers, long, with characters that formats treat as
 * markup, past the hour, with segments of no length, with word times and pauses, and overlapping.
 */
export function sampleTranscripts(): Record<string, Transcript> {
  return {
    empty: makeTranscript([]),
    blank: makeTranscript([makeSegment(0, 1000, ' \n '), makeSegment(1000, 2000, '')]),
    plain: makeTranscript([
      makeSegment(0, 2500, 'Olá, mundo.'),
      makeSegment(2500, 5000, 'Tudo bem com você?'),
      makeSegment(9000, 12_000, 'Sim, tudo ótimo. Obrigado por perguntar!'),
    ]),
    speakers: makeTranscript([
      makeSegment(0, 4620, 'Olá, esta é uma gravação de teste do que elec.', { speaker: 'me' }),
      makeSegment(4620, 13_640, COMMA_SENTENCE, { speaker: 'others' }),
      makeSegment(13_640, 18_040, 'Também falamos de café, avô e pôr do sol.', {
        speaker: 'others',
      }),
      makeSegment(18_040, 19_760, 'Obrigado pela atenção.', { speaker: 'me' }),
    ]),
    long: makeTranscript([
      makeSegment(0, 10_000, LONG_SENTENCES),
      makeSegment(10_000, 20_000, COMMA_SENTENCE),
      makeSegment(
        20_000,
        40_000,
        Array.from({ length: 60 }, (_, i) => `palavra${String(i % 7)}`).join(' '),
      ),
    ]),
    special: makeTranscript([
      makeSegment(0, 3000, 'Se a < b & c > d --> e, então <b>negrito</b> & "aspas" & AT&T.'),
      makeSegment(3000, 6000, '*ênfase*, snake_case, `código`, [link](x), ~~riscado~~ e C:\\temp.'),
      makeSegment(6000, 9000, '# 1 prioridade: R$\u{a0}1.000,00 e 50% de desconto.'),
      makeSegment(9000, 12_000, `Veja https://exemplo.com.br/${'a'.repeat(60)}/fim para mais.`),
      makeSegment(12_000, 15_000, '- item, 1. item, > citação, &copy; e &#169;'),
    ]),
    hours: makeTranscript([
      makeSegment(3_599_000, 3_601_000, 'Passou de uma hora.'),
      makeSegment(3_723_456, 3_726_000, 'Uma hora, dois minutos.'),
      makeSegment(360_000_000, 360_002_000, 'Cem horas.'),
    ]),
    zero: makeTranscript([
      makeSegment(1000, 1000, 'Sem duração.'),
      makeSegment(1200, 3000, 'Com duração.'),
      makeSegment(3000, 3000, 'De novo.'),
      makeSegment(3000, 4000, 'Junto.'),
    ]),
    words: makeTranscript([
      makeSegment(0, 10_000, LONG_SENTENCES, {
        speaker: 'me',
        words: timedWords(LONG_SENTENCES, 200, 9800, { 8: 700 }),
      }),
      makeSegment(12_000, 20_000, COMMA_SENTENCE, {
        speaker: 'me',
        words: timedWords(COMMA_SENTENCE, 12_300, 19_700),
      }),
    ]),
    overlap: makeTranscript([
      makeSegment(0, 5000, 'Eu falo por um bom tempo sobre o assunto.', { speaker: 'me' }),
      makeSegment(4000, 8000, 'E você também, ao mesmo tempo que eu.', { speaker: 'others' }),
      makeSegment(8000, 9000, 'Certo.', { speaker: 'me' }),
    ]),
  }
}

/** One of `sampleTranscripts()` by name. */
export function sample(name: string): Transcript {
  const found = sampleTranscripts()[name]
  if (found === undefined) throw new Error(`no sample transcript called "${name}"`)
  return found
}
