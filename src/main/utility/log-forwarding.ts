import { isErrorCode, type ErrorCode } from '../../shared/errors'
import { sanitizeScope, type LogMessage } from '../../shared/utility/protocol'
import type { Logger } from '../log'
import { TokenBucket } from '../log/renderer-errors'

// Forwarding of what a utility process says to the main process's log (ARCH-13, the plan gap that
// ARCH-20 flagged). A utility process cannot write the log file: the rotation, the redaction and
// the level belong to the main process. Two routes lead into the log:
//
//   1. The process's logger. `runtime.log` and `context.log` in src/utility/runtime.ts send a `log`
//      message over the channel. `record` below validates its fields, applies the rate limit and
//      writes it through the logger of the process, under the scope `utility.<name>[.<scope>]`.
//   2. The process's stdout and stderr. The spawner forks with `stdio: 'pipe'`, so what the process
//      prints (a `console.log`, an uncaught exception's stack, a native library's complaint) arrives
//      here, line by line: stdout as `info`, stderr as `warn`, under `utility.<name>.stdout` and
//      `.stderr`. This is how a crash is explained: the stack of an uncaught exception is the last
//      thing on stderr before the process exits.
//
// Whatever the route, the main logger's redactor sees every record before a sink does (it hides
// home folders, email addresses and credentials), and the level of the main log applies. A process
// is less trusted than main, and a runaway one must not push the useful history out of the rotating
// log, so each route has a rate limit. A flood is reported once (and counted later), never
// repeated line by line. Do not print or log what a person said: raw lines are written as they are.

export interface RateOptions {
  /** Lines let through in a burst. */
  readonly burst?: number
  /** Lines per second once the burst is used up. */
  readonly perSecond?: number
}

export interface LogForwardingOptions {
  /** Messages sent through the process's logger. Default: a burst of 200, then 100 per second. */
  readonly records?: RateOptions
  /** Lines of stdout and stderr. Default: a burst of 100, then 50 per second. */
  readonly lines?: RateOptions
  /** A longer line is cut and marked. Default 1000. */
  readonly maxLineLength?: number
  /** Monotonic milliseconds, for the rate limits. */
  readonly now?: () => number
}

export type StreamSource = 'stdout' | 'stderr'

const LEVEL_OF_SOURCE = { stdout: 'info', stderr: 'warn' } as const satisfies Record<
  StreamSource,
  'info' | 'warn'
>

/** The limiter says when records start being dropped, and later how many, each at most this often. */
const NOTICE_INTERVAL_MS = 10_000

/** Characters held back while waiting for a line break, as a multiple of the longest line. */
const PARTIAL_LINE_FACTOR = 4

/** A token bucket that tells the log when it starts to drop, and how much it dropped. */
class RateLimiter {
  private readonly bucket: TokenBucket
  private readonly now: () => number
  private readonly report: (dropped: number) => void
  private dropped = 0
  private lastNoticeAt = Number.NEGATIVE_INFINITY

  constructor(rate: Required<RateOptions>, now: () => number, report: (dropped: number) => void) {
    this.bucket = new TokenBucket(rate.burst, rate.perSecond, now)
    this.now = now
    this.report = report
  }

  /** Whether one more line may be written now. */
  admit(): boolean {
    const now = this.now()
    const noticeDue = now - this.lastNoticeAt >= NOTICE_INTERVAL_MS
    if (!this.bucket.tryTake()) {
      if (this.dropped === 0 && noticeDue) {
        this.lastNoticeAt = now
        this.report(0)
      }
      this.dropped += 1
      return false
    }
    if (this.dropped > 0 && noticeDue) {
      const dropped = this.dropped
      this.dropped = 0
      this.lastNoticeAt = now
      this.report(dropped)
    }
    return true
  }
}

function withDefaults(
  rate: RateOptions | undefined,
  burst: number,
  perSecond: number,
): Required<RateOptions> {
  return { burst: rate?.burst ?? burst, perSecond: rate?.perSecond ?? perSecond }
}

/** What a record's fields become: registered codes only, and the rest as data. */
interface ForwardedFields {
  code?: ErrorCode
  err?: unknown
  [key: string]: unknown
}

function forwardedFields(fields: LogMessage['fields']): ForwardedFields | undefined {
  if (fields === undefined) return undefined
  const out: ForwardedFields = {}
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'code') {
      // The log gives `code` the meaning "a registered code". A system code such as ENOENT stays
      // in the data, under a name that cannot be mistaken for it.
      if (isErrorCode(value)) out.code = value
      else out['childCode'] = value
    } else {
      out[key] = value
    }
  }
  return out
}

export class UtilityLogForwarder {
  private readonly logger: Logger
  private readonly records: RateLimiter
  private readonly lines: RateLimiter
  private readonly maxLineLength: number

  /** `logger` is the logger of the process: scope `utility.<name>`. */
  constructor(logger: Logger, options: LogForwardingOptions = {}) {
    this.logger = logger
    this.maxLineLength = options.maxLineLength ?? 1_000
    const now = options.now ?? ((): number => performance.now())
    this.records = new RateLimiter(withDefaults(options.records, 200, 100), now, (dropped) => {
      this.reportDropped('records', dropped)
    })
    this.lines = new RateLimiter(withDefaults(options.lines, 100, 50), now, (dropped) => {
      this.reportDropped('lines', dropped)
    })
  }

  private reportDropped(route: 'records' | 'lines', dropped: number): void {
    if (dropped === 0) {
      this.logger.warn('Utility process log rate limit reached: log lines are being dropped', {
        route,
      })
    } else {
      this.logger.warn('Utility process log lines were dropped by the rate limit', {
        route,
        dropped,
      })
    }
  }

  /** Writes a `log` message of the process, which has already passed `logMessageSchema`. */
  record(message: LogMessage): void {
    if (!this.records.admit()) return
    const scope = sanitizeScope(message.scope)
    const target = scope === '' ? this.logger : this.logger.child(scope)
    target[message.level](message.msg, forwardedFields(message.fields))
  }

  /**
   * Writes every line that `stream` produces: stdout as `info` under `<scope>.stdout`, stderr as
   * `warn` under `<scope>.stderr`. A line may arrive in pieces, and a piece may end in the middle
   * of a multi-byte character; both are handled. Returns a function that writes the unfinished
   * last line and stops listening, for when the process has exited.
   */
  attach(stream: NodeJS.ReadableStream | null, source: StreamSource): () => void {
    if (stream === null) return () => undefined
    const target = this.logger.child(source)
    const level = LEVEL_OF_SOURCE[source]
    const limit = this.maxLineLength
    let partial = ''

    const write = (raw: string): void => {
      const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
      if (line.trim() === '' || !this.lines.admit()) return
      target[level](line.length > limit ? `${line.slice(0, limit - 1)}…` : line)
    }

    const onData = (chunk: string | Buffer): void => {
      // After `setEncoding` a stream gives strings; a Buffer is handled in case a stream ignores it.
      partial += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
      const lastBreak = partial.lastIndexOf('\n')
      if (lastBreak !== -1) {
        // What follows the last line break is the start of a line that has not ended yet.
        const complete = partial.slice(0, lastBreak)
        partial = partial.slice(lastBreak + 1)
        for (const part of complete.split('\n')) write(part)
      }
      // A process that never breaks its line must not grow this buffer without end.
      if (partial.length > limit * PARTIAL_LINE_FACTOR) {
        write(partial)
        partial = ''
      }
    }

    // `setEncoding` makes the stream decode multi-byte characters that a chunk boundary splits.
    stream.setEncoding('utf8')
    stream.on('data', onData)

    let detached = false
    const detach = (): void => {
      if (detached) return
      detached = true
      stream.removeListener('data', onData)
      stream.removeListener('end', detach)
      if (partial !== '') write(partial)
      partial = ''
    }
    stream.on('end', detach)
    return detach
  }
}
