import type { RotatingFile } from './rotating-file'
import type { LogLevel, LogRecord, LogSink } from './types'

/** One record as one line of JSON (NDJSON). Newlines in values are escaped, so a line is a record. */
export function formatJsonLine(record: LogRecord): string {
  try {
    return `${JSON.stringify(record)}\n`
  } catch {
    // The redactor makes records JSON-safe, so this is a last line of defence, not a normal path.
    return `${JSON.stringify({
      ts: record.ts,
      level: record.level,
      scope: record.scope,
      msg: 'A log record could not be serialized',
    })}\n`
  }
}

/** Writes records to a rotating file. Needs the file to be opened, or opens it on the first write. */
export class FileSink implements LogSink {
  private readonly file: RotatingFile
  /** How many lost lines the file already has a notice for. */
  private reportedLost = 0

  constructor(file: RotatingFile) {
    this.file = file
  }

  write(record: LogRecord): void {
    const lost = this.file.droppedCount - this.reportedLost
    if (lost > 0) {
      // Say so in the log, once the disk takes writes again, instead of leaving an unexplained gap.
      const notice = formatJsonLine({
        ts: record.ts,
        level: 'warn',
        scope: 'log',
        msg: 'Log lines were lost because the log file could not be written',
        data: { lost },
      })
      if (this.file.write(notice, false)) this.reportedLost += lost
    }
    this.file.write(formatJsonLine(record))
  }

  close(): void {
    this.file.close()
  }
}

const CONSOLE_METHOD = {
  debug: 'debug',
  info: 'info',
  warn: 'warn',
  error: 'error',
} as const satisfies Record<LogLevel, keyof Console>

export type ConsoleLike = Pick<Console, 'debug' | 'info' | 'warn' | 'error'>

function describeError(error: unknown): string {
  if (typeof error !== 'object' || error === null) return String(error)
  const fields = error as Record<string, unknown>
  const stack = fields.stack
  if (typeof stack === 'string') return stack
  const name = typeof fields.name === 'string' ? fields.name : 'Error'
  const message = typeof fields.message === 'string' ? fields.message : ''
  return `${name}: ${message}`
}

/** A record as one readable block for a terminal: `12:00:00.123 ERROR [scope] message (CODE) {data}`. */
export function formatConsoleLine(record: LogRecord): string {
  let line = `${record.ts.slice(11, 23)} ${record.level.toUpperCase().padEnd(5)} [${record.scope}] ${record.msg}`
  if (record.code !== undefined) line += ` (${record.code})`
  if (record.data !== undefined) line += ` ${JSON.stringify(record.data)}`
  if (record.err !== undefined) {
    line += `\n${describeError(record.err)}`
    const cause =
      typeof record.err === 'object' && record.err !== null && 'cause' in record.err
        ? record.err.cause
        : undefined
    if (cause !== undefined) line += `\nCaused by: ${describeError(cause)}`
  }
  return line
}

/**
 * Prints records for a developer. Used in development only: a packaged app has no console, and
 * writing to a closed stream on Windows can throw.
 */
export class ConsoleSink implements LogSink {
  private readonly target: ConsoleLike

  constructor(target: ConsoleLike = console) {
    this.target = target
  }

  write(record: LogRecord): void {
    this.target[CONSOLE_METHOD[record.level]](formatConsoleLine(record))
  }
}

/** Keeps records in memory: the buffer before a file exists, and the test double for other tasks. */
export class MemorySink implements LogSink {
  readonly records: LogRecord[] = []
  private readonly limit: number

  constructor(limit = Number.POSITIVE_INFINITY) {
    this.limit = limit
  }

  write(record: LogRecord): void {
    this.records.push(record)
    // The oldest go first: the end of a startup sequence matters more than its beginning.
    if (this.records.length > this.limit) this.records.splice(0, this.records.length - this.limit)
  }

  /** Returns what was kept and empties the buffer. */
  drain(): LogRecord[] {
    return this.records.splice(0, this.records.length)
  }
}
