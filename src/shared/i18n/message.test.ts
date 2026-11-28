import { describe, expect, it } from 'vitest'
import {
  MAX_PLURAL_FORMS,
  parseMessage,
  placeholderNames,
  pluralIndex,
  renderMessage,
  type MessageIssueCode,
  type MessageValues,
} from './message.ts'

// Messages with backslashes are written with String.raw: what you read is what the parser gets.
const raw = String.raw

function render(source: string, values?: MessageValues, plural?: number): string {
  return renderMessage(parseMessage(source).message, values, plural)
}

describe('parseMessage', () => {
  it('splits text, placeholders and plural forms', () => {
    expect(parseMessage('Cancel')).toEqual({ message: { forms: [['Cancel']] }, issues: [] })
    expect(parseMessage('Hello {name}!').message.forms).toEqual([
      ['Hello ', { placeholder: 'name' }, '!'],
    ])
    expect(parseMessage('{count} word | {count} words').message.forms).toEqual([
      [{ placeholder: 'count' }, ' word'],
      [{ placeholder: 'count' }, ' words'],
    ])
    expect(parseMessage('no files | one file | {count} files').message.forms).toHaveLength(3)
  })

  it('gives the white space next to a pipe to the separator, like vue-i18n', () => {
    expect(parseMessage('  a  |  b  ').message.forms).toEqual([['  a'], ['b  ']])
    expect(parseMessage('a|b|c').message.forms).toEqual([['a'], ['b'], ['c']])
    expect(parseMessage('{count} item|{count} items').message.forms[1]).toEqual([
      { placeholder: 'count' },
      ' items',
    ])
  })

  it('reads the five escapes, and keeps everything else as written', () => {
    const { message, issues } = parseMessage(raw`a \{ b \} c \@ d \| e \\ f`)
    expect(issues).toEqual([])
    expect(message.forms).toEqual([['a { b } c @ d | e \\ f']])
    // An escaped pipe is text, not a separator; an escaped brace pair is text, not a placeholder.
    expect(parseMessage(raw`one \| x | many`).message.forms).toEqual([['one | x'], ['many']])
    expect(parseMessage(raw`\{name\}`).message.forms).toEqual([['{name}']])
  })

  it.each([
    'Ação – “aspas” … ✓ ⌘⇧R',
    'Recording starts…',
    'Price: $5, 100% sure & ready',
    'Mode: {mode}',
    'about ~0:38 left',
    'line one\nline two',
    '[brackets] (parens) <angle',
    '',
  ])('accepts %j without issues', (source) => {
    expect(parseMessage(source).issues).toEqual([])
  })

  const rejected: [string, MessageIssueCode][] = [
    ['bad {', 'unterminated-placeholder'],
    ['bad }', 'unbalanced-brace'],
    ['a @ b', 'unescaped-at'],
    ['mail me at a@b.com', 'unescaped-at'],
    ['@:common.app.name', 'unescaped-at'],
    ['{}', 'empty-placeholder'],
    ['{a b}', 'invalid-placeholder'],
    ['{1a}', 'invalid-placeholder'],
    ['{0}', 'invalid-placeholder'],
    ['{a.b}', 'invalid-placeholder'],
    ['{a-b}', 'invalid-placeholder'],
    ["{'literal'}", 'invalid-placeholder'],
    ['a || b', 'empty-form'],
    ['| b', 'empty-form'],
    ['a |', 'empty-form'],
    ['a | b | c | d', 'too-many-forms'],
    [raw`a \x b`, 'bad-escape'],
    [raw`a \ b`, 'bad-escape'],
    ['ends with \\', 'bad-escape'],
  ]
  it.each(rejected)('rejects %j as %s', (source, code) => {
    expect(parseMessage(source).issues.map((issue) => issue.code)).toContain(code)
  })

  it('reports where the problem is, and nothing for a problem of the whole message', () => {
    const [bare] = parseMessage('ab @ cd').issues
    expect(bare).toMatchObject({ code: 'unescaped-at', index: 3 })
    const [whole] = parseMessage('a || b').issues
    expect(whole?.code).toBe('empty-form')
    expect(whole).not.toHaveProperty('index')
    expect(MAX_PLURAL_FORMS).toBe(3)
  })

  it('still returns a message to render when it has issues', () => {
    const result = parseMessage('keep {name and @ this')
    expect(result.issues.length).toBeGreaterThan(0)
    expect(renderMessage(result.message)).toBe('keep {name and @ this')
  })
})

describe('placeholderNames', () => {
  it('lists each name once, sorted, across all plural forms', () => {
    expect(placeholderNames(parseMessage('{b} and {a} | {count} {a}').message)).toEqual([
      'a',
      'b',
      'count',
    ])
    expect(placeholderNames(parseMessage('plain').message)).toEqual([])
  })
})

describe('pluralIndex', () => {
  it('picks singular only for exactly one when there are two forms', () => {
    expect(pluralIndex(1, 2)).toBe(0)
    expect(pluralIndex(0, 2)).toBe(1)
    expect(pluralIndex(2, 2)).toBe(1)
    expect(pluralIndex(1.5, 2)).toBe(1)
    expect(pluralIndex(-1, 2)).toBe(0)
  })

  it('picks zero, one or other when there are three forms', () => {
    expect(pluralIndex(0, 3)).toBe(0)
    expect(pluralIndex(1, 3)).toBe(1)
    expect(pluralIndex(2, 3)).toBe(2)
    expect(pluralIndex(1000, 3)).toBe(2)
    expect(pluralIndex(1.5, 3)).toBe(2)
    expect(pluralIndex(-1, 3)).toBe(1)
  })

  it('never indexes past the last form', () => {
    expect(pluralIndex(5, 1)).toBe(0)
    expect(pluralIndex(5, 4)).toBe(2)
  })
})

describe('renderMessage', () => {
  it('prints text, named values and numbers', () => {
    expect(render('Hello {name}!', { name: 'Ana' })).toBe('Hello Ana!')
    expect(render('{done}/{total}', { done: 3, total: 10 })).toBe('3/10')
    expect(render('Hello {name}!')).toBe('Hello !')
    expect(render('Mode: {mode}', { mode: 0 })).toBe('Mode: 0')
  })

  it('selects the plural form from a number, and uses the number as {count} and {n}', () => {
    const words = '{count} word | {count} words'
    expect(render(words, undefined, 1)).toBe('1 word')
    expect(render(words, undefined, 0)).toBe('0 words')
    expect(render(words, undefined, 5)).toBe('5 words')
    expect(render('{n} of many | {n} of {count}', undefined, 7)).toBe('7 of 7')
  })

  it('selects zero | one | other for three forms', () => {
    const files = 'no files | one file | {count} files'
    expect(render(files, undefined, 0)).toBe('no files')
    expect(render(files, undefined, 1)).toBe('one file')
    expect(render(files, undefined, 12)).toBe('12 files')
  })

  it('takes the count from the values, a number first, then the plural number', () => {
    const words = '{count} word | {count} words'
    expect(render(words, { count: 1 })).toBe('1 word')
    expect(render(words, { count: 3 })).toBe('3 words')
    expect(render('{n} word | {n} words', { n: 1 })).toBe('1 word')
    expect(render('{n} word | {n} words', { n: 4 })).toBe('4 words')
    // `n` picks the form, but {count} was not given, so it prints nothing.
    expect(render(words, { n: 1 })).toBe(' word')
    expect(render(words, { count: 3 }, 1)).toBe('3 words')
  })

  it('lets a formatted count stand for the number and still picks the form by the number', () => {
    const words = '{count} word | {count} words'
    expect(render(words, { count: '1,842' }, 1842)).toBe('1,842 words')
    expect(render(words, { count: '1' }, 1)).toBe('1 word')
  })

  it('uses the singular form when there is no count at all', () => {
    expect(render('car | cars')).toBe('car')
    expect(render('no apples | one apple | {count} apples')).toBe('one apple')
    expect(render('{count} things')).toBe(' things')
  })

  it('prints escapes as the literal character', () => {
    expect(render(raw`1 \| 2 \{x\} \@ \\`)).toBe('1 | 2 {x} @ \\')
  })

  it('reads only the values the caller gave, never the prototype of the object', () => {
    const message = '[{toString}][{constructor}][{__proto__}][{hasOwnProperty}]'
    expect(render(message, {})).toBe('[][][][]')
    expect(render(message, { toString: 'a', constructor: 'b', hasOwnProperty: 'c' })).toBe(
      '[a][b][][c]',
    )
  })
})
