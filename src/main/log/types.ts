import type { ErrorCode } from '../../shared/errors'

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const

export type LogLevel = (typeof LOG_LEVELS)[number]

export function isLogLevel(value: unknown): value is LogLevel {
  return typeof value === 'string' && (LOG_LEVELS as readonly string[]).includes(value)
}

/** Higher is more severe. A record is written when its rank reaches the logger's rank. */
export const LOG_LEVEL_RANK: Readonly<Record<LogLevel, number>> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
}

/**
 * What a call site may attach to a record. `code` and `err` have a meaning, every other key lands
 * in the record's `data`. Everything passes through the redactor, but the redactor is a safety net:
 * never log what a person said or typed (transcript text, prompts), or window titles.
 */
export interface LogFields {
  /** A registered code. When it is missing and `err` carries one, the record gets that code. */
  code?: ErrorCode
  /** A thrown value: logged with its stack, its `cause` chain and system-error fields. */
  err?: unknown
  readonly [key: string]: unknown
}

export interface Logger {
  /** Dotted name of the component, for example `capture.chunk-writer`. */
  readonly scope: string
  debug(message: string, fields?: LogFields): void
  info(message: string, fields?: LogFields): void
  warn(message: string, fields?: LogFields): void
  error(message: string, fields?: LogFields): void
  /** A logger for a part of this component: `capture` -> `capture.chunk-writer`. */
  child(name: string): Logger
}

/** A record as it reaches a sink: already redacted, truncated and JSON-safe. */
export interface LogRecord {
  /** ISO 8601, UTC. */
  readonly ts: string
  readonly level: LogLevel
  readonly scope: string
  readonly msg: string
  readonly code?: ErrorCode
  readonly err?: unknown
  readonly data?: Readonly<Record<string, unknown>>
}

export interface LogSink {
  write(record: LogRecord): void
  close?(): void
}
