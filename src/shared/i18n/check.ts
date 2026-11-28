// The rules `npm run check:i18n` enforces on locales/ (PKG-03). Pure functions over the parsed JSON,
// so they are unit-tested here; scripts/check-i18n.ts reads the folder, runs them and sets the exit
// code. Nothing in the app imports this file, so it never reaches a bundle.
//
// Erasable TypeScript only, `.ts` extensions in relative imports: Node runs it for the script.

import { flattenTree, isValidKey, type FlattenProblem } from './catalog.ts'
import { isLocale, SOURCE_LOCALE, SUPPORTED_LOCALES } from './locales.ts'
import { parseMessage, placeholderNames } from './message.ts'

export type ProblemCode =
  | 'empty-message'
  | 'html-in-message'
  | 'invalid-json'
  | 'invalid-key'
  | 'invalid-message'
  | 'invalid-namespace'
  | 'invalid-structure'
  | 'missing-key'
  | 'missing-locale'
  | 'missing-namespace'
  | 'placeholder-mismatch'
  | 'plural-mismatch'
  | 'unknown-key'
  | 'unknown-locale'
  | 'unknown-namespace'

export interface Problem {
  readonly code: ProblemCode
  /** The locale folder the problem is in. */
  readonly locale: string
  /** The namespace (the file name without `.json`), when the problem belongs to one file. */
  readonly namespace?: string
  /** The full dotted key, namespace first, when the problem belongs to one message. */
  readonly key?: string
  readonly message: string
}

/**
 * What the script read from locales/: locale folder, then namespace file, then the parsed JSON.
 * A file that could not be parsed maps to `undefined`; the script has reported it already.
 */
export type RawCatalogs = ReadonlyMap<string, ReadonlyMap<string, unknown>>

// An opening, closing or self-closing tag, the kind vue-i18n warns about.
const HTML_TAG = /<\/?[A-Za-z][\w-]*(?:\s[^>]*)?\/?>/

interface MessageProblem {
  readonly code: ProblemCode
  readonly message: string
}

/** Problems of one message on its own, whatever the other locales say. */
function messageProblems(text: string): MessageProblem[] {
  if (text.trim() === '') return [{ code: 'empty-message', message: 'the message is empty' }]
  const problems: MessageProblem[] = []
  if (HTML_TAG.test(text)) {
    problems.push({
      code: 'html-in-message',
      message:
        'the message contains HTML, which is only safe rendered as text: use component interpolation (<i18n-t>) for markup',
    })
  }
  if (text.includes('\r')) {
    problems.push({
      code: 'invalid-message',
      message: 'the message contains a carriage return, use \\n for a line break',
    })
  }
  for (const issue of parseMessage(text).issues) {
    const where = issue.index === undefined ? '' : ` (character ${String(issue.index + 1)})`
    problems.push({ code: 'invalid-message', message: `${issue.message}${where}` })
  }
  return problems
}

function quote(text: string): string {
  return `"${text.length > 60 ? `${text.slice(0, 57)}...` : text}"`
}

function describeList(names: readonly string[]): string {
  return names.map((name) => `{${name}}`).join(', ')
}

/** Compares one translated message with the English one: placeholders and plural forms. */
function compareMessages(sourceText: string, text: string): MessageProblem[] {
  const source = parseMessage(sourceText)
  const translated = parseMessage(text)
  // A message with a syntax problem is reported on its own; comparing it too would only add noise.
  if (source.issues.length > 0 || translated.issues.length > 0) return []
  const problems: MessageProblem[] = []
  const expected = placeholderNames(source.message)
  const actual = placeholderNames(translated.message)
  const missing = expected.filter((name) => !actual.includes(name))
  const unexpected = actual.filter((name) => !expected.includes(name))
  if (missing.length > 0 || unexpected.length > 0) {
    const parts = [
      missing.length > 0 ? `missing ${describeList(missing)}` : '',
      unexpected.length > 0 ? `unexpected ${describeList(unexpected)}` : '',
    ].filter((part) => part !== '')
    problems.push({
      code: 'placeholder-mismatch',
      message: `placeholders differ from ${SOURCE_LOCALE}: ${parts.join('; ')} (${SOURCE_LOCALE}: ${quote(sourceText)})`,
    })
  }
  if (source.message.forms.length !== translated.message.forms.length) {
    problems.push({
      code: 'plural-mismatch',
      message: `has ${String(translated.message.forms.length)} plural form(s), ${SOURCE_LOCALE} has ${String(source.message.forms.length)} (${SOURCE_LOCALE}: ${quote(sourceText)})`,
    })
  }
  return problems
}

function localeRank(locale: string): number {
  const index = (SUPPORTED_LOCALES as readonly string[]).indexOf(locale)
  return index === -1 ? SUPPORTED_LOCALES.length : index
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function compareProblems(a: Problem, b: Problem): number {
  return (
    localeRank(a.locale) - localeRank(b.locale) ||
    compareText(a.locale, b.locale) ||
    compareText(a.namespace ?? '', b.namespace ?? '') ||
    compareText(a.key ?? '', b.key ?? '') ||
    compareText(a.code, b.code)
  )
}

/**
 * Checks every locale folder against English, the source locale:
 *
 *  - each supported locale has a folder, and no other folder exists;
 *  - each locale has exactly the namespace files English has;
 *  - each file has exactly the keys English has: a missing translation fails the check;
 *  - keys and namespaces are valid identifiers, and values are messages or objects of messages;
 *  - each message is non-empty, free of HTML, and valid in the supported message syntax;
 *  - a translation keeps the placeholders and the number of plural forms of its English message.
 *
 * Returns the problems sorted by locale, namespace and key. Empty means the catalogs are in step.
 */
export function checkCatalogs(raw: RawCatalogs): Problem[] {
  const problems: Problem[] = []
  const add = (problem: Problem): void => {
    problems.push(problem)
  }

  for (const locale of SUPPORTED_LOCALES) {
    if (!raw.has(locale)) {
      add({ code: 'missing-locale', locale, message: `there is no locales/${locale}/ folder` })
    }
  }

  // locale -> namespace -> key -> message, for the files that are readable objects.
  const flats = new Map<string, Map<string, Map<string, string>>>()
  for (const [locale, files] of raw) {
    if (!isLocale(locale)) {
      add({
        code: 'unknown-locale',
        locale,
        message: `locales/${locale}/ is not a supported locale (${SUPPORTED_LOCALES.join(', ')}): add it to SUPPORTED_LOCALES in src/shared/i18n/locales.ts or remove the folder`,
      })
      continue
    }
    const namespaces = new Map<string, Map<string, string>>()
    for (const [namespace, content] of files) {
      if (!isValidKey(namespace)) {
        add({
          code: 'invalid-namespace',
          locale,
          namespace,
          message: `"${namespace}.json" is not a valid namespace name: use letters, digits and "_", and do not start with a digit`,
        })
        continue
      }
      if (content === undefined) continue
      const flat = new Map<string, string>()
      const structural: FlattenProblem[] = []
      flattenTree(content, namespace, flat, (problem) => structural.push(problem))
      for (const problem of structural) {
        add({ code: problem.code, locale, namespace, key: problem.key, message: problem.message })
      }
      // A file that is not an object at all has no keys to compare, so do not list each one as missing.
      if (structural.some((problem) => problem.key === namespace)) continue
      for (const [key, text] of flat) {
        for (const problem of messageProblems(text)) {
          add({ code: problem.code, locale, namespace, key, message: problem.message })
        }
      }
      namespaces.set(namespace, flat)
    }
    flats.set(locale, namespaces)
  }

  const source = flats.get(SOURCE_LOCALE)
  if (source === undefined) return problems.sort(compareProblems)
  const sourceFiles = raw.get(SOURCE_LOCALE)

  for (const [locale, namespaces] of flats) {
    if (locale === SOURCE_LOCALE) continue
    const files = raw.get(locale)
    for (const [namespace, sourceFlat] of source) {
      const flat = namespaces.get(namespace)
      if (flat === undefined) {
        // A file that is there but broken was reported above. Only an absent file is missing.
        if (files?.has(namespace) !== true) {
          add({
            code: 'missing-namespace',
            locale,
            namespace,
            message: `locales/${locale}/${namespace}.json is missing, ${SOURCE_LOCALE} has it`,
          })
        }
        continue
      }
      for (const [key, sourceText] of sourceFlat) {
        const text = flat.get(key)
        if (text === undefined) {
          add({
            code: 'missing-key',
            locale,
            namespace,
            key,
            message: `missing translation (${SOURCE_LOCALE}: ${quote(sourceText)})`,
          })
          continue
        }
        for (const problem of compareMessages(sourceText, text)) {
          add({ code: problem.code, locale, namespace, key, message: problem.message })
        }
      }
      for (const key of flat.keys()) {
        if (!sourceFlat.has(key)) {
          add({
            code: 'unknown-key',
            locale,
            namespace,
            key,
            message: `not in ${SOURCE_LOCALE}, the source locale: remove it, or add it to ${SOURCE_LOCALE} first`,
          })
        }
      }
    }
    for (const namespace of namespaces.keys()) {
      // An English file that is there but broken was reported above. Only an absent one is unknown.
      if (!source.has(namespace) && sourceFiles?.has(namespace) !== true) {
        add({
          code: 'unknown-namespace',
          locale,
          namespace,
          message: `locales/${locale}/${namespace}.json has no ${SOURCE_LOCALE} counterpart: add locales/${SOURCE_LOCALE}/${namespace}.json first, or remove this file`,
        })
      }
    }
  }
  return problems.sort(compareProblems)
}
