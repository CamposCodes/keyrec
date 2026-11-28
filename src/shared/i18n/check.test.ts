import { describe, expect, it } from 'vitest'
import { checkCatalogs, type Problem, type ProblemCode, type RawCatalogs } from './check.ts'

type Files = Record<string, unknown>

/** Builds what the script reads: `{ en: { common: {...} }, 'pt-BR': { common: {...} } }`. */
function catalogs(locales: Record<string, Files>): RawCatalogs {
  return new Map(
    Object.entries(locales).map(([locale, files]) => [locale, new Map(Object.entries(files))]),
  )
}

const en = {
  actions: { cancel: 'Cancel', save: 'Save' },
  greeting: 'Hello {name}!',
  words: '{count} word | {count} words',
}
const ptBR = {
  actions: { cancel: 'Cancelar', save: 'Salvar' },
  greeting: 'Olá, {name}!',
  words: '{count} palavra | {count} palavras',
}

function codes(problems: readonly Problem[]): ProblemCode[] {
  return problems.map((problem) => problem.code)
}

describe('checkCatalogs', () => {
  it('finds nothing when the locales are in step', () => {
    expect(checkCatalogs(catalogs({ en: { common: en }, 'pt-BR': { common: ptBR } }))).toEqual([])
  })

  it('finds nothing in several namespaces, and the order of keys does not matter', () => {
    const reordered = { words: ptBR.words, greeting: ptBR.greeting, actions: ptBR.actions }
    expect(
      checkCatalogs(
        catalogs({
          en: { common: en, tray: { start: 'Start' } },
          'pt-BR': { tray: { start: 'Iniciar' }, common: reordered },
        }),
      ),
    ).toEqual([])
  })

  describe('a missing pt-BR key', () => {
    it('fails, and says which key and what English has', () => {
      const problems = checkCatalogs(
        catalogs({
          en: { common: en },
          'pt-BR': { common: { ...ptBR, actions: { cancel: 'Cancelar' } } },
        }),
      )
      expect(problems).toEqual([
        {
          code: 'missing-key',
          locale: 'pt-BR',
          namespace: 'common',
          key: 'common.actions.save',
          message: 'missing translation (en: "Save")',
        },
      ])
    })

    it('fails for a whole missing group, once per key', () => {
      const problems = checkCatalogs(
        catalogs({
          en: { common: en },
          'pt-BR': { common: { greeting: ptBR.greeting, words: ptBR.words } },
        }),
      )
      expect(problems.map((problem) => problem.key)).toEqual([
        'common.actions.cancel',
        'common.actions.save',
      ])
      expect(codes(problems)).toEqual(['missing-key', 'missing-key'])
    })

    it('quotes a long English message in short', () => {
      const long = 'x'.repeat(100)
      const [problem] = checkCatalogs(
        catalogs({ en: { common: { long } }, 'pt-BR': { common: {} } }),
      )
      expect(problem?.message).toContain(`"${'x'.repeat(57)}..."`)
    })
  })

  it('finds a key that only a translation has', () => {
    const problems = checkCatalogs(
      catalogs({ en: { common: en }, 'pt-BR': { common: { ...ptBR, extra: 'Extra' } } }),
    )
    expect(problems).toMatchObject([{ code: 'unknown-key', locale: 'pt-BR', key: 'common.extra' }])
  })

  describe('files and folders', () => {
    it('finds a namespace file a locale lacks, without a missing key for each message', () => {
      const problems = checkCatalogs(
        catalogs({ en: { common: en, tray: { start: 'Start' } }, 'pt-BR': { common: ptBR } }),
      )
      expect(problems).toMatchObject([
        { code: 'missing-namespace', locale: 'pt-BR', namespace: 'tray' },
      ])
    })

    it('finds a namespace file English lacks', () => {
      const problems = checkCatalogs(
        catalogs({ en: { common: en }, 'pt-BR': { common: ptBR, tray: { a: 'b' } } }),
      )
      expect(problems).toMatchObject([
        { code: 'unknown-namespace', locale: 'pt-BR', namespace: 'tray' },
      ])
    })

    it('finds a file whose name differs in case, which Linux would treat as another file', () => {
      const problems = checkCatalogs(catalogs({ en: { common: en }, 'pt-BR': { Common: ptBR } }))
      expect(problems).toMatchObject([
        { code: 'unknown-namespace', namespace: 'Common' },
        { code: 'missing-namespace', namespace: 'common' },
      ])
    })

    it('finds a supported locale without a folder', () => {
      const problems = checkCatalogs(catalogs({ en: { common: en } }))
      expect(problems).toMatchObject([{ code: 'missing-locale', locale: 'pt-BR' }])
    })

    it('finds a folder that is not a supported locale, and ignores what is inside', () => {
      const problems = checkCatalogs(
        catalogs({
          en: { common: en },
          'pt-BR': { common: ptBR },
          fr: { common: { nope: 'non' } },
        }),
      )
      expect(problems).toMatchObject([{ code: 'unknown-locale', locale: 'fr' }])
      expect(problems[0]?.message).toContain('SUPPORTED_LOCALES')
    })

    it('finds a namespace name that is not an identifier', () => {
      const problems = checkCatalogs(
        catalogs({
          en: { common: en, 'my-file': { a: 'b' } },
          'pt-BR': { common: ptBR, 'my-file': { a: 'c' } },
        }),
      )
      expect(codes(problems)).toEqual(['invalid-namespace', 'invalid-namespace'])
    })

    it('has nothing to compare against when English is missing, and says so once', () => {
      const problems = checkCatalogs(catalogs({ 'pt-BR': { common: ptBR } }))
      expect(problems).toMatchObject([{ code: 'missing-locale', locale: 'en' }])
    })

    it('does not pile on when a file could not be parsed: the script reported it', () => {
      const brokenPt = checkCatalogs(
        catalogs({ en: { common: en }, 'pt-BR': { common: undefined } }),
      )
      expect(brokenPt).toEqual([])
      const brokenEn = checkCatalogs(
        catalogs({ en: { common: undefined }, 'pt-BR': { common: ptBR } }),
      )
      expect(brokenEn).toEqual([])
    })
  })

  describe('structure', () => {
    it.each([
      ['a number', { a: 3 }],
      ['an array', { a: ['x'] }],
      ['null', { a: null }],
      ['a boolean', { a: true }],
    ])('rejects %s where a message is expected', (_label, tree) => {
      const problems = checkCatalogs(
        catalogs({ en: { common: tree }, 'pt-BR': { common: { a: 'x' } } }),
      )
      expect(problems.filter((problem) => problem.locale === 'en')).toMatchObject([
        { code: 'invalid-structure', key: 'common.a' },
      ])
    })

    it('rejects a file that is not an object, without a missing key for each message', () => {
      const problems = checkCatalogs(
        catalogs({ en: { common: en }, 'pt-BR': { common: ['not', 'an object'] } }),
      )
      expect(problems).toMatchObject([
        { code: 'invalid-structure', locale: 'pt-BR', key: 'common' },
      ])
    })

    it.each(['bad-key', '1st', 'a b', '__proto__'])('rejects the key %j', (key) => {
      const tree = JSON.parse(`{"${key}": "x"}`) as unknown
      const problems = checkCatalogs(catalogs({ en: { common: tree }, 'pt-BR': { common: {} } }))
      expect(codes(problems.filter((problem) => problem.locale === 'en'))).toEqual(['invalid-key'])
    })
  })

  describe('each message', () => {
    it.each(['', '   ', '\n'])('rejects the empty message %j', (empty) => {
      const problems = checkCatalogs(
        catalogs({ en: { common: { a: 'A' } }, 'pt-BR': { common: { a: empty } } }),
      )
      expect(problems).toMatchObject([{ code: 'empty-message', locale: 'pt-BR', key: 'common.a' }])
    })

    it.each(['Click <b>here</b>', 'a <br/> b', '<a href="x">link</a>', 'closing </p> tag'])(
      'rejects HTML in %j',
      (html) => {
        const problems = checkCatalogs(
          catalogs({ en: { common: { a: html } }, 'pt-BR': { common: { a: html } } }),
        )
        expect(codes(problems)).toEqual(['html-in-message', 'html-in-message'])
      },
    )

    it('leaves a lone angle bracket alone', () => {
      expect(
        checkCatalogs(
          catalogs({
            en: { common: { a: 'x < y and y > z' } },
            'pt-BR': { common: { a: 'x < y e y > z' } },
          }),
        ),
      ).toEqual([])
    })

    it('reports syntax problems of the message syntax, with the position', () => {
      const problems = checkCatalogs(
        catalogs({
          en: { common: { mail: 'mail a@b.com', open: 'bad {x', empty: 'a || b' } },
          'pt-BR': { common: { mail: 'mail a@b.com', open: 'ruim {x', empty: 'a || b' } },
        }),
      )
      expect(codes(problems)).toEqual(Array<ProblemCode>(6).fill('invalid-message'))
      const mail = problems.find(
        (problem) => problem.key === 'common.mail' && problem.locale === 'en',
      )
      expect(mail?.message).toContain('(character 7)')
      expect(mail?.message).toContain('\\@')
    })

    it('rejects a carriage return', () => {
      const problems = checkCatalogs(
        catalogs({ en: { common: { a: 'one\r\ntwo' } }, 'pt-BR': { common: { a: 'um\ndois' } } }),
      )
      expect(problems).toMatchObject([{ code: 'invalid-message', locale: 'en' }])
    })

    it('accepts the escapes', () => {
      const text = String.raw`1 \| 2 \{x\} \@ \\`
      expect(
        checkCatalogs(catalogs({ en: { common: { a: text } }, 'pt-BR': { common: { a: text } } })),
      ).toEqual([])
    })
  })

  describe('placeholders and plural forms', () => {
    it('finds a placeholder the translation dropped', () => {
      const problems = checkCatalogs(
        catalogs({ en: { common: en }, 'pt-BR': { common: { ...ptBR, greeting: 'Olá!' } } }),
      )
      expect(problems).toMatchObject([{ code: 'placeholder-mismatch', key: 'common.greeting' }])
      expect(problems[0]?.message).toContain('missing {name}')
    })

    it('finds a placeholder the translation made up, and one it renamed', () => {
      const made = checkCatalogs(
        catalogs({
          en: { common: en },
          'pt-BR': { common: { ...ptBR, greeting: 'Olá, {name} {surname}!' } },
        }),
      )
      expect(made[0]?.message).toContain('unexpected {surname}')
      const renamed = checkCatalogs(
        catalogs({
          en: { common: en },
          'pt-BR': { common: { ...ptBR, greeting: 'Olá, {nome}!' } },
        }),
      )
      expect(renamed[0]?.message).toContain('missing {name}; unexpected {nome}')
    })

    it('compares the names used in any form, so a form may leave one out', () => {
      const source = { files: 'no files | one file | {count} files' }
      const same = { files: 'nenhum arquivo | um arquivo | {count} arquivos' }
      expect(
        checkCatalogs(catalogs({ en: { common: source }, 'pt-BR': { common: same } })),
      ).toEqual([])
    })

    it('finds a different number of plural forms', () => {
      const problems = checkCatalogs(
        catalogs({
          en: { common: { files: 'no files | one file | {count} files' } },
          'pt-BR': { common: { files: '{count} arquivo | {count} arquivos' } },
        }),
      )
      expect(problems).toMatchObject([{ code: 'plural-mismatch', key: 'common.files' }])
      expect(problems[0]?.message).toContain('has 2 plural form(s), en has 3')
    })

    it('does not compare a message that has a syntax problem', () => {
      const problems = checkCatalogs(
        catalogs({ en: { common: { a: 'Hi {name}' } }, 'pt-BR': { common: { a: 'Oi {nome' } } }),
      )
      expect(codes(problems)).toEqual(['invalid-message'])
    })
  })

  it('lists problems by locale order, then namespace, then key', () => {
    const problems = checkCatalogs(
      catalogs({
        'pt-BR': { tray: { b: 'b' }, common: { z: 'z', a: 'a' } },
        en: { common: { z: 'Z', a: 'A', m: 'M' }, tray: { b: 'B', c: 'C' } },
        fr: {},
      }),
    )
    expect(problems.map((problem) => `${problem.locale}:${problem.key ?? ''}`)).toEqual([
      'pt-BR:common.m',
      'pt-BR:tray.c',
      'fr:',
    ])
  })
})
