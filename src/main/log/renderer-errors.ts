import type { RendererErrorKind, RendererErrorReport } from '../../shared/errors'
import { defaultHub } from './logger'
import type { LogFields, Logger } from './types'

// Where errors of the renderers enter the log. Two routes lead here:
//
//   1. IPC. A renderer catches its own uncaught errors, unhandled rejections and Vue errors
//      (installRendererErrorForwarding in src/shared/errors.ts) and sends a RendererErrorReport.
//      The IPC handler of the `log` domain validates it against rendererErrorReportSchema and
//      calls `reportRendererError`. This route carries the stack.
//   2. The console. main/log/diagnostics.ts listens to `console-message` on every webContents and
//      hands errors to `consoleError`. It needs no code in the renderer, so it also sees what the
//      IPC route cannot: errors before the forwarder is installed, pages without one (the hidden
//      capture window), and what Chromium itself reports, for example a CSP violation.
//
// A renderer is a less trusted sender, and a runaway one must not be able to push the useful
// history out of the rotating log. So both routes share one rate limit, and an error that repeats
// is written once and then counted.

/** A token bucket on a monotonic clock. */
export class TokenBucket {
  private readonly capacity: number
  private readonly perSecond: number
  private readonly now: () => number
  private tokens: number
  private last: number

  constructor(capacity: number, perSecond: number, now: () => number = () => performance.now()) {
    this.capacity = capacity
    this.perSecond = perSecond
    this.now = now
    this.tokens = capacity
    this.last = now()
  }

  tryTake(): boolean {
    const now = this.now()
    const elapsedSeconds = Math.max(0, now - this.last) / 1000
    this.last = now
    this.tokens = Math.min(this.capacity, this.tokens + elapsedSeconds * this.perSecond)
    if (this.tokens < 1) return false
    this.tokens -= 1
    return true
  }
}

/**
 * Which renderer a record came from, as far as main knows. A type alias, not an interface, so
 * that it is assignable to `LogFields` (an interface has no implicit index signature).
 */
export type RendererOrigin = {
  readonly webContentsId?: number
  readonly url?: string
}

export interface RendererErrorIntakeOptions {
  /** Records let through in a burst. Default 30. */
  readonly burst?: number
  /**
   * Records per second once the burst is used up. Default 2. A renderer has no reason to report
   * more, and a runaway loop at a higher rate would push the useful history out of the rotating
   * log within minutes.
   */
  readonly perSecond?: number
  /** Monotonic milliseconds. */
  readonly now?: () => number
}

const MESSAGE_BY_KIND = {
  error: 'Uncaught error in the renderer',
  unhandledrejection: 'Unhandled promise rejection in the renderer',
  vue: 'Vue error in the renderer',
} as const satisfies Record<RendererErrorKind, string>

/** The record fields that have a value: an undefined field would only be dropped by JSON later. */
function present(fields: Readonly<Record<string, unknown>>): LogFields {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))
}

/**
 * The limiter writes a notice about dropped records at most this often. Without it, a flood that
 * stays above the refill rate would add a notice around every record it lets through.
 */
const NOTICE_INTERVAL_MS = 10_000

/**
 * An error that repeats within this window of its last record is counted, not written again. A
 * render error on every frame is the usual runaway renderer, and it is one error.
 */
const DUPLICATE_WINDOW_MS = 60_000

/** Distinct errors remembered for the duplicate check. The oldest is forgotten first. */
const MAX_REMEMBERED_ERRORS = 50

interface RememberedError {
  /** When it was last written. */
  at: number
  /** How many repeats were left out since then. */
  suppressed: number
}

export class RendererErrorIntake {
  private readonly logger: Logger
  private readonly bucket: TokenBucket
  private readonly now: () => number
  private dropped = 0
  private lastNoticeAt = Number.NEGATIVE_INFINITY
  /** Insertion order is recency order: an entry is re-inserted whenever it is written. */
  private readonly remembered = new Map<string, RememberedError>()

  constructor(logger: Logger, options: RendererErrorIntakeOptions = {}) {
    this.logger = logger
    this.now = options.now ?? (() => performance.now())
    this.bucket = new TokenBucket(options.burst ?? 30, options.perSecond ?? 2, this.now)
  }

  /** A report sent over IPC. It must already have passed `rendererErrorReportSchema`. */
  report(report: RendererErrorReport, origin: RendererOrigin = {}): void {
    const key = JSON.stringify([
      report.kind,
      report.name,
      report.message,
      report.source,
      report.line,
      report.column,
    ])
    if (this.isRecentDuplicate(key) || !this.admit()) return
    this.logger.error(MESSAGE_BY_KIND[report.kind], {
      ...present({
        code: report.code,
        kind: report.kind,
        source: report.source,
        line: report.line,
        column: report.column,
        info: report.info,
        page: report.page,
        suppressed: this.remember(key),
        ...origin,
      }),
      err: present({ name: report.name, message: report.message, stack: report.stack }),
    })
  }

  /** An error that main saw on a renderer's console. */
  consoleError(message: string, source: string, line: number, origin: RendererOrigin = {}): void {
    const key = JSON.stringify(['console', message, source, line])
    if (this.isRecentDuplicate(key) || !this.admit()) return
    this.logger.error(
      'Console error in the renderer',
      present({
        message,
        source: source === '' ? undefined : source,
        line,
        suppressed: this.remember(key),
        ...origin,
      }),
    )
  }

  /** True, and counted, when this error was written less than DUPLICATE_WINDOW_MS ago. */
  private isRecentDuplicate(key: string): boolean {
    const entry = this.remembered.get(key)
    if (entry === undefined || this.now() - entry.at >= DUPLICATE_WINDOW_MS) return false
    entry.suppressed += 1
    return true
  }

  /**
   * Notes that the error is being written now. Returns how many repeats were left out since its
   * previous record, to put in the new one (`undefined` when there were none).
   */
  private remember(key: string): number | undefined {
    const suppressed = this.remembered.get(key)?.suppressed
    // Delete first, so that the entry moves to the end: the map's first key is the oldest.
    this.remembered.delete(key)
    this.remembered.set(key, { at: this.now(), suppressed: 0 })
    if (this.remembered.size > MAX_REMEMBERED_ERRORS) {
      const oldest = this.remembered.keys().next()
      if (oldest.done !== true) this.remembered.delete(oldest.value)
    }
    return suppressed === undefined || suppressed === 0 ? undefined : suppressed
  }

  /**
   * Whether a record may be written now. The log says when records start being dropped, and later
   * how many were, each at most once per NOTICE_INTERVAL_MS. The count keeps growing until it is
   * reported, so a long flood is reported once, in full.
   */
  private admit(): boolean {
    const now = this.now()
    const noticeDue = now - this.lastNoticeAt >= NOTICE_INTERVAL_MS
    if (!this.bucket.tryTake()) {
      if (this.dropped === 0 && noticeDue) {
        this.lastNoticeAt = now
        this.logger.warn('Renderer log rate limit reached: records are being dropped')
      }
      this.dropped += 1
      return false
    }
    if (this.dropped > 0 && noticeDue) {
      const dropped = this.dropped
      this.dropped = 0
      this.lastNoticeAt = now
      this.logger.warn('Renderer log records were dropped by the rate limit', { dropped })
    }
    return true
  }
}

/** The intake of the app, logging to the default hub. */
export const rendererErrors = new RendererErrorIntake(defaultHub.logger('renderer'))

/**
 * Logs a validated report from a renderer. The IPC handler of the `log` domain calls this
 * (src/main/ipc/handlers/log.ts):
 *
 *   reportRendererError(report, { webContentsId: context.senderId, url: context.senderUrl })
 */
export function reportRendererError(report: RendererErrorReport, origin?: RendererOrigin): void {
  rendererErrors.report(report, origin)
}
