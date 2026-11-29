/**
 * The wire protocol between the main process and a utility process (ARCH-13).
 *
 * This file imports `zod` and nothing else: no Electron, no Node. It is read by the spawner in
 * `src/main/utility/spawn.ts`, by the runtime of the utility side in `src/utility/runtime.ts`, and
 * by their tests.
 *
 * ## How the two sides meet
 *
 * 1. Main forks the process and creates a `MessageChannelMain`. It keeps `port1` and transfers
 *    `port2` to the process in one message on the built-in parent port (`InitMessage`).
 * 2. The process starts `port2`, answers with `ready`, and from then on every message travels over
 *    the MessagePort, in both directions.
 *
 * ```
 *   main -> process   request   { id, type, payload }      ask for work; answered by result or failure
 *                     abort     { id }                     the caller gave up on request `id`
 *                     shutdown  {}                         finish up and exit
 *   process -> main   ready     { pid }                    the channel is up (the handshake)
 *                     result    { id, value }              request `id` succeeded
 *                     failure   { id, error }              request `id` failed (the handler threw)
 *                     event     { type, payload }          one-way news, such as progress
 *                     log       { level, scope, msg, ... } a line for the main process's log file
 * ```
 *
 * Every message is validated by the side that receives it, against the schemas below and against
 * the contract (`./contract.ts`) of the payload. Messages are plain structured-cloneable data.
 */
import { z } from 'zod'

/** Bumped when a message changes shape. Both ends ship in one bundle, so it only guards mistakes. */
export const PROTOCOL_VERSION = 1

// ---------------------------------------------------------------------------------------------
// Ports (structural types, so that tests pass plain objects and this file needs no Electron)
// ---------------------------------------------------------------------------------------------

export interface PortMessageEvent {
  readonly data: unknown
  /** The ports that came with the message. Only the first message on a parent port has any. */
  readonly ports?: readonly unknown[]
}

/** The part of Electron's `MessagePortMain` that the channel uses, on both sides. */
export interface ChannelPort {
  on(event: 'message', listener: (event: PortMessageEvent) => void): unknown
  on(event: 'close', listener: () => void): unknown
  /** `MessagePortMain` queues messages until this is called. */
  start(): void
  postMessage(message: unknown): void
  close(): void
}

export function isChannelPort(value: unknown): value is ChannelPort {
  return (
    typeof value === 'object' &&
    value !== null &&
    'on' in value &&
    typeof value.on === 'function' &&
    'start' in value &&
    typeof value.start === 'function' &&
    'postMessage' in value &&
    typeof value.postMessage === 'function' &&
    'close' in value &&
    typeof value.close === 'function'
  )
}

/** The part of `process.parentPort` of a utility process that the runtime uses. */
export interface ParentPortLike {
  on(event: 'message', listener: (event: PortMessageEvent) => void): unknown
}

// ---------------------------------------------------------------------------------------------
// Limits and log vocabulary
// ---------------------------------------------------------------------------------------------

/** Size caps of what crosses the channel. The senders clip to them, so a valid message never fails. */
export const WIRE_LIMITS = {
  /** Process names, error names and request or event names. */
  name: 100,
  message: 2_000,
  stack: 8_000,
  code: 64,
  scope: 64,
  type: 64,
} as const

/** The levels of `src/main/log/types.ts`. A test keeps the two lists in step. */
export const UTILITY_LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const

export type UtilityLogLevel = (typeof UTILITY_LOG_LEVELS)[number]

/** Higher is more severe. */
export const UTILITY_LOG_RANK: Readonly<Record<UtilityLogLevel, number>> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
}

/**
 * What a log call in a utility process may attach to a line. `err` is a thrown value (it crosses as
 * name, message, stack and code), `code` a registered code of `src/shared/errors.ts`. Every other
 * key lands in the record's `data`. Never log what a person said or typed.
 */
export type UtilityLogFields = { readonly [key: string]: unknown }

/** The logger of a utility process. It has the shape of the main process's `Logger`. */
export interface UtilityLogger {
  /** Dotted name of the component, relative to the process: `''` for the process itself. */
  readonly scope: string
  debug(message: string, fields?: UtilityLogFields): void
  info(message: string, fields?: UtilityLogFields): void
  warn(message: string, fields?: UtilityLogFields): void
  error(message: string, fields?: UtilityLogFields): void
  /** A logger for a part of this component. */
  child(name: string): UtilityLogger
}

// ---------------------------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------------------------

const idSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
const typeSchema = z.string().min(1).max(WIRE_LIMITS.type)
const logLevelSchema = z.enum(UTILITY_LOG_LEVELS)

/** Main -> process, once, on the parent port, with the process's end of the channel attached. */
export const initMessageSchema = z.strictObject({
  kind: z.literal('init'),
  protocol: z.literal(PROTOCOL_VERSION),
  /** The name the process was created with: `transcriber`. */
  name: z.string().min(1).max(WIRE_LIMITS.name),
  /** The level of the main log, so that the process does not send lines that would be dropped. */
  logLevel: logLevelSchema,
})
export type InitMessage = z.infer<typeof initMessageSchema>

// Fields that hold arbitrary data are `z.unknown().optional()`: in zod 4 a plain `z.unknown()` key
// is required, and a request without a payload (`z.void()`) has none.

export const requestMessageSchema = z.strictObject({
  kind: z.literal('request'),
  id: idSchema,
  type: typeSchema,
  payload: z.unknown().optional(),
})
export const abortMessageSchema = z.strictObject({ kind: z.literal('abort'), id: idSchema })
export const shutdownMessageSchema = z.strictObject({ kind: z.literal('shutdown') })

/** Everything main may send over the channel. */
export const toProcessMessageSchema = z.discriminatedUnion('kind', [
  requestMessageSchema,
  abortMessageSchema,
  shutdownMessageSchema,
])
export type ToProcessMessage = z.infer<typeof toProcessMessageSchema>

/** A thrown value, as text. `code` is whatever the error carried: main keeps it only if registered. */
export const wireErrorSchema = z.strictObject({
  name: z.string().max(WIRE_LIMITS.name),
  message: z.string().max(WIRE_LIMITS.message),
  stack: z.string().max(WIRE_LIMITS.stack).optional(),
  code: z.string().max(WIRE_LIMITS.code).optional(),
})
export type WireError = z.infer<typeof wireErrorSchema>

export const readyMessageSchema = z.strictObject({
  kind: z.literal('ready'),
  pid: z.number().int().min(0),
  protocol: z.literal(PROTOCOL_VERSION),
})
export const resultMessageSchema = z.strictObject({
  kind: z.literal('result'),
  id: idSchema,
  value: z.unknown().optional(),
})
export const failureMessageSchema = z.strictObject({
  kind: z.literal('failure'),
  id: idSchema,
  error: wireErrorSchema,
})
export const eventMessageSchema = z.strictObject({
  kind: z.literal('event'),
  type: typeSchema,
  payload: z.unknown().optional(),
})
export const logMessageSchema = z.strictObject({
  kind: z.literal('log'),
  level: logLevelSchema,
  /** Relative to the process: `''` for the process itself, `whisper` for a part of it. */
  scope: z.string().max(WIRE_LIMITS.scope),
  msg: z.string().max(WIRE_LIMITS.message),
  fields: z.record(z.string(), z.unknown()).optional(),
})
export type LogMessage = z.infer<typeof logMessageSchema>

/** Everything a process may send over the channel. */
export const toMainMessageSchema = z.discriminatedUnion('kind', [
  readyMessageSchema,
  resultMessageSchema,
  failureMessageSchema,
  eventMessageSchema,
  logMessageSchema,
])
export type ToMainMessage = z.infer<typeof toMainMessageSchema>

// ---------------------------------------------------------------------------------------------
// Making values safe to send
// ---------------------------------------------------------------------------------------------

/** Cuts `text` to `max` characters, marking the cut. */
export function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

function readProperty(object: object, key: string): unknown {
  try {
    return (object as Record<string, unknown>)[key]
  } catch {
    // A throwing getter or a revoked proxy.
    return undefined
  }
}

function readText(object: object, key: string): string | undefined {
  const value = readProperty(object, key)
  return typeof value === 'string' ? value : undefined
}

/** An Error, including one from another realm, where `instanceof` fails. May throw on a revoked proxy. */
function isErrorObject(value: object): value is Error {
  return value instanceof Error || Object.prototype.toString.call(value) === '[object Error]'
}

function describeNonError(thrown: unknown): string {
  if (typeof thrown === 'string') return thrown
  if (thrown === undefined || thrown === null) return 'A non-error value was thrown'
  try {
    const json = JSON.stringify(thrown)
    if (typeof json === 'string') return json
  } catch {
    // A cycle, a BigInt or a throwing toJSON: fall through to the generic description.
  }
  return Object.prototype.toString.call(thrown)
}

/**
 * Turns whatever was thrown (an Error, a string, an object, `undefined`) into what the channel
 * carries: name, message, stack and code, all clipped. Never throws.
 */
export function serializeError(thrown: unknown): WireError {
  try {
    if (typeof thrown === 'object' && thrown !== null) {
      const message = readText(thrown, 'message')
      if (message !== undefined) {
        // Covers an Error from another realm, which fails `instanceof Error`.
        const wire: WireError = {
          name: clip(readText(thrown, 'name') ?? 'Error', WIRE_LIMITS.name),
          message: clip(message, WIRE_LIMITS.message),
        }
        const stack = readText(thrown, 'stack')
        if (stack !== undefined) wire.stack = clip(stack, WIRE_LIMITS.stack)
        const code = readText(thrown, 'code')
        if (code !== undefined && code.length <= WIRE_LIMITS.code) wire.code = code
        return wire
      }
    }
    return { name: 'NonError', message: clip(describeNonError(thrown), WIRE_LIMITS.message) }
  } catch {
    // A throwing getter or a revoked proxy.
    return { name: 'NonError', message: 'A thrown value could not be read' }
  }
}

export interface JsonSafeLimits {
  /** Objects nested deeper than this are summarized. */
  readonly depth: number
  /** Keys per object and items per array kept. */
  readonly entries: number
  /** Longest string kept. */
  readonly text: number
}

export const DEFAULT_JSON_SAFE_LIMITS: JsonSafeLimits = { depth: 4, entries: 30, text: 1_000 }

/** `out[key] = value` would reshape `out` for the key `__proto__`. */
function setOwn(out: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true })
}

function walkRecord(
  object: object,
  depth: number,
  seen: WeakSet<object>,
  limits: JsonSafeLimits,
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const keys = Object.keys(object)
  for (const key of keys.slice(0, limits.entries)) {
    const descriptor = Object.getOwnPropertyDescriptor(object, key)
    if (descriptor === undefined) continue
    // An accessor is not run: logging a value never executes code that belongs to it.
    const value =
      'value' in descriptor ? walk(descriptor.value, depth + 1, seen, limits) : '[Getter]'
    setOwn(out, clip(key, WIRE_LIMITS.name), value)
  }
  if (keys.length > limits.entries) {
    setOwn(out, '…', `${String(keys.length - limits.entries)} more keys`)
  }
  return out
}

function walkError(
  error: Error,
  depth: number,
  seen: WeakSet<object>,
  limits: JsonSafeLimits,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...serializeError(error) }
  // `cause` is an own property that is not enumerable.
  const cause = readProperty(error, 'cause')
  if (cause !== undefined) setOwn(out, 'cause', walk(cause, depth + 1, seen, limits))
  return out
}

function walkObject(
  object: object,
  depth: number,
  seen: WeakSet<object>,
  limits: JsonSafeLimits,
): unknown {
  // Everything that inspects the object sits inside the `try`: `instanceof` and `Array.isArray`
  // throw on a revoked proxy.
  try {
    if (object instanceof Date) {
      return Number.isNaN(object.getTime()) ? 'Invalid Date' : object.toISOString()
    }
    if (object instanceof Map) return `[Map(${String(object.size)})]`
    if (object instanceof Set) return `[Set(${String(object.size)})]`
    if (object instanceof ArrayBuffer) return `[ArrayBuffer ${String(object.byteLength)} bytes]`
    if (ArrayBuffer.isView(object)) {
      return `[${object.constructor.name} ${String(object.byteLength)} bytes]`
    }
    if (seen.has(object)) return '[Circular]'
    if (depth >= limits.depth) {
      return Array.isArray(object) ? `[Array(${String(object.length)})]` : '[Object]'
    }
    seen.add(object)
    try {
      if (isErrorObject(object)) return walkError(object, depth, seen, limits)
      if (Array.isArray(object)) {
        const items = object
          .slice(0, limits.entries)
          .map((item) => walk(item, depth + 1, seen, limits))
        if (object.length > limits.entries) {
          items.push(`…${String(object.length - limits.entries)} more items`)
        }
        return items
      }
      return walkRecord(object, depth, seen, limits)
    } finally {
      seen.delete(object)
    }
  } catch {
    return '[Unreadable]'
  }
}

function walk(
  value: unknown,
  depth: number,
  seen: WeakSet<object>,
  limits: JsonSafeLimits,
): unknown {
  if (value === null) return null
  switch (typeof value) {
    case 'string':
      return clip(value, limits.text)
    case 'number':
      return Number.isFinite(value) ? value : String(value)
    case 'boolean':
      return value
    case 'undefined':
      return undefined
    case 'bigint':
      return `${String(value)}n`
    case 'symbol':
      return clip(value.toString(), limits.text)
    case 'function':
      return `[Function ${value.name === '' ? 'anonymous' : clip(value.name, WIRE_LIMITS.name)}]`
    default:
      // `typeof` is `object` here: null was handled above, and no other kind of value is left.
      return walkObject(value, depth, seen, limits)
  }
}

/**
 * A copy of `value` that is safe to send over the channel and small: no functions, symbols or
 * getters run, cycles and deep or wide structures summarized, strings clipped, errors turned into
 * name, message, stack and code. Never throws and never modifies its input.
 */
export function jsonSafe(
  value: unknown,
  limits: JsonSafeLimits = DEFAULT_JSON_SAFE_LIMITS,
): unknown {
  return walk(value, 0, new WeakSet(), limits)
}

/** The `fields` of a log message from what a log call passed: `undefined` when there was none. */
export function logFieldsToWire(
  fields: UtilityLogFields | undefined,
  limits: JsonSafeLimits = DEFAULT_JSON_SAFE_LIMITS,
): Record<string, unknown> | undefined {
  if (fields === undefined) return undefined
  try {
    return walkRecord(fields, 0, new WeakSet([fields]), limits)
  } catch {
    return { fields: '[Unreadable]' }
  }
}

/**
 * The scope of a log message: letters, digits, dot, underscore and hyphen, at most
 * `WIRE_LIMITS.scope` characters. A scope becomes a part of the name that main logs under.
 */
export function sanitizeScope(scope: string): string {
  return scope.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, WIRE_LIMITS.scope)
}
