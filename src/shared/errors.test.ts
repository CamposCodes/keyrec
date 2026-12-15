import { readFileSync } from 'node:fs'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import {
  buildRendererErrorReport,
  describeErrorCode,
  ERROR_CODES,
  ERROR_DOMAINS,
  ERROR_REGISTRY,
  errorCodeOf,
  errorCodeSchema,
  errorDomain,
  installRendererErrorForwarding,
  isErrorCode,
  isKeyrecError,
  KeyrecError,
  REPORT_LIMITS,
  rendererErrorReportSchema,
  type ErrorCode,
  type ErrorDomain,
  type RendererErrorReport,
} from './errors'
import { IPC_ERROR_CODES } from './ipc/core'

describe('error registry', () => {
  it('names every code <DOMAIN>_E_<REASON> with a known domain', () => {
    for (const code of ERROR_CODES) {
      expect(code, code).toMatch(/^[A-Z]{3}_E_[A-Z][A-Z0-9_]*$/)
      expect(ERROR_DOMAINS, code).toContain(errorDomain(code))
    }
  })

  it('covers the capture, transcription, storage and import domains, and every listed domain is used', () => {
    const used = new Set(ERROR_CODES.map((code) => errorDomain(code)))
    expect(used).toEqual(new Set(['CAP', 'TRX', 'STO', 'IMP', 'IPC']))
    expect([...ERROR_DOMAINS].sort()).toEqual([...used].sort())
  })

  it('has unique codes: the object has exactly as many keys as the source declares', () => {
    // A duplicate key in an object literal silently keeps the last one at runtime. TypeScript
    // rejects it, but a test run does not typecheck, so count the declarations in the source.
    const source = readFileSync(new URL('./errors-core.ts', import.meta.url), 'utf8')
    const start = source.indexOf('export const ERROR_REGISTRY = {')
    const end = source.indexOf('} as const satisfies Record<string, ErrorInfo>')
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const declared = [...source.slice(start, end).matchAll(/^ {2}([A-Z]{3}_E_[A-Z0-9_]+):/gm)].map(
      (match) => match[1],
    )
    expect(declared.length).toBeGreaterThan(0)
    expect(new Set(declared).size).toBe(declared.length)
    expect(declared).toEqual([...ERROR_CODES])
    expect(Object.keys(ERROR_REGISTRY)).toHaveLength(declared.length)
  })

  it('gives every code its own non-empty message', () => {
    const messages = ERROR_CODES.map((code) => describeErrorCode(code))
    for (const message of messages) expect(message.trim()).not.toBe('')
    expect(new Set(messages).size).toBe(messages.length)
  })

  it('is typed: only registered codes are an ErrorCode', () => {
    expectTypeOf<'CAP_E_DISK'>().toExtend<ErrorCode>()
    expectTypeOf<'TRX_E_BAD_OUTPUT'>().toExtend<ErrorCode>()
    expectTypeOf<'STO_E_FILE_MISSING'>().toExtend<ErrorCode>()
    expectTypeOf<'IMP_E_FORMAT'>().toExtend<ErrorCode>()
    expectTypeOf<ErrorDomain>().toEqualTypeOf<'CAP' | 'TRX' | 'STO' | 'IMP' | 'IPC'>()
    expectTypeOf(ERROR_DOMAINS).items.toEqualTypeOf<ErrorDomain>()

    // Compile-time checks: `npm run typecheck` fails if either line stops being a type error.
    const compileTimeOnly = (): void => {
      // @ts-expect-error -- not a registered code
      new KeyrecError('CAP_E_NOT_A_CODE')
      // @ts-expect-error -- the code is required
      new KeyrecError()
    }
    expect(compileTimeOnly).toBeTypeOf('function')
  })

  it('validates codes with the zod schema, accepting exactly the registered ones', () => {
    expect(errorCodeSchema.options).toEqual([...ERROR_CODES])
    for (const code of ERROR_CODES) expect(errorCodeSchema.safeParse(code).success).toBe(true)
    const rejected: unknown[] = [
      'CAP_E_NOPE',
      'cap_e_disk',
      '',
      42,
      null,
      undefined,
      {},
      'toString',
    ]
    for (const [index, bad] of rejected.entries()) {
      expect(errorCodeSchema.safeParse(bad).success, `case ${String(index)}`).toBe(false)
    }
  })

  it('registers every code the IPC layer raises (the ARCH-06 change request)', () => {
    // src/shared/ipc/core.ts keeps its own list of the codes the router raises. A code that is in
    // that list and not in the registry would be logged and sent to the renderer without a type.
    const missing = IPC_ERROR_CODES.filter((code) => !isErrorCode(code))
    expect(missing).toEqual([])
    // And the registry has no IPC code that the layer does not know.
    const known: readonly string[] = IPC_ERROR_CODES
    const surplus = ERROR_CODES.filter((code) => code.startsWith('IPC_E_') && !known.includes(code))
    expect(surplus).toEqual([])
  })

  it('recognises codes without being fooled by inherited object keys', () => {
    expect(isErrorCode('CAP_E_DISK')).toBe(true)
    for (const bad of ['constructor', '__proto__', 'hasOwnProperty', 'CAP_E_', 7, null]) {
      expect(isErrorCode(bad), String(bad)).toBe(false)
    }
  })
})

describe('KeyrecError', () => {
  it('defaults the message to the registry text', () => {
    const error = new KeyrecError('CAP_E_DISK')
    expect(error.message).toBe(describeErrorCode('CAP_E_DISK'))
    expect(error.code).toBe('CAP_E_DISK')
    expect(error.name).toBe('KeyrecError')
    expect(error).toBeInstanceOf(Error)
    expect(error.details).toBeUndefined()
    expect('cause' in error).toBe(false)
    expect(error.stack).toContain('KeyrecError')
  })

  it('keeps a custom message, the cause and the details', () => {
    const cause = Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
    const error = new KeyrecError('CAP_E_DISK', 'write failed at chunk 42', {
      cause,
      details: { chunk: 42 },
    })
    expect(error.message).toBe('write failed at chunk 42')
    expect(error.cause).toBe(cause)
    expect(error.details).toEqual({ chunk: 42 })
  })

  it('is recognised by isKeyrecError and read by errorCodeOf', () => {
    const error = new KeyrecError('TRX_E_BAD_OUTPUT')
    expect(isKeyrecError(error)).toBe(true)
    expect(isKeyrecError(new Error('x'))).toBe(false)
    expect(errorCodeOf(error)).toBe('TRX_E_BAD_OUTPUT')
  })

  it('reads a code from an error that lost its prototype, and ignores everything else', () => {
    // What an error looks like after structured clone or from another realm.
    expect(errorCodeOf({ name: 'KeyrecError', message: 'x', code: 'STO_E_DB_OPEN' })).toBe(
      'STO_E_DB_OPEN',
    )
    expect(errorCodeOf(Object.assign(new Error('x'), { code: 'ENOSPC' }))).toBeUndefined()
    for (const value of [undefined, null, 'CAP_E_DISK', 42, {}, { code: 7 }]) {
      expect(errorCodeOf(value)).toBeUndefined()
    }
  })

  it('does not throw while reading a hostile value', () => {
    const hostile = {
      get code(): string {
        throw new Error('getter')
      },
    }
    expect(errorCodeOf(hostile)).toBeUndefined()
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    expect(errorCodeOf(proxy)).toBeUndefined()
  })
})

describe('buildRendererErrorReport', () => {
  const valid = (report: RendererErrorReport): void => {
    expect(rendererErrorReportSchema.safeParse(report).success).toBe(true)
  }

  it('describes an Error with its name, message, stack and extras', () => {
    const error = new TypeError('x is not a function')
    const report = buildRendererErrorReport('error', error, {
      source: 'app://keyrec/assets/index.js',
      line: 12,
      column: 34,
      page: '/index.html',
    })
    expect(report).toEqual({
      kind: 'error',
      name: 'TypeError',
      message: 'x is not a function',
      stack: error.stack,
      source: 'app://keyrec/assets/index.js',
      line: 12,
      column: 34,
      page: '/index.html',
    })
    valid(report)
  })

  it('carries the registered code of a KeyrecError and drops an unregistered one', () => {
    expect(buildRendererErrorReport('vue', new KeyrecError('CAP_E_STREAM')).code).toBe(
      'CAP_E_STREAM',
    )
    expect(
      buildRendererErrorReport('vue', Object.assign(new Error('x'), { code: 'ENOENT' })).code,
    ).toBeUndefined()
  })

  it('accepts an error-like object from another realm', () => {
    const report = buildRendererErrorReport('error', { name: 'DOMException', message: 'aborted' })
    expect(report).toMatchObject({ name: 'DOMException', message: 'aborted' })
    expect(report.stack).toBeUndefined()
    valid(report)
  })

  it.each([
    ['a string', 'boom', 'boom'],
    ['undefined', undefined, 'A non-error value was thrown'],
    ['null', null, 'A non-error value was thrown'],
    ['a number', 42, '42'],
    ['a plain object', { a: 1 }, '{"a":1}'],
    ['a bigint', 10n, '[object BigInt]'],
    ['a symbol', Symbol('s'), '[object Symbol]'],
  ])('describes %s that was thrown instead of an Error', (_label, thrown, message) => {
    const report = buildRendererErrorReport('unhandledrejection', thrown)
    expect(report).toMatchObject({ kind: 'unhandledrejection', name: 'NonError', message })
    valid(report)
  })

  it('survives a cyclic object and a hostile getter', () => {
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(buildRendererErrorReport('error', cyclic).message).toBe('[object Object]')

    const hostile = {
      get message(): string {
        throw new Error('getter')
      },
    }
    const report = buildRendererErrorReport('error', hostile)
    expect(report.message).toBe('A thrown value could not be read')
    valid(report)
  })

  it('clips every text field to the size the schema allows', () => {
    const error = Object.assign(new Error('m'.repeat(10_000)), {
      name: 'N'.repeat(500),
      stack: 's'.repeat(50_000),
    })
    const report = buildRendererErrorReport('error', error, {
      source: 'u'.repeat(5_000),
      info: 'i'.repeat(5_000),
      page: 'p'.repeat(5_000),
      line: 1e15,
      column: -1,
    })
    expect(report.line).toBe(REPORT_LIMITS.position) // large positions are clamped
    expect(report.column).toBeUndefined() // negative positions are dropped
    for (const bad of [1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 60]) {
      expect(
        buildRendererErrorReport('error', 'x', { line: bad }).line,
        String(bad),
      ).toBeUndefined()
    }
    expect(report.message).toHaveLength(REPORT_LIMITS.message)
    expect(report.message.endsWith('…')).toBe(true)
    expect(report.name).toHaveLength(REPORT_LIMITS.name)
    expect(report.stack).toHaveLength(REPORT_LIMITS.stack)
    expect(report.source).toHaveLength(REPORT_LIMITS.source)
    expect(report.info).toHaveLength(REPORT_LIMITS.info)
    expect(report.page).toHaveLength(REPORT_LIMITS.page)
    valid(report)
  })

  it('leaves out empty optional fields instead of sending empty strings', () => {
    const report = buildRendererErrorReport('error', 'x', { source: '', info: '', page: '' })
    expect(Object.keys(report).sort()).toEqual(['kind', 'message', 'name'])
  })
})

describe('rendererErrorReportSchema', () => {
  const base = { kind: 'error', name: 'Error', message: 'm' }

  it('accepts a minimal report and rejects anything outside the contract', () => {
    expect(rendererErrorReportSchema.safeParse(base).success).toBe(true)
    const rejected: unknown[] = [
      null,
      'text',
      {},
      { ...base, kind: 'console' },
      { ...base, extra: true },
      { ...base, message: 'm'.repeat(REPORT_LIMITS.message + 1) },
      { ...base, stack: 's'.repeat(REPORT_LIMITS.stack + 1) },
      { ...base, code: 'CAP_E_NOPE' },
      { ...base, line: -1 },
      { ...base, line: 1.5 },
      { ...base, level: 'info' },
    ]
    for (const payload of rejected) {
      expect(rendererErrorReportSchema.safeParse(payload).success, JSON.stringify(payload)).toBe(
        false,
      )
    }
  })
})

describe('installRendererErrorForwarding', () => {
  function fakeEvent(type: 'error' | 'unhandledrejection', fields: Record<string, unknown>): Event {
    return Object.assign(new Event(type), fields)
  }

  function setup(options?: { page?: string }) {
    const target = new EventTarget()
    const send = vi.fn<(report: RendererErrorReport) => unknown>()
    const forwarder = installRendererErrorForwarding(target, send, options)
    return { target, send, forwarder }
  }

  it('forwards an uncaught error with its position', () => {
    const { target, send } = setup({ page: '/capture.html' })
    const error = new RangeError('out of range')
    target.dispatchEvent(
      fakeEvent('error', {
        error,
        message: 'Uncaught RangeError: out of range',
        filename: 'app://keyrec/a.js',
        lineno: 7,
        colno: 9,
      }),
    )
    expect(send).toHaveBeenCalledExactlyOnceWith({
      kind: 'error',
      name: 'RangeError',
      message: 'out of range',
      stack: error.stack,
      source: 'app://keyrec/a.js',
      line: 7,
      column: 9,
      page: '/capture.html',
    })
  })

  it('falls back to the message when the error is hidden (cross-origin script error)', () => {
    const { target, send } = setup()
    target.dispatchEvent(fakeEvent('error', { error: null, message: 'Script error.' }))
    expect(send).toHaveBeenCalledExactlyOnceWith({
      kind: 'error',
      name: 'NonError',
      message: 'Script error.',
    })
  })

  it('forwards an unhandled rejection whatever the reason is', () => {
    const { target, send } = setup()
    target.dispatchEvent(fakeEvent('unhandledrejection', { reason: new KeyrecError('CAP_E_DISK') }))
    target.dispatchEvent(fakeEvent('unhandledrejection', { reason: 'plain string' }))
    target.dispatchEvent(fakeEvent('unhandledrejection', {}))
    expect(send).toHaveBeenCalledTimes(3)
    expect(send.mock.calls[0]?.[0]).toMatchObject({
      kind: 'unhandledrejection',
      name: 'KeyrecError',
      code: 'CAP_E_DISK',
    })
    expect(send.mock.calls[1]?.[0]).toMatchObject({ message: 'plain string' })
    expect(send.mock.calls[2]?.[0]).toMatchObject({ message: 'A non-error value was thrown' })
  })

  it('reports errors that no DOM event delivers, such as Vue errors', () => {
    const { send, forwarder } = setup({ page: '/index.html' })
    forwarder.report('vue', new Error('render failed'), { info: 'render function' })
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        kind: 'vue',
        message: 'render failed',
        info: 'render function',
        page: '/index.html',
      }),
    )
  })

  it('stops forwarding after dispose', () => {
    const { target, send, forwarder } = setup()
    forwarder.dispose()
    target.dispatchEvent(fakeEvent('error', { error: new Error('late') }))
    target.dispatchEvent(fakeEvent('unhandledrejection', { reason: 'late' }))
    expect(send).not.toHaveBeenCalled()
  })

  it('never throws when send throws, so the error handler cannot raise a second error', async () => {
    const { target, send, forwarder } = setup()
    send.mockImplementation(() => {
      throw new Error('bridge is missing')
    })
    expect(() => target.dispatchEvent(fakeEvent('error', { error: new Error('x') }))).not.toThrow()
    expect(() => {
      forwarder.report('vue', new Error('y'))
    }).not.toThrow()
    // Node reports an exception thrown inside an EventTarget listener on the next tick. Waiting a
    // tick lets Vitest's unhandled-error detection fail this test if one had escaped.
    await new Promise((resolve) => setImmediate(resolve))
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('never leaves a rejected send unhandled', async () => {
    const { target, send } = setup()
    send.mockReturnValue(Promise.reject(new Error('ipc closed')))
    target.dispatchEvent(fakeEvent('error', { error: new Error('x') }))
    await new Promise((resolve) => setImmediate(resolve))
    expect(send).toHaveBeenCalledOnce()
  })
})
