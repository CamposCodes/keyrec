// The message format of locales/<locale>/<namespace>.json, and how a message becomes text.
//
// Messages are a strict subset of the vue-i18n message format. The renderer renders them with
// vue-i18n; the main process renders them with the translator in ./translator.ts, which uses this
// file. Both must print the same text from the same JSON, so the subset is small:
//
//   plain text
//   {name}         a named placeholder: letters, digits and "_", not starting with a digit
//   one | many     plural forms, at most three: two are singular | plural, three are
//                  zero | one | other
//   \{ \} \@ \| \\ a literal brace, at sign, pipe or backslash
//
// Everything else that vue-i18n would accept is rejected, because the main-process translator
// does not implement it: linked messages (`@:key`), list placeholders (`{0}`), literal
// interpolation (`{'x'}`) and HTML. `parseMessage` reports each problem as an issue, and
// scripts/check-i18n.ts turns the issues into CI failures. The translator ignores the issues and
// renders what it can, so a bad message never takes a window down in a shipped build.
//
// Erasable TypeScript only, `.ts` extensions in relative imports: Node runs this file directly
// for `npm run check:i18n`.

/** A piece of one plural form: literal text, or the name of a placeholder. */
export type MessagePart = string | { readonly placeholder: string }

export interface ParsedMessage {
  /** The plural forms in order. A message without `|` has exactly one. */
  readonly forms: readonly (readonly MessagePart[])[]
}

export type MessageIssueCode =
  | 'bad-escape'
  | 'empty-form'
  | 'empty-placeholder'
  | 'invalid-placeholder'
  | 'too-many-forms'
  | 'unbalanced-brace'
  | 'unescaped-at'
  | 'unterminated-placeholder'

export interface MessageIssue {
  readonly code: MessageIssueCode
  /** Zero-based offset into the source text. Absent for problems of the message as a whole. */
  readonly index?: number
  /** What is wrong and how to fix it, written for whoever edits the JSON. */
  readonly message: string
}

export interface ParseResult {
  readonly message: ParsedMessage
  readonly issues: readonly MessageIssue[]
}

export const MAX_PLURAL_FORMS = 3

const PLACEHOLDER_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const ESCAPABLE = '{}@|\\'

function trimEdge(form: MessagePart[], side: 'start' | 'end'): void {
  const position = side === 'start' ? 0 : form.length - 1
  const part = form[position]
  if (typeof part !== 'string') return
  const trimmed = side === 'start' ? part.trimStart() : part.trimEnd()
  if (trimmed === '') form.splice(position, 1)
  else form[position] = trimmed
}

/**
 * Splits a message into plural forms of text and placeholders. Like vue-i18n, the white space
 * next to a `|` belongs to the separator, so `car | cars` has the forms `car` and `cars`.
 */
export function parseMessage(source: string): ParseResult {
  const issues: MessageIssue[] = []
  const forms: MessagePart[][] = []
  let parts: MessagePart[] = []
  let text = ''

  const report = (code: MessageIssueCode, index: number | undefined, message: string): void => {
    issues.push(index === undefined ? { code, message } : { code, index, message })
  }
  const flushText = (): void => {
    if (text !== '') {
      parts.push(text)
      text = ''
    }
  }

  let index = 0
  while (index < source.length) {
    const char = source.charAt(index)
    if (char === '\\') {
      const next = source.charAt(index + 1)
      if (next !== '' && ESCAPABLE.includes(next)) {
        text += next
        index += 2
      } else {
        report(
          'bad-escape',
          index,
          'a backslash escapes one of { } @ | \\ (write \\\\ for a backslash)',
        )
        text += char
        index += 1
      }
    } else if (char === '{') {
      const end = source.indexOf('}', index + 1)
      if (end === -1) {
        report(
          'unterminated-placeholder',
          index,
          'a "{" is never closed (write \\{ for a literal brace)',
        )
        text += source.slice(index)
        index = source.length
      } else {
        const name = source.slice(index + 1, end)
        if (PLACEHOLDER_NAME.test(name)) {
          flushText()
          parts.push({ placeholder: name })
        } else if (name === '') {
          report(
            'empty-placeholder',
            index,
            'empty placeholder "{}" (write \\{\\} for literal braces)',
          )
          text += '{}'
        } else {
          report(
            'invalid-placeholder',
            index,
            `invalid placeholder "{${name}}": a name has letters, digits and "_" and does not start with a digit (write \\{ for a literal brace)`,
          )
          text += source.slice(index, end + 1)
        }
        index = end + 1
      }
    } else if (char === '}') {
      report('unbalanced-brace', index, 'a "}" closes nothing (write \\} for a literal brace)')
      text += char
      index += 1
    } else if (char === '@') {
      report('unescaped-at', index, 'a bare "@" starts a linked message in vue-i18n (write \\@)')
      text += char
      index += 1
    } else if (char === '|') {
      flushText()
      forms.push(parts)
      parts = []
      index += 1
    } else {
      text += char
      index += 1
    }
  }
  flushText()
  forms.push(parts)

  if (forms.length > 1) {
    forms.forEach((form, position) => {
      if (position > 0) trimEdge(form, 'start')
      if (position < forms.length - 1) trimEdge(form, 'end')
    })
    if (forms.some((form) => form.length === 0)) {
      report('empty-form', undefined, 'a plural form is empty (write \\| for a literal pipe)')
    }
  }
  if (forms.length > MAX_PLURAL_FORMS) {
    report(
      'too-many-forms',
      undefined,
      `${String(forms.length)} plural forms, at most ${String(MAX_PLURAL_FORMS)} are supported (write \\| for a literal pipe)`,
    )
  }
  return { message: { forms }, issues }
}

/** The names used by any plural form of a message, sorted. */
export function placeholderNames(message: ParsedMessage): string[] {
  const names = new Set<string>()
  for (const form of message.forms) {
    for (const part of form) {
      if (typeof part !== 'string') names.add(part.placeholder)
    }
  }
  return [...names].sort()
}

/** A value a placeholder can take. Format numbers with the locale's formatter first. */
export type MessageValue = string | number
export type MessageValues = Readonly<Record<string, MessageValue>>

/**
 * Which plural form a count selects. The rule of vue-i18n 11 without a custom `pluralRules`: two
 * forms are singular (exactly 1) | plural (everything else, 0 included); three forms are zero | one
 * | other. A negative count counts as its absolute value.
 */
export function pluralIndex(count: number, formCount: number): number {
  const magnitude = Math.abs(count)
  if (formCount === 2) return magnitude === 1 ? 0 : 1
  const index = magnitude === 0 ? 0 : magnitude === 1 ? 1 : 2
  return Math.min(index, formCount - 1)
}

function placeholderValue(values: MessageValues, name: string, plural: number | undefined): string {
  // Own properties only, as vue-i18n does: `{toString}` or `{__proto__}` must not reach the prototype.
  let value: MessageValue | undefined = Object.hasOwn(values, name) ? values[name] : undefined
  // As in vue-i18n: a call with a plural number supplies {count} and {n} unless the caller gave
  // them a (non-empty) value of their own, for example a number already formatted for the locale.
  if ((name === 'count' || name === 'n') && plural !== undefined && !value) value = plural
  return value === undefined ? '' : String(value)
}

/**
 * Renders a parsed message. `plural` picks the form of a plural message and fills {count} and {n}.
 * The form is selected like vue-i18n does: a numeric `count` value wins, then a numeric `n`, then
 * `plural`; with none of them the count is 1 (the singular form).
 */
export function renderMessage(
  message: ParsedMessage,
  values: MessageValues = {},
  plural?: number,
): string {
  const { forms } = message
  const selector =
    typeof values.count === 'number'
      ? values.count
      : typeof values.n === 'number'
        ? values.n
        : (plural ?? -1)
  const form = forms.length === 1 ? forms[0] : forms[pluralIndex(selector, forms.length)]
  let text = ''
  for (const part of form ?? []) {
    text += typeof part === 'string' ? part : placeholderValue(values, part.placeholder, plural)
  }
  return text
}
