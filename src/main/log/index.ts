// The logger of the main process (ARCH-20). Other main-process code imports from here:
//
//   import { createLogger } from '../log'
//   const log = createLogger('capture.chunk-writer')
//
//   log.info('chunk written', { index, bytes })
//   log.error('write failed', { code: 'CAP_E_DISK', err, index })   // `err`: any thrown value
//
// Rules for call sites:
//   - The message is a constant sentence. Variable parts go in the fields, never in the message.
//   - `code` is a registered code from src/shared/errors.ts (typed). With `err` a KeyrecError the
//     code is taken from it.
//   - Never log what a person said or typed (transcript text, prompts) or window titles. The
//     redactor hides home folders, email addresses and credentials, and drops values under keys
//     such as `text` and `transcript`, but that is a safety net.
//   - Take a Logger in the constructor of a class (`log: Logger = createLogger('x')`), so that a
//     unit test can pass `createMemoryLogger().logger` and read `records`.
//
// Output: JSON lines in `<logs>/keyrec.log`, rotated at 2 MiB with four archives (about 10 MiB in
// all). `<logs>` is Electron's `logs` path. In development records also print to the terminal.
// The level is `debug` in development and `info` in a packaged app; `KEYREC_LOG_LEVEL` overrides it.
//
// This is for the main process. A utility process sends its log lines to main over its
// MessagePort (ARCH-13), and a renderer reports errors over IPC (`reportRendererError`).

export { createLogger, createMemoryLogger, defaultHub, LogHub } from './logger'
export type { LogHubOptions, MemoryLogger } from './logger'
export { createRedactor } from './redact'
export type { RedactionRoot, Redactor, RedactorOptions } from './redact'
export { reportRendererError, RendererErrorIntake, rendererErrors } from './renderer-errors'
export type { RendererOrigin } from './renderer-errors'
export { startLogging } from './start'
export type { LoggingHandle, StartLoggingOptions } from './start'
export { LOG_LEVELS, isLogLevel } from './types'
export type { LogFields, Logger, LogLevel, LogRecord, LogSink } from './types'
