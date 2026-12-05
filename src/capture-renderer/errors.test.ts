import { describe, expect, it } from 'vitest'
import {
  buildRendererErrorReport,
  ERROR_CODES,
  KeyrecError,
  rendererErrorReportSchema,
} from '../shared/errors'
import { CaptureError, errorCodeOf, isRefusal, PAGE_ERROR_CODES } from './errors'

// The errors of the capture page (./errors.ts): its codes, CaptureError and the readers of a thrown
// value, held to the shared registry of src/shared/errors.ts.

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

describe('a report of an error of the page', () => {
  // The report and its forwarding are the shared ones (src/shared/errors-core.ts, tested in
  // src/shared/errors.test.ts); what the page adds is its error, which must read as a coded one.
  it('carries the name and the code of a KeyrecError, and passes the schema that main applies', () => {
    const report = buildRendererErrorReport(
      'error',
      new CaptureError('CAP_E_PERMISSION_MIC', 'no'),
      { page: '/capture.html' },
    )
    expect(report).toMatchObject({ name: 'KeyrecError', code: 'CAP_E_PERMISSION_MIC' })
    expect(rendererErrorReportSchema.safeParse(report).success).toBe(true)
  })
})
