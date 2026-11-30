import type {
  ErrorCode,
  ErrorEventTarget,
  RendererErrorExtras,
  RendererErrorForwarder,
  RendererErrorForwardingOptions,
  RendererErrorKind,
  RendererErrorReport,
} from '../shared/errors'

// The errors of the capture page, and the forwarding of its uncaught ones to the main log, without
// zod. This is what src/shared/errors.ts (ARCH-20) offers, in the part that the page uses: a coded
// error (`KeyrecError` there), `errorCodeOf`, and `installRendererErrorForwarding`.
//
// Why a copy. src/shared/errors.ts starts with `import { z } from 'zod'` and builds two schemas at
// the top of the file, so a page that imports anything from it gets all of zod in its bundle, and
// zod's probe for whether it may build code from a string at run time (its `allowsEval` check)
// comes with it. The production CSP has no 'unsafe-eval' and the renderer build scan
// (src/main/security/renderer-build.test.ts) fails on that call, wherever it comes from.
// src/main/capture/capture-page.test.ts checks the imports of the page for it. The page has no
// use for the schemas: it only builds a report and sends it, and main validates it. Everything
// that is a type stays imported from the shared file, because a type is erased and takes nothing
// with it, so the compiler still holds this file to the shared definitions of a report, of a code
// and of a forwarder. What is a value is repeated here, and src/capture-renderer/errors.test.ts
// compares it with the shared one: the limits, the reports for the same input, and the schema
// that main applies.
//
// When src/shared/errors.ts is split so that its schemas live in a file of their own (the change
// request filed with this task), this file can go: import the three names from there instead.

/**
 * The codes that this page raises. `satisfies` makes the compiler check each against the registry of
 * src/shared/errors.ts, so that a code that is renamed or removed there breaks the build here.
 */
export const PAGE_ERROR_CODES = [
  'CAP_E_PERMISSION_SCREEN',
  'CAP_E_PERMISSION_MIC',
  'CAP_E_STREAM',
  'CAP_E_ENCODER',
] as const satisfies readonly ErrorCode[]

export type PageErrorCode = (typeof PAGE_ERROR_CODES)[number]

const PAGE_CODES: ReadonlySet<unknown> = new Set(PAGE_ERROR_CODES)

/**
 * An error that carries a registered code, as `KeyrecError` of src/shared/errors.ts does, down to its
 * name: in a report to the main log it reads the same.
 */
export class CaptureError extends Error {
  override readonly name = 'KeyrecError'
  readonly code: PageErrorCode
  /**
   * The screen request ended in an `AbortError`: main's handler refused it, or the person cancelled
   * the picker of a Wayland portal. The reply carries it as `refused` (src/shared/ipc/recorder.ts).
   */
  readonly refused: boolean

  constructor(
    code: PageErrorCode,
    message: string,
    options: { readonly cause?: unknown; readonly refused?: boolean } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.code = code
    this.refused = options.refused === true
  }
}

/** Whether a thrown value is a screen request that was refused (see `CaptureError.refused`). Never throws. */
export function isRefusal(value: unknown): boolean {
  try {
    return (
      typeof value === 'object' && value !== null && 'refused' in value && value.refused === true
    )
  } catch {
    return false
  }
}

/**
 * The code on a thrown value, if it is one that this page raises. It does not rely on `instanceof`,
 * and it never throws: a getter that throws, or a revoked proxy, is no code.
 */
export function errorCodeOf(value: unknown): PageErrorCode | undefined {
  try {
    if (typeof value !== 'object' || value === null || !('code' in value)) return undefined
    const { code } = value
    return PAGE_CODES.has(code) ? (code as PageErrorCode) : undefined
  } catch {
    return undefined
  }
}

// ---------------------------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------------------------

/** The caps of a report (`REPORT_LIMITS` of src/shared/errors.ts, which the test compares). */
export const REPORT_CAPS = {
  name: 100,
  message: 2_000,
  stack: 8_000,
  source: 500,
  info: 200,
  page: 200,
  position: 100_000_000,
} as const

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function position(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? Math.min(value, REPORT_CAPS.position)
    : undefined
}

function stringifyThrown(thrown: unknown): string {
  if (typeof thrown === 'string') return thrown
  if (thrown === undefined || thrown === null) return 'A non-error value was thrown'
  try {
    const json = JSON.stringify(thrown)
    if (typeof json === 'string') return json
  } catch {
    // A cycle or a throwing toJSON: fall through to the generic description.
  }
  return Object.prototype.toString.call(thrown)
}

interface ThrownFields {
  name: string
  message: string
  stack?: string
}

function describeThrown(thrown: unknown): ThrownFields {
  try {
    if (typeof thrown === 'object' && thrown !== null) {
      const message = 'message' in thrown ? textOf(thrown.message) : undefined
      if (message !== undefined) {
        // Covers an Error from another realm, which fails `instanceof Error`.
        const fields: ThrownFields = {
          name: ('name' in thrown ? textOf(thrown.name) : undefined) ?? 'Error',
          message,
        }
        const stack = 'stack' in thrown ? textOf(thrown.stack) : undefined
        if (stack !== undefined) fields.stack = stack
        return fields
      }
    }
    return { name: 'NonError', message: stringifyThrown(thrown) }
  } catch {
    // A throwing getter or a revoked proxy.
    return { name: 'NonError', message: 'A thrown value could not be read' }
  }
}

/**
 * Turns whatever was thrown (an Error, a string, an object, `undefined`) into a report that main
 * accepts (`rendererErrorReportSchema`). Never throws.
 */
export function buildReport(
  kind: RendererErrorKind,
  thrown: unknown,
  extras: RendererErrorExtras = {},
): RendererErrorReport {
  const fields = describeThrown(thrown)
  const report: RendererErrorReport = {
    kind,
    name: clip(fields.name, REPORT_CAPS.name),
    message: clip(fields.message, REPORT_CAPS.message),
  }
  if (fields.stack !== undefined) report.stack = clip(fields.stack, REPORT_CAPS.stack)
  const code = errorCodeOf(thrown)
  if (code !== undefined) report.code = code
  if (extras.source !== undefined && extras.source !== '') {
    report.source = clip(extras.source, REPORT_CAPS.source)
  }
  const line = position(extras.line)
  if (line !== undefined) report.line = line
  const column = position(extras.column)
  if (column !== undefined) report.column = column
  if (extras.info !== undefined && extras.info !== '') {
    report.info = clip(extras.info, REPORT_CAPS.info)
  }
  if (extras.page !== undefined && extras.page !== '') {
    report.page = clip(extras.page, REPORT_CAPS.page)
  }
  return report
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'then' in value &&
    typeof value.then === 'function'
  )
}

function ignore(): void {
  // Deliberately empty: a failure to report an error has nowhere left to be reported.
}

/**
 * `installRendererErrorForwarding` of src/shared/errors.ts, for a page that cannot load zod: sends
 * the uncaught errors and the unhandled rejections of the page to `send` (`window.keyrec.log.
 * rendererError`), with the path of the page. It never throws and never rejects, so the error handler
 * cannot raise a second error, and a failed `send` is dropped.
 */
export function installErrorForwarding(
  target: ErrorEventTarget,
  send: (report: RendererErrorReport) => unknown,
  options: RendererErrorForwardingOptions = {},
): RendererErrorForwarder {
  const deliver = (kind: RendererErrorKind, thrown: unknown, extras: RendererErrorExtras): void => {
    try {
      const page = options.page === undefined ? {} : { page: options.page }
      const result = send(buildReport(kind, thrown, { ...page, ...extras }))
      if (isPromiseLike(result)) result.then(undefined, ignore)
    } catch {
      // See `ignore`.
    }
  }

  const onError = (event: Event): void => {
    const extras: { source?: string; line?: number; column?: number } = {}
    const source = 'filename' in event ? textOf(event.filename) : undefined
    if (source !== undefined) extras.source = source
    const line = 'lineno' in event ? position(event.lineno) : undefined
    if (line !== undefined) extras.line = line
    const column = 'colno' in event ? position(event.colno) : undefined
    if (column !== undefined) extras.column = column
    // `error` is null for a cross-origin script error, so fall back to the message text.
    const thrown = 'error' in event ? event.error : undefined
    const message = 'message' in event ? textOf(event.message) : undefined
    deliver('error', thrown ?? message ?? 'Script error', extras)
  }

  const onRejection = (event: Event): void => {
    deliver('unhandledrejection', 'reason' in event ? event.reason : undefined, {})
  }

  target.addEventListener('error', onError)
  target.addEventListener('unhandledrejection', onRejection)

  return {
    report: (kind, thrown, extras = {}) => {
      deliver(kind, thrown, extras)
    },
    dispose: () => {
      target.removeEventListener('error', onError)
      target.removeEventListener('unhandledrejection', onRejection)
    },
  }
}
