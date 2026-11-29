import type { z } from 'zod'
import type {
  EventInput,
  EventName,
  RequestName,
  RequestParsed,
  ResponseInput,
  UtilityContract,
} from '../shared/utility/contract'
import {
  clip,
  initMessageSchema,
  isChannelPort,
  logFieldsToWire,
  PROTOCOL_VERSION,
  sanitizeScope,
  serializeError,
  toProcessMessageSchema,
  UTILITY_LOG_RANK,
  WIRE_LIMITS,
  type ChannelPort,
  type LogMessage,
  type ParentPortLike,
  type PortMessageEvent,
  type ToMainMessage,
  type UtilityLogFields,
  type UtilityLogger,
  type UtilityLogLevel,
} from '../shared/utility/protocol'

// The utility-process half of the channel (ARCH-13). Every entry script of a utility process, the
// transcriber stub in ./transcriber/index.ts and the real worker that replaces it (TRX-09), is
// three lines around this:
//
//   import { runUtilityProcess } from '../runtime'
//   import { myContract } from './contract'
//
//   runUtilityProcess(myContract, {
//     handlers: {
//       ping: (payload, context) => ({ pong: true }),                 // may be async
//       work: async (payload, { signal, emit, log }) => {
//         emit('progress', { pct: 50 })                                // typed from the contract
//         log.info('halfway', { jobs: 1 })                             // goes to main's log file
//         if (signal.aborted) throw new Error('cancelled')
//         return { done: true }
//       },
//     },
//     onShutdown: async () => { /* kill what you started, delete temp files */ },
//   })
//
// The main side is `createUtilityProcess` in src/main/utility/spawn.ts; the messages are in
// src/shared/utility/protocol.ts. What the runtime does:
//
//   - Waits for the first message on `process.parentPort`, which carries the channel (a MessagePort)
//     and the log level, starts the port and answers `ready`. Nothing is sent before that.
//   - Runs a handler for every request, any number at a time. The payload has been validated against
//     the contract, and so is what the handler returns. A handler that throws (or rejects) makes the
//     request fail with the error's name, message, stack and `code`: the process keeps running. A
//     `KeyrecError` keeps its registered code across the channel.
//   - `context.signal` aborts when main gives up on the request (a timeout or an AbortSignal there),
//     and when the process is shutting down. A handler that ignores it still runs to the end, but
//     its answer is dropped. A handler that starts work outside this process (whisper-cli) must stop
//     it on abort, and `onShutdown` must stop whatever is left.
//   - On `shutdown` (main's `stop()`): aborts every request, runs `onShutdown`, closes the channel
//     and exits with code 0. The channel closing without a `shutdown` message means main is gone:
//     the same sequence runs.
//   - `log` (and `context.log`) send a line over the channel for main to write to the log file, under
//     the scope `utility.<name>[.<scope>]`. A line below the level of the main log is not sent. Lines
//     logged before the channel is up are sent once it is. Never log what a person said or typed.
//     A line logged just before the process dies can be lost with it (a message in flight is not
//     delivered once main has seen the exit): what Node prints to stderr is the record of a crash.
//
// An exception that nobody catches ends the process (Node's default), and so does an unhandled
// rejection. That is a crash, which main reports and restarts from; what Node printed to stderr is
// in the log, because the spawner reads it. Do not install an `uncaughtException` handler that keeps
// the process alive.

/** What a handler is given besides the payload. */
export interface RequestContext<C extends UtilityContract> {
  readonly id: number
  readonly type: RequestName<C>
  /** Aborts when main gives up on the request, and when the process shuts down. */
  readonly signal: AbortSignal
  /**
   * Sends an event to main. The payload is validated against the contract first. A property, not a
   * method, so that a handler may destructure it: `async (payload, { emit, signal }) => ...`.
   */
  readonly emit: <T extends EventName<C>>(type: T, payload: EventInput<C, T>) => void
  /** A logger whose scope is the request's name. */
  readonly log: UtilityLogger
}

/** One handler for every request of the contract, no more and no fewer. */
export type UtilityHandlers<C extends UtilityContract> = {
  readonly [T in RequestName<C>]: (
    payload: RequestParsed<C, T>,
    context: RequestContext<C>,
  ) => ResponseInput<C, T> | Promise<ResponseInput<C, T>>
}

export interface UtilityRuntimeOptions<C extends UtilityContract> {
  readonly handlers: UtilityHandlers<C>
  /**
   * Runs once, when main asks the process to stop (or is gone), after the requests have been
   * aborted. Finish the cleanup here: the process exits when it returns.
   */
  readonly onShutdown?: () => void | Promise<void>
}

export interface UtilityRuntime<C extends UtilityContract> {
  /** The logger of the process itself: scope `''`. Use `.child('part')` for the parts. */
  readonly log: UtilityLogger
  /** Sends an event that is not the answer to a request. */
  readonly emit: <T extends EventName<C>>(type: T, payload: EventInput<C, T>) => void
}

/** What the runtime needs from the process around it, so that tests supply their own. */
export interface RuntimeEnvironment {
  readonly parentPort: ParentPortLike
  readonly pid: number
  /** Ends the process. */
  exit(code: number): void
  /** The runtime's own problems. They go where the spawner reads them: stderr. */
  reportError(message: string, error?: unknown): void
}

/** The real thing: `process.parentPort`, `process.exit` and stderr. Throws outside a utility process. */
export function processEnvironment(): RuntimeEnvironment {
  // `parentPort` exists only in a utility process; the Electron types say it always does.
  const parentPort = Reflect.get(process, 'parentPort') as ParentPortLike | null | undefined
  if (parentPort === undefined || parentPort === null) {
    throw new Error(
      'runUtilityProcess must run in an Electron utility process: process.parentPort is missing',
    )
  }
  return {
    parentPort,
    pid: process.pid,
    exit: (code) => process.exit(code),
    reportError: (message, error) => {
      console.error(
        error === undefined ? `[keyrec] ${message}` : `[keyrec] ${message}:`,
        ...(error === undefined ? [] : [error]),
      )
    },
  }
}

/** Log lines kept while the channel is not up yet. The rest are dropped. */
const MAX_BACKLOG = 100

type LogWriter = (
  level: UtilityLogLevel,
  scope: string,
  message: string,
  fields: UtilityLogFields | undefined,
) => void

class ScopedLogger implements UtilityLogger {
  readonly scope: string
  private readonly write: LogWriter

  constructor(write: LogWriter, scope: string) {
    this.write = write
    this.scope = scope
  }

  debug(message: string, fields?: UtilityLogFields): void {
    this.write('debug', this.scope, message, fields)
  }

  info(message: string, fields?: UtilityLogFields): void {
    this.write('info', this.scope, message, fields)
  }

  warn(message: string, fields?: UtilityLogFields): void {
    this.write('warn', this.scope, message, fields)
  }

  error(message: string, fields?: UtilityLogFields): void {
    this.write('error', this.scope, message, fields)
  }

  child(name: string): UtilityLogger {
    return new ScopedLogger(this.write, this.scope === '' ? name : `${this.scope}.${name}`)
  }
}

type AnyHandler = (payload: never, context: RequestContext<UtilityContract>) => unknown

function summarize(error: z.ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`)
    .join('; ')
}

class Runtime<C extends UtilityContract> implements UtilityRuntime<C> {
  readonly log: UtilityLogger

  private readonly contract: C
  private readonly options: UtilityRuntimeOptions<C>
  private readonly env: RuntimeEnvironment
  private port: ChannelPort | undefined
  private level: UtilityLogLevel = 'info'
  private initialized = false
  private shuttingDown = false
  /** Lines logged before the channel was up. */
  private readonly backlog: LogMessage[] = []
  private readonly running = new Map<number, AbortController>()

  constructor(contract: C, options: UtilityRuntimeOptions<C>, env: RuntimeEnvironment) {
    this.contract = contract
    this.options = options
    this.env = env
    this.log = new ScopedLogger((level, scope, message, fields) => {
      this.writeLog(level, scope, message, fields)
    }, '')
  }

  /** Starts listening. The first message on the parent port is the channel. */
  listen(): void {
    this.env.parentPort.on('message', (event) => {
      this.onParentMessage(event)
    })
  }

  private onParentMessage(event: PortMessageEvent): void {
    // Anything after the first message is not for the runtime.
    if (this.initialized) return
    this.initialized = true
    const init = initMessageSchema.safeParse(event.data)
    const port = (event.ports ?? []).find(isChannelPort)
    if (!init.success || port === undefined) {
      this.env.reportError(
        'The first message from the main process is not a channel; exiting',
        init.success ? 'no port came with it' : summarize(init.error),
      )
      this.env.exit(1)
      return
    }
    this.level = init.data.logLevel
    this.port = port
    port.on('message', (message) => {
      this.onMessage(message.data)
    })
    port.on('close', () => {
      // Main closes the channel only when it is gone or has stopped waiting for the process.
      void this.shutdown()
    })
    port.start()
    this.send({ kind: 'ready', pid: this.env.pid, protocol: PROTOCOL_VERSION })
    for (const line of this.backlog.splice(0)) this.send(line)
  }

  // -------------------------------------------------------------------------------------------
  // Sending
  // -------------------------------------------------------------------------------------------

  private send(message: ToMainMessage): void {
    try {
      this.port?.postMessage(message)
    } catch (error) {
      this.env.reportError(`A ${message.kind} message could not be sent`, error)
    }
  }

  /** An arrow, so that it works when it is taken off the object. */
  readonly emit: UtilityRuntime<C>['emit'] = (type, payload) => {
    const spec = Object.hasOwn(this.contract.events, type) ? this.contract.events[type] : undefined
    if (spec === undefined) {
      this.log.error('An event that the contract does not declare was not sent', { event: type })
      return
    }
    const parsed = spec.payload.safeParse(payload)
    if (!parsed.success) {
      this.log.error('An event whose payload does not match the contract was not sent', {
        event: type,
        issues: summarize(parsed.error),
      })
      return
    }
    this.send({ kind: 'event', type, payload: parsed.data })
  }

  private writeLog(
    level: UtilityLogLevel,
    scope: string,
    message: string,
    fields: UtilityLogFields | undefined,
  ): void {
    // Logging must never be what breaks the code that logs.
    try {
      if (UTILITY_LOG_RANK[level] < UTILITY_LOG_RANK[this.level]) return
      const line: LogMessage = {
        kind: 'log',
        level,
        scope: sanitizeScope(scope),
        msg: clip(message, WIRE_LIMITS.message),
      }
      const wireFields = logFieldsToWire(fields)
      if (wireFields !== undefined) line.fields = wireFields
      if (this.port === undefined) {
        if (this.backlog.length < MAX_BACKLOG) this.backlog.push(line)
        return
      }
      this.send(line)
    } catch {
      // Dropped.
    }
  }

  // -------------------------------------------------------------------------------------------
  // Requests
  // -------------------------------------------------------------------------------------------

  private onMessage(data: unknown): void {
    const parsed = toProcessMessageSchema.safeParse(data)
    if (!parsed.success) {
      this.log.warn('Ignored an invalid message from the main process', {
        issues: summarize(parsed.error),
      })
      return
    }
    const message = parsed.data
    switch (message.kind) {
      case 'request':
        this.onRequest(message.id, message.type, message.payload)
        return
      case 'abort':
        this.running.get(message.id)?.abort()
        return
      case 'shutdown':
        void this.shutdown()
        return
    }
  }

  private fail(id: number, name: string, message: string): void {
    this.send({ kind: 'failure', id, error: { name, message: clip(message, WIRE_LIMITS.message) } })
  }

  private onRequest(id: number, type: string, payload: unknown): void {
    if (this.shuttingDown) {
      this.fail(id, 'ShuttingDown', 'The process is shutting down')
      return
    }
    const spec = Object.hasOwn(this.contract.requests, type)
      ? this.contract.requests[type]
      : undefined
    const handlers = this.options.handlers as Readonly<Record<string, AnyHandler | undefined>>
    const handler = Object.hasOwn(handlers, type) ? handlers[type] : undefined
    if (spec === undefined || handler === undefined) {
      this.fail(id, 'UnknownRequest', `There is no handler for ${type}`)
      return
    }
    const request = spec.request.safeParse(payload)
    if (!request.success) {
      this.fail(id, 'InvalidRequest', `${type}: ${summarize(request.error)}`)
      return
    }

    const controller = new AbortController()
    this.running.set(id, controller)
    const context: RequestContext<C> = {
      id,
      type,
      signal: controller.signal,
      emit: this.emit,
      log: this.log.child(type),
    }
    // `new Promise` runs the handler now and turns a synchronous throw into a rejection.
    new Promise<unknown>((resolve) => {
      resolve(handler(request.data as never, context as RequestContext<UtilityContract>))
    }).then(
      (value) => {
        this.running.delete(id)
        // Main has given up on this request (or is gone): nobody is waiting for the answer.
        if (controller.signal.aborted) return
        const response = spec.response.safeParse(value)
        if (response.success) this.send({ kind: 'result', id, value: response.data })
        else this.fail(id, 'InvalidResponse', `${type}: ${summarize(response.error)}`)
      },
      (error: unknown) => {
        this.running.delete(id)
        if (controller.signal.aborted) return
        this.send({ kind: 'failure', id, error: serializeError(error) })
      },
    )
  }

  // -------------------------------------------------------------------------------------------
  // Shutting down
  // -------------------------------------------------------------------------------------------

  /** Never rejects: it ends the process. */
  async shutdown(): Promise<void> {
    if (this.shuttingDown) return
    this.shuttingDown = true
    for (const controller of this.running.values()) controller.abort()
    try {
      await this.options.onShutdown?.()
    } catch (error) {
      this.env.reportError('onShutdown failed', error)
    }
    try {
      this.port?.close()
    } catch {
      // Already closed.
    }
    this.env.exit(0)
  }
}

/**
 * Runs a utility process: serves the requests of `contract` with `options.handlers` once main has
 * handed over the channel. Returns at once. Call it from the entry script, and nothing else needs
 * to keep the process alive: an open MessagePort does.
 */
export function runUtilityProcess<const C extends UtilityContract>(
  contract: C,
  options: UtilityRuntimeOptions<C>,
  environment: RuntimeEnvironment = processEnvironment(),
): UtilityRuntime<C> {
  const runtime = new Runtime(contract, options, environment)
  runtime.listen()
  return runtime
}
