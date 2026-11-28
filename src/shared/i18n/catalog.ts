// A locale's messages as data: the JSON files of locales/<locale>/ turned into objects, and helpers
// that walk them. Erasable TypeScript only, `.ts` extensions in relative imports: Node runs this
// file directly for `npm run check:i18n`.

import type { Locale } from './locales.ts'

/** A nested object of messages, the content of one namespace file: `{ actions: { cancel: "Cancel" } }`. */
export type MessageTree = { readonly [key: string]: string | MessageTree }

/** Every message of one locale: namespace (the file name without `.json`) to its tree. */
export type Catalog = Readonly<Record<string, MessageTree>>

/** The catalogs of all supported locales. */
export type Catalogs = Readonly<Record<Locale, Catalog>>

/**
 * Keys and namespaces are JavaScript identifiers without `$`, so that `common.actions.cancel` is
 * one unambiguous path for vue-i18n, for the typed key union and for the main-process translator.
 */
export const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
const RESERVED_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype'])

export function isValidKey(key: string): boolean {
  return KEY_PATTERN.test(key) && !RESERVED_KEYS.has(key)
}

export type FlattenProblemCode = 'invalid-key' | 'invalid-structure'

export interface FlattenProblem {
  readonly code: FlattenProblemCode
  /** Full dotted key of the offending entry, namespace first. */
  readonly key: string
  readonly message: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function describe(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'an array'
  return `a ${typeof value}`
}

/**
 * Adds every message of `tree` to `into` as `prefix.a.b` -> text. Entries that are not a message
 * or an object of messages, and keys that are not valid, are skipped and reported to `onProblem`.
 * `tree` is `unknown` because it comes straight from `JSON.parse`.
 */
export function flattenTree(
  tree: unknown,
  prefix: string,
  into: Map<string, string>,
  onProblem?: (problem: FlattenProblem) => void,
): void {
  if (!isRecord(tree)) {
    onProblem?.({
      code: 'invalid-structure',
      key: prefix,
      message: `${describe(tree)} where an object of messages is expected`,
    })
    return
  }
  for (const [name, value] of Object.entries(tree)) {
    const key = `${prefix}.${name}`
    if (!isValidKey(name)) {
      onProblem?.({
        code: 'invalid-key',
        key,
        message: `"${name}" is not a valid key: use letters, digits and "_", and do not start with a digit`,
      })
    } else if (typeof value === 'string') {
      into.set(key, value)
    } else if (isRecord(value)) {
      flattenTree(value, key, into, onProblem)
    } else {
      onProblem?.({
        code: 'invalid-structure',
        key,
        message: `must be a message or an object of messages, found ${describe(value)}`,
      })
    }
  }
}

/** All messages of a locale as `namespace.a.b` -> text. Invalid entries are skipped. */
export function flattenCatalog(catalog: Catalog): Map<string, string> {
  const flat = new Map<string, string>()
  for (const [namespace, tree] of Object.entries(catalog)) flattenTree(tree, namespace, flat)
  return flat
}
