import { installDiagnostics, type DiagnosticsApp, type DiagnosticsProcess } from './diagnostics'
import { defaultHub, type LogHub } from './logger'
import type { RedactionRoot } from './redact'
import { rendererErrors, type RendererErrorIntake } from './renderer-errors'
import { RotatingFile, type RotatingFileOptions } from './rotating-file'
import { ConsoleSink, FileSink } from './sinks'
import type { LogLevel, LogSink } from './types'

export interface StartLoggingOptions {
  /** Folder for the log files: `app.getPath('logs')`. `undefined` means there is none: no file. */
  readonly logsDir: string | undefined
  readonly level: LogLevel
  /** Also print records to the console. Development only. */
  readonly console: boolean
  /** Folders to show by label, besides the home and temp folders of this machine. */
  readonly roots?: readonly RedactionRoot[]
  /** Written as the first record: versions and platform, never anything about the user. */
  readonly session?: Readonly<Record<string, unknown>>
  readonly app: DiagnosticsApp
  readonly process: DiagnosticsProcess
  readonly hub?: LogHub
  readonly intake?: RendererErrorIntake
  /** Rotation settings, and the injection points for tests. */
  readonly file?: Pick<RotatingFileOptions, 'maxBytes' | 'keep' | 'fs' | 'now'>
  /** Where problems with the log itself go. Default: `console.error`. */
  readonly onError?: (message: string, error: unknown) => void
}

export interface LoggingHandle {
  /** The log file, or `undefined` when it could not be opened and only the console is used. */
  readonly file: string | undefined
  /** Removes the hooks and closes the file. Later records are buffered again. */
  dispose(): void
}

/** At most one report of a failing log file per minute. */
const ERROR_REPORT_INTERVAL_MS = 60_000

function defaultOnError(message: string, error: unknown): void {
  console.error(`[keyrec] ${message}:`, error)
}

/**
 * Opens the log file, attaches the sinks and the diagnostics hooks, and writes the session record.
 * It never throws: when the file cannot be opened the app runs on, logging to the console only.
 * A log that fails must not be what stops a screen recorder from starting.
 */
export function startLogging(options: StartLoggingOptions): LoggingHandle {
  const hub = options.hub ?? defaultHub
  const intake = options.intake ?? rendererErrors
  const onError = options.onError ?? defaultOnError

  for (const root of options.roots ?? []) hub.getRedactor().addRoot(root)

  let lastReport = Number.NEGATIVE_INFINITY
  const reportFileError = (error: unknown): void => {
    const now = Date.now()
    if (now - lastReport < ERROR_REPORT_INTERVAL_MS) return
    lastReport = now
    onError('The log file could not be written', error)
  }

  const sinks: LogSink[] = []
  let file: RotatingFile | undefined
  if (options.logsDir === undefined) {
    onError('Logging to a file is not possible; continuing without it', 'no logs folder')
  } else {
    try {
      file = new RotatingFile({ dir: options.logsDir, ...options.file, onError: reportFileError })
      file.open()
      sinks.push(new FileSink(file))
    } catch (error) {
      file = undefined
      onError('Logging to a file is not possible; continuing without it', error)
    }
  }
  if (options.console) sinks.push(new ConsoleSink())

  const detachSinks = hub.addSinks(sinks)
  const removeDiagnostics = installDiagnostics({
    logger: hub.logger('main'),
    intake,
    app: options.app,
    process: options.process,
  })

  // The session record is an `info`, but it is written whatever level was configured: a log that
  // does not say which build produced it is much less useful to whoever reads it.
  hub.setLevel('info')
  hub.logger('log').info('Logging started', {
    ...options.session,
    level: options.level,
    file: file?.path,
  })
  hub.setLevel(options.level)

  return {
    file: file?.path,
    dispose: () => {
      removeDiagnostics()
      detachSinks()
    },
  }
}
