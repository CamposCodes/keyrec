import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary. The router
// reads `ipcMain` and `BrowserWindow`, the probe reads `app.commandLine`.
const electron = vi.hoisted(() => ({
  ipcMain: { handle: vi.fn(), removeHandler: vi.fn() },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
  getSwitchValue: vi.fn<(name: string) => string>(() => ''),
}))

vi.mock('electron', () => ({
  ipcMain: electron.ipcMain,
  BrowserWindow: electron.BrowserWindow,
  app: { commandLine: { getSwitchValue: electron.getSwitchValue } },
}))

import * as captureCapsDomain from '../../../shared/ipc/capture-caps'
import {
  captureCapabilitiesSchema,
  type CaptureCapabilities,
} from '../../../shared/ipc/capture-caps'
import { buildRegistry, decodeIpcError, defineHandlers } from '../../../shared/ipc/core'
import { getCaptureCapabilities, setCaptureCapabilitiesOverride } from '../../capture/capabilities'
import { APP_ORIGIN } from '../../security/protocol'
import {
  loadHandlers,
  startIpcRouter,
  type HandlerFiles,
  type InvokeEventLike,
  type IpcLogger,
  type IpcMainLike,
  type IpcRouter,
} from '../router'
import handlers from './capture-caps'

// The handler of the `capture-caps` domain (CAP-01): that it answers with the probe, and that the
// domain works through the real router (sender check, argument check, response check). The router's
// own behaviour is tested in tests/unit/ipc/router.test.ts with fixture domains.

const CHANNEL = 'capture.getCapabilities'
const APP_URL = `${APP_ORIGIN}/index.html`

const registry = buildRegistry({ './capture-caps.ts': captureCapsDomain.contract })
const handlerFiles: HandlerFiles = {
  './handlers/capture-caps.ts': () => Promise.resolve({ default: handlers }),
}

type Listener = (event: InvokeEventLike, ...args: unknown[]) => Promise<unknown>

interface Started {
  invoke: (url: string | null, ...args: unknown[]) => Promise<unknown>
  logger: { warn: Mock<IpcLogger['warn']>; error: Mock<IpcLogger['error']> }
}

const started: IpcRouter[] = []

async function start(files: HandlerFiles = handlerFiles): Promise<Started> {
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
    handlerFiles: files,
    ipc,
    logger,
    trustedOrigins: [APP_ORIGIN],
    windows: () => [],
  })
  started.push(router)
  return {
    logger,
    invoke: (url, ...args) => {
      const listener = listeners.get(CHANNEL)
      if (listener === undefined) return Promise.reject(new Error('no listener registered'))
      const event: InvokeEventLike = {
        sender: { id: 5 },
        senderFrame: url === null ? null : { url },
      }
      return listener(event, ...args)
    },
  }
}

async function codeOf(call: Promise<unknown>): Promise<string | undefined> {
  try {
    await call
  } catch (error) {
    return decodeIpcError(error)?.code
  }
  return undefined
}

beforeEach(() => {
  electron.getSwitchValue.mockReset().mockReturnValue('')
  // Any machine will do, as long as it is the same one for the whole test.
  setCaptureCapabilitiesOverride({
    platform: 'linux',
    systemVersion: '6.8.0-45-generic',
    env: { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' },
  })
})

afterEach(() => {
  for (const router of started.splice(0)) router.dispose()
  setCaptureCapabilitiesOverride(undefined)
  vi.restoreAllMocks()
})

describe('the capture-caps handler file', () => {
  it('is a handler set for exactly the channel of the contract', async () => {
    const loaded = await loadHandlers(handlerFiles, registry)
    expect([...loaded.keys()]).toEqual([CHANNEL])
  })

  it("answers with the probe's capabilities, which the response schema accepts", () => {
    const handler = handlers.handlers[CHANNEL]
    expect(handler).toBeDefined()
    const answer = handler?.(undefined as never, {
      channel: CHANNEL,
      senderId: 1,
      senderUrl: APP_URL,
    })
    expect(answer).toBe(getCaptureCapabilities())
    expect(captureCapabilitiesSchema.safeParse(answer).success).toBe(true)
    expect(answer).toMatchObject({ platform: 'linux', displayServer: 'wayland' })
  })
})

describe('the capture-caps domain through the router', () => {
  it('answers a call from an app page with the capabilities', async () => {
    const { invoke, logger } = await start()
    await expect(invoke(APP_URL)).resolves.toEqual({
      platform: 'linux',
      systemAudio: { available: false, reason: 'linux-loopback-disabled', minOsVersion: null },
      systemPicker: false,
      displayServer: 'wayland',
    })
    expect(logger.warn).not.toHaveBeenCalled()
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('refuses a call from a page that is not the app, and logs it', async () => {
    const { invoke, logger } = await start()
    expect(await codeOf(invoke('https://example.com/'))).toBe('IPC_E_SENDER')
    expect(await codeOf(invoke(null))).toBe('IPC_E_SENDER')
    expect(logger.warn).toHaveBeenCalledTimes(2)
  })

  it('refuses a request that carries anything, or more than one argument', async () => {
    const { invoke } = await start()
    expect(await codeOf(invoke(APP_URL, { refresh: true }))).toBe('IPC_E_PAYLOAD')
    expect(await codeOf(invoke(APP_URL, 'x'))).toBe('IPC_E_PAYLOAD')
    expect(await codeOf(invoke(APP_URL, undefined, undefined))).toBe('IPC_E_PAYLOAD')
  })

  it('does not send an answer that fails the response schema, and logs it', async () => {
    const malformed: HandlerFiles = {
      './handlers/capture-caps.ts': () =>
        Promise.resolve({
          default: defineHandlers(captureCapsDomain.contract, {
            // What a bug could hand back: a platform the contract does not know.
            [CHANNEL]: () => ({ platform: 'freebsd' }) as unknown as CaptureCapabilities,
          }),
        }),
    }
    const { invoke, logger } = await start(malformed)
    expect(await codeOf(invoke(APP_URL))).toBe('IPC_E_RESPONSE')
    expect(logger.error).toHaveBeenCalledTimes(1)
  })
})
