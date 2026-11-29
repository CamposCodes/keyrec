import { describe, expect, it, vi } from 'vitest'
import {
  buildRegistry,
  decodeIpcError,
  IpcError,
  isHandlerSet,
  type HandlerContext,
} from '../../../shared/ipc/core'
import * as trxDomain from '../../../shared/ipc/trx'
import { APP_ORIGIN } from '../../security/protocol'
import {
  loadHandlers,
  startIpcRouter,
  type HandlerFiles,
  type InvokeEventLike,
  type IpcLogger,
  type IpcMainLike,
} from '../router'
import handlers from './trx'

// Always mock electron in unit tests: an unmocked import tries to download the binary. The router
// only needs `ipcMain` and `BrowserWindow`, and these tests hand it their own `ipcMain`.
vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn(), removeHandler: vi.fn() },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}))

// The placeholder handlers of the `trx` domain (TRX-03). TRX-10 replaces them with the real ones,
// and with them this file's reason to exist; what must hold until then is that the contract has
// a handler for every channel, and that each one says it is not implemented, in the router's words.

const registry = buildRegistry({ './trx.ts': trxDomain.contract })
const channels = [...registry.invoke.keys()]
const handlerFiles: HandlerFiles = {
  './handlers/trx.ts': () => Promise.resolve({ default: handlers }),
}

const APP_PAGE: InvokeEventLike = {
  sender: { id: 7 },
  senderFrame: { url: `${APP_ORIGIN}/index.html` },
}
const FOREIGN_PAGE: InvokeEventLike = {
  sender: { id: 8 },
  senderFrame: { url: 'https://example.com/' },
}

function contextFor(channel: string): HandlerContext {
  return { channel, senderId: 7, senderUrl: APP_PAGE.senderFrame?.url ?? '' }
}

function thrownBy(run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    return error
  }
  return undefined
}

/** A valid request for the channel, from its `samples`, as the argument list of a call. */
function validCall(channel: string): unknown[] {
  const entry = (trxDomain.samples as Record<string, { valid: readonly unknown[] }>)[channel]
  const request = entry?.valid[0]
  return request === undefined ? [] : [request]
}

function invalidCall(channel: string): unknown[] {
  const entry = (trxDomain.samples as Record<string, { invalid: readonly unknown[] }>)[channel]
  const request = entry?.invalid[0]
  return request === undefined ? [] : [request]
}

type Listener = (event: InvokeEventLike, ...args: unknown[]) => Promise<unknown>

async function withRouter(
  run: (
    call: (channel: string, event: InvokeEventLike, ...args: unknown[]) => Promise<unknown>,
  ) => Promise<void>,
): Promise<{ warn: unknown[][]; error: unknown[][]; registered: string[] }> {
  const listeners = new Map<string, Listener>()
  const ipc: IpcMainLike = {
    handle: (channel, listener) => {
      listeners.set(channel, listener)
    },
    removeHandler: (channel) => {
      listeners.delete(channel)
    },
  }
  const logger = { warn: vi.fn<IpcLogger['warn']>(), error: vi.fn<IpcLogger['error']>() }
  const router = await startIpcRouter({
    registry,
    handlerFiles,
    ipc,
    logger,
    trustedOrigins: [APP_ORIGIN],
    windows: () => [],
  })
  const started = { warn: [...logger.warn.mock.calls], error: [...logger.error.mock.calls] }
  try {
    await run((channel, event, ...args) => {
      const listener = listeners.get(channel)
      if (listener === undefined)
        return Promise.reject(new Error(`nothing registered for ${channel}`))
      return listener(event, ...args)
    })
  } finally {
    router.dispose()
  }
  return { ...started, registered: [...router.channels] }
}

async function codeOf(call: Promise<unknown>): Promise<string | undefined> {
  const error = await call.then(
    () => undefined,
    (failure: unknown) => failure,
  )
  return decodeIpcError(error)?.code
}

describe('the placeholder handlers of the trx domain', () => {
  it('are the default export of defineHandlers, as the router expects', () => {
    expect(isHandlerSet(handlers)).toBe(true)
  })

  it('cover every invoke channel of the contract, and no other', () => {
    expect(Object.keys(handlers.handlers).sort()).toEqual([...channels].sort())
    expect(channels).toHaveLength(9)
  })

  it.each(channels)('%s fails with IPC_E_NO_HANDLER and says which channel', (channel) => {
    const handler = handlers.handlers[channel]
    expect(handler, channel).toBeDefined()
    const error = thrownBy(() => handler?.(undefined as never, contextFor(channel)))
    expect(error).toBeInstanceOf(IpcError)
    expect(decodeIpcError(error)).toEqual({
      code: 'IPC_E_NO_HANDLER',
      message: `${channel} is not implemented yet (TRX-10)`,
    })
  })

  it('load through the router without a complaint about a contract with no handler', async () => {
    const loaded = await loadHandlers(handlerFiles, registry)
    expect([...loaded.keys()].sort()).toEqual([...channels].sort())

    const { warn, error, registered } = await withRouter(() => Promise.resolve())
    expect(registered).toEqual(channels)
    expect(warn).toEqual([])
    expect(error).toEqual([])
  })

  it('answer a valid call from an app page with IPC_E_NO_HANDLER, on every channel', async () => {
    await withRouter(async (call) => {
      for (const channel of channels) {
        expect(await codeOf(call(channel, APP_PAGE, ...validCall(channel))), channel).toBe(
          'IPC_E_NO_HANDLER',
        )
      }
    })
  })

  it('still check the request first, and the sender before that', async () => {
    await withRouter(async (call) => {
      for (const channel of channels) {
        // A request that fails its schema is a payload error, not "not implemented".
        const bad = invalidCall(channel)
        expect(await codeOf(call(channel, APP_PAGE, ...bad)), `${channel} payload`).toBe(
          'IPC_E_PAYLOAD',
        )
        expect(
          await codeOf(call(channel, FOREIGN_PAGE, ...validCall(channel))),
          `${channel} sender`,
        ).toBe('IPC_E_SENDER')
      }
    })
  })
})
