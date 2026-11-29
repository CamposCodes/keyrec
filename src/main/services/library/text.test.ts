import { describe, expect, it } from 'vitest'
import { cleanLine, countWords, truncate } from './text'

describe('cleanLine', () => {
  it.each([
    ['plain text stays as it is', 'Hello world', 'Hello world'],
    ['the ends are trimmed', '  Hello  ', 'Hello'],
    ['runs of blanks become one space', 'a   b\t\tc\n\nd', 'a b c d'],
    ['a carriage return and a line feed are blanks', 'one\r\ntwo', 'one two'],
    ['control characters become blanks', 'a\u0000b\u0007c\u001fd\u007fe', 'a b c d e'],
    ['the C1 controls too', 'a\u0080b\u009fc', 'a b c'],
    ['no-break and ideographic spaces', 'a\u{a0}b\u{3000}c', 'a b c'],
    ['line and paragraph separators', 'a\u{2028}b\u{2029}c', 'a b c'],
    ['the marks that a search result uses', 'a \u0002fake\u0003 b', 'a fake b'],
    [
      'letters with accents and emoji are kept',
      'Orçamento São Paulo \u{1F680}',
      'Orçamento São Paulo \u{1F680}',
    ],
    ['nothing but blanks is empty', ' \t\n\u0000 ', ''],
    ['empty is empty', '', ''],
  ])('%s', (_what, input, expected) => {
    expect(cleanLine(input)).toBe(expected)
  })

  it('is its own inverse: a clean line does not change again', () => {
    const once = cleanLine('  a \u0000 b\t\tc  ')
    expect(cleanLine(once)).toBe(once)
  })
})

describe('truncate', () => {
  it('leaves a text that fits', () => {
    expect(truncate('abc', 3)).toBe('abc')
    expect(truncate('abc', 10)).toBe('abc')
    expect(truncate('', 0)).toBe('')
  })

  it('cuts a longer one to `max` characters', () => {
    expect(truncate('abcdef', 3)).toBe('abc')
    expect(truncate('abcdef', 0)).toBe('')
  })

  it('counts a character outside the BMP once, and never cuts one in two', () => {
    const rockets = '\u{1F680}'.repeat(5)

    expect(truncate(rockets, 3)).toBe('\u{1F680}'.repeat(3))
    expect(truncate(rockets, 5)).toBe(rockets)
    expect(truncate('a\u{1F680}b', 2)).toBe('a\u{1F680}')
  })
})

describe('countWords', () => {
  it.each([
    ['', 0],
    ['one', 1],
    ['one two', 2],
    ['one two three four', 4],
    ["don't re-use well-known", 3],
  ])('counts %j as %d', (line, expected) => {
    expect(countWords(line)).toBe(expected)
  })
})
