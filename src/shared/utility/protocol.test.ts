import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { LOG_LEVELS, LOG_LEVEL_RANK } from '../../main/log/types'
import {
  abortMessageSchema,
  clip,
  DEFAULT_JSON_SAFE_LIMITS,
  eventMessageSchema,
  failureMessageSchema,
  initMessageSchema,
  isChannelPort,
  jsonSafe,
  logFieldsToWire,
  logMessageSchema,
  PROTOCOL_VERSION,
  readyMessageSchema,
  requestMessageSchema,
  resultMessageSchema,
  sanitizeScope,
  serializeError,
  shutdownMessageSchema,
  toMainMessageSchema,
  toProcessMessageSchema,
  UTILITY_LOG_LEVELS,
  UTILITY_LOG_RANK,
  WIRE_LIMITS,
  wireErrorSchema,
} from './protocol'

describe('the log vocabulary', () => {
  it('is the vocabulary of the main process log', () => {
    expect(UTILITY_LOG_LEVELS).toEqual(LOG_LEVELS)
    expect(UTILITY_LOG_RANK).toEqual(LOG_LEVEL_RANK)
  })
})

describe('the message schemas', () => {
  const init = { kind: 'init', protocol: PROTOCOL_VERSION, name: 'transcriber', logLevel: 'info' }

  it('accept every message of the protocol', () => {
    expect(initMessageSchema.safeParse(init).success).toBe(true)
    expect(requestMessageSchema.safeParse({ kind: 'request', id: 1, type: 'ping' }).success).toBe(
      true,
    )
    expect(
      requestMessageSchema.safeParse({ kind: 'request', id: 0, type: 'ping', payload: undefined })
        .success,
    ).toBe(true)
    expect(abortMessageSchema.safeParse({ kind: 'abort', id: 7 }).success).toBe(true)
    expect(shutdownMessageSchema.safeParse({ kind: 'shutdown' }).success).toBe(true)
    expect(readyMessageSchema.safeParse({ kind: 'ready', pid: 12, protocol: 1 }).success).toBe(true)
    expect(resultMessageSchema.safeParse({ kind: 'result', id: 1 }).success).toBe(true)
    expect(
      resultMessageSchema.safeParse({ kind: 'result', id: 1, value: { a: [1] } }).success,
    ).toBe(true)
    expect(
      failureMessageSchema.safeParse({
        kind: 'failure',
        id: 1,
        error: { name: 'Error', message: 'x', stack: 's', code: 'ENOENT' },
      }).success,
    ).toBe(true)
    expect(
      eventMessageSchema.safeParse({ kind: 'event', type: 'progress', payload: 1 }).success,
    ).toBe(true)
    expect(
      logMessageSchema.safeParse({ kind: 'log', level: 'warn', scope: '', msg: 'x' }).success,
    ).toBe(true)
    expect(
      logMessageSchema.safeParse({
        kind: 'log',
        level: 'debug',
        scope: 'a.b',
        msg: 'x',
        fields: { n: 1 },
      }).success,
    ).toBe(true)
  })

  it('route a message to its schema by `kind`', () => {
    expect(toProcessMessageSchema.safeParse({ kind: 'shutdown' }).success).toBe(true)
    expect(toProcessMessageSchema.safeParse({ kind: 'abort', id: 1 }).success).toBe(true)
    expect(toProcessMessageSchema.safeParse({ kind: 'ready', pid: 1, protocol: 1 }).success).toBe(
      false,
    )
    expect(toMainMessageSchema.safeParse({ kind: 'ready', pid: 1, protocol: 1 }).success).toBe(true)
    expect(toMainMessageSchema.safeParse({ kind: 'shutdown' }).success).toBe(false)
  })

  it.each([
    ['an unknown kind', toMainMessageSchema, { kind: 'pong' }],
    ['no kind', toMainMessageSchema, { id: 1 }],
    ['a string', toMainMessageSchema, 'ready'],
    ['null', toProcessMessageSchema, null],
    [
      'an extra key (the schemas are strict)',
      toMainMessageSchema,
      { kind: 'ready', pid: 1, protocol: 1, x: 1 },
    ],
    ['a negative id', toProcessMessageSchema, { kind: 'abort', id: -1 }],
    ['a fractional id', toProcessMessageSchema, { kind: 'abort', id: 1.5 }],
    ['an id as text', toProcessMessageSchema, { kind: 'abort', id: '1' }],
    ['a request type that is empty', toProcessMessageSchema, { kind: 'request', id: 1, type: '' }],
    [
      'a request type that is too long',
      toProcessMessageSchema,
      { kind: 'request', id: 1, type: 'x'.repeat(WIRE_LIMITS.type + 1) },
    ],
    [
      'a log level that does not exist',
      toMainMessageSchema,
      { kind: 'log', level: 'trace', scope: '', msg: 'x' },
    ],
    [
      'a log line that is too long',
      toMainMessageSchema,
      { kind: 'log', level: 'info', scope: '', msg: 'x'.repeat(WIRE_LIMITS.message + 1) },
    ],
    [
      'log fields that are not a record',
      toMainMessageSchema,
      { kind: 'log', level: 'info', scope: '', msg: 'x', fields: [] },
    ],
    ['a failure without an error', toMainMessageSchema, { kind: 'failure', id: 1 }],
    [
      'a failure whose error has a stack that is too long',
      toMainMessageSchema,
      {
        kind: 'failure',
        id: 1,
        error: { name: 'E', message: 'm', stack: 's'.repeat(WIRE_LIMITS.stack + 1) },
      },
    ],
    [
      'a ready message from another protocol',
      toMainMessageSchema,
      { kind: 'ready', pid: 1, protocol: 2 },
    ],
  ])('refuse %s', (_label, schema, message) => {
    expect(schema.safeParse(message).success).toBe(false)
  })

  it('require the init message to name the process and the log level', () => {
    expect(initMessageSchema.safeParse({ ...init, name: '' }).success).toBe(false)
    expect(initMessageSchema.safeParse({ ...init, logLevel: 'trace' }).success).toBe(false)
    expect(initMessageSchema.safeParse({ ...init, protocol: 99 }).success).toBe(false)
  })

  it('keep a thrown value small', () => {
    expect(
      wireErrorSchema.safeParse({ name: 'x'.repeat(WIRE_LIMITS.name + 1), message: '' }).success,
    ).toBe(false)
  })
})

describe('isChannelPort', () => {
  const port = {
    on: () => 0,
    start: () => undefined,
    postMessage: () => undefined,
    close: () => undefined,
  }

  it('accepts anything with the four methods of a port', () => {
    expect(isChannelPort(port)).toBe(true)
  })

  it.each(['on', 'start', 'postMessage', 'close'])('refuses an object without %s', (method) => {
    expect(isChannelPort({ ...port, [method]: undefined })).toBe(false)
    expect(
      isChannelPort(Object.fromEntries(Object.entries(port).filter(([key]) => key !== method))),
    ).toBe(false)
  })

  it('refuses what is not an object', () => {
    expect(isChannelPort(null)).toBe(false)
    expect(isChannelPort(undefined)).toBe(false)
    expect(isChannelPort('port')).toBe(false)
  })
})

describe('clip', () => {
  it('leaves short text alone and marks a cut', () => {
    expect(clip('abc', 3)).toBe('abc')
    expect(clip('abcd', 3)).toBe('ab…')
    expect(clip('abcd', 3)).toHaveLength(3)
  })
})

describe('serializeError', () => {
  it('keeps the name, message, stack and code of an error', () => {
    const error = Object.assign(new TypeError('bad input'), { code: 'TRX_E_BAD_OUTPUT' })
    const wire = serializeError(error)
    expect(wire).toEqual({
      name: 'TypeError',
      message: 'bad input',
      stack: expect.stringContaining('TypeError: bad input') as string,
      code: 'TRX_E_BAD_OUTPUT',
    })
    expect(wireErrorSchema.safeParse(wire).success).toBe(true)
  })

  it('leaves out a stack and a code that are not there, and a code that is not text', () => {
    const noStack = Object.assign(new Error('x'), { stack: undefined, code: 12 })
    expect(serializeError(noStack)).toEqual({ name: 'Error', message: 'x' })
  })

  it('ignores a code that is too long to be one', () => {
    const wire = serializeError(
      Object.assign(new Error('x'), { code: 'C'.repeat(WIRE_LIMITS.code + 1) }),
    )
    expect(wire.code).toBeUndefined()
  })

  it('reads an error from another realm, where instanceof fails', () => {
    const foreign: unknown = runInNewContext('new RangeError("from a vm")')
    expect(foreign instanceof Error).toBe(false)
    expect(serializeError(foreign)).toMatchObject({ name: 'RangeError', message: 'from a vm' })
  })

  it('reads an object that has a message, and names it Error when it has no name', () => {
    expect(serializeError({ message: 'plain' })).toEqual({ name: 'Error', message: 'plain' })
  })

  it('clips what is long', () => {
    const wire = serializeError(
      Object.assign(new Error('m'.repeat(5_000)), { name: 'N'.repeat(500) }),
    )
    expect(wire.message).toHaveLength(WIRE_LIMITS.message)
    expect(wire.name).toHaveLength(WIRE_LIMITS.name)
    expect(wire.stack?.length ?? 0).toBeLessThanOrEqual(WIRE_LIMITS.stack)
    expect(wireErrorSchema.safeParse(wire).success).toBe(true)
  })

  it.each([
    ['a string', 'plain text', 'plain text'],
    ['undefined', undefined, 'A non-error value was thrown'],
    ['null', null, 'A non-error value was thrown'],
    ['a number', 42, '42'],
    ['an object without a message', { a: 1 }, '{"a":1}'],
  ])('describes %s that was thrown', (_label, thrown, message) => {
    expect(serializeError(thrown)).toEqual({ name: 'NonError', message })
  })

  it('falls back to the type tag for a value that has no JSON', () => {
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(serializeError(cyclic)).toEqual({ name: 'NonError', message: '[object Object]' })
    expect(serializeError(10n).message).toBe('[object BigInt]')
    expect(serializeError(() => 1).message).toBe('[object Function]')
  })

  it('never throws, even for a revoked proxy or a throwing getter', () => {
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    expect(serializeError(proxy)).toEqual({
      name: 'NonError',
      message: 'A thrown value could not be read',
    })
    const hostile = {
      get message(): string {
        throw new Error('no')
      },
    }
    expect(serializeError(hostile).name).toBe('NonError')
  })
})

describe('jsonSafe', () => {
  it('passes plain data through', () => {
    const data = { a: 1, b: 'two', c: [true, null], d: { e: false } }
    expect(jsonSafe(data)).toEqual(data)
    expect(jsonSafe(null)).toBeNull()
    expect(jsonSafe(undefined)).toBeUndefined()
  })

  it('turns what JSON cannot hold into text', () => {
    expect(jsonSafe(Number.NaN)).toBe('NaN')
    expect(jsonSafe(Number.POSITIVE_INFINITY)).toBe('Infinity')
    expect(jsonSafe(12n)).toBe('12n')
    expect(jsonSafe(Symbol('tag'))).toBe('Symbol(tag)')
    expect(jsonSafe(function named() {})).toBe('[Function named]')
    expect(jsonSafe(() => 1)).toBe('[Function anonymous]')
  })

  it('writes a date as ISO text, and an invalid one as such', () => {
    expect(jsonSafe(new Date(0))).toBe('1970-01-01T00:00:00.000Z')
    expect(jsonSafe(new Date(Number.NaN))).toBe('Invalid Date')
  })

  it('summarizes what has no useful copy', () => {
    expect(jsonSafe(new Map([[1, 2]]))).toBe('[Map(1)]')
    expect(jsonSafe(new Set([1, 2, 3]))).toBe('[Set(3)]')
    expect(jsonSafe(new ArrayBuffer(8))).toBe('[ArrayBuffer 8 bytes]')
    expect(jsonSafe(new Uint8Array(5))).toBe('[Uint8Array 5 bytes]')
    expect(jsonSafe(Buffer.from('abc'))).toBe('[Buffer 3 bytes]')
  })

  it('clips strings, and long arrays and objects, and says how much was left out', () => {
    const limits = { depth: 4, entries: 3, text: 5 }
    expect(jsonSafe('abcdefgh', limits)).toBe('abcd…')
    expect(jsonSafe([1, 2, 3, 4, 5], limits)).toEqual([1, 2, 3, '…2 more items'])
    expect(jsonSafe({ a: 1, b: 2, c: 3, d: 4 }, limits)).toEqual({
      a: 1,
      b: 2,
      c: 3,
      '…': '1 more keys',
    })
  })

  it('stops at the depth limit', () => {
    const limits = { depth: 2, entries: 10, text: 50 }
    expect(jsonSafe({ a: { b: { c: 1 } } }, limits)).toEqual({ a: { b: '[Object]' } })
    expect(jsonSafe({ a: { b: [1, 2] } }, limits)).toEqual({ a: { b: '[Array(2)]' } })
  })

  it('has a default depth, width and text limit', () => {
    expect(DEFAULT_JSON_SAFE_LIMITS).toEqual({ depth: 4, entries: 30, text: 1_000 })
    expect(jsonSafe('x'.repeat(5_000))).toHaveLength(1_000)
  })

  it('marks a cycle, but not a value that merely appears twice', () => {
    const cyclic: Record<string, unknown> = { name: 'loop' }
    cyclic.self = cyclic
    expect(jsonSafe(cyclic)).toEqual({ name: 'loop', self: '[Circular]' })
    const shared = { n: 1 }
    expect(jsonSafe({ a: shared, b: shared })).toEqual({ a: { n: 1 }, b: { n: 1 } })
  })

  it('does not run a getter', () => {
    let ran = false
    const withGetter = {
      get lazy(): number {
        ran = true
        return 1
      },
      plain: 2,
    }
    expect(jsonSafe(withGetter)).toEqual({ lazy: '[Getter]', plain: 2 })
    expect(ran).toBe(false)
  })

  it('skips a key whose descriptor is gone by the time it is read', () => {
    let reads = 0
    const flaky = new Proxy(
      { a: 1 },
      {
        getOwnPropertyDescriptor(target, key) {
          reads += 1
          // Object.keys asks once, to see that the key is enumerable; the copy asks again.
          return reads === 1 ? Reflect.getOwnPropertyDescriptor(target, key) : undefined
        },
      },
    )
    expect(jsonSafe(flaky)).toEqual({})
  })

  it('keeps a `__proto__` key as a key, and does not reshape the copy', () => {
    const input = JSON.parse('{"__proto__": {"polluted": true}, "ok": 1}') as unknown
    const copy = jsonSafe(input) as Record<string, unknown>
    expect(Object.keys(copy)).toEqual(['__proto__', 'ok'])
    expect(Object.getPrototypeOf(copy)).toBe(Object.prototype)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('writes an error as name, message, stack and code, with its cause', () => {
    const error = new Error('outer', {
      cause: Object.assign(new Error('inner'), { code: 'EACCES' }),
    })
    const copy = jsonSafe({ err: error }) as { err: Record<string, unknown> }
    expect(copy.err).toMatchObject({ name: 'Error', message: 'outer' })
    expect(copy.err.cause).toMatchObject({ name: 'Error', message: 'inner', code: 'EACCES' })
    expect(copy.err.stack).toEqual(expect.stringContaining('outer'))
  })

  it('survives an error whose cause is itself', () => {
    const error = new Error('loop')
    Object.defineProperty(error, 'cause', { value: error })
    const copy = jsonSafe({ err: error }) as { err: { cause: unknown } }
    expect(copy.err.cause).toBe('[Circular]')
  })

  it('never throws on a revoked proxy, in a field or on its own', () => {
    const { proxy, revoke } = Proxy.revocable({ a: 1 }, {})
    revoke()
    expect(jsonSafe(proxy)).toBe('[Unreadable]')
    expect(jsonSafe({ inner: proxy })).toEqual({ inner: '[Unreadable]' })
  })

  it('clips the name of a function and a key', () => {
    const long = 'k'.repeat(300)
    const copy = jsonSafe({ [long]: 1 }) as Record<string, unknown>
    expect(Object.keys(copy)[0]).toHaveLength(WIRE_LIMITS.name)
    const named = { [long]: () => 1 }[long]
    expect(jsonSafe(named)).toBe(`[Function ${'k'.repeat(WIRE_LIMITS.name - 1)}…]`)
  })

  it('produces something that structured clone accepts', () => {
    const messy = {
      f: () => 1,
      s: Symbol('x'),
      n: 1n,
      d: new Date(0),
      e: new Error('x'),
      m: new Map(),
    }
    expect(() => structuredClone(jsonSafe(messy))).not.toThrow()
  })
})

describe('logFieldsToWire', () => {
  it('has nothing to send for no fields', () => {
    expect(logFieldsToWire(undefined)).toBeUndefined()
  })

  it('turns the fields of a log call into a record that can be sent', () => {
    const wire = logFieldsToWire({
      jobId: 'j1',
      bytes: 12,
      err: Object.assign(new Error('disk'), { code: 'ENOSPC' }),
      code: 'CAP_E_DISK',
    })
    expect(wire).toMatchObject({
      jobId: 'j1',
      bytes: 12,
      code: 'CAP_E_DISK',
      err: { name: 'Error', message: 'disk', code: 'ENOSPC' },
    })
  })

  it('applies the limits it is given', () => {
    expect(logFieldsToWire({ a: 'abcdefgh' }, { depth: 3, entries: 5, text: 4 })).toEqual({
      a: 'abc…',
    })
  })

  it('survives a record that cannot be read', () => {
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    expect(logFieldsToWire(proxy)).toEqual({ fields: '[Unreadable]' })
  })
})

describe('sanitizeScope', () => {
  it('keeps letters, digits, dot, underscore and hyphen', () => {
    expect(sanitizeScope('whisper.cli_v1-2')).toBe('whisper.cli_v1-2')
    expect(sanitizeScope('')).toBe('')
  })

  it('replaces everything else, so that a scope cannot smuggle a path or a newline into a log name', () => {
    expect(sanitizeScope('a b/c\\d\ne')).toBe('a_b_c_d_e')
    expect(sanitizeScope('C:\\Users\\x')).toBe('C__Users_x')
  })

  it('cuts a long scope', () => {
    expect(sanitizeScope('s'.repeat(200))).toHaveLength(WIRE_LIMITS.scope)
  })
})
