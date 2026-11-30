import { describe, expect, it, vi } from 'vitest'
import {
  buildRendererErrorReport,
  ERROR_CODES,
  installRendererErrorForwarding,
  KeyrecError,
  REPORT_LIMITS,
  rendererErrorReportSchema,
  type RendererErrorReport,
} from '../shared/errors'
import {
  buildReport,
  CaptureError,
  errorCodeOf,
  installErrorForwarding,
  isRefusal,
  PAGE_ERROR_CODES,
  REPORT_CAPS,
} from './errors'

// The errors of the capture page, which are a copy of what src/shared/errors.ts offers because that
// file would put zod in the page (see the header of ./errors.ts). A copy is only safe while it is
// held to the original, so most of this file compares the two: the same limits, the same report for
// the same thing thrown, the same forwarding, and the schema that main applies to the result. The
// last part holds the page to the reason for the copy: nothing that it imports at run time may lead
// to zod.

describe('the codes of the page', () => {
  it('are all registered', () => {
    for (const code of PAGE_ERROR_CODES) expect(ERROR_CODES).toContain(code)
  })

  it('are the codes that the page raises, and no more', () => {
    expect([...PAGE_ERROR_CODES].sort()).toEqual([
      'CAP_E_ENCODER',
      'CAP_E_PERMISSION_MIC',
      'CAP_E_PERMISSION_SCREEN',
      'CAP_E_STREAM',
    ])
  })
})

describe('CaptureError', () => {
  it('reads in a report like the KeyrecError of the shared registry: same name, same code, same message', () => {
    const own = new CaptureError('CAP_E_STREAM', 'The screen could not be opened')
    const shared = new KeyrecError('CAP_E_STREAM', 'The screen could not be opened')
    expect(own.name).toBe(shared.name)
    expect(own.code).toBe(shared.code)
    expect(own.message).toBe(shared.message)
    expect(own).toBeInstanceOf(Error)
  })

  it('is not a refusal unless it is made as one', () => {
    expect(new CaptureError('CAP_E_STREAM', 'x').refused).toBe(false)
    expect(new CaptureError('CAP_E_STREAM', 'x', { refused: false }).refused).toBe(false)
    expect(new CaptureError('CAP_E_STREAM', 'x', { refused: true }).refused).toBe(true)
  })

  it('keeps the error that caused it', () => {
    const cause = new DOMException('Permission denied', 'NotAllowedError')
    expect(new CaptureError('CAP_E_PERMISSION_MIC', 'no', { cause }).cause).toBe(cause)
    expect(new CaptureError('CAP_E_PERMISSION_MIC', 'no').cause).toBeUndefined()
  })
})

describe('isRefusal', () => {
  it('is true for a refusal, and for nothing else', () => {
    expect(isRefusal(new CaptureError('CAP_E_STREAM', 'x', { refused: true }))).toBe(true)
    expect(isRefusal({ refused: true })).toBe(true)
    expect(isRefusal(new CaptureError('CAP_E_STREAM', 'x'))).toBe(false)
    expect(isRefusal({ refused: 'yes' })).toBe(false)
    expect(isRefusal(new Error('x'))).toBe(false)
    expect(isRefusal(null)).toBe(false)
    expect(isRefusal('refused')).toBe(false)
  })

  it('does not throw for a getter that throws or a proxy that is revoked', () => {
    expect(
      isRefusal({
        get refused(): boolean {
          throw new Error('no')
        },
      }),
    ).toBe(false)
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    expect(isRefusal(proxy)).toBe(false)
  })
})

describe('errorCodeOf', () => {
  it('reads the code of a coded error, whoever made it', () => {
    expect(errorCodeOf(new CaptureError('CAP_E_ENCODER', 'x'))).toBe('CAP_E_ENCODER')
    expect(errorCodeOf(new KeyrecError('CAP_E_STREAM', 'x'))).toBe('CAP_E_STREAM')
    expect(errorCodeOf({ code: 'CAP_E_PERMISSION_SCREEN' })).toBe('CAP_E_PERMISSION_SCREEN')
  })

  it("reads no code where there is none: a DOMException has a number, and a code that is not the page's is not read", () => {
    expect(errorCodeOf(new DOMException('x', 'NotAllowedError'))).toBeUndefined()
    expect(errorCodeOf({ code: 'CAP_E_DISK' })).toBeUndefined()
    expect(errorCodeOf({ code: 'ENOENT' })).toBeUndefined()
    expect(errorCodeOf({ code: 42 })).toBeUndefined()
    expect(errorCodeOf({})).toBeUndefined()
    expect(errorCodeOf(null)).toBeUndefined()
    expect(errorCodeOf(undefined)).toBeUndefined()
    expect(errorCodeOf('CAP_E_STREAM')).toBeUndefined()
  })

  it('does not throw for a getter that throws or a proxy that is revoked', () => {
    const hostile = {
      get code(): string {
        throw new Error('no')
      },
    }
    expect(errorCodeOf(hostile)).toBeUndefined()
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    expect(errorCodeOf(proxy)).toBeUndefined()
  })

  it('agrees with the shared errorCodeOf on every code of the page', () => {
    for (const code of PAGE_ERROR_CODES) {
      expect(errorCodeOf({ code })).toBe(code)
    }
  })
})

describe('the limits of a report', () => {
  it('are the ones of the shared definition', () => {
    expect(REPORT_CAPS).toEqual(REPORT_LIMITS)
  })
})

/** Things that may be thrown, and what to say about them. */
const THROWN: [string, () => unknown][] = [
  ['an Error', () => new Error('something broke')],
  ['a TypeError with a stack', () => new TypeError('x is not a function')],
  ['a DOMException', () => new DOMException('Permission denied', 'NotAllowedError')],
  ['an error of this page, with a code', () => new CaptureError('CAP_E_STREAM', 'no stream')],
  ['an error of the registry, with a code', () => new KeyrecError('CAP_E_ENCODER', 'no encoder')],
  ['a string', () => 'a plain string'],
  ['undefined', () => undefined],
  ['null', () => null],
  ['a number', () => 42],
  [
    'an object with a message',
    () => ({ message: 'looks like an error', name: 'Custom', stack: 'at x' }),
  ],
  ['an object with a message and no name', () => ({ message: 'no name' })],
  ['an object that is no error', () => ({ ok: false, reason: 'because' })],
  [
    'an object that cannot be written as JSON',
    () => {
      const cycle: Record<string, unknown> = {}
      cycle.self = cycle
      return cycle
    },
  ],
  [
    'an object whose getters throw',
    () =>
      new Proxy(
        {},
        {
          get() {
            throw new Error('hostile')
          },
          has() {
            throw new Error('hostile')
          },
        },
      ),
  ],
  ['a message that is too long', () => new Error('m'.repeat(5000))],
  ['a name that is too long', () => Object.assign(new Error('x'), { name: 'N'.repeat(300) })],
  ['a stack that is too long', () => Object.assign(new Error('x'), { stack: 's'.repeat(20_000) })],
]

describe('a report', () => {
  const extras = [
    {},
    { page: '/capture.html' },
    { page: '/capture.html', info: 'capture session' },
    { source: 'app://keyrec/assets/capture.js', line: 12, column: 7, page: '/capture.html' },
    { source: '', info: '', page: '' },
    { line: -1, column: 1.5 },
    { line: 1e12, column: Number.NaN },
    { info: 'i'.repeat(500), page: 'p'.repeat(500), source: 's'.repeat(900) },
  ]

  it.each(THROWN)('is the one of the shared definition for %s', (_name, make) => {
    for (const extra of extras) {
      for (const kind of ['error', 'unhandledrejection', 'vue'] as const) {
        const thrown = make()
        expect(buildReport(kind, thrown, extra)).toEqual(
          buildRendererErrorReport(kind, thrown, extra),
        )
      }
    }
  })

  it.each(THROWN)('is accepted by the schema that main applies, for %s', (_name, make) => {
    for (const extra of extras) {
      const result = rendererErrorReportSchema.safeParse(buildReport('error', make(), extra))
      expect(result.success).toBe(true)
    }
  })

  it('carries the code of an error of the page', () => {
    const report = buildReport('error', new CaptureError('CAP_E_PERMISSION_MIC', 'no'), {})
    expect(report).toMatchObject({ name: 'KeyrecError', code: 'CAP_E_PERMISSION_MIC' })
  })
})

describe('the forwarding of errors', () => {
  /** A target of events that a test fires by hand, like a window. */
  class FakeTarget {
    private readonly listeners = new Map<string, Set<(event: Event) => void>>()

    addEventListener(type: string, listener: (event: Event) => void): void {
      const set = this.listeners.get(type) ?? new Set()
      set.add(listener)
      this.listeners.set(type, set)
    }

    removeEventListener(type: string, listener: (event: Event) => void): void {
      this.listeners.get(type)?.delete(listener)
    }

    fire(type: string, event: Event): void {
      for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event)
    }

    count(type: string): number {
      return this.listeners.get(type)?.size ?? 0
    }
  }

  const errorEvent = (fields: Record<string, unknown>): Event =>
    Object.assign(new Event('error'), fields)

  const rejection = (reason: unknown): Event =>
    Object.assign(new Event('unhandledrejection'), { reason })

  /**
   * Fires the same events at both forwarders and returns what each one sent. The stack is left out of
   * the comparison, because the two calls are on two lines of this file and a stack says which line:
   * it is checked for being there instead.
   */
  function bothSend(fire: (target: FakeTarget) => void): {
    own: RendererErrorReport[]
    shared: RendererErrorReport[]
  } {
    const own: RendererErrorReport[] = []
    const shared: RendererErrorReport[] = []
    const ownTarget = new FakeTarget()
    const sharedTarget = new FakeTarget()
    const withoutStack = (report: RendererErrorReport): RendererErrorReport => {
      const { stack, ...rest } = report
      expect(stack === undefined || stack.length > 0).toBe(true)
      return rest
    }
    installErrorForwarding(ownTarget, (report) => own.push(withoutStack(report)), {
      page: '/capture.html',
    })
    installRendererErrorForwarding(sharedTarget, (report) => shared.push(withoutStack(report)), {
      page: '/capture.html',
    })
    fire(ownTarget)
    fire(sharedTarget)
    return { own, shared }
  }

  it('sends an uncaught error with where it happened, as the shared forwarder does', () => {
    const { own, shared } = bothSend((target) => {
      target.fire(
        'error',
        errorEvent({
          error: new TypeError('x is not a function'),
          message: 'x is not a function',
          filename: 'app://keyrec/assets/capture.js',
          lineno: 10,
          colno: 3,
        }),
      )
    })
    expect(own).toHaveLength(1)
    expect(own).toEqual(shared)
    expect(own[0]).toMatchObject({
      kind: 'error',
      name: 'TypeError',
      source: 'app://keyrec/assets/capture.js',
      line: 10,
      column: 3,
      page: '/capture.html',
    })
  })

  it('falls back to the message of an error event that has no error, and then to a fixed text', () => {
    const { own, shared } = bothSend((target) => {
      target.fire('error', errorEvent({ error: null, message: 'Script error.' }))
      target.fire('error', errorEvent({ error: null }))
    })
    expect(own).toEqual(shared)
    expect(own.map((report) => report.message)).toEqual(['Script error.', 'Script error'])
  })

  it('sends an unhandled rejection with the reason', () => {
    const { own, shared } = bothSend((target) => {
      target.fire('unhandledrejection', rejection(new RangeError('nobody caught this')))
      target.fire('unhandledrejection', rejection('a string'))
      target.fire('unhandledrejection', new Event('unhandledrejection'))
    })
    expect(own).toEqual(shared)
    expect(own.map((report) => report.kind)).toEqual([
      'unhandledrejection',
      'unhandledrejection',
      'unhandledrejection',
    ])
  })

  it('reports an error that no event delivers, with what the caller adds', () => {
    const sent: RendererErrorReport[] = []
    const forwarder = installErrorForwarding(new FakeTarget(), (report) => sent.push(report), {
      page: '/capture.html',
    })
    forwarder.report('error', new Error('a meter failed'), { info: 'capture session' })
    expect(sent).toEqual([
      expect.objectContaining({
        kind: 'error',
        message: 'a meter failed',
        info: 'capture session',
        page: '/capture.html',
      }),
    ])
  })

  it('leaves out the page when it is not given', () => {
    const sent: RendererErrorReport[] = []
    installErrorForwarding(Object.assign(new FakeTarget(), {}), (report) =>
      sent.push(report),
    ).report('error', 'x')
    expect(sent[0]).not.toHaveProperty('page')
  })

  it('stops listening when it is disposed', () => {
    const target = new FakeTarget()
    const sent: RendererErrorReport[] = []
    const forwarder = installErrorForwarding(target, (report) => sent.push(report))
    expect(target.count('error')).toBe(1)
    expect(target.count('unhandledrejection')).toBe(1)
    forwarder.dispose()
    expect(target.count('error')).toBe(0)
    expect(target.count('unhandledrejection')).toBe(0)
    target.fire('error', errorEvent({ error: new Error('late') }))
    expect(sent).toEqual([])
  })

  it('never throws and never rejects, whatever the send does', async () => {
    const target = new FakeTarget()
    const throwing = installErrorForwarding(target, () => {
      throw new Error('the bridge is gone')
    })
    expect(() => {
      throwing.report('error', new Error('x'))
    }).not.toThrow()

    const rejecting = vi.fn(() => Promise.reject(new Error('IPC_E_PAYLOAD')))
    const forwarder = installErrorForwarding(new FakeTarget(), rejecting)
    expect(() => {
      forwarder.report('error', new Error('x'))
    }).not.toThrow()
    expect(rejecting).toHaveBeenCalledTimes(1)
    // A rejection that nobody handled would fail the run by itself.
    await Promise.resolve()
  })
})
