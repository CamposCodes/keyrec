import { homedir, tmpdir, userInfo } from 'node:os'
import { errorCodeOf, type ErrorCode } from '../../shared/errors'
import { createRedactor, type RedactionRoot, type Redactor } from './redact'
import { MemorySink } from './sinks'
import {
  LOG_LEVEL_RANK,
  type LogFields,
  type Logger,
  type LogLevel,
  type LogRecord,
  type LogSink,
} from './types'

export interface LogHubOptions {
  /** Records below this level are dropped before any work is done. Default `info`. */
  readonly level?: LogLevel
  /** Default: hides the home folder, the temp folder and the account name of this machine. */
  readonly redactor?: Redactor
  readonly now?: () => Date
  /** Records kept while no sink is attached, for the moment before the file is open. Default 500. */
  readonly pendingLimit?: number
}

/** What a sink never sees is decided here: the hub redacts every record before it reaches one. */
export class LogHub {
  private level: LogLevel
  private redactor: Redactor
  private readonly now: () => Date
  private readonly sinks = new Set<LogSink>()
  private readonly pending: MemorySink

  constructor(options: LogHubOptions = {}) {
    this.level = options.level ?? 'info'
    this.redactor = options.redactor ?? environmentRedactor()
    this.now = options.now ?? (() => new Date())
    this.pending = new MemorySink(options.pendingLimit ?? 500)
  }

  /** A logger for `scope`. It follows later changes of level and redactor. */
  logger(scope: string): Logger {
    return new ScopedLogger(this, scope)
  }

  getLevel(): LogLevel {
    return this.level
  }

  setLevel(level: LogLevel): void {
    this.level = level
  }

  getRedactor(): Redactor {
    return this.redactor
  }

  setRedactor(redactor: Redactor): void {
    this.redactor = redactor
  }

  /**
   * Starts sending records to `sinks`, all at once. If the hub had no sink before, they also all
   * receive what was logged in the meantime. Returns a function that detaches and closes them.
   */
  addSinks(sinks: readonly LogSink[]): () => void {
    const wasEmpty = this.sinks.size === 0
    for (const sink of sinks) this.sinks.add(sink)
    // With no sink to give them to, the buffered records stay buffered.
    if (wasEmpty && sinks.length > 0) {
      for (const record of this.pending.drain()) {
        for (const sink of sinks) deliver(sink, record)
      }
    }
    return () => {
      for (const sink of sinks) this.detach(sink)
    }
  }

  addSink(sink: LogSink): () => void {
    return this.addSinks([sink])
  }

  /** Detaches and closes every sink. Later records are buffered until a sink is added again. */
  close(): void {
    for (const sink of [...this.sinks]) this.detach(sink)
  }

  private detach(sink: LogSink): void {
    if (!this.sinks.delete(sink)) return
    try {
      sink.close?.()
    } catch {
      // Closing one sink must not stop the others from being closed.
    }
  }

  /** Called by loggers. Never throws: logging must not be able to break the code that logs. */
  write(level: LogLevel, scope: string, message: string, fields?: LogFields): void {
    if (LOG_LEVEL_RANK[level] < LOG_LEVEL_RANK[this.level]) return
    let record: LogRecord
    try {
      record = this.buildRecord(level, scope, message, fields)
    } catch {
      return
    }
    if (this.sinks.size === 0) {
      this.pending.write(record)
      return
    }
    for (const sink of this.sinks) deliver(sink, record)
  }

  private buildRecord(
    level: LogLevel,
    scope: string,
    message: string,
    fields: LogFields | undefined,
  ): LogRecord {
    const redactor = this.redactor
    const record: {
      ts: string
      level: LogLevel
      scope: string
      msg: string
      code?: ErrorCode
      err?: unknown
      data?: Record<string, unknown>
    } = {
      ts: this.now().toISOString(),
      level,
      scope,
      msg: redactor.string(message),
    }
    if (fields === undefined) return record

    const { code, err, ...rest } = fields
    const resolved = code ?? errorCodeOf(err)
    if (resolved !== undefined) record.code = resolved
    if (err !== undefined) record.err = redactor.value(err)
    if (Object.keys(rest).length > 0) {
      record.data = redactor.value(rest) as Record<string, unknown>
    }
    return record
  }
}

function deliver(sink: LogSink, record: LogRecord): void {
  try {
    sink.write(record)
  } catch {
    // A broken sink must not break the caller or keep the other sinks from getting the record.
  }
}

class ScopedLogger implements Logger {
  readonly scope: string
  private readonly hub: LogHub

  constructor(hub: LogHub, scope: string) {
    this.hub = hub
    this.scope = scope
  }

  debug(message: string, fields?: LogFields): void {
    this.hub.write('debug', this.scope, message, fields)
  }

  info(message: string, fields?: LogFields): void {
    this.hub.write('info', this.scope, message, fields)
  }

  warn(message: string, fields?: LogFields): void {
    this.hub.write('warn', this.scope, message, fields)
  }

  error(message: string, fields?: LogFields): void {
    this.hub.write('error', this.scope, message, fields)
  }

  child(name: string): Logger {
    return new ScopedLogger(this.hub, `${this.scope}.${name}`)
  }
}

/**
 * The redactor every hub starts with: the home folder, the temp folder and the account name of
 * this machine. The log module adds Electron's folders (userData and so on) once the app is ready.
 */
export function environmentRedactor(): Redactor {
  const roots: RedactionRoot[] = []
  const usernames: string[] = []
  // Each of these can throw or come back empty on a machine without a home or a passwd entry.
  try {
    roots.push({ path: homedir(), label: '~' })
  } catch {
    // Not available: the generic rules for /Users, /home and C:\Users still apply.
  }
  try {
    roots.push({ path: tmpdir(), label: '<temp>' })
  } catch {
    // See above.
  }
  try {
    usernames.push(userInfo().username)
  } catch {
    // See above.
  }
  return createRedactor({ roots, usernames })
}

/** The hub the app logs to. `src/main/modules/log.ts` gives it a file once the app is ready. */
export const defaultHub = new LogHub()

/**
 * The logger of a component of the main process: `createLogger('capture.chunk-writer')`. Records
 * written before the log file exists are kept (up to 500) and written when it opens. Logging from
 * a utility process or a renderer goes through that process's own channel to main instead.
 */
export function createLogger(scope: string): Logger {
  return defaultHub.logger(scope)
}

export interface MemoryLogger {
  readonly logger: Logger
  /** Every record the logger wrote, redacted, in order. */
  readonly records: readonly LogRecord[]
  readonly hub: LogHub
}

/**
 * A logger that keeps its records in an array, for a unit test that asserts what was logged:
 * pass `logger` to the code under test and read `records`.
 */
export function createMemoryLogger(scope = 'test', options: LogHubOptions = {}): MemoryLogger {
  const sink = new MemorySink()
  const hub = new LogHub({ level: 'debug', ...options })
  hub.addSink(sink)
  return { logger: hub.logger(scope), records: sink.records, hub }
}
