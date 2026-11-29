import { describe, expect, it } from 'vitest'
import {
  MAX_QUERY_WORD_LENGTH,
  MAX_QUERY_WORDS,
  SENTINEL_CLOSE,
  SENTINEL_OPEN,
  splitHighlighted,
  toMatchExpression,
} from './search'

describe('toMatchExpression', () => {
  it.each([
    ['one word', 'budget', '"budget"*'],
    ['two words', 'lanç Marc', '"lanç" "Marc"*'],
    ['extra blanks', '  budget \t  finance\n', '"budget" "finance"*'],
    ['accents and case as they are typed', 'LANÇAMENTO', '"LANÇAMENTO"*'],
    ['an apostrophe stays inside its word', "don't", `"don't"*`],
    ['a hyphen stays inside its word', 're-use well-known', '"re-use" "well-known"*'],
    ['a colon stays inside its word', 'title:foo', '"title:foo"*'],
    ['a minus, a caret and a star stay inside their words', '-a ^b c*', '"-a" "^b" "c*"*'],
    ['a quote is doubled', 'say "hi"', '"say" """hi"""*'],
    ['a quote that opens and never closes', '"unbalanced', '"""unbalanced"*'],
    [
      'the words of the query language',
      'a AND b OR NOT c NEAR',
      '"a" "AND" "b" "OR" "NOT" "c" "NEAR"*',
    ],
    ['parentheses', '(a OR b)', '"(a" "OR" "b)"*'],
    ['SQL', "x'; DROP TABLE t;--", `"x';" "DROP" "TABLE" "t;--"*`],
    ['digits', '2026 Q4', '"2026" "Q4"*'],
    ['letters of another script', 'привет 世界', '"привет" "世界"*'],
  ])('%s', (_what, input, expected) => {
    expect(toMatchExpression(input)).toBe(expected)
  })

  it.each([
    '',
    ' ',
    '\t\n',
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
    '\u{1F600}',
  ])('has no word in %j, and says so with undefined', (input) => {
    expect(toMatchExpression(input)).toBeUndefined()
  })

  it('drops the pieces that have no letter or digit and keeps the others', () => {
    expect(toMatchExpression('- budget ?! plan "')).toBe('"budget" "plan"*')
  })

  it(`keeps the first ${MAX_QUERY_WORDS} words`, () => {
    const words = Array.from({ length: MAX_QUERY_WORDS + 3 }, (_, n) => `w${n}`)

    const expression = toMatchExpression(words.join(' ')) ?? ''

    expect(expression.split(' ')).toHaveLength(MAX_QUERY_WORDS)
    expect(expression.endsWith(`"w${MAX_QUERY_WORDS - 1}"*`)).toBe(true)
    expect(expression).not.toContain(`w${MAX_QUERY_WORDS}"`)
  })

  it(`keeps the first ${MAX_QUERY_WORD_LENGTH} characters of a word`, () => {
    const expression = toMatchExpression('x'.repeat(500)) ?? ''

    expect(expression).toBe(`"${'x'.repeat(MAX_QUERY_WORD_LENGTH)}"*`)
  })

  it('does not look at the end of a very long text', () => {
    const expression = toMatchExpression(`${'a '.repeat(2_000)}zzz`) ?? ''

    expect(expression).not.toContain('zzz')
  })

  it('is always an expression whose quotes pair up', () => {
    for (const input of ['"', 'a"b', '"a" "b', 'x"""y', '""" """', "it's", 'say "hi" now']) {
      const expression = toMatchExpression(input)
      if (expression === undefined) continue
      // Without the doubled quotes that stand for a literal one, the quotes open and close in turn.
      const bare = expression.replaceAll('""', '')
      expect((bare.match(/"/g) ?? []).length % 2, input).toBe(0)
    }
  })
})

describe('splitHighlighted', () => {
  const open = SENTINEL_OPEN
  const close = SENTINEL_CLOSE

  it('is the whole text, not a match, when nothing is marked', () => {
    expect(splitHighlighted('nothing marked')).toEqual([{ text: 'nothing marked', match: false }])
  })

  it('is nothing for nothing', () => {
    expect(splitHighlighted('')).toEqual([])
  })

  it('cuts around a match', () => {
    expect(splitHighlighted(`Vamos falar do ${open}lançamento${close} do produto.`)).toEqual([
      { text: 'Vamos falar do ', match: false },
      { text: 'lançamento', match: true },
      { text: ' do produto.', match: false },
    ])
  })

  it('handles a match at the start, at the end, and several in a row', () => {
    expect(splitHighlighted(`${open}one${close} two ${open}three${close}`)).toEqual([
      { text: 'one', match: true },
      { text: ' two ', match: false },
      { text: 'three', match: true },
    ])
    expect(splitHighlighted(`${open}a${close}${open}b${close}`)).toEqual([
      { text: 'a', match: true },
      { text: 'b', match: true },
    ])
  })

  it('gives back the text that was marked when the pieces are joined', () => {
    const text = `…the ${open}budget${close} for ${open}hiring${close} was…`

    const joined = splitHighlighted(text)
      .map((part) => part.text)
      .join('')

    expect(joined).toBe('…the budget for hiring was…')
  })

  it('keeps the text of a mark that does not pair up, without the mark', () => {
    expect(splitHighlighted(`a ${open}never closed`)).toEqual([
      { text: 'a ', match: false },
      { text: 'never closed', match: false },
    ])
    expect(
      splitHighlighted(`stray ${close} close ${open}hit${close} and ${close} another`),
    ).toEqual([
      { text: 'stray  close ', match: false },
      { text: 'hit', match: true },
      { text: ' and  another', match: false },
    ])
  })

  it('drops an empty match', () => {
    expect(splitHighlighted(`a${open}${close}b`)).toEqual([
      { text: 'a', match: false },
      { text: 'b', match: false },
    ])
  })
})
