import { describe, expect, it } from 'vitest'
import { flattenCatalog, flattenTree, isValidKey, type FlattenProblem } from './catalog.ts'

describe('isValidKey', () => {
  it.each(['cancel', 'startRecording', 'CAP_E_DISK', '_private', 'a1', 'A'])(
    'accepts %j',
    (key) => {
      expect(isValidKey(key)).toBe(true)
    },
  )

  it.each(['', '1a', 'a-b', 'a.b', 'a b', '$x', 'ação', '__proto__', 'constructor', 'prototype'])(
    'rejects %j',
    (key) => {
      expect(isValidKey(key)).toBe(false)
    },
  )
})

describe('flattenTree', () => {
  it('turns a nested object into dotted keys, namespace first', () => {
    const into = new Map<string, string>()
    flattenTree(
      { actions: { cancel: 'Cancel', deep: { er: 'Deeper' } }, title: 'Title' },
      'common',
      into,
    )
    expect([...into]).toEqual([
      ['common.actions.cancel', 'Cancel'],
      ['common.actions.deep.er', 'Deeper'],
      ['common.title', 'Title'],
    ])
  })

  it('skips and reports what is not a message, and what is not a valid key', () => {
    const problems: FlattenProblem[] = []
    const into = new Map<string, string>()
    flattenTree(
      {
        ok: 'fine',
        count: 3,
        list: ['a'],
        nothing: null,
        flag: true,
        'bad-key': 'x',
        nested: { 1: 'y' },
      },
      'ns',
      into,
      (problem) => problems.push(problem),
    )
    expect([...into.keys()]).toEqual(['ns.ok'])
    expect(problems.map((problem) => [problem.code, problem.key])).toEqual([
      ['invalid-structure', 'ns.count'],
      ['invalid-structure', 'ns.list'],
      ['invalid-structure', 'ns.nothing'],
      ['invalid-structure', 'ns.flag'],
      ['invalid-key', 'ns.bad-key'],
      ['invalid-key', 'ns.nested.1'],
    ])
    expect(problems[0]?.message).toContain('a number')
    expect(problems[1]?.message).toContain('an array')
    expect(problems[2]?.message).toContain('null')
  })

  it.each([null, [], 'text', 7, undefined])('reports a root that is %j', (root) => {
    const problems: FlattenProblem[] = []
    flattenTree(root, 'ns', new Map(), (problem) => problems.push(problem))
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatchObject({ code: 'invalid-structure', key: 'ns' })
  })

  it('does not follow keys that would reach the prototype chain', () => {
    const into = new Map<string, string>()
    const problems: FlattenProblem[] = []
    // JSON.parse makes "__proto__" an ordinary own property, unlike an object literal.
    const tree: unknown = JSON.parse('{"__proto__": {"polluted": "yes"}, "safe": "ok"}')
    flattenTree(tree, 'ns', into, (problem) => problems.push(problem))
    expect([...into.keys()]).toEqual(['ns.safe'])
    expect(problems).toHaveLength(1)
    expect(problems[0]?.code).toBe('invalid-key')
    expect(Object.prototype).not.toHaveProperty('polluted')
  })
})

describe('flattenCatalog', () => {
  it('flattens every namespace of a locale', () => {
    const flat = flattenCatalog({
      common: { actions: { cancel: 'Cancel' } },
      tray: { start: 'Start' },
    })
    expect([...flat]).toEqual([
      ['common.actions.cancel', 'Cancel'],
      ['tray.start', 'Start'],
    ])
  })

  it('is empty for an empty catalog', () => {
    expect(flattenCatalog({}).size).toBe(0)
  })
})
