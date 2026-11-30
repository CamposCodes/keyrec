import { EventEmitter } from 'node:events'
import { vi, type Mock } from 'vitest'
import {
  startIpcRouter,
  type HandlerFiles,
  type InvokeEventLike,
  type IpcLogger,
  type IpcMainLike,
  type IpcRouter,
  type WebContentsLike,
} from '../../../src/main/ipc/router'
import { APP_ORIGIN } from '../../../src/main/security/protocol'
import { createKeyrecBridge, type BridgeIpc } from '../../../src/preload/bridge'
import { isHandlerSet, type HandlerContext, type Registry } from '../../../src/shared/ipc/core'

// The two halves of Electron's IPC, faked, and the real code between them. A page's call goes
//
//     window.keyrec.<namespace>.<method>(payload)        createKeyrecBridge (the preload, ARCH-12)
//       -> FakeIpcRenderer.invoke                        what `ipcRenderer.invoke` does to the call
//       -> FakeIpcMain listener                          what the router registered with `ipcMain.handle`
//       -> startIpcRouter (ARCH-06)                      sender, payload, handler, response checks
//       -> the handler file of the domain                the real handler, over faked services
//
// and an event goes the other way, from `router.broadcast` to `webContents.send` to the listener that
// the page gave `window.keyrec.<namespace>.on<Name>`. Nothing is written per domain: the bridge and the
// router are built from the same registry, which is what the generated preload and the app do.
//
// What the fakes keep of Electron, because a contract that only holds in the same JavaScript heap is
// not one: a payload and an answer cross as a structured clone (a function in one is refused, and a
// class instance arrives as a plain object), and a rejection arrives as a plain `Error` whose message
// is `Error invoking remote method '<channel>': <name>: <message>` (recorded on Electron 45.5.0, see
// tests/unit/ipc/core.test.ts).

/** The page the suite calls from: a page of the app. */
export const APP_URL = `${APP_ORIGIN}/index.html`

/** The id of the window the calls come from. A handler sees it as `context.senderId`. */
export const SENDER_ID = 7

/**
 * How long a call may take. A handler that waits for something that a fake never gives (a promise
 * nobody resolves) would otherwise hold the suite until Vitest's own timeout, which names no channel.
 */
export const CALL_TIMEOUT_MS = 5_000

/**
 * Frames that are not a page of the app. The router must refuse them all, and a frame that is gone
 * (`null`) too. `app://keyrec.evil.test` and `app://other` look like the app and are not it.
 */
export const FOREIGN_FRAMES: readonly (string | null)[] = [
  'https://evil.test/page',
  'http://localhost:5173/',
  'file:///C:/Users/someone/page.html',
  'app://keyrec.evil.test/index.html',
  'app://other/index.html',
  'about:blank',
  '',
  null,
]

/** A window that shows a page that is not the app. It must not receive an event. */
export const FOREIGN_WINDOW_URL = 'https://evil.test/ads'

// ---------------------------------------------------------------------------------------------
// ipcMain
// ---------------------------------------------------------------------------------------------

type Listener = (event: InvokeEventLike, ...args: unknown[]) => Promise<unknown>

/** `ipcMain`, as far as the router goes. Like Electron, it refuses a second handler for a channel. */
export class FakeIpcMain implements IpcMainLike {
  readonly listeners = new Map<string, Listener>()

  handle(channel: string, listener: Listener): void {
    if (this.listeners.has(channel)) {
      throw new Error(`Attempted to register a second handler for '${channel}'`)
    }
    this.listeners.set(channel, listener)
  }

  removeHandler(channel: string): void {
    this.listeners.delete(channel)
  }
}

// ---------------------------------------------------------------------------------------------
// ipcRenderer
// ---------------------------------------------------------------------------------------------

/**
 * `ipcRenderer` of a page: an emitter, like Electron's, whose `invoke` calls the listener that the
 * router registered for the channel. `frame` is the URL that main sees as `event.senderFrame.url` of
 * the next calls (`null`: the frame is gone). It is the one thing a page cannot choose, so the suite
 * sets it to play a foreign page.
 */
export class FakeIpcRenderer extends EventEmitter implements BridgeIpc {
  frame: string | null = APP_URL
  private readonly main: FakeIpcMain

  constructor(main: FakeIpcMain) {
    super()
    this.main = main
  }

  async invoke(channel: string, ...args: unknown[]): Promise<unknown> {
    const listener = this.main.listeners.get(channel)
    if (listener === undefined) {
      throw new Error(`Error invoking remote method '${channel}': No handler registered`)
    }
    const event: InvokeEventLike = {
      sender: { id: SENDER_ID },
      senderFrame: this.frame === null ? null : { url: this.frame },
    }
    try {
      return structuredClone(await listener(event, ...structuredClone(args)))
    } catch (error) {
      if (error instanceof DOMException && error.name === 'DataCloneError') throw error
      const name = error instanceof Error ? error.name : 'Error'
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`Error invoking remote method '${channel}': ${name}: ${message}`, {
        cause: error,
      })
    }
  }

  /** What Electron does when main sends: every listener gets the event first, then the arguments. */
  deliver(channel: string, ...args: unknown[]): void {
    this.emit(channel, { sender: { secret: 'ipcRenderer' }, senderId: 1 }, ...args)
  }
}

// ---------------------------------------------------------------------------------------------
// A window
// ---------------------------------------------------------------------------------------------

export interface SentEvent {
  readonly channel: string
  /** The arguments, after the structured clone. An event carries one: the payload. */
  readonly args: readonly unknown[]
}

/** `webContents` of a window, as far as `emit` goes. */
export class FakeWindow implements WebContentsLike {
  readonly id: number
  readonly sent: SentEvent[] = []
  private readonly url: string
  private page: FakeIpcRenderer | undefined

  constructor(id: number, url: string) {
    this.id = id
    this.url = url
  }

  /** The page in this window: what the window is sent reaches its `ipcRenderer`. */
  attach(page: FakeIpcRenderer): void {
    this.page = page
  }

  isDestroyed(): boolean {
    return false
  }

  getURL(): string {
    return this.url
  }

  send(channel: string, ...args: unknown[]): void {
    const cloned = structuredClone(args)
    this.sent.push({ channel, args: cloned })
    this.page?.deliver(channel, ...cloned)
  }
}

// ---------------------------------------------------------------------------------------------
// The handlers, watched
// ---------------------------------------------------------------------------------------------

export interface HandlerCall {
  readonly channel: string
  /** What the router handed over: the parsed request. */
  readonly payload: unknown
  readonly context: HandlerContext
  /** What the handler returned, before the router checked it. Set when `returned` is true. */
  result?: unknown
  returned: boolean
  /** What it threw, when it did. */
  threw?: unknown
}

/**
 * The same handler files, with every handler wrapped so that the suite sees what reached it and what
 * it answered. A file that is not a handler set is passed on as it is: the router reports it.
 */
function watchHandlers(files: HandlerFiles, calls: HandlerCall[]): HandlerFiles {
  const watched: Record<string, () => Promise<unknown>> = {}
  for (const [file, load] of Object.entries(files)) {
    watched[file] = async () => {
      const exported = await load()
      const set: unknown =
        typeof exported === 'object' && exported !== null ? Reflect.get(exported, 'default') : null
      if (!isHandlerSet(set)) return exported
      const handlers = Object.fromEntries(
        Object.entries(set.handlers).map(([channel, handler]) => [
          channel,
          async (payload: never, context: HandlerContext): Promise<unknown> => {
            const call: HandlerCall = { channel, payload, context, returned: false }
            calls.push(call)
            try {
              call.result = await handler(payload, context)
              call.returned = true
              return call.result
            } catch (error) {
              call.threw = error
              throw error
            }
          },
        ]),
      )
      return { default: { kind: 'ipc-handlers', handlers } }
    }
  }
  return watched
}

// ---------------------------------------------------------------------------------------------
// The harness
// ---------------------------------------------------------------------------------------------

/** `window.keyrec` for a test that names the namespace and the method itself. */
export type LooseBridge = Readonly<
  Record<string, Readonly<Record<string, (...args: unknown[]) => unknown>> | undefined>
>

export interface HarnessOptions {
  readonly registry: Registry
  readonly handlerFiles: HandlerFiles
  /**
   * What the router under test trusts. Default: the app origin, which is what the app trusts in a
   * production build. A test of the suite itself widens it, to show that the checks notice a router
   * that lets a foreign page in.
   */
  readonly trustedOrigins?: readonly string[]
  /** How long a call may take before it counts as one that never answers. Default `CALL_TIMEOUT_MS`. */
  readonly callTimeoutMs?: number
}

export interface Harness {
  readonly registry: Registry
  readonly router: IpcRouter
  /** `window.keyrec`, built by the real bridge from the registry. */
  readonly bridge: LooseBridge
  readonly renderer: FakeIpcRenderer
  /** The window that shows the app. Its `sent` is what main sent it. */
  readonly appWindow: FakeWindow
  /** A window that shows a page that is not the app. */
  readonly foreignWindow: FakeWindow
  readonly logger: {
    readonly warn: Mock<IpcLogger['warn']>
    readonly error: Mock<IpcLogger['error']>
  }
  /** Every call that reached a handler, in order. */
  readonly calls: readonly HandlerCall[]
  /**
   * Calls `window.keyrec.<namespace>.<method>` the way a page does: no argument when `payload` is
   * `undefined`, one argument otherwise. `frame` is the URL the router sees for the sender.
   */
  call(channel: string, payload?: unknown, frame?: string | null): Promise<unknown>
  /** `router.broadcast`: sends an event to every window that shows the app. Returns how many got it. */
  broadcast(channel: string, payload: unknown): number
  dispose(): void
}

function withTimeout<T>(pending: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(message))
    }, ms)
    pending.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      },
    )
  })
}

export async function startHarness(options: HarnessOptions): Promise<Harness> {
  const { registry } = options
  const callTimeoutMs = options.callTimeoutMs ?? CALL_TIMEOUT_MS
  const calls: HandlerCall[] = []
  const main = new FakeIpcMain()
  const logger = { warn: vi.fn<IpcLogger['warn']>(), error: vi.fn<IpcLogger['error']>() }
  const appWindow = new FakeWindow(1, APP_URL)
  const foreignWindow = new FakeWindow(2, FOREIGN_WINDOW_URL)

  const router = await startIpcRouter({
    registry,
    handlerFiles: watchHandlers(options.handlerFiles, calls),
    ipc: main,
    logger,
    trustedOrigins: options.trustedOrigins ?? [APP_ORIGIN],
    windows: () => [appWindow, foreignWindow],
  })
  // A router warns when it starts about a contract that has no handler. A call logs its own.
  logger.warn.mockClear()
  logger.error.mockClear()

  const renderer = new FakeIpcRenderer(main)
  appWindow.attach(renderer)
  const bridge = createKeyrecBridge(registry, renderer) as unknown as LooseBridge

  return {
    registry,
    router,
    bridge,
    renderer,
    appWindow,
    foreignWindow,
    logger,
    calls,
    async call(channel, payload, frame = APP_URL) {
      const info = registry.invoke.get(channel)
      const member = info === undefined ? undefined : bridge[info.namespace]?.[info.method]
      if (member === undefined) {
        throw new Error(`window.keyrec has no member for the channel ${channel}`)
      }
      renderer.frame = frame
      try {
        const pending = Promise.resolve(payload === undefined ? member() : member(payload))
        return await withTimeout(
          pending,
          callTimeoutMs,
          `${channel} did not answer within ${callTimeoutMs} ms`,
        )
      } finally {
        renderer.frame = APP_URL
      }
    },
    broadcast: (channel, payload) => router.broadcast(channel, payload),
    dispose: () => {
      router.dispose()
    },
  }
}
