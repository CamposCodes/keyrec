import { describe, expect, it } from 'vitest'
import type { Segment, Speaker } from '../types'
import {
  MIN_CUE_MS,
  SUBTITLE_MAX_LINE_LENGTH,
  SUBTITLE_MAX_LINES,
  buildCues,
  fitsCue,
  partitionUnits,
  planCost,
  type Cue,
  type Unit,
} from './cues'
import { graphemeLength } from './text'
import { makeSegment, seeded, timedWords } from './transcript.testkit'

// The subtitle cues (TRX-08): the line-length rules of the plan ("at most 42 characters per line
// and 2 lines, split on word timestamps") and how a segment becomes one cue or several.

const SENTENCES =
  'Isso é uma frase longa que termina aqui. E aqui começa outra frase que também é bastante longa, mas não tanto assim.'
const COMMA_SENTENCE =
  'A transcrição automática precisa lidar com a sentuação, como coração, ação, informação e massão.'

const textOf = (cue: Cue): string => cue.lines.join(' ')

/** What every cue of every file must satisfy, whatever the text. */
function expectValidCues(cues: readonly Cue[]): void {
  for (const cue of cues) {
    expect(cue.lines.length).toBeGreaterThanOrEqual(1)
    expect(cue.lines.length).toBeLessThanOrEqual(SUBTITLE_MAX_LINES)
    for (const line of cue.lines) {
      expect(line).not.toBe('')
      expect(line).toBe(line.trim())
      expect(graphemeLength(line)).toBeLessThanOrEqual(SUBTITLE_MAX_LINE_LENGTH)
    }
    expect(cue.endMs).toBeGreaterThan(cue.startMs)
  }
  for (const [index, cue] of cues.entries()) {
    const previous = cues[index - 1]
    if (previous !== undefined) expect(cue.startMs).toBeGreaterThanOrEqual(previous.startMs)
  }
}

describe('the limits', () => {
  it('are the 42 characters and two lines of the plan', () => {
    expect(SUBTITLE_MAX_LINE_LENGTH).toBe(42)
    expect(SUBTITLE_MAX_LINES).toBe(2)
  })
})

describe('a segment that fits in a cue', () => {
  it('is one cue with the times of the segment', () => {
    expect(buildCues([makeSegment(1000, 3000, 'Olá, mundo.')])).toEqual([
      { startMs: 1000, endMs: 3000, lines: ['Olá, mundo.'], speaker: undefined },
    ])
  })

  it('keeps the speaker of the segment', () => {
    const [cue] = buildCues([makeSegment(0, 1000, 'Oi.', { speaker: 'others' })])

    expect(cue?.speaker).toBe('others')
  })

  it('is one line when it is 42 characters, and two when it is 43', () => {
    const exact = `${'a'.repeat(20)} ${'b'.repeat(21)}`
    const over = `${'a'.repeat(20)} ${'b'.repeat(22)}`

    expect(buildCues([makeSegment(0, 1000, exact)]).map((cue) => cue.lines)).toEqual([[exact]])
    expect(buildCues([makeSegment(0, 1000, over)]).map((cue) => cue.lines)).toEqual([
      ['a'.repeat(20), 'b'.repeat(22)],
    ])
  })

  it('breaks two lines where they come out the most even, the first the shorter on a tie', () => {
    const [cue] = buildCues([
      makeSegment(0, 4620, 'Olá, esta é uma gravação de teste do que elec.'),
    ])

    expect(cue?.lines).toEqual(['Olá, esta é uma gravação', 'de teste do que elec.'])
    const tie = buildCues([makeSegment(0, 1000, 'aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii')])
    expect(tie[0]?.lines).toEqual(['aaaa bbbb cccc dddd', 'eeee ffff gggg hhhh iiii'])
  })

  it('is one cue of two full lines at 84 characters, and two cues at 85', () => {
    const full = `${'a'.repeat(41)} ${'b'.repeat(42)}`
    const over = `${'a'.repeat(41)} ${'b'.repeat(43)}`

    expect(buildCues([makeSegment(0, 1000, full)]).map((cue) => cue.lines)).toEqual([
      ['a'.repeat(41), 'b'.repeat(42)],
    ])
    expect(buildCues([makeSegment(0, 1000, over)])).toHaveLength(2)
  })
})

describe('a segment that does not fit in a cue', () => {
  it('is cut at the end of a sentence when that leaves the cues reasonably even', () => {
    const cues = buildCues([makeSegment(0, 10_000, SENTENCES)])

    expect(cues.map((cue) => cue.lines)).toEqual([
      ['Isso é uma frase longa que termina aqui.'],
      ['E aqui começa outra frase que também', 'é bastante longa, mas não tanto assim.'],
    ])
  })

  it('is cut at a comma when there is no sentence end', () => {
    const cues = buildCues([makeSegment(0, 10_000, COMMA_SENTENCE)])

    expect(cues.map((cue) => cue.lines)).toEqual([
      ['A transcrição automática', 'precisa lidar com a sentuação,'],
      ['como coração, ação, informação e massão.'],
    ])
  })

  it('makes the fewest cues, as even as the words allow, instead of filling the first', () => {
    // 18 words of 4 characters: 89 characters. Filling the first cue would leave a short second.
    const text = Array.from({ length: 18 }, (_, i) => String.fromCharCode(97 + i).repeat(4)).join(
      ' ',
    )
    const cues = buildCues([makeSegment(0, 9000, text)])

    expect(cues.map((cue) => textOf(cue).length)).toEqual([44, 44])
    expectValidCues(cues)
  })

  it('does not split what one cue holds, whatever the punctuation', () => {
    const text = 'Olá. Tudo bem com você? Eu estou bem, obrigado por perguntar.'

    expect(buildCues([makeSegment(0, 10_000, text)])).toHaveLength(1)
  })

  it('makes as many cues as the text needs, however long it is', () => {
    const text = Array.from({ length: 120 }, (_, i) => `palavra${String(i % 10)}`).join(' ')
    const cues = buildCues([makeSegment(0, 120_000, text)])

    expect(cues.length).toBeGreaterThan(8)
    expectValidCues(cues)
    expect(cues.map(textOf).join(' ')).toBe(text)
  })
})

describe('the times of the cues of one segment', () => {
  it('come from the words: a cue ends with its last word and the next one starts with its first', () => {
    const words = timedWords(SENTENCES, 10_000, 20_000, { 8: 700 })
    const [first, second] = buildCues([makeSegment(10_000, 20_000, SENTENCES, { words })])

    expect(first?.endMs).toBe(words[7]?.endMs)
    expect(second?.startMs).toBe(words[8]?.startMs)
    expect(second?.startMs).toBeGreaterThan((first?.endMs ?? 0) + 600)
  })

  it('start with the segment and end with it, whatever the first and last words say', () => {
    const words = timedWords('Olá, mundo.', 500, 4500)
    const [cue] = buildCues([makeSegment(0, 5000, 'Olá, mundo.', { words })])

    expect(cue?.startMs).toBe(0)
    expect(cue?.endMs).toBe(5000)

    const split = buildCues([
      makeSegment(0, 20_000, SENTENCES, { words: timedWords(SENTENCES, 1000, 15_000) }),
    ])
    expect(split.at(0)?.startMs).toBe(0)
    expect(split.at(-1)?.endMs).toBe(20_000)
  })

  it('are shared out by the length of the words when the segment has no word times', () => {
    const [first, second] = buildCues([makeSegment(1000, 11_000, COMMA_SENTENCE)])

    // The first cue holds the 8 words up to "sentuação,", a space counting with each word.
    const words = COMMA_SENTENCE.split(' ')
    const weight = (list: string[]): number => list.reduce((sum, word) => sum + word.length + 1, 0)
    const boundary = 1000 + Math.round((10_000 * weight(words.slice(0, 8))) / weight(words))

    expect(words[7]).toBe('sentuação,')
    expect(first?.startMs).toBe(1000)
    expect(first?.endMs).toBe(boundary)
    expect(second?.startMs).toBe(boundary)
    expect(second?.endMs).toBe(11_000)
  })

  it('are shared out the same way when the words do not match the text, as after an edit', () => {
    const without = buildCues([makeSegment(0, 10_000, COMMA_SENTENCE)])
    const stale = [{ text: 'A', startMs: 100, endMs: 200, p: 0.9 }]

    expect(buildCues([makeSegment(0, 10_000, COMMA_SENTENCE, { words: stale })])).toEqual(without)
    expect(buildCues([makeSegment(0, 10_000, COMMA_SENTENCE, { words: [] })])).toEqual(without)
  })

  it('stay in order and inside the segment when the word times are out of order or out of range', () => {
    const text =
      'a1 b2 c3 d4 e5 f6 g7 h8 i9 j0 k1 l2 m3 n4 o5 p6 q7 r8 s9 t0 u1 v2 w3 x4 y5 z6 aa bb cc dd ee ff gg hh ii jj kk ll'
    const random = seeded(7)
    const words = text.split(' ').map((word) => {
      const startMs = Math.round(random() * 40_000) - 5000
      return { text: word, startMs, endMs: startMs + Math.round(random() * 3000) - 500, p: 0.5 }
    })
    const segment = makeSegment(10_000, 30_000, text, { words })
    const cues = buildCues([segment])

    expect(cues.length).toBeGreaterThan(1)
    for (const cue of cues) {
      expect(cue.startMs).toBeGreaterThanOrEqual(10_000)
      expect(cue.endMs).toBeLessThanOrEqual(30_000)
    }
    for (const [index, cue] of cues.entries()) {
      expect(cue.endMs).toBeGreaterThanOrEqual(cue.startMs)
      expect(cue.startMs).toBeGreaterThanOrEqual(cues[index - 1]?.endMs ?? 0)
    }
  })
})

describe('words and characters that are hard to lay out', () => {
  it('cuts a word that is longer than a line, a URL for one, at the length of a line', () => {
    const url = `https://exemplo.com.br/${'a'.repeat(100)}`
    const text = `Veja ${url} agora mesmo.`
    const cues = buildCues([makeSegment(0, 10_000, text)])

    expectValidCues(cues)
    expect(
      cues
        .flatMap((cue) => cue.lines)
        .join('')
        .replaceAll(' ', ''),
    ).toBe(text.replaceAll(' ', ''))
    expect(cues.flatMap((cue) => cue.lines).some((line) => line.length === 42)).toBe(true)
  })

  it('cuts text without spaces, such as Japanese, at 42 characters as well', () => {
    const text = '今日はいい天気ですね。'.repeat(10)
    const cues = buildCues([makeSegment(0, 20_000, text)])

    expect(graphemeLength(text)).toBe(110)
    expectValidCues(cues)
    expect(cues.flatMap((cue) => cue.lines).join('')).toBe(text)
  })

  it('counts a decomposed accent with its letter: 42 of them are one line', () => {
    const fits = 'a\u{303}'.repeat(42)
    const over = 'a\u{303}'.repeat(43)

    expect(buildCues([makeSegment(0, 1000, fits)]).map((cue) => cue.lines)).toEqual([[fits]])
    expect(buildCues([makeSegment(0, 1000, over)]).flatMap((cue) => cue.lines)).toEqual([
      fits,
      'a\u{303}',
    ])
  })

  it('counts an emoji as one character', () => {
    const text = '\u{1f600}'.repeat(42)

    expect(buildCues([makeSegment(0, 1000, text)]).map((cue) => cue.lines)).toEqual([[text]])
  })

  it('splits the time of a cut word over its pieces', () => {
    const word = 'x'.repeat(100)
    const cues = buildCues([makeSegment(0, 9900, word)])

    expect(cues).toHaveLength(2)
    expect(cues.flatMap((cue) => cue.lines).map((line) => line.length)).toEqual([42, 42, 16])
    expect(cues[0]?.endMs).toBe(cues[1]?.startMs)
  })
})

describe('segments that are not as they should be', () => {
  it('skips a segment with no text and cleans the text of the others', () => {
    const cues = buildCues([
      makeSegment(0, 1000, '  '),
      makeSegment(1000, 2000, '  um\n dois '),
      makeSegment(2000, 3000, ''),
    ])

    expect(cues.map((cue) => cue.lines)).toEqual([['um dois']])
  })

  it('puts the cues in the order of their start', () => {
    const cues = buildCues([makeSegment(5000, 6000, 'depois'), makeSegment(0, 1000, 'antes')])

    expect(cues.map(textOf)).toEqual(['antes', 'depois'])
  })

  it('leaves overlapping segments overlapping: two speakers at once', () => {
    const cues = buildCues([
      makeSegment(0, 5000, 'eu falo', { speaker: 'me' }),
      makeSegment(4000, 8000, 'e você também', { speaker: 'others' }),
    ])

    expect(cues.map(({ startMs, endMs }) => [startMs, endMs])).toEqual([
      [0, 5000],
      [4000, 8000],
    ])
  })

  it('gives a segment of no length the time of MIN_CUE_MS', () => {
    expect(MIN_CUE_MS).toBe(500)
    expect(buildCues([makeSegment(5000, 5000, 'Tchau.')])).toEqual([
      { startMs: 5000, endMs: 5500, lines: ['Tchau.'], speaker: undefined },
    ])
  })

  it('cuts that time short at the start of the next cue', () => {
    const cues = buildCues([makeSegment(5000, 5000, 'Tchau.'), makeSegment(5200, 6000, 'Tchau!')])

    expect(cues.map(({ startMs, endMs }) => [startMs, endMs])).toEqual([
      [5000, 5200],
      [5200, 6000],
    ])
  })

  it('does not cut it short at a cue that starts with it', () => {
    const cues = buildCues([makeSegment(5000, 5000, 'Tchau.'), makeSegment(5000, 6000, 'Tchau!')])

    expect(cues.map(({ startMs, endMs }) => [startMs, endMs])).toEqual([
      [5000, 5500],
      [5000, 6000],
    ])
  })

  it('does not change the segments it is given', () => {
    const segments = [makeSegment(5000, 5000, ' Tchau. '), makeSegment(0, 100, 'a')]
    const before = structuredClone(segments)

    buildCues(segments)

    expect(segments).toEqual(before)
  })

  it('gives no cues for no speech', () => {
    expect(buildCues([])).toEqual([])
  })
})

describe('the speaker prefix', () => {
  const prefix = (speaker: Speaker): string => (speaker === 'me' ? 'Eu:' : 'Outros:')
  const speaking = (startMs: number, text: string, speaker?: Speaker): Segment =>
    makeSegment(startMs, startMs + 1000, text, { speaker })

  it('is in front of the first cue each time the speaker changes, and of nothing else', () => {
    const cues = buildCues(
      [
        speaking(0, 'um', 'me'),
        speaking(1000, 'dois', 'me'),
        speaking(2000, 'três', 'others'),
        speaking(3000, 'quatro'),
        speaking(4000, 'cinco', 'others'),
        speaking(5000, 'seis', 'others'),
      ],
      { speakerPrefix: prefix },
    )

    expect(cues.map(textOf)).toEqual([
      'Eu: um',
      'dois',
      'Outros: três',
      'quatro',
      'Outros: cinco',
      'seis',
    ])
  })

  it('is not asked for when the segments have no speaker, or when no prefix is given', () => {
    const asked: string[] = []
    const track = (speaker: Speaker): string => {
      asked.push(speaker)
      return 'x:'
    }

    buildCues([speaking(0, 'um'), speaking(1000, 'dois')], { speakerPrefix: track })
    expect(asked).toEqual([])
    expect(buildCues([speaking(0, 'um', 'me')]).map(textOf)).toEqual(['um'])
  })

  it('takes room from the first line, and only the first cue of a segment has it', () => {
    const text = 'a'.repeat(20) + ' ' + 'b'.repeat(20)
    const [cue] = buildCues([speaking(0, text, 'me')], { speakerPrefix: prefix })

    // 40 characters fit one line, but "Eu: " in front makes 44.
    expect(cue?.lines).toEqual(['Eu: ' + 'a'.repeat(20), 'b'.repeat(20)])

    const cues = buildCues([makeSegment(0, 10_000, SENTENCES, { speaker: 'others' })], {
      speakerPrefix: prefix,
    })
    expect(cues.map(textOf)[0]?.startsWith('Outros: Isso')).toBe(true)
    expect(cues.map(textOf)[1]?.startsWith('Outros')).toBe(false)
  })

  it('takes none of the time of the cue', () => {
    const plain = buildCues([speaking(0, 'um dois')])
    const prefixed = buildCues([speaking(0, 'um dois', 'me')], { speakerPrefix: prefix })

    expect(prefixed.map(({ startMs, endMs }) => [startMs, endMs])).toEqual(
      plain.map(({ startMs, endMs }) => [startMs, endMs]),
    )
  })
})

describe('fitsCue', () => {
  const unit = (length: number): Unit => ({
    text: 'x'.repeat(length),
    length,
    startMs: 0,
    endMs: 0,
  })

  it.each([
    [[10], true],
    [[42], true],
    [[20, 21], true],
    [[42, 42], true],
    [[20, 21, 20], true],
    [[42, 42, 1], false],
    [[30, 30, 30], false],
    [[41, 41, 1], false],
    [[41, 40, 1], true],
    [[21, 20, 20, 20], true],
    [[22, 20, 20, 20], false],
  ])('says whether units of the lengths %j fit one cue: %s', (lengths, fits) => {
    const units = lengths.map(unit)

    expect(fitsCue(units, 0, units.length)).toBe(fits)
  })
})

describe('partitionUnits', () => {
  const END_MARKS = ['', '', '', ',', '.', '?']

  function randomUnits(random: () => number, count: number): Unit[] {
    return Array.from({ length: count }, () => {
      const mark = END_MARKS[Math.floor(random() * END_MARKS.length)] ?? ''
      const length = 1 + Math.floor(random() * random() * 41)
      return {
        text: 'x'.repeat(Math.max(1, length - mark.length)) + mark,
        length: Math.max(length, mark.length + 1),
        startMs: 0,
        endMs: 0,
      }
    })
  }

  // Every way of cutting `units` into cues that all fit, and the cost of the cheapest.
  function cheapest(units: readonly Unit[]): number {
    let best = Infinity
    for (let mask = 0; mask < 2 ** (units.length - 1); mask += 1) {
      const ends: number[] = []
      for (let cut = 0; cut < units.length - 1; cut += 1) if (mask & (1 << cut)) ends.push(cut + 1)
      ends.push(units.length)
      let from = 0
      let fits = true
      for (const to of ends) {
        fits &&= fitsCue(units, from, to)
        from = to
      }
      if (fits) best = Math.min(best, planCost(units, ends))
    }
    return best
  }

  it('finds the cheapest plan that fits, as a search of every plan does', () => {
    const random = seeded(2026)
    for (let round = 0; round < 150; round += 1) {
      const units = randomUnits(random, 1 + Math.floor(random() * 10))
      const ends = partitionUnits(units)

      expect(planCost(units, ends)).toBe(cheapest(units))
      expect(ends.at(-1)).toBe(units.length)
      let from = 0
      for (const to of ends) {
        expect(to).toBeGreaterThan(from)
        expect(fitsCue(units, from, to)).toBe(true)
        from = to
      }
    }
  })

  it('has nothing to plan for no units', () => {
    expect(partitionUnits([])).toEqual([])
    expect(planCost([], [])).toBe(0)
  })
})

describe('whatever the text', () => {
  const POOL = [
    'a',
    'de',
    'que',
    'não',
    'é',
    'com',
    'lidar',
    'coração',
    'também',
    'precisa',
    'transcrição',
    'automática',
    'sentuação,',
    'informação.',
    'Olá,',
    'atenção?',
    'obrigado!',
    'supercalifragilisticexpialidocious-supercalifragilisticexpialidocious',
    'https://exemplo.com.br/caminho/muito/longo/de/uma/pagina/qualquer/coisa/e/mais/um/pouco',
    '今日はいい天気ですね。',
    'ça\u{303}o',
    '\u{1f600}',
  ]

  it('every cue is valid, in order, inside its segment, and the text is all there', () => {
    const random = seeded(99)
    let at = 0
    const segments: Segment[] = []
    for (let id = 0; id < 400; id += 1) {
      const count = 1 + Math.floor(random() * 45)
      const text = Array.from(
        { length: count },
        () => POOL[Math.floor(random() * POOL.length)],
      ).join(' ')
      const duration = 1000 + Math.floor(random() * 15_000)
      const words = random() < 0.5 ? timedWords(text, at, at + duration) : undefined
      segments.push({ id, startMs: at, endMs: at + duration, text, words })
      at += duration + Math.floor(random() * 3000)
    }

    const cues = buildCues(segments)

    expectValidCues(cues)
    expect(
      cues
        .flatMap((cue) => cue.lines)
        .join('')
        .replaceAll(' ', ''),
    ).toBe(
      segments
        .map((segment) => segment.text)
        .join('')
        .replaceAll(' ', ''),
    )
    let next = 0
    for (const segment of segments) {
      const mine = cues.filter(
        (cue) => cue.startMs >= segment.startMs && cue.endMs <= segment.endMs,
      )
      expect(mine.length).toBeGreaterThanOrEqual(1)
      next += mine.length
    }
    expect(next).toBe(cues.length)
  })
})
