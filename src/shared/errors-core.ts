// Shared error-code registry (ARCH-20) and the renderer error reports, without zod.
//
// The renderers import this file, never src/shared/errors.ts: that one builds zod schemas at load
// time, and zod brings its run-time code-generation probe into a bundle, which the production CSP
// forbids and src/main/security/renderer-build.test.ts rejects. src/shared/errors.ts re-exports
// everything here and adds the schemas, so main and the tests keep importing from there.
//
// This file is imported by main, preload, the renderers and by scripts that run under Node's
// native type stripping (scripts/test/error-code-coverage.ts), so it must stay free of Node and
// Electron imports and use erasable TypeScript only: no enums, namespaces or parameter properties.

// ---------------------------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------------------------

/**
 * Every error code the app can raise, as `<DOMAIN>_E_<REASON>`. Rules:
 *
 *  - The key is the code. It is unique because TypeScript rejects a duplicate key in an object
 *    literal, and `errors.test.ts` checks the source again so that a run without `typecheck`
 *    still fails.
 *  - `message` is a short developer-facing default (English). It is the default `Error.message`
 *    and what the log shows. The user-facing copy is localized by the views, keyed by code.
 *  - Every code must be raised by at least one test (docs/plan/05-test-strategy.md section 14,
 *    rule 5). Add a code together with the test that raises it, and delete a code nothing raises.
 *  - Adding a code is a change to this file. A task that finds a gap files a change request
 *    against ARCH-20 instead of defining its own code elsewhere.
 *
 * Domains: CAP capture, TRX transcription, STO storage (settings, library, paths), IMP the import
 * of an outside video, IPC the typed IPC layer. Each group names the plan document or the task that raises its codes.
 */
export const ERROR_REGISTRY = {
  // Capture: docs/plan/02-capture.md section 8 (CAP-01, CAP-03, CAP-05, CAP-06, CAP-07, CAP-09,
  // CAP-11, ARCH-14).
  CAP_E_PERMISSION_SCREEN: { message: 'Screen recording permission is not granted' },
  CAP_E_PERMISSION_MIC: { message: 'Microphone permission is not granted' },
  CAP_E_STREAM: { message: 'A screen, window or audio stream could not be opened' },
  CAP_E_ENCODER: { message: 'The media recorder reported an encoder error' },
  CAP_E_DISK: { message: 'Writing the recording to disk failed (disk full or I/O error)' },
  CAP_E_DISK_LOW: { message: 'There is not enough free disk space to record' },
  CAP_E_DISK_SLOW: { message: 'The disk cannot keep up with the recording' },
  CAP_E_FFMPEG_MISSING: { message: 'The bundled ffmpeg binary was not found' },
  CAP_E_FFMPEG_FAILED: { message: 'An ffmpeg job failed' },

  // Transcription: docs/plan/03-transcription.md sections 3 to 4 (TRX-05, TRX-07, TRX-09, TRX-10).
  TRX_E_MODEL_MISSING: { message: 'The selected whisper model is not downloaded' },
  TRX_E_MODEL_CHECKSUM: { message: 'A whisper model failed its SHA-256 check' },
  TRX_E_MODEL_DOWNLOAD: { message: 'A whisper model could not be downloaded' },
  TRX_E_MODEL_DISK: { message: 'There is not enough free disk space for the model' },
  TRX_E_BINARY_MISSING: { message: 'The whisper-cli binary was not found' },
  TRX_E_BINARY_CHECKSUM: { message: 'The whisper-cli binary failed its checksum check' },
  TRX_E_WHISPER_FAILED: {
    message: 'whisper-cli or its worker process stopped before producing a transcript',
  },
  TRX_E_BAD_OUTPUT: { message: 'whisper-cli produced output that could not be parsed' },

  // Storage: docs/plan/04-ui-storage-packaging.md (STO-01 to STO-04).
  STO_E_SETTINGS_CORRUPT: { message: 'The settings file was corrupt and has been reset' },
  STO_E_SETTINGS_INVALID: { message: 'A settings value was rejected by validation' },
  STO_E_DB_OPEN: { message: 'The library database could not be opened' },
  STO_E_PATH_INVALID: { message: 'A file path was rejected as invalid' },
  STO_E_PATH_OUTSIDE_ROOT: { message: 'A path is outside the folders KEYREC manages' },
  STO_E_OUTPUT_NOT_WRITABLE: { message: 'The output folder is missing or not writable' },
  STO_E_FINALIZE: { message: 'A finished recording could not be moved into place' },
  STO_E_FILE_MISSING: { message: 'A recording file no longer exists' },
  STO_E_TRASH_FAILED: { message: 'A file could not be moved to the trash' },

  // Import of an outside video: src/main/import (the "Import video" feature).
  IMP_E_FORMAT: { message: 'The file is not a video KEYREC imports (MP4, MOV, MKV, WebM)' },
  IMP_E_CODEC: { message: 'The video or audio codec of the file is not one KEYREC decodes' },
  IMP_E_NO_AUDIO: { message: 'The video has no audio track to transcribe' },
  IMP_E_TOO_LONG: { message: 'The video is longer than KEYREC imports' },
  IMP_E_DISK_LOW: { message: 'There is not enough free disk space to import the video' },
  IMP_E_ALREADY: { message: 'The file is already in the library' },
  IMP_E_BUSY: { message: 'A recording, transcription or import is already running' },
  IMP_E_COPY: { message: 'The video could not be copied into the library folder' },

  // IPC: src/shared/ipc/core.ts and src/main/ipc/router.ts (ARCH-06; docs/plan/05 section 6).
  IPC_E_SENDER: { message: 'An IPC call came from a frame that is not an app page' },
  IPC_E_PAYLOAD: { message: 'An IPC request failed validation or carried more than one argument' },
  IPC_E_RESPONSE: { message: 'An IPC handler returned a response that failed validation' },
  IPC_E_HANDLER: { message: 'An IPC handler failed with an error that has no registered code' },
  IPC_E_NO_HANDLER: { message: 'An IPC channel has no handler' },
  IPC_E_EVENT: { message: 'An IPC event was not sent: unknown channel or invalid payload' },
} as const satisfies Record<string, ErrorInfo>

export interface ErrorInfo {
  readonly message: string
}

export type ErrorCode = keyof typeof ERROR_REGISTRY

type DomainOf<Code extends string> = Code extends `${infer Domain}_E_${string}` ? Domain : never

export type ErrorDomain = DomainOf<ErrorCode>

/** Every domain prefix in use. A test keeps it in step with the registry. */
export const ERROR_DOMAINS = [
  'CAP',
  'TRX',
  'STO',
  'IMP',
  'IPC',
] as const satisfies readonly ErrorDomain[]

// `Object.keys` types its result as `string[]`. The keys of the literal above are exactly
// `ErrorCode`; `z.enum` in src/shared/errors.ts needs a non-empty tuple.
/** All registered codes, in declaration order, as the non-empty tuple that `z.enum` needs. */
export const ERROR_CODE_TUPLE = Object.keys(ERROR_REGISTRY) as [ErrorCode, ...ErrorCode[]]

/** All registered codes, in declaration order. */
export const ERROR_CODES: readonly ErrorCode[] = ERROR_CODE_TUPLE

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && Object.hasOwn(ERROR_REGISTRY, value)
}

export function errorDomain(code: ErrorCode): ErrorDomain {
  // Every key follows `<DOMAIN>_E_<REASON>` (checked by errors.test.ts).
  return code.slice(0, code.indexOf('_E_')) as ErrorDomain
}

export function describeErrorCode(code: ErrorCode): string {
  return ERROR_REGISTRY[code].message
}

// ---------------------------------------------------------------------------------------------
// Typed error
// ---------------------------------------------------------------------------------------------

export interface KeyrecErrorOptions {
  /** The error that caused this one. Kept on `Error.cause` and logged with the cause chain. */
  readonly cause?: unknown
  /** Structured context for the log, for example `{ freeBytes, requiredBytes }`. Never user content. */
  readonly details?: Readonly<Record<string, unknown>>
}

/**
 * An error that carries a registered code. `message` defaults to the registry text, so
 * `new KeyrecError('CAP_E_DISK')` is complete and a caller adds a message only for detail
 * (`new KeyrecError('CAP_E_DISK', 'ENOSPC at chunk 42', { cause })`).
 */
export class KeyrecError extends Error {
  override readonly name = 'KeyrecError'
  readonly code: ErrorCode
  readonly details: Readonly<Record<string, unknown>> | undefined

  constructor(code: ErrorCode, message?: string, options: KeyrecErrorOptions = {}) {
    super(
      message ?? ERROR_REGISTRY[code].message,
      options.cause === undefined ? undefined : { cause: options.cause },
    )
    this.code = code
    this.details = options.details
  }
}

export function isKeyrecError(value: unknown): value is KeyrecError {
  return value instanceof KeyrecError
}

/**
 * The registered code on a thrown value, or `undefined`. It does not rely on `instanceof`, so it
 * also reads errors that crossed a realm or an IPC boundary and lost their prototype.
 */
export function errorCodeOf(value: unknown): ErrorCode | undefined {
  try {
    if (typeof value !== 'object' || value === null || !('code' in value)) return undefined
    return isErrorCode(value.code) ? value.code : undefined
  } catch {
    // A throwing getter or a revoked proxy. An error handler must not throw while reading an error.
    return undefined
  }
}

// ---------------------------------------------------------------------------------------------
// Renderer error reports
// ---------------------------------------------------------------------------------------------

// A renderer cannot write to the log. It sends a `RendererErrorReport` over IPC (the `log` domain,
// see src/main/log/renderer-errors.ts for the main side) and main logs it after redaction.

export const RENDERER_ERROR_KINDS = ['error', 'unhandledrejection', 'vue'] as const

export type RendererErrorKind = (typeof RENDERER_ERROR_KINDS)[number]

/** Size caps of a report. `buildRendererErrorReport` clips to them, so a valid report never fails the schema of src/shared/errors.ts. */
export const REPORT_LIMITS = {
  name: 100,
  message: 2_000,
  stack: 8_000,
  source: 500,
  info: 200,
  page: 200,
  position: 100_000_000,
} as const

/** A renderer error report. `rendererErrorReportSchema` in src/shared/errors.ts validates it. */
export interface RendererErrorReport {
  kind: RendererErrorKind
  /** Constructor name of the thrown value, for example `TypeError`. */
  name: string
  message: string
  stack?: string | undefined
  /** Set when the renderer threw a `KeyrecError` or an error that carries a registered code. */
  code?: ErrorCode | undefined
  /** Script URL of an `error` event. */
  source?: string | undefined
  line?: number | undefined
  column?: number | undefined
  /** Vue's `info` string (for example `setup function`) or a component name. */
  info?: string | undefined
  /** Which page sent the report: `location.pathname`, for example `/capture.html`. */
  page?: string | undefined
}

export interface RendererErrorExtras {
  readonly source?: string
  readonly line?: number
  readonly column?: number
  readonly info?: string
  readonly page?: string
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function position(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? Math.min(value, REPORT_LIMITS.position)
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
 * Turns whatever was thrown (an Error, a string, an object, `undefined`) into a report that the
 * `rendererErrorReportSchema` accepts. Never throws.
 */
export function buildRendererErrorReport(
  kind: RendererErrorKind,
  thrown: unknown,
  extras: RendererErrorExtras = {},
): RendererErrorReport {
  const fields = describeThrown(thrown)
  const report: RendererErrorReport = {
    kind,
    name: clip(fields.name, REPORT_LIMITS.name),
    message: clip(fields.message, REPORT_LIMITS.message),
  }
  if (fields.stack !== undefined) report.stack = clip(fields.stack, REPORT_LIMITS.stack)
  const code = errorCodeOf(thrown)
  if (code !== undefined) report.code = code
  if (extras.source !== undefined && extras.source !== '') {
    report.source = clip(extras.source, REPORT_LIMITS.source)
  }
  const line = position(extras.line)
  if (line !== undefined) report.line = line
  const column = position(extras.column)
  if (column !== undefined) report.column = column
  if (extras.info !== undefined && extras.info !== '') {
    report.info = clip(extras.info, REPORT_LIMITS.info)
  }
  if (extras.page !== undefined && extras.page !== '') {
    report.page = clip(extras.page, REPORT_LIMITS.page)
  }
  return report
}

/** The part of `Window` that the forwarder needs. A DOM window, a worker scope or an `EventTarget` fit. */
export interface ErrorEventTarget {
  addEventListener(type: 'error' | 'unhandledrejection', listener: (event: Event) => void): void
  removeEventListener(type: 'error' | 'unhandledrejection', listener: (event: Event) => void): void
}

export interface RendererErrorForwarder {
  /** Reports an error that no DOM event delivers, such as Vue's `app.config.errorHandler`. */
  report(kind: RendererErrorKind, thrown: unknown, extras?: RendererErrorExtras): void
  /** Removes the listeners. */
  dispose(): void
}

export interface RendererErrorForwardingOptions {
  /** `location.pathname` of the page, added to every report. */
  readonly page?: string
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
 * Forwards uncaught errors and unhandled rejections of a renderer to `send`, which wraps the IPC
 * call (`window.keyrec.log.rendererError`). It never throws and never rejects, so the error
 * handler cannot raise a second error, and a failed `send` is dropped.
 */
export function installRendererErrorForwarding(
  target: ErrorEventTarget,
  send: (report: RendererErrorReport) => unknown,
  options: RendererErrorForwardingOptions = {},
): RendererErrorForwarder {
  const deliver = (kind: RendererErrorKind, thrown: unknown, extras: RendererErrorExtras): void => {
    try {
      const page = options.page === undefined ? {} : { page: options.page }
      const result = send(buildRendererErrorReport(kind, thrown, { ...page, ...extras }))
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
