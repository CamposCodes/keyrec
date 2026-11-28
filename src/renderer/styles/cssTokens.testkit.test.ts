import { describe, expect, it } from 'vitest'
import {
  atRuleBlocks,
  normalizeValue,
  parseDeclarations,
  parseRules,
  resolveMedia,
  resolveVars,
  splitTopLevel,
  stripComments,
  topLevelBlocks,
} from './cssTokens.testkit'

// The token tests lean on this reader, so a mistake in it could hide a mismatch in tokens.css.

describe('stripComments', () => {
  it('removes block comments, also across lines', () => {
    expect(stripComments('a/* one */b/* two\nlines */c')).toBe('abc')
  })
})

describe('splitTopLevel', () => {
  it('splits outside parentheses and quotes only', () => {
    expect(splitTopLevel("rgba(0, 0, 0, .5), 'a, b', url(x,y)", ',')).toEqual([
      'rgba(0, 0, 0, .5)',
      "'a, b'",
      'url(x,y)',
    ])
  })

  it('keeps an escaped quote inside the string', () => {
    expect(splitTopLevel("'it\\'s, ok', b", ',')).toEqual(["'it\\'s, ok'", 'b'])
  })

  it('collapses runs of spaces and drops empty pieces', () => {
    expect(splitTopLevel('a   b  (c d)', ' ')).toEqual(['a', 'b', '(c d)'])
    expect(splitTopLevel('a,,b,', ',')).toEqual(['a', 'b'])
  })
})

describe('topLevelBlocks', () => {
  it('returns each block with its prelude, keeping nested blocks in the body', () => {
    expect(topLevelBlocks('a{x:1} @media (m){ c{z:3} }')).toEqual([
      { prelude: 'a', body: 'x:1' },
      { prelude: '@media (m)', body: ' c{z:3} ' },
    ])
  })

  it('skips statements such as @import', () => {
    expect(topLevelBlocks("@import url('x.css'); a{x:1}")).toEqual([{ prelude: 'a', body: 'x:1' }])
  })

  it('ignores braces inside strings and parentheses', () => {
    expect(topLevelBlocks("a{content:'}'} b{content:'\\'}'}")).toEqual([
      { prelude: 'a', body: "content:'}'" },
      { prelude: 'b', body: "content:'\\'}'" },
    ])
    expect(topLevelBlocks('a{background:url({)}')).toEqual([
      { prelude: 'a', body: 'background:url({)' },
    ])
  })
})

describe('parseDeclarations', () => {
  it('reads name: value pairs, the last one wins, and values may hold colons', () => {
    const declarations = parseDeclarations("a: 1; b : 2 ;; a: 3; u: url('http://x/y')")
    expect([...declarations]).toEqual([
      ['a', '3'],
      ['b', '2'],
      ['u', "url('http://x/y')"],
    ])
  })

  it('ignores a piece with no name or no colon', () => {
    expect([...parseDeclarations(': nameless; word; ok: 1')]).toEqual([['ok', '1']])
  })
})

describe('parseRules', () => {
  it('splits the selector list at the top level and ignores comments', () => {
    const [rule] = parseRules('/* c */ a, :where(b, c) { x: 1 }')
    expect(rule?.selectors).toEqual(['a', ':where(b, c)'])
    expect([...(rule?.declarations ?? [])]).toEqual([['x', '1']])
    expect(rule?.media).toEqual([])
  })

  it('records the enclosing @media conditions, outermost first', () => {
    const rules = parseRules('@media (m1) { @media (m2) { a { x: 1 } } b { y: 2 } }')
    expect(rules.map((rule) => [rule.selectors[0], rule.media])).toEqual([
      ['a', ['(m1)', '(m2)']],
      ['b', ['(m1)']],
    ])
  })

  it('skips the other at-rules', () => {
    expect(parseRules('@font-face { src: x } @keyframes k { from { a: 1 } }')).toEqual([])
  })
})

describe('atRuleBlocks', () => {
  it('matches the at-rule by name, not by a longer name', () => {
    const css = '@font-face{a:1} @font-faces{b:2} @property --x{c:3}'
    expect(atRuleBlocks(css, '@font-face')).toEqual([{ prelude: '@font-face', body: 'a:1' }])
    expect(atRuleBlocks(css, '@property').map((block) => block.prelude)).toEqual(['@property --x'])
  })
})

describe('resolveMedia', () => {
  const css = 'a{x:1} @media (m){ b{y:2} @media (n){ c{z:3} } } d{w:4}'
  const names = (output: string): string[] =>
    [...output.matchAll(/(\w)\s*\{/g)].map((m) => m[1] ?? '')

  it('keeps the rules of a matching block in place and drops the others', () => {
    expect(names(resolveMedia(css, (condition) => condition === '(m)'))).toEqual(['a', 'b', 'd'])
    expect(names(resolveMedia(css, () => true))).toEqual(['a', 'b', 'c', 'd'])
    expect(names(resolveMedia(css, () => false))).toEqual(['a', 'd'])
  })
})

describe('resolveVars', () => {
  const lookup = (name: string): string | undefined =>
    ({ '--a': '1px', '--b': 'var(--a) solid', '--loop': 'var(--loop)' })[name]

  it('replaces var() references, also nested ones', () => {
    expect(resolveVars('0 var(--a) var(--b)', lookup)).toBe('0 1px 1px solid')
  })

  it('throws for an undefined property and for a cycle', () => {
    expect(() => resolveVars('var(--missing)', lookup)).toThrow('--missing is not defined')
    expect(() => resolveVars('var(--loop)', lookup)).toThrow('too deep')
  })
})

describe('normalizeValue', () => {
  it('lowers case, drops spaces around separators and shortens numbers', () => {
    expect(normalizeValue('  RGBA( 0 , 0, 0 , .50 )  ')).toBe('rgba(0,0,0,0.5)')
    expect(normalizeValue('0 -1.5px 0 0.20')).toBe('0 -1.5px 0 0.2')
    expect(normalizeValue('0.50px')).toBe('0.5px')
  })

  it('uses single quotes', () => {
    expect(normalizeValue('"Sora", \'DM Mono\'')).toBe("'sora','dm mono'")
  })

  it('leaves hex colors and words that end in digits alone', () => {
    expect(normalizeValue('#1C1C1E #00ff00 #000000')).toBe('#1c1c1e #00ff00 #000000')
    // The space after `)` goes too (both sides of a comparison are normalized the same way).
    expect(normalizeValue('format(woff2) var(--space-10)')).toBe('format(woff2)var(--space-10)')
  })
})
