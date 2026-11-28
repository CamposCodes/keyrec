import { createI18n } from 'vue-i18n'
import { describe, expect, it } from 'vitest'
import { loadBundledCatalogs } from './bundled.ts'
import { flattenCatalog, type Catalogs } from './catalog.ts'
import { createFormatter } from './format.ts'
import { SUPPORTED_LOCALES, type Locale } from './locales.ts'
import { parseMessage, placeholderNames, type MessageValues } from './message.ts'
import { createTranslator } from './translator.ts'

// The renderer renders messages with vue-i18n and the main process with ./translator.ts. Both read
// the same JSON, so they have to print the same text. This is the test that holds them together:
// it renders a corpus of syntax cases, and then every message committed under locales/, with both
// engines and every way to call `t`.

type Call =
  | readonly []
  | readonly [count: number]
  | readonly [values: MessageValues]
  | readonly [values: MessageValues, count: number]

/** Both engines behind one signature: `render.vue(key, call)` and `render.main(key, call)`. */
function enginesFor(catalogs: Catalogs, locale: Locale) {
  const vue = createI18n({
    legacy: false,
    locale,
    fallbackLocale: 'en',
    messages: catalogs,
    missingWarn: false,
    fallbackWarn: false,
    warnHtmlMessage: false,
  }).global
  const main = createTranslator<string>({ catalogs, locale })
  return {
    vue(key: string, call: Call): string {
      if (call.length === 0) return vue.t(key)
      if (call.length === 2) return vue.t(key, call[0], call[1])
      // Each overload of `t` takes one of the two, so the union is split here.
      return typeof call[0] === 'number' ? vue.t(key, call[0]) : vue.t(key, call[0])
    },
    main(key: string, call: Call): string {
      if (call.length === 0) return main.t(key)
      if (call.length === 2) return main.t(key, call[0], call[1])
      return typeof call[0] === 'number' ? main.t(key, call[0]) : main.t(key, call[0])
    },
  }
}

const corpus: Record<string, string> = {
  plain: 'Cancel',
  unicode: 'Ação – “aspas” … ✓ ⌘⇧R',
  symbols: 'Price: $5, 100% sure & ready ~0:38 [x] (y) <z',
  lineBreak: 'line one\nline two',
  named: 'Hello {name}!',
  twoNamed: '{done} of {total} done',
  adjacent: '{name}{name}{count}',
  percent: '{pct}% done',
  plural2: '{count} word | {count} words',
  plural2WithN: '{n} word | {n} words',
  plural2NoPlaceholder: 'car | cars',
  plural3: 'no files | one file | {count} files',
  pluralMixed: '{name} has {count} item | {name} has {count} items',
  trimmedPipes: '  a  |  b  ',
  tightPipes: '{count} item|{count} items',
  escapes: String.raw`1 \| 2 \{x\} \@ \\ done`,
  escapedPipeInPlural: String.raw`one \| x | many`,
  escapedBracesAreText: String.raw`\{name\} stays`,
  prototypeNames: '[{toString}][{constructor}][{__proto__}][{hasOwnProperty}]',
  empty: '',
}

const values = { name: 'Ana', done: 3, total: 10, pct: 64 }
const calls: Call[] = [
  [],
  [0],
  [1],
  [2],
  [7],
  [-1],
  [values],
  [{ ...values, count: 5 }],
  [values, 0],
  [values, 1],
  [values, 5],
  [{ count: '1,842' }, 1842],
  [{ count: '1' }, 1],
  [{ count: 1 }],
  [{ count: 3 }],
  [{ n: 1 }],
  [{ n: 4 }],
  [{ name: 'Ana' }, 2],
]

describe('vue-i18n and the main-process translator', () => {
  it('print the same text for every kind of message and every way to call `t`', () => {
    const { vue, main } = enginesFor({ en: { corpus }, 'pt-BR': { corpus } }, 'en')
    for (const key of Object.keys(corpus)) {
      for (const call of calls) {
        const path = `corpus.${key}`
        expect(main(path, call), `${path} ${JSON.stringify(call)}`).toBe(vue(path, call))
      }
    }
  })

  it('print the same text for every message of every locale under locales/', () => {
    const catalogs = loadBundledCatalogs()
    let compared = 0
    for (const locale of SUPPORTED_LOCALES) {
      const { vue, main } = enginesFor(catalogs, locale)
      for (const [key, text] of flattenCatalog(catalogs[locale])) {
        const { message } = parseMessage(text)
        const names = placeholderNames(message)
        const named: MessageValues = Object.fromEntries(
          names
            .filter((name) => name !== 'count' && name !== 'n')
            .map((name) => [name, `<${name}>`]),
        )
        const plural = message.forms.length > 1 || names.includes('count') || names.includes('n')
        const messageCalls: Call[] = plural
          ? [0, 1, 2, 5, 100].map((count): Call => [named, count])
          : [[named]]
        for (const call of messageCalls) {
          expect(main(key, call), `${locale} ${key} ${JSON.stringify(call)}`).toBe(vue(key, call))
          compared += 1
        }
      }
    }
    expect(compared).toBeGreaterThan(0)
  })

  it('print a count that was formatted for the locale the same way', () => {
    const catalogs = loadBundledCatalogs()
    for (const locale of SUPPORTED_LOCALES) {
      const { vue, main } = enginesFor(catalogs, locale)
      const count = createFormatter(locale).number(1842)
      const call: Call = [{ count }, 1842]
      expect(main('common.counts.words', call)).toBe(vue('common.counts.words', call))
      expect(main('common.counts.words', call)).toContain(count)
    }
  })
})
