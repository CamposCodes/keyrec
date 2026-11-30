import { describe, expect, it } from 'vitest'
import { chunkGraphemes, cleanText, graphemeLength, splitGraphemes } from './text'
import { seeded } from './transcript.testkit'

// The text helpers of the exporters (TRX-08). Characters that cannot be told apart on screen are
// written as escapes.

describe('cleanText', () => {
  it('turns every run of breaking spaces, a newline or a tab included, into one space', () => {
    expect(cleanText('um   dois\tdois\n\ntrês\r\nquatro\u{b}cinco\u{c}seis')).toBe(
      'um dois dois três quatro cinco seis',
    )
  })

  it('takes the Unicode separators that allow a break for spaces', () => {
    // NEXT LINE, OGHAM SPACE MARK, EN QUAD, THIN SPACE, LINE SEPARATOR, PARAGRAPH SEPARATOR,
    // MEDIUM MATHEMATICAL SPACE, IDEOGRAPHIC SPACE
    const spaces = '\u{85}\u{1680}\u{2000}\u{2009}\u{2028}\u{2029}\u{205f}\u{3000}'
    expect(cleanText(`a${spaces}b`)).toBe('a b')
  })

  it('keeps the spaces that forbid a break: no-break, figure and narrow no-break', () => {
    const text = 'R$\u{a0}1.000 e\u{202f}mais 1\u{2007}234'

    expect(cleanText(text)).toBe(text)
  })

  it('trims the ends', () => {
    expect(cleanText('  \n Olá, mundo.\t ')).toBe('Olá, mundo.')
    expect(cleanText(' \n\t ')).toBe('')
    expect(cleanText('')).toBe('')
  })

  it('removes the control characters and the byte order mark', () => {
    expect(cleanText('a\u{0}b\u{1b}c\u{7f}d\u{80}e\u{9f}f\u{feff}g')).toBe('abcdefg')
  })

  it('replaces a lone surrogate with U+FFFD, so that the text can be encoded as UTF-8', () => {
    expect(cleanText('a\u{d800}b')).toBe('a\u{fffd}b')
    expect(cleanText('a\u{dc00}b')).toBe('a\u{fffd}b')
    expect(cleanText('\u{1f600}')).toBe('\u{1f600}')
  })

  it('does not normalize: composed stays composed and decomposed stays decomposed', () => {
    expect(cleanText('a\u{303}')).toBe('a\u{303}')
    expect(cleanText('\u{e3}')).toBe('\u{e3}')
  })

  it('keeps the joiners that emoji and several scripts need', () => {
    const family = '\u{1f468}\u{200d}\u{1f469}\u{200d}\u{1f467}'
    const persian = '\u{645}\u{200c}\u{6cc}\u{62e}\u{648}\u{627}\u{647}\u{645}'

    expect(cleanText(family)).toBe(family)
    expect(cleanText(persian)).toBe(persian)
  })
})

describe('graphemeLength and splitGraphemes', () => {
  it('counts what a reader counts as a character', () => {
    expect(graphemeLength('Olá')).toBe(3)
    expect(graphemeLength('')).toBe(0)
    // "ã" as one code point and as two, and a letter with two marks
    expect(graphemeLength('\u{e3}')).toBe(1)
    expect(graphemeLength('a\u{303}')).toBe(1)
    expect(graphemeLength('e\u{301}\u{323}')).toBe(1)
    // a family of three people joined with ZWJ, a flag, a thumbs up with a skin tone
    expect(graphemeLength('\u{1f468}\u{200d}\u{1f469}\u{200d}\u{1f467}')).toBe(1)
    expect(graphemeLength('\u{1f1e7}\u{1f1f7}')).toBe(1)
    expect(graphemeLength('\u{1f44d}\u{1f3fd}')).toBe(1)
    // an astral character is one, not two UTF-16 units
    expect('\u{1d11e}'.length).toBe(2)
    expect(graphemeLength('\u{1d11e}')).toBe(1)
  })

  it('lists them in order', () => {
    expect(splitGraphemes('ça\u{303}!')).toEqual(['ç', 'a\u{303}', '!'])
  })
})

describe('the fast path for text that has nothing to join', () => {
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  const reference = (text: string): string[] =>
    Array.from(segmenter.segment(text), ({ segment }) => segment)
  const SIMPLE = Array.from({ length: 0x300 - 0x20 }, (_, index) =>
    String.fromCharCode(0x20 + index),
  )

  it('gives what the segmenter gives for every code unit from SPACE to U+02FF', () => {
    const mismatches = SIMPLE.filter(
      (unit) =>
        graphemeLength(unit) !== 1 || splitGraphemes(unit).join('|') !== reference(unit).join('|'),
    )

    expect(SIMPLE).toHaveLength(736)
    expect(mismatches).toEqual([])
  })

  it('gives what the segmenter gives for every pair of them: nothing in the range joins to another', () => {
    // For each unit a string that puts it next to every other, both ways round: "a b1 a b2 a b3 ...".
    const mismatches: string[] = []
    for (const unit of SIMPLE) {
      const text = SIMPLE.map((other) => `${unit}${other}`).join('')
      if (graphemeLength(text) !== reference(text).length) mismatches.push(unit)
    }

    expect(mismatches).toEqual([])
  })

  it('does not take the fast path for what can join, and counts it as the segmenter does', () => {
    const random = seeded(31)
    // Plain letters among the things that join or combine: marks, a joiner, variation selector,
    // emoji and their modifiers and flags, Hangul jamo, a control, CR LF.
    const pool = [
      'a',
      'b',
      ' ',
      'ã',
      '\u{303}',
      '\u{200d}',
      '\u{fe0f}',
      '\u{1f468}',
      '\u{1f469}',
      '\u{1f3fd}',
      '\u{1f1e7}',
      '\u{1f1f7}',
      '\u{1100}',
      '\u{1161}',
      '\u{11a8}',
      '\u{ad}',
      '\r\n',
      '\u{e9}',
      '\u{2e}',
    ]
    for (let round = 0; round < 2000; round += 1) {
      const text = Array.from(
        { length: Math.floor(random() * 12) },
        () => pool[Math.floor(random() * pool.length)],
      ).join('')

      expect(graphemeLength(text)).toBe(reference(text).length)
      expect(splitGraphemes(text)).toEqual(reference(text))
    }
  })
})

describe('chunkGraphemes', () => {
  it('cuts a text into pieces of at most the size, the last one shorter', () => {
    expect(chunkGraphemes('abcdefghij', 4)).toEqual(['abcd', 'efgh', 'ij'])
    expect(chunkGraphemes('abcdefgh', 4)).toEqual(['abcd', 'efgh'])
    expect(chunkGraphemes('abc', 4)).toEqual(['abc'])
  })

  it('never cuts inside a grapheme', () => {
    const text = 'a\u{303}b\u{303}c\u{303}d\u{303}'

    expect(chunkGraphemes(text, 3)).toEqual(['a\u{303}b\u{303}c\u{303}', 'd\u{303}'])
  })

  it('gives nothing for an empty text', () => {
    expect(chunkGraphemes('', 4)).toEqual([])
  })

  it('ends a piece after a slash or a dash in the last third of it, so that a URL is cut at a mark', () => {
    const url = 'https://exemplo.com.br/relatorios/2026/novembro/resumo-final-da-reuniao-de-produto'

    expect(chunkGraphemes(url, 42)).toEqual([
      'https://exemplo.com.br/relatorios/2026/',
      'novembro/resumo-final-da-reuniao-de-',
      'produto',
    ])
    expect(chunkGraphemes(url, 42).join('')).toBe(url)
  })

  it('ends a piece after the full stop of a script that has no spaces', () => {
    const text = '今日はいい天気ですね。'.repeat(4)

    expect(chunkGraphemes(text, 42)).toEqual([
      '今日はいい天気ですね。'.repeat(3),
      '今日はいい天気ですね。',
    ])
  })

  it('cuts at the size when the last third has no mark, or when only an earlier part has one', () => {
    expect(chunkGraphemes(`a/${'b'.repeat(60)}`, 42)).toEqual([
      `a/${'b'.repeat(40)}`,
      'b'.repeat(20),
    ])
    expect(chunkGraphemes('x'.repeat(100), 42)).toEqual([
      'x'.repeat(42),
      'x'.repeat(42),
      'x'.repeat(16),
    ])
  })

  it('takes the mark nearest the end of the piece', () => {
    // marks at 30 and at 38 of a piece of 42: the piece ends after the second
    const text = `${'a'.repeat(29)}/${'b'.repeat(8)}/${'c'.repeat(30)}`

    expect(chunkGraphemes(text, 42)[0]).toBe(`${'a'.repeat(29)}/${'b'.repeat(8)}/`)
  })

  it('does not look for a mark in the last piece, which is not cut', () => {
    expect(chunkGraphemes('abc/', 4)).toEqual(['abc/'])
    expect(chunkGraphemes('ab/cd', 4)).toEqual(['ab/', 'cd'])
  })
})
