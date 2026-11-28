import { BrowserWindow, ipcMain } from 'electron'
import { errorCodeOf } from '../../shared/errors'
import {
  domainNameOfFile,
  IpcError,
  isHandlerSet,
  registry as defaultRegistry,
  type AnyHandler,
  type EventChannelName,
  type EventInput,
  type HandlerContext,
  type InvokeChannelInfo,
  type IpcErrorCode,
  type Registry,
} from '../../shared/ipc'
import { APP_ORIGIN, currentDevServerUrl } from '../security/protocol'

// The main-process half of the typed IPC core (ARCH-06). The contracts, the vocabulary and the
// conventions for domain files are in src/shared/ipc/core.ts; read its header first.
//
// `startIpcRouter` registers one `ipcMain.handle` per invoke channel of the registry. Every call
// goes through the same four checks, in this order, and a failure is logged and rejects the
// renderer's promise with an `IpcError` (decode it with `decodeIpcError`):
//
//   1. the sending frame must be an app page            IPC_E_SENDER   (nothing else is looked at)
//   2. at most one argument, and it must match the schema   IPC_E_PAYLOAD
//   3. the handler runs; an uncoded throw is masked        IPC_E_HANDLER (domain codes pass)
//   4. the return value must match the response schema     IPC_E_RESPONSE
//
// Handlers are the default export of `./handlers/<domain>.ts`: `defineHandlers(contract, {...})`.
// They are imported when the router starts (`ready`), not when this file is bundled, so a handler
// module may touch `app` at import time and a service may import `emit` from this file without a
// cycle. A new handler file needs no edit here.

// ---------------------------------------------------------------------------------------------
// Sender trust
// ---------------------------------------------------------------------------------------------

// The app origin (`app://keyrec`) and the dev server address belong to ARCH-08, src/main/security/
// protocol.ts: Electron reports a page of the app as the frame URL `app://keyrec/index.html`.

interface ParsedOrigin {
  readonly protocol: string
  readonly hostname: string
  readonly port: string
}

function parseOrigin(origin: string): ParsedOrigin {
  let url: URL
  try {
    url = new URL(origin)
  } catch (cause) {
    throw new TypeError(`"${origin}" is not an origin`, { cause })
  }
  const bare =
    url.hostname !== '' &&
    url.username === '' &&
    url.password === '' &&
    url.search === '' &&
    url.hash === '' &&
    (url.pathname === '' || url.pathname === '/')
  if (!bare) throw new TypeError(`"${origin}" is not a bare origin (scheme://host[:port])`)
  return { protocol: url.protocol, hostname: url.hostname.toLowerCase(), port: url.port }
}

/**
 * Returns a check for the URL of a frame: true only when scheme, host and port equal one of the
 * trusted origins and the URL carries no credentials. The frame URL is used, as in Electron's
 * security guide, and not `frame.origin`: a child window opened to `about:blank` inherits its
 * parent's origin but reports an empty URL, so it is refused here. (`new URL(...).origin` is
 * "null" for a custom scheme, which is why the parts are compared.)
 */
export function createOriginCheck(
  origins: readonly string[],
): (url: string | null | undefined) => boolean {
  const trusted = origins.map(parseOrigin)
  return (url) => {
    if (typeof url !== 'string' || url === '') return false
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return false
    }
    if (parsed.username !== '' || parsed.password !== '') return false
    const hostname = parsed.hostname.toLowerCase()
    return trusted.some(
      (origin) =>
        origin.protocol === parsed.protocol &&
        origin.hostname === hostname &&
        origin.port === parsed.port,
    )
  }
}

/**
 * The app origin, plus the Vite dev server in development. `devServerUrl` is `''` for none, and
 * defaults to `currentDevServerUrl()`, which is `undefined` in a production build: that value is
 * fixed at build time, so a production bundle never reads `ELECTRON_RENDERER_URL` and cannot be
 * pointed at another origin through the environment.
 */
export function defaultTrustedOrigins(
  devServerUrl: string = currentDevServerUrl() ?? '',
): string[] {
  const origins = [APP_ORIGIN]
  if (devServerUrl !== '') {
    try {
      const url = new URL(devServerUrl)
      origins.push(`${url.protocol}//${url.host}`)
    } catch {
      // A malformed dev URL only leaves IPC closed in development, and the IPC_E_SENDER log lines
      // then show which origin was refused.
    }
  }
  return origins
}

/** Scheme and host of a URL, for the log: never the path, which can hold a user name. */
function describeOrigin(url: string | null | undefined): string {
  if (typeof url !== 'string' || url === '') return '(none)'
  try {
    const parsed = new URL(url)
    return parsed.host === '' ? parsed.protocol : `${parsed.protocol}//${parsed.host}`
  } catch {
    return '(unparseable)'
  }
}

// ---------------------------------------------------------------------------------------------
// Logging
// ---------------------------------------------------------------------------------------------

export type IpcLogFields = Readonly<Record<string, unknown>>

/**
 * What the router needs from a logger, in the style of src/main/log (ARCH-20): the message is a
 * constant sentence, `fields.code` says what happened (an `IPC_E_*` code), a thrown value goes in
 * `fields.err`, and everything that varies (the channel, the origin) is another field. Payload
 * values are never logged, only the paths and codes of the failing issues. A `Logger` from
 * `createLogger` fits this interface; without one, the console is used.
 */
export interface IpcLogger {
  warn(message: string, fields?: IpcLogFields): void
  error(message: string, fields?: IpcLogFields): void
}

export const consoleIpcLogger: IpcLogger = {
  warn(message, fields) {
    console.warn(`[keyrec:ipc] ${message}`, fields ?? {})
  },
  error(message, fields) {
    console.error(`[keyrec:ipc] ${message}`, fields ?? {})
  },
}

// ---------------------------------------------------------------------------------------------
// What the router needs from Electron (structural, so tests pass plain objects)
// ---------------------------------------------------------------------------------------------

/** The part of `IpcMainInvokeEvent` the router reads. */
export interface InvokeEventLike {
  readonly sender: { readonly id: number }
  /** `null` when the frame is gone or navigated away. */
  readonly senderFrame: { readonly url: string } | null
}

/** The part of `ipcMain` the router uses. */
export interface IpcMainLike {
  handle(
    channel: string,
    listener: (event: InvokeEventLike, ...args: unknown[]) => Promise<unknown>,
  ): void
  removeHandler(channel: string): void
}

/** The part of `WebContents` that events use. */
export interface WebContentsLike {
  readonly id: number
  isDestroyed(): boolean
  getURL(): string
  send(channel: string, ...args: unknown[]): void
}

// ---------------------------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------------------------

interface IssueSummary {
  readonly path: string
  readonly code: string
}

interface ParseFailure {
  readonly error: {
    readonly issues: readonly { path: PropertyKey[]; code: string; message: string }[]
  }
}

function summarizeIssues(failure: ParseFailure): IssueSummary[] {
  return failure.error.issues.map((issue) => ({
    path: issue.path.map(String).join('.') || '(root)',
    code: issue.code,
  }))
}

/** What the renderer is told about a bad payload: paths and zod's messages, which carry no values. */
function describeFailure(failure: ParseFailure): string {
  const text = failure.error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`)
    .join('; ')
  return text.length > 300 ? `${text.slice(0, 299)}…` : text
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

const MAX_DOMAIN_MESSAGE = 500

/**
 * What the renderer sees of a handler failure. An `IpcError` passes as it is, and so does an error
 * that carries a code registered in src/shared/errors.ts (`CAP_E_DISK`, ...), because the UI acts
 * on those. Anything else may hold paths or internals and is masked; the log keeps the original.
 */
function toIpcError(error: unknown): IpcError {
  if (error instanceof IpcError) return error
  const code = errorCodeOf(error)
  if (code !== undefined) {
    const message = error instanceof Error ? error.message : ''
    const prefix = `${code}: `
    const detail = message.startsWith(prefix) ? message.slice(prefix.length) : message
    return new IpcError(code, detail.slice(0, MAX_DOMAIN_MESSAGE), { cause: error })
  }
  return new IpcError('IPC_E_HANDLER', 'the handler failed', { cause: error })
}

// ---------------------------------------------------------------------------------------------
// Invoke channels
// ---------------------------------------------------------------------------------------------

interface CallDependencies {
  readonly isTrusted: (url: string | null | undefined) => boolean
  readonly logger: IpcLogger
}

function senderUrlOf(event: InvokeEventLike): string | undefined {
  try {
    return event.senderFrame?.url
  } catch {
    // A frame that is being destroyed can throw from its getters. Treat it as unknown.
    return undefined
  }
}

function createListener(
  info: InvokeChannelInfo,
  handler: AnyHandler | undefined,
  { isTrusted, logger }: CallDependencies,
): (event: InvokeEventLike, ...args: unknown[]) => Promise<unknown> {
  const { channel } = info
  const reject = (code: IpcErrorCode, detail: string): IpcError => new IpcError(code, detail)

  return async (event, ...args) => {
    const senderId = event.sender.id

    // 1. Who is calling. Nothing about the channel or its schema is revealed to a foreign frame.
    const senderUrl = senderUrlOf(event)
    if (senderUrl === undefined || !isTrusted(senderUrl)) {
      logger.warn('Rejected an IPC call from a frame that is not an app page', {
        code: 'IPC_E_SENDER',
        channel,
        origin: describeOrigin(senderUrl),
        senderId,
      })
      throw reject('IPC_E_SENDER', 'the caller is not an app page')
    }

    // 2. What is being asked.
    if (args.length > 1) {
      logger.warn('Rejected an IPC call with more than one argument', {
        code: 'IPC_E_PAYLOAD',
        channel,
        senderId,
        argumentCount: args.length,
      })
      throw reject('IPC_E_PAYLOAD', `${channel}: expected at most one argument`)
    }
    const request = info.request.safeParse(args[0])
    if (!request.success) {
      logger.warn('Rejected an IPC request that does not match its schema', {
        code: 'IPC_E_PAYLOAD',
        channel,
        senderId,
        issues: summarizeIssues(request),
      })
      throw reject('IPC_E_PAYLOAD', `${channel}: ${describeFailure(request)}`)
    }

    // 3. The work.
    if (handler === undefined) {
      throw reject('IPC_E_NO_HANDLER', `${channel} has no handler`)
    }
    const context: HandlerContext = { channel, senderId, senderUrl }
    let result: unknown
    try {
      // The router only ever passes the parsed request, which is what the handler was typed with.
      result = await handler(request.data as never, context)
    } catch (error) {
      const failure = toIpcError(error)
      const fields = { code: failure.code, channel, senderId, err: error }
      if (failure.code === 'IPC_E_HANDLER') {
        logger.error('An IPC handler failed unexpectedly', fields)
      } else {
        logger.warn('An IPC handler failed with an error code', fields)
      }
      throw failure
    }

    // 4. What goes back. Parsing also strips keys the schema does not know.
    const response = info.response.safeParse(result)
    if (!response.success) {
      logger.error('An IPC handler returned something that does not match its response schema', {
        code: 'IPC_E_RESPONSE',
        channel,
        senderId,
        issues: summarizeIssues(response),
      })
      throw reject('IPC_E_RESPONSE', `${channel}: the handler returned an invalid response`)
    }
    return response.data
  }
}

// ---------------------------------------------------------------------------------------------
// Handler files
// ---------------------------------------------------------------------------------------------

/** Lazy glob result: one loader per `./handlers/<domain>.ts`. */
export type HandlerFiles = Readonly<Record<string, () => Promise<unknown>>>

// Vite resolves the glob at build time. Not eager, see the note at the top of this file.
const defaultHandlerFiles: HandlerFiles = import.meta.glob<unknown>([
  './handlers/*.ts',
  '!./handlers/*.{test,spec}.ts',
  '!./handlers/*.d.ts',
])

/**
 * Imports every handler file and returns the handlers by channel. Throws, naming the file, when a
 * file has no contract, does not default-export `defineHandlers(...)`, or implements a channel its
 * contract does not declare. (Missing handlers are not an error here: the router warns and
 * answers `IPC_E_NO_HANDLER`, so a contract can land before its implementation.)
 */
export async function loadHandlers(
  files: HandlerFiles,
  registry: Registry,
): Promise<Map<string, AnyHandler>> {
  const handlers = new Map<string, AnyHandler>()
  for (const file of Object.keys(files).sort()) {
    const load = files[file]
    if (load === undefined) continue
    const name = domainNameOfFile(file)
    const domain = registry.domains.get(name)
    if (domain === undefined) {
      throw new Error(
        `${file}: there is no contract src/shared/ipc/${name}.ts for this handler file`,
      )
    }
    let exported: unknown
    try {
      exported = await load()
    } catch (cause) {
      throw new Error(`${file}: the handler module failed to load`, { cause })
    }
    const set = isRecord(exported) ? exported['default'] : undefined
    if (!isHandlerSet(set)) {
      throw new Error(`${file}: the default export must be defineHandlers(contract, { ... })`)
    }
    const declared = new Set(domain.invoke.map((info) => info.channel))
    for (const [channel, handler] of Object.entries(set.handlers)) {
      if (!declared.has(channel)) {
        throw new Error(`${file}: "${channel}" is not an invoke channel of the "${name}" contract`)
      }
      handlers.set(channel, handler)
    }
  }
  return handlers
}

// ---------------------------------------------------------------------------------------------
// Events (main -> renderer)
// ---------------------------------------------------------------------------------------------

export interface Emitter {
  /**
   * Validates the payload against the event's schema and sends the parsed value to every app
   * window. Returns the number of windows it reached: 0 when no window was open or listening, and
   * also when the payload was invalid, which is logged as `IPC_E_EVENT`, not thrown.
   */
  broadcast(channel: string, payload: unknown): number
  /** Same, for one window. */
  sendTo(target: WebContentsLike, channel: string, payload: unknown): number
}

interface EmitterDependencies extends CallDependencies {
  readonly registry: Registry
  readonly windows: () => readonly WebContentsLike[]
}

function createEmitter({ registry, isTrusted, logger, windows }: EmitterDependencies): Emitter {
  const parse = (channel: string, payload: unknown): { data: unknown } | undefined => {
    const info = registry.events.get(channel)
    if (info === undefined) {
      logger.error('Refused to send an IPC event that no contract declares', {
        code: 'IPC_E_EVENT',
        channel,
      })
      return undefined
    }
    const result = info.payload.safeParse(payload)
    if (!result.success) {
      logger.error('Refused to send an IPC event whose payload does not match its schema', {
        code: 'IPC_E_EVENT',
        channel,
        issues: summarizeIssues(result),
      })
      return undefined
    }
    return { data: result.data }
  }

  const deliver = (target: WebContentsLike, channel: string, data: unknown): boolean => {
    try {
      // Events carry app state, so only windows that show an app page receive them.
      if (target.isDestroyed() || !isTrusted(target.getURL())) return false
      target.send(channel, data)
      return true
    } catch (error) {
      logger.warn('Could not deliver an IPC event to a window', {
        code: 'IPC_E_EVENT',
        channel,
        err: error,
      })
      return false
    }
  }

  return {
    broadcast(channel, payload) {
      const parsed = parse(channel, payload)
      if (parsed === undefined) return 0
      let delivered = 0
      for (const target of windows()) if (deliver(target, channel, parsed.data)) delivered += 1
      return delivered
    },
    sendTo(target, channel, payload) {
      const parsed = parse(channel, payload)
      return parsed !== undefined && deliver(target, channel, parsed.data) ? 1 : 0
    },
  }
}

function defaultWindows(): WebContentsLike[] {
  return BrowserWindow.getAllWindows().map((window) => window.webContents)
}

// The emitter of the running router, so that services can `emit` without holding the router. Before
// the router starts, or after it is disposed, a default one answers: it validates and finds no
// window, which is the truth at those moments.
let active: Emitter | undefined
let fallback: Emitter | undefined

function currentEmitter(): Emitter {
  if (active !== undefined) return active
  fallback ??= createEmitter({
    registry: defaultRegistry,
    isTrusted: createOriginCheck(defaultTrustedOrigins()),
    logger: consoleIpcLogger,
    windows: defaultWindows,
  })
  return fallback
}

/**
 * Sends an event to every app window. The channel and the payload type come from the `events`
 * of the domain contracts, so a wrong name or shape does not compile. Returns how many windows
 * received it.
 */
export function emit<C extends EventChannelName>(channel: C, payload: EventInput<C>): number {
  return currentEmitter().broadcast(channel, payload)
}

/** `emit` for one window, such as the hidden capture window or the one that asked. */
export function emitTo<C extends EventChannelName>(
  target: WebContentsLike,
  channel: C,
  payload: EventInput<C>,
): number {
  return currentEmitter().sendTo(target, channel, payload)
}

// ---------------------------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------------------------

export interface RouterOptions {
  /** Default: the registry of `src/shared/ipc`. Tests pass fixture domains. */
  readonly registry?: Registry
  /** Default: the lazy glob of `./handlers/*.ts`. */
  readonly handlerFiles?: HandlerFiles
  /** Default: `defaultTrustedOrigins()`. */
  readonly trustedOrigins?: readonly string[]
  /** Default: the console. */
  readonly logger?: IpcLogger
  /** Default: Electron's `ipcMain`. */
  readonly ipc?: IpcMainLike
  /** Windows that receive events. Default: the web contents of every `BrowserWindow`. */
  readonly windows?: () => readonly WebContentsLike[]
}

export interface IpcRouter extends Emitter {
  /** The invoke channels this router answers, in registration order. */
  readonly channels: readonly string[]
  /** Removes every handler. Safe to call twice. */
  dispose(): void
}

/**
 * Registers the handlers. Call it from a module's `ready` hook, before any window exists, and
 * `dispose()` it on quit (src/main/modules/ipc.ts does both). Throws when a handler file or an
 * origin is wrong, which stops the app: a half-open IPC layer must not run.
 */
export async function startIpcRouter(options: RouterOptions = {}): Promise<IpcRouter> {
  const registry = options.registry ?? defaultRegistry
  const logger = options.logger ?? consoleIpcLogger
  const ipc = options.ipc ?? ipcMain
  const dependencies: CallDependencies = {
    isTrusted: createOriginCheck(options.trustedOrigins ?? defaultTrustedOrigins()),
    logger,
  }

  const handlers = await loadHandlers(options.handlerFiles ?? defaultHandlerFiles, registry)
  const unhandled = [...registry.invoke.keys()].filter((channel) => !handlers.has(channel))
  if (unhandled.length > 0) {
    // The channels still answer, with IPC_E_NO_HANDLER, until their handler file exists.
    logger.warn('Some IPC channels have a contract but no handler', {
      code: 'IPC_E_NO_HANDLER',
      channels: unhandled,
    })
  }

  const channels: string[] = []
  for (const info of registry.invoke.values()) {
    ipc.handle(info.channel, createListener(info, handlers.get(info.channel), dependencies))
    channels.push(info.channel)
  }

  const emitter = createEmitter({
    ...dependencies,
    registry,
    windows: options.windows ?? defaultWindows,
  })
  active = emitter
  let disposed = false

  return {
    channels,
    broadcast: (channel, payload) => emitter.broadcast(channel, payload),
    sendTo: (target, channel, payload) => emitter.sendTo(target, channel, payload),
    dispose() {
      if (disposed) return
      disposed = true
      for (const channel of channels) ipc.removeHandler(channel)
      if (active === emitter) active = undefined
    },
  }
}
