import { MessageChannelMain, utilityProcess } from 'electron'
import { isAbsolute } from 'node:path'
import type { z } from 'zod'
import {
  isErrorCode,
  KeyrecError,
  type ErrorCode,
  type KeyrecErrorOptions,
} from '../../shared/errors'
import {
  isUtilityContract,
  type AnySchema,
  type EventName,
  type EventPayload,
  type RequestInput,
  type RequestName,
  type RequestResult,
  type UtilityContract,
} from '../../shared/utility/contract'
import {
  PROTOCOL_VERSION,
  toMainMessageSchema,
  type ChannelPort,
  type InitMessage,
  type ToProcessMessage,
  type WireError,
} from '../../shared/utility/protocol'
import { createLogger, defaultHub, type Logger, type LogLevel } from '../log'
import { UtilityLogForwarder, type LogForwardingOptions } from './log-forwarding'

// Utility process spawner (ARCH-13): starts a Node process next to the main process, talks to it
// over a MessagePort, tells the rest of the app when it crashes, and starts it again.
//
// What it is for. Heavy or risky work never runs in main (docs/plan/01 section 2). whisper-cli is
// the first case: the transcriber (src/utility/transcriber, TRX-09) runs in a utility process, so
// that a crash or an out-of-memory kill takes the transcriber down and not the app. A packaged
// build has the RunAsNode fuse off, so `child_process.fork` is not available; `utilityProcess` is.
//
// Using it, from a main module or a service:
//
//   import transcriberPath from '../../utility/transcriber/index?modulePath'
//   import { transcriberContract } from '../../utility/transcriber/contract'
//   import { createUtilityProcess } from '../utility/spawn'
//
//   const transcriber = createUtilityProcess({
//     name: 'transcriber',
//     modulePath: transcriberPath,
//     contract: transcriberContract,
//     errorCode: 'TRX_E_WHISPER_FAILED',     // raised when the process dies or stops answering
//   })
//   transcriber.onEvent('progress', (progress) => { ... })        // typed from the contract
//   transcriber.onStatus((status) => { if (status.type === 'crashed') ... })
//   await transcriber.start()                                     // idempotent
//   const result = await transcriber.request('work', { jobId }, { signal, timeoutMs: Infinity })
//   ...
//   await transcriber.dispose()                                   // or leave it to the `utility` module
//
// `createUtilityProcess` returns at once and starts nothing: the process starts with `start()`, so
// a feature pays for a process only when it is used. The `utility` main module (src/main/modules/
// utility.ts) stops every live process when the app quits.
//
// The channel. `modulePath` is the entry of the process (`?modulePath` gives the path of a bundled
// chunk). Main creates a `MessageChannelMain`, transfers one end to the process in the first message
// on the built-in parent port, and the process answers `ready` on it. The messages, their schemas
// and the contract that types them are in src/shared/utility. Every message from the process is
// validated here, and every request is validated before it is sent, so a mistake on either side is
// a rejected promise and a log line, never a corrupted state.
//
// Requests. `request(type, payload, { timeoutMs, signal })` resolves with the handler's result,
// parsed against the contract. It rejects with a `UtilityProcessError`, which is a `KeyrecError`
// (`code`, `details`) with a `kind` that says what went wrong:
//
//   handler      the handler in the process threw. `code` is the error's own code when it is a
//                registered one (so a worker may throw `new KeyrecError('TRX_E_BAD_OUTPUT')` and the
//                renderer receives that code), and the definition's `errorCode` otherwise.
//   crashed      the process died while the request was running: the work is lost. The process
//                restarts (below); whether to run the work again is the caller's decision.
//   stopped      `stop()` or `dispose()` was called, or the handle was never started.
//   timeout      no answer within `timeoutMs` (default `requestTimeoutMs`, 30 s; `Infinity` for none).
//                The process is told to abort the request and is left running.
//   aborted      the caller's `AbortSignal` fired. The process is told to abort the request.
//   invalid      the payload does not match the contract: a bug in the caller. Nothing was sent.
//   protocol     the process answered with something that does not match the contract.
//   unavailable  the process has failed for good (see below) and `start()` has not been called.
//   start-failed `start()` could not bring the process up.
//
// A request made while the process is starting or restarting waits for it, within its own timeout.
//
// Crashes and restarts. The process exiting without being asked to is a crash, whatever its exit
// code: the requests that were running are rejected with kind `crashed`, a `crashed` status is
// emitted, and the process is started again after a delay that doubles with every crash (250 ms,
// 500 ms, ... up to 5 s). More than 5 restarts within a minute means the process is broken: the
// handle is `failed`, requests are rejected as `unavailable` and nothing restarts until the next
// `start()`. A process that crashes while it is first being started, before it ever said `ready`
// (a missing bundle, an exception at load), is not retried: `start()` rejects and the handle is
// `failed`, because that failure is almost certainly the same every time. Tune it with `restart`
// in the definition, or turn it off with `restart: false`.
//
// Logging. The spawner logs what happens to the process under the scope `utility.<name>`, and
// forwards what the process logs and prints (src/main/utility/log-forwarding.ts). A crash is a
// record with the definition's `errorCode`, the exit code and the way it was handled; the stack of
// an uncaught exception is in the stderr lines next to it (the record can come first: Electron may
// report the exit before the pipe has delivered the last lines). Electron reports a process's exit
// (and the close of its channel) when it gets to it, which on a loaded machine has been several
// seconds after the fact, so what a process printed is read until its pipes end, not until its exit.
//
// Tests. The Electron half is `UtilityHost`: pass `{ host }` to run the spawner against fakes
// (src/main/utility/fakeHost.testkit.ts), as spawn.test.ts does. tests/integration/utility runs the
// real thing in a real Electron process.

// ---------------------------------------------------------------------------------------------
// The Electron half, behind an interface so that tests pass fakes
// ---------------------------------------------------------------------------------------------

/** The part of Electron's `UtilityProcess` that the spawner uses. */
export interface UtilityChild {
  /** Undefined until the process has spawned, and after it has exited. */
  readonly pid: number | undefined
  readonly stdout: NodeJS.ReadableStream | null
  readonly stderr: NodeJS.ReadableStream | null
  postMessage(message: unknown, transfer?: ChannelPort[]): void
  /** Terminates the process gracefully (SIGTERM on POSIX). */
  kill(): boolean
  on(event: 'spawn', listener: () => void): unknown
  on(event: 'exit', listener: (code: number) => void): unknown
  on(event: 'error', listener: (type: string, location: string, report: string) => void): unknown
}

export interface UtilityForkOptions {
  readonly serviceName: string
  /** Always `pipe`: the spawner reads what the process prints. */
  readonly stdio: 'pipe'
  readonly env?: Record<string, string | undefined>
  readonly cwd?: string
  readonly execArgv?: string[]
}

export interface UtilityHost {
  fork(modulePath: string, args: string[], options: UtilityForkOptions): UtilityChild
  /** A connected pair of ports: `port1` stays in main, `port2` goes to the process. */
  createChannel(): { readonly port1: ChannelPort; readonly port2: ChannelPort }
}

/** `utilityProcess.fork` can only be called once the app is ready: start processes in `ready` or later. */
export const electronHost: UtilityHost = {
  fork: (modulePath, args, options) => utilityProcess.fork(modulePath, args, options),
  createChannel: () => new MessageChannelMain(),
}

// ---------------------------------------------------------------------------------------------
// Definition and handle
// ---------------------------------------------------------------------------------------------

export interface RestartPolicy {
  /** Restarts allowed within `windowMs` before the process is given up on. Default 5. */
  readonly maxRestarts?: number
  /** Default 60 000. */
  readonly windowMs?: number
  /** The delay before the first restart; it doubles with every restart in the window. Default 250. */
  readonly baseDelayMs?: number
  /** Longest delay. Default 5 000. */
  readonly maxDelayMs?: number
}

export interface UtilityProcessDefinition<C extends UtilityContract> {
  /** Lowercase letters, digits and hyphens. The log scope is `utility.<name>`, the service name `keyrec-<name>`. */
  readonly name: string
  /** Absolute path of the entry script: `import path from '../../utility/x/index?modulePath'`. */
  readonly modulePath: string
  readonly contract: C
  /** The registered code of the failures that are not the handler's own: a crash, a timeout, a protocol error. */
  readonly errorCode: ErrorCode
  readonly args?: readonly string[]
  /** Added to this process's environment. */
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly cwd?: string
  readonly execArgv?: readonly string[]
  /** Default 30 000. Per request: `RequestOptions.timeoutMs`. */
  readonly requestTimeoutMs?: number
  /** How long the process has to say `ready`. Default 10 000. */
  readonly startTimeoutMs?: number
  /** How long `stop()` waits for the process to exit by itself before it kills it. Default 1 500. */
  readonly stopGraceMs?: number
  /** `false` turns restarting off. */
  readonly restart?: RestartPolicy | false
}

export interface CreateUtilityProcessOptions {
  /** Default: Electron's `utilityProcess`. */
  readonly host?: UtilityHost
  /** Default: `createLogger('utility.<name>')`. */
  readonly logger?: Logger
  /** The level the process filters its own log calls at. Default: the level of the main log. */
  readonly logLevel?: LogLevel | (() => LogLevel)
  /** Rate limits and line length of the log forwarding. */
  readonly forwarding?: LogForwardingOptions
}

export type UtilityState =
  /** Nothing is running and nothing is wanted: not started yet, or stopped. */
  | 'stopped'
  | 'starting'
  | 'ready'
  /** The process crashed and will be started again, after a delay. */
  | 'restarting'
  | 'stopping'
  /** The process cannot be brought up. `start()` tries again. */
  | 'failed'

export type UtilityCrashCause =
  /** It exited. */
  | 'exit'
  /** The channel closed while the process still ran: it was killed. */
  | 'channel-closed'
  /** It did not say `ready` in time: it was killed. */
  | 'start-timeout'
  /** `fork` threw. */
  | 'spawn-failed'

export type UtilityStatus =
  | { readonly type: 'ready'; readonly pid: number; readonly restarted: boolean }
  | {
      readonly type: 'crashed'
      readonly exitCode: number | undefined
      readonly cause: UtilityCrashCause
      /** How many requests were running, and are lost. */
      readonly inFlight: number
      /** When the process starts again; `undefined` when it will not (a `failed` status follows). */
      readonly restartInMs: number | undefined
    }
  | { readonly type: 'failed'; readonly restarts: number }
  | { readonly type: 'stopped' }

export interface RequestOptions {
  /** Default: the definition's `requestTimeoutMs`. `Infinity` for none. */
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
}

type RequestArguments<C extends UtilityContract, T extends RequestName<C>> =
  undefined extends RequestInput<C, T>
    ? [payload?: RequestInput<C, T>, options?: RequestOptions]
    : [payload: RequestInput<C, T>, options?: RequestOptions]

export interface UtilityProcessHandle<C extends UtilityContract> {
  readonly name: string
  readonly state: UtilityState
  /** The process id of the running process. */
  readonly pid: number | undefined
  /** Restarts since the last `start()`. */
  readonly restarts: number
  /**
   * Brings the process up and resolves once it is ready. Safe to call in any state: it joins a start
   * or restart that is under way, does nothing when the process is ready, and tries again after a
   * failure. Rejects with kind `start-failed`, and with kind `stopped` when `stop()` or `dispose()`
   * cuts it short, so await it or catch it: a start that nobody handles is an unhandled rejection.
   */
  start(): Promise<void>
  request<T extends RequestName<C>>(
    type: T,
    ...args: RequestArguments<C, T>
  ): Promise<RequestResult<C, T>>
  /** Listens to an event of the process. Listeners survive restarts. Returns the unsubscribe function. */
  onEvent<T extends EventName<C>>(
    type: T,
    listener: (payload: EventPayload<C, T>) => void,
  ): () => void
  onStatus(listener: (status: UtilityStatus) => void): () => void
  /**
   * Asks the process to finish and exit, kills it if it has not within `stopGraceMs`, and resolves
   * once it is gone. Running requests are rejected with kind `stopped`. `start()` may be called after.
   */
  stop(): Promise<void>
  /** `stop()`, and then the handle can no longer be started. Frees the name. */
  dispose(): Promise<void>
}

// ---------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------

export type UtilityFailureKind =
  | 'handler'
  | 'crashed'
  | 'stopped'
  | 'timeout'
  | 'aborted'
  | 'invalid'
  | 'protocol'
  | 'unavailable'
  | 'start-failed'

/**
 * What a request or a start rejects with. It is a `KeyrecError`, so the IPC router passes it to the
 * renderer with its code, and the log reads its `code` and `details`.
 */
export class UtilityProcessError extends KeyrecError {
  readonly kind: UtilityFailureKind
  /** The name of the process. */
  readonly utility: string

  constructor(
    utility: string,
    kind: UtilityFailureKind,
    code: ErrorCode,
    message: string,
    options: KeyrecErrorOptions = {},
  ) {
    super(code, message, { ...options, details: { ...options.details, utility, kind } })
    this.kind = kind
    this.utility = utility
  }
}

export function isUtilityProcessError(value: unknown): value is UtilityProcessError {
  return value instanceof UtilityProcessError
}

// ---------------------------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------------------------

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000
const DEFAULT_START_TIMEOUT_MS = 10_000
const DEFAULT_STOP_GRACE_MS = 1_500
const DEFAULT_RESTART = {
  maxRestarts: 5,
  windowMs: 60_000,
  baseDelayMs: 250,
  maxDelayMs: 5_000,
} as const satisfies Required<RestartPolicy>

/** After `kill()`: how long to wait for the exit before SIGKILL, and before giving up on the exit. */
const SIGKILL_AFTER_MS = 750
const GIVE_UP_AFTER_MS = 2_000

/**
 * Electron reports the end of a process and the close of its channel in either order. When the
 * channel closes first, the process gets this long to be reported as exited before it is taken to
 * be alive without a channel and killed.
 */
const PORT_CLOSE_GRACE_MS = 1_000

/**
 * What a process printed can still be on its way when its exit is reported: the streams end once
 * their pipes are drained, and that flushes the last line (the stack of an uncaught exception).
 * This is the backstop that stops listening to a pipe that never ends.
 */
const STREAM_DRAIN_MS = 1_000

const NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/

type Timer = ReturnType<typeof setTimeout>

function summarize(error: z.ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`)
    .join('; ')
}

function summarizeIssues(error: z.ZodError): { path: string; code: string }[] {
  return error.issues
    .slice(0, 5)
    .map((issue) => ({ path: issue.path.map(String).join('.') || '(root)', code: issue.code }))
}

function describeExit(exitCode: number | undefined): string {
  return exitCode === undefined ? 'no exit code' : `exit code ${String(exitCode)}`
}

// ---------------------------------------------------------------------------------------------
// The managed process
// ---------------------------------------------------------------------------------------------

/** One incarnation of the process: a fork, its channel and its timers. */
interface Attempt {
  readonly child: UtilityChild
  readonly port: ChannelPort
  readonly startedAt: number
  readonly timers: Set<Timer>
  readonly detachStreams: (() => void)[]
  /** Settles when the process is gone: it exited, or we stopped waiting for it to. */
  readonly gone: Promise<void>
  readonly markGone: () => void
  ready: boolean
  exited: boolean
  /** Its channel has closed. The process is expected to be reported as exited right after. */
  channelClosed: boolean
  /** `stop()` asked it to end, so its exit is not a crash. */
  expectedExit: boolean
  /** Why we gave up on it, when we did (it is killed, and its exit is a crash for that cause). */
  cause: UtilityCrashCause | undefined
}

/** A request that has been made and not yet answered. */
interface Call {
  readonly id: number
  readonly type: string
  readonly payload: unknown
  readonly response: AnySchema
  readonly resolve: (value: unknown) => void
  readonly reject: (error: UtilityProcessError) => void
  /** The process that has the call. `undefined` while it waits for a process that is coming up. */
  sentTo: Attempt | undefined
  timer: Timer | undefined
  detachSignal: (() => void) | undefined
}

interface ResolvedPolicy {
  readonly maxRestarts: number
  readonly windowMs: number
  readonly baseDelayMs: number
  readonly maxDelayMs: number
}

function resolvePolicy(restart: RestartPolicy | false | undefined): ResolvedPolicy | undefined {
  if (restart === false) return undefined
  return {
    maxRestarts: restart?.maxRestarts ?? DEFAULT_RESTART.maxRestarts,
    windowMs: restart?.windowMs ?? DEFAULT_RESTART.windowMs,
    baseDelayMs: restart?.baseDelayMs ?? DEFAULT_RESTART.baseDelayMs,
    maxDelayMs: restart?.maxDelayMs ?? DEFAULT_RESTART.maxDelayMs,
  }
}

function closeQuietly(port: ChannelPort): void {
  try {
    port.close()
  } catch {
    // A port that is already closed.
  }
}

class ManagedUtilityProcess<C extends UtilityContract> implements UtilityProcessHandle<C> {
  readonly name: string
  restarts = 0

  private readonly definition: UtilityProcessDefinition<C>
  private readonly host: UtilityHost
  private readonly log: Logger
  private readonly forwarder: UtilityLogForwarder
  private readonly logLevel: () => LogLevel
  private readonly policy: ResolvedPolicy | undefined
  private readonly release: () => void

  private currentState: UtilityState = 'stopped'
  private attempt: Attempt | undefined
  private readonly calls = new Map<number, Call>()
  private readonly eventListeners = new Map<string, Set<(payload: unknown) => void>>()
  private readonly statusListeners = new Set<(status: UtilityStatus) => void>()
  private restartTimes: number[] = []
  private restartTimer: Timer | undefined
  /** The first start since `start()` was called: a crash before `ready` is not retried. */
  private fresh = false
  /** Whether the process has been ready since the last `start()`: the next `ready` is a restart. */
  private hasBeenReady = false
  private session: PromiseWithResolvers<undefined> | undefined
  private stopping: Promise<void> | undefined
  private nextId = 1
  private disposed = false

  constructor(
    definition: UtilityProcessDefinition<C>,
    options: CreateUtilityProcessOptions,
    release: () => void,
  ) {
    this.definition = definition
    this.name = definition.name
    this.host = options.host ?? electronHost
    this.log = options.logger ?? createLogger(`utility.${definition.name}`)
    this.forwarder = new UtilityLogForwarder(this.log, options.forwarding)
    const level = options.logLevel
    this.logLevel =
      typeof level === 'function'
        ? level
        : level === undefined
          ? () => defaultHub.getLevel()
          : () => level
    this.policy = resolvePolicy(definition.restart)
    this.release = release
  }

  get state(): UtilityState {
    return this.currentState
  }

  get pid(): number | undefined {
    return this.attempt?.child.pid
  }

  // -------------------------------------------------------------------------------------------
  // Errors
  // -------------------------------------------------------------------------------------------

  private failure(
    kind: UtilityFailureKind,
    message: string,
    options?: KeyrecErrorOptions,
  ): UtilityProcessError {
    return new UtilityProcessError(this.name, kind, this.definition.errorCode, message, options)
  }

  private handlerFailure(call: Call, wire: WireError): UtilityProcessError {
    const remoteCode = isErrorCode(wire.code) ? wire.code : undefined
    return new UtilityProcessError(
      this.name,
      'handler',
      remoteCode ?? this.definition.errorCode,
      wire.message,
      {
        details: {
          request: call.type,
          remoteName: wire.name,
          remoteCode: wire.code,
          remoteStack: wire.stack,
        },
      },
    )
  }

  // -------------------------------------------------------------------------------------------
  // Status and events
  // -------------------------------------------------------------------------------------------

  private setState(state: UtilityState): void {
    this.currentState = state
  }

  private emitStatus(status: UtilityStatus): void {
    for (const listener of [...this.statusListeners]) {
      try {
        listener(status)
      } catch (err) {
        this.log.warn('A utility status listener threw', { err, status: status.type })
      }
    }
  }

  onStatus(listener: (status: UtilityStatus) => void): () => void {
    this.statusListeners.add(listener)
    return () => {
      this.statusListeners.delete(listener)
    }
  }

  onEvent<T extends EventName<C>>(
    type: T,
    listener: (payload: EventPayload<C, T>) => void,
  ): () => void {
    let listeners = this.eventListeners.get(type)
    if (listeners === undefined) {
      listeners = new Set()
      this.eventListeners.set(type, listeners)
    }
    // The payload was validated against this event's schema before it got here.
    const wrapped = listener as (payload: unknown) => void
    listeners.add(wrapped)
    return () => {
      this.eventListeners.get(type)?.delete(wrapped)
    }
  }

  private dispatchEvent(type: string, payload: unknown): void {
    const listeners = this.eventListeners.get(type)
    if (listeners === undefined) return
    for (const listener of [...listeners]) {
      try {
        listener(payload)
      } catch (err) {
        this.log.warn('A utility event listener threw', { err, event: type })
      }
    }
  }

  // -------------------------------------------------------------------------------------------
  // Starting
  // -------------------------------------------------------------------------------------------

  start(): Promise<void> {
    if (this.disposed) {
      return Promise.reject(this.failure('stopped', `The "${this.name}" process was disposed`))
    }
    // A stop is under way: let it finish, then start again.
    if (this.stopping !== undefined) return this.stopping.then(() => this.start())
    if (this.currentState === 'ready') return Promise.resolve()
    if (this.currentState === 'starting' || this.currentState === 'restarting') {
      return this.joinStart()
    }
    // Stopped, or failed: a fresh start, with a fresh restart budget.
    this.restartTimes = []
    this.restarts = 0
    this.fresh = true
    this.hasBeenReady = false
    const joined = this.joinStart()
    this.spawn()
    return joined
  }

  /** A promise for the next `ready`, shared by everyone who asks while the process is coming up. */
  private joinStart(): Promise<void> {
    this.session ??= Promise.withResolvers<undefined>()
    return this.session.promise
  }

  private settleSession(error: UtilityProcessError | undefined): void {
    const session = this.session
    this.session = undefined
    if (session === undefined) return
    if (error === undefined) session.resolve(undefined)
    else session.reject(error)
  }

  private spawn(): void {
    const { definition } = this
    let attempt: Attempt
    try {
      attempt = this.fork()
    } catch (err) {
      this.log.error('The utility process could not be started', {
        code: definition.errorCode,
        err,
      })
      this.setState('starting')
      this.onLost(undefined, undefined, 'spawn-failed')
      return
    }
    this.attempt = attempt
    this.setState('starting')
  }

  /** Forks the process, wires its events and hands it its end of the channel. */
  private fork(): Attempt {
    const { definition } = this
    const options: UtilityForkOptions = {
      serviceName: `keyrec-${definition.name}`,
      stdio: 'pipe',
      ...(definition.env === undefined ? {} : { env: { ...process.env, ...definition.env } }),
      ...(definition.cwd === undefined ? {} : { cwd: definition.cwd }),
      ...(definition.execArgv === undefined ? {} : { execArgv: [...definition.execArgv] }),
    }
    const { port1, port2 } = this.host.createChannel()
    let child: UtilityChild
    try {
      child = this.host.fork(definition.modulePath, [...(definition.args ?? [])], options)
    } catch (error) {
      closeQuietly(port1)
      closeQuietly(port2)
      throw error
    }

    const gone = Promise.withResolvers<undefined>()
    const attempt: Attempt = {
      child,
      port: port1,
      startedAt: Date.now(),
      timers: new Set(),
      detachStreams: [],
      gone: gone.promise,
      markGone: () => {
        gone.resolve(undefined)
      },
      ready: false,
      exited: false,
      channelClosed: false,
      expectedExit: false,
      cause: undefined,
    }
    try {
      this.wire(attempt, port2)
    } catch (error) {
      // The process exists, but the channel to it cannot be set up. Do not leave it running, and
      // do not let its exit count as a crash: the caller handles this failure.
      attempt.expectedExit = true
      this.clearTimers(attempt)
      for (const detach of attempt.detachStreams) detach()
      closeQuietly(port1)
      this.kill(child)
      throw error
    }
    return attempt
  }

  /** Listens to the process, reads what it prints, and hands it `port2`. */
  private wire(attempt: Attempt, port2: ChannelPort): void {
    const { definition } = this
    const { child, port: port1 } = attempt

    child.on('spawn', () => {
      this.log.debug('The utility process spawned', { pid: child.pid })
    })
    child.on('exit', (code) => {
      this.onExit(attempt, code)
    })
    child.on('error', (type, location) => {
      // The V8 fatal error report (a Node diagnostic report) is large and carries paths: it is not
      // logged. `exit` follows whatever happens, and handles the crash.
      this.log.error('The utility process hit a fatal error', {
        code: definition.errorCode,
        type,
        location,
      })
    })
    attempt.detachStreams.push(
      this.forwarder.attach(child.stdout, 'stdout'),
      this.forwarder.attach(child.stderr, 'stderr'),
    )

    port1.on('message', (event) => {
      this.onMessage(attempt, event.data)
    })
    port1.on('close', () => {
      this.onPortClosed(attempt)
    })
    port1.start()

    const init: InitMessage = {
      kind: 'init',
      protocol: PROTOCOL_VERSION,
      name: definition.name,
      logLevel: this.logLevel(),
    }
    // Messages to a process queue until it has loaded its script and listens, so this need not wait for `spawn`.
    child.postMessage(init, [port2])

    // The timer is cleared when the process says `ready` and when it exits, so it only fires for a
    // process that is neither.
    this.schedule(attempt, definition.startTimeoutMs ?? DEFAULT_START_TIMEOUT_MS, () => {
      this.log.error('The utility process did not become ready in time; killing it', {
        code: definition.errorCode,
        pid: child.pid,
      })
      attempt.cause = 'start-timeout'
      this.terminate(attempt)
    })
  }

  private schedule(attempt: Attempt, ms: number, action: () => void): void {
    const timer = setTimeout(() => {
      attempt.timers.delete(timer)
      action()
    }, ms)
    attempt.timers.add(timer)
  }

  private clearTimers(attempt: Attempt): void {
    for (const timer of attempt.timers) clearTimeout(timer)
    attempt.timers.clear()
  }

  // -------------------------------------------------------------------------------------------
  // What the process sends
  // -------------------------------------------------------------------------------------------

  private onMessage(attempt: Attempt, data: unknown): void {
    if (attempt.exited || this.attempt !== attempt) return
    const parsed = toMainMessageSchema.safeParse(data)
    if (!parsed.success) {
      this.log.warn('Ignored an invalid message from the utility process', {
        issues: summarizeIssues(parsed.error),
      })
      return
    }
    const message = parsed.data
    switch (message.kind) {
      case 'ready':
        this.onReady(attempt)
        return
      case 'result':
        this.onResult(message.id, message.value)
        return
      case 'failure':
        this.onFailure(message.id, message.error)
        return
      case 'event':
        this.onEventMessage(message.type, message.payload)
        return
      case 'log':
        this.forwarder.record(message)
        return
    }
  }

  private onReady(attempt: Attempt): void {
    if (attempt.ready) return
    attempt.ready = true
    this.clearTimers(attempt)
    const restarted = this.hasBeenReady
    this.hasBeenReady = true
    this.fresh = false
    this.setState('ready')
    const pid = attempt.child.pid ?? 0
    this.log.info('The utility process is ready', {
      pid,
      restarted,
      startMs: Date.now() - attempt.startedAt,
    })
    this.settleSession(undefined)
    this.emitStatus({ type: 'ready', pid, restarted })
    this.flushWaitingCalls(attempt)
  }

  private onResult(id: number, value: unknown): void {
    const call = this.calls.get(id)
    if (call === undefined) return // Answered late: the caller timed out or aborted.
    this.settleCall(call)
    const parsed = call.response.safeParse(value)
    if (parsed.success) {
      call.resolve(parsed.data)
      return
    }
    this.log.error('The utility process answered a request with an invalid response', {
      code: this.definition.errorCode,
      request: call.type,
      issues: summarizeIssues(parsed.error),
    })
    call.reject(
      this.failure('protocol', `${call.type}: the response does not match the contract`, {
        details: { request: call.type, issues: summarize(parsed.error) },
      }),
    )
  }

  private onFailure(id: number, wire: WireError): void {
    const call = this.calls.get(id)
    if (call === undefined) return
    this.settleCall(call)
    call.reject(this.handlerFailure(call, wire))
  }

  private onEventMessage(type: string, payload: unknown): void {
    const { events } = this.definition.contract
    const spec = Object.hasOwn(events, type) ? events[type] : undefined
    if (spec === undefined) {
      this.log.warn('Ignored an event that the contract does not declare', { event: type })
      return
    }
    const parsed = spec.payload.safeParse(payload)
    if (!parsed.success) {
      this.log.warn('Ignored an event whose payload does not match the contract', {
        event: type,
        issues: summarizeIssues(parsed.error),
      })
      return
    }
    this.dispatchEvent(type, parsed.data)
  }

  // -------------------------------------------------------------------------------------------
  // Losing the process
  // -------------------------------------------------------------------------------------------

  private onPortClosed(attempt: Attempt): void {
    if (attempt.exited || attempt.expectedExit || attempt.channelClosed) return
    attempt.channelClosed = true
    // A process that dies closes its channel, and Electron reports that and the exit in either
    // order, so this alone says nothing. The exit comes right after, and then it is a plain crash.
    // A process that is still running without a channel is of no use: kill it, and its exit is
    // handled as a crash for this cause.
    this.schedule(attempt, PORT_CLOSE_GRACE_MS, () => {
      this.log.warn('The channel to the utility process closed while it was still running', {
        pid: attempt.child.pid,
      })
      attempt.cause = 'channel-closed'
      this.terminate(attempt)
    })
  }

  private onExit(attempt: Attempt, exitCode: number | undefined): void {
    if (attempt.exited) return
    attempt.exited = true
    this.clearTimers(attempt)
    // Keep reading what the process printed until its pipes end (`STREAM_DRAIN_MS` is the backstop).
    const { detachStreams } = attempt
    setTimeout(() => {
      for (const detach of detachStreams) detach()
    }, STREAM_DRAIN_MS)
    closeQuietly(attempt.port)
    if (this.attempt === attempt) this.attempt = undefined
    attempt.markGone()
    if (attempt.expectedExit) {
      this.log.info('The utility process exited', { exitCode })
      return
    }
    this.onLost(attempt, exitCode, attempt.cause ?? 'exit')
  }

  /**
   * The process is gone and nobody asked it to go (`attempt` is `undefined` when it never started).
   * Rejects the work that was running, then restarts it or gives up.
   */
  private onLost(
    attempt: Attempt | undefined,
    exitCode: number | undefined,
    cause: UtilityCrashCause,
  ): void {
    const wasReady = attempt?.ready === true
    const inFlight = this.rejectSentCalls(
      this.failure(
        'crashed',
        `The "${this.name}" process stopped unexpectedly (${describeExit(exitCode)})`,
        {
          details: { exitCode, cause },
        },
      ),
    )

    // A process that never got ready on its first start is not retried: it will fail the same way.
    const { policy } = this
    let restartInMs: number | undefined
    if (policy !== undefined && !(this.fresh && !wasReady)) restartInMs = this.restartDelay(policy)

    this.log.error('The utility process crashed', {
      code: this.definition.errorCode,
      exitCode,
      cause,
      inFlight,
      restartInMs,
    })
    this.emitStatus({ type: 'crashed', exitCode, cause, inFlight, restartInMs })

    if (restartInMs === undefined) {
      this.giveUp(exitCode)
      return
    }
    this.restartTimes.push(Date.now())
    this.restarts += 1
    this.setState('restarting')
    this.restartTimer = setTimeout(() => {
      this.restartTimer = undefined
      this.spawn()
    }, restartInMs)
  }

  /** The delay before the next restart, or `undefined` when the process has crashed too often. */
  private restartDelay(policy: ResolvedPolicy): number | undefined {
    const now = Date.now()
    this.restartTimes = this.restartTimes.filter((time) => now - time < policy.windowMs)
    if (this.restartTimes.length >= policy.maxRestarts) return undefined
    return Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** this.restartTimes.length)
  }

  private giveUp(exitCode: number | undefined): void {
    this.setState('failed')
    this.log.error('The utility process cannot be kept running; giving up', {
      code: this.definition.errorCode,
      restarts: this.restarts,
      exitCode,
    })
    const reason = describeExit(exitCode)
    this.settleSession(
      this.failure('start-failed', `The "${this.name}" process could not be started (${reason})`, {
        details: { exitCode },
      }),
    )
    // The calls that the process had were rejected as crashed; what is left was waiting for it.
    this.rejectAllCalls(
      this.failure(
        'unavailable',
        `The "${this.name}" process is not running and cannot be restarted`,
      ),
    )
    this.emitStatus({ type: 'failed', restarts: this.restarts })
  }

  // -------------------------------------------------------------------------------------------
  // Ending the process
  // -------------------------------------------------------------------------------------------

  /**
   * Gets rid of a process that is of no use (it never got ready, or lost its channel): kill it, and
   * its exit is handled as a crash for `attempt.cause`. `kill()` is SIGTERM on POSIX, which ends a
   * process that runs no handler for it; SIGKILL follows if that was not enough, and a process
   * that still does not report its exit is given up on, so that the handle never hangs.
   */
  private terminate(attempt: Attempt): void {
    const { child } = attempt
    this.kill(child)
    // The timers are cleared when the process exits, so they only fire for one that has not.
    this.schedule(attempt, SIGKILL_AFTER_MS, () => {
      const { pid } = child
      // A process that never spawned has no pid, and nothing to kill.
      if (pid === undefined) return
      this.log.warn('The utility process ignored kill(); sending SIGKILL', { pid })
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        // It exited in the meantime, or the platform refused: the give-up timer is the backstop.
      }
    })
    this.schedule(attempt, GIVE_UP_AFTER_MS, () => {
      this.log.error('The utility process did not report its exit; no longer waiting for it', {
        code: this.definition.errorCode,
        pid: child.pid,
      })
      this.onExit(attempt, undefined)
    })
  }

  private kill(child: UtilityChild): void {
    try {
      child.kill()
    } catch (err) {
      this.log.warn('Killing the utility process failed', { err, pid: child.pid })
    }
  }

  stop(): Promise<void> {
    if (this.stopping !== undefined) return this.stopping
    const stopped = this.failure('stopped', `The "${this.name}" process was stopped`)
    const { attempt } = this
    if (attempt === undefined) {
      // No process is running: it was never started, it failed, or it waits for its next restart.
      if (this.currentState === 'stopped') return Promise.resolve()
      if (this.restartTimer !== undefined) clearTimeout(this.restartTimer)
      this.restartTimer = undefined
      this.settleSession(stopped)
      this.rejectAllCalls(stopped)
      this.setState('stopped')
      this.emitStatus({ type: 'stopped' })
      return Promise.resolve()
    }
    this.setState('stopping')
    this.settleSession(stopped)
    this.rejectAllCalls(stopped)
    this.stopping = this.endAttempt(attempt).then(() => {
      this.stopping = undefined
      this.setState('stopped')
      this.emitStatus({ type: 'stopped' })
    })
    return this.stopping
  }

  /** Asks the process to exit and waits for it, killing it when it is slow. */
  private endAttempt(attempt: Attempt): Promise<void> {
    attempt.expectedExit = true
    this.clearTimers(attempt)
    if (attempt.ready) {
      this.post(attempt, { kind: 'shutdown' })
      this.schedule(attempt, this.definition.stopGraceMs ?? DEFAULT_STOP_GRACE_MS, () => {
        this.log.warn('The utility process did not exit when asked; killing it', {
          pid: attempt.child.pid,
        })
        this.terminate(attempt)
      })
    } else {
      this.terminate(attempt)
    }
    return attempt.gone
  }

  async dispose(): Promise<void> {
    this.disposed = true
    try {
      await this.stop()
    } finally {
      this.eventListeners.clear()
      this.statusListeners.clear()
      this.release()
    }
  }

  // -------------------------------------------------------------------------------------------
  // Requests
  // -------------------------------------------------------------------------------------------

  request<T extends RequestName<C>>(
    type: T,
    ...args: RequestArguments<C, T>
  ): Promise<RequestResult<C, T>> {
    const [payload, options] = args as [unknown, RequestOptions | undefined]
    return new Promise<RequestResult<C, T>>((resolve, reject) => {
      const fail = (error: UtilityProcessError): void => {
        reject(error)
      }
      const { requests } = this.definition.contract
      const spec = Object.hasOwn(requests, type) ? requests[type] : undefined
      if (spec === undefined) {
        fail(this.failure('invalid', `${type} is not a request of the "${this.name}" contract`))
        return
      }
      const request = spec.request.safeParse(payload)
      if (!request.success) {
        fail(
          this.failure('invalid', `${type}: the payload does not match the contract`, {
            details: { request: type, issues: summarize(request.error) },
          }),
        )
        return
      }

      const state = this.currentState
      if (this.disposed || state === 'stopped' || state === 'stopping') {
        fail(
          this.failure('stopped', `The "${this.name}" process is not running: call start() first`),
        )
        return
      }
      if (state === 'failed') {
        fail(
          this.failure(
            'unavailable',
            `The "${this.name}" process failed and has not been started again`,
          ),
        )
        return
      }
      const signal = options?.signal
      if (signal?.aborted === true) {
        fail(this.failure('aborted', `${type}: the request was aborted`))
        return
      }

      const call: Call = {
        id: this.nextId,
        type,
        payload: request.data,
        response: spec.response,
        resolve: (value) => {
          resolve(value as RequestResult<C, T>)
        },
        reject: fail,
        sentTo: undefined,
        timer: undefined,
        detachSignal: undefined,
      }
      this.nextId += 1
      this.calls.set(call.id, call)

      const timeoutMs =
        options?.timeoutMs ?? this.definition.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
      if (Number.isFinite(timeoutMs)) {
        call.timer = setTimeout(() => {
          this.abortCall(
            call,
            this.failure('timeout', `${type}: no answer within ${String(timeoutMs)} ms`),
          )
        }, timeoutMs)
      }
      if (signal !== undefined) {
        const onAbort = (): void => {
          this.abortCall(call, this.failure('aborted', `${type}: the request was aborted`))
        }
        signal.addEventListener('abort', onAbort, { once: true })
        call.detachSignal = () => {
          signal.removeEventListener('abort', onAbort)
        }
      }

      // A process that is coming up gets the call when it says `ready` (`flushWaitingCalls`).
      const ready = this.readyAttempt
      if (ready !== undefined) this.dispatch(call, ready)
    })
  }

  /** The process that is up and takes requests, if there is one. */
  private get readyAttempt(): Attempt | undefined {
    return this.currentState === 'ready' ? this.attempt : undefined
  }

  /** Posts a message on the channel of `attempt`. Returns whether it was posted. */
  private post(attempt: Attempt, message: ToProcessMessage): boolean {
    try {
      attempt.port.postMessage(message)
      return true
    } catch (err) {
      this.log.warn('A message to the utility process could not be sent', {
        err,
        kind: message.kind,
      })
      return false
    }
  }

  private dispatch(call: Call, attempt: Attempt): void {
    const posted = this.post(attempt, {
      kind: 'request',
      id: call.id,
      type: call.type,
      payload: call.payload,
    })
    if (posted) {
      call.sentTo = attempt
      return
    }
    this.settleCall(call)
    call.reject(
      this.failure('invalid', `${call.type}: the payload cannot be sent to the process`, {
        details: { request: call.type },
      }),
    )
  }

  /** The process is up: send it every call that was waiting for it. */
  private flushWaitingCalls(attempt: Attempt): void {
    for (const call of [...this.calls.values()]) this.dispatch(call, attempt)
  }

  /** Removes a call from the books: its timer, its abort listener and its entry. */
  private settleCall(call: Call): void {
    this.calls.delete(call.id)
    if (call.timer !== undefined) clearTimeout(call.timer)
    call.detachSignal?.()
    call.timer = undefined
    call.detachSignal = undefined
  }

  /** The caller gives up on a call (timeout, abort signal): reject it and tell the process. */
  private abortCall(call: Call, error: UtilityProcessError): void {
    this.settleCall(call)
    call.reject(error)
    if (call.sentTo !== undefined) this.post(call.sentTo, { kind: 'abort', id: call.id })
  }

  /** Rejects the calls that the process had. Returns how many there were. */
  private rejectSentCalls(error: UtilityProcessError): number {
    let count = 0
    for (const call of [...this.calls.values()]) {
      if (call.sentTo === undefined) continue
      this.settleCall(call)
      call.reject(error)
      count += 1
    }
    return count
  }

  private rejectAllCalls(error: UtilityProcessError): void {
    for (const call of [...this.calls.values()]) {
      this.settleCall(call)
      call.reject(error)
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Creating and finding processes
// ---------------------------------------------------------------------------------------------

const live = new Map<string, { dispose(): Promise<void> }>()

function positive(name: string, value: number | undefined): void {
  if (value !== undefined && !(value > 0)) {
    throw new TypeError(`${name} must be a positive number of milliseconds, not ${String(value)}`)
  }
}

function validate<C extends UtilityContract>(definition: UtilityProcessDefinition<C>): void {
  if (!NAME_PATTERN.test(definition.name)) {
    throw new TypeError(
      `"${definition.name}" is not a valid utility process name: use lowercase letters, digits and hyphens`,
    )
  }
  if (!isAbsolute(definition.modulePath)) {
    // A relative path would be read from whatever the working directory is.
    throw new TypeError(
      `The "${definition.name}" process needs an absolute modulePath (import it with ?modulePath), not "${definition.modulePath}"`,
    )
  }
  if (!isUtilityContract(definition.contract)) {
    throw new TypeError(
      `The "${definition.name}" process needs a contract from defineUtilityContract`,
    )
  }
  if (!isErrorCode(definition.errorCode)) {
    throw new TypeError(
      `The "${definition.name}" process needs a registered errorCode (src/shared/errors.ts), not "${String(definition.errorCode)}"`,
    )
  }
  positive('requestTimeoutMs', definition.requestTimeoutMs)
  positive('startTimeoutMs', definition.startTimeoutMs)
  positive('stopGraceMs', definition.stopGraceMs)
  const restart = definition.restart
  if (restart !== undefined && restart !== false) {
    positive('restart.windowMs', restart.windowMs)
    positive('restart.baseDelayMs', restart.baseDelayMs)
    positive('restart.maxDelayMs', restart.maxDelayMs)
    if (
      restart.maxRestarts !== undefined &&
      !(Number.isInteger(restart.maxRestarts) && restart.maxRestarts >= 0)
    ) {
      throw new TypeError('restart.maxRestarts must be a whole number, 0 or more')
    }
  }
}

/**
 * Declares a utility process. Nothing is started: call `start()` on the handle. Throws on a name
 * that a live process already has, on a relative `modulePath` and on anything else that is wrong
 * with the definition, so that the mistake shows up the first time the code runs.
 */
export function createUtilityProcess<const C extends UtilityContract>(
  definition: UtilityProcessDefinition<C>,
  options: CreateUtilityProcessOptions = {},
): UtilityProcessHandle<C> {
  validate(definition)
  if (live.has(definition.name)) {
    throw new Error(`A utility process called "${definition.name}" already exists`)
  }
  const handle = new ManagedUtilityProcess(definition, options, () => {
    if (live.get(definition.name) === handle) live.delete(definition.name)
  })
  live.set(definition.name, handle)
  return handle
}

/**
 * Disposes every live process, in parallel, and resolves when all are gone. The `utility` module
 * calls it when the app quits. It never rejects.
 */
export async function disposeAllUtilityProcesses(): Promise<void> {
  await Promise.allSettled([...live.values()].map((handle) => handle.dispose()))
}
