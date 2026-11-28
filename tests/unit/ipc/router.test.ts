import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron'
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi, type Mock } from 'vitest'
import { z } from 'zod'
import {
  consoleIpcLogger,
  createOriginCheck,
  defaultTrustedOrigins,
  emit,
  emitTo,
  loadHandlers,
  startIpcRouter,
  type HandlerFiles,
  type InvokeEventLike,
  type IpcLogger,
  type IpcMainLike,
  type IpcRouter,
  type RouterOptions,
  type WebContentsLike,
} from '../../../src/main/ipc/router'
import { APP_ORIGIN } from '../../../src/main/security/protocol'
import { KeyrecError } from '../../../src/shared/errors'
import {
  buildRegistry,
  decodeIpcError,
  defineContract,
  defineHandlers,
  IpcError,
  type Registry,
} from '../../../src/shared/ipc/core'
import { calls } from './fixtures/handlers/demo'

// Always mock electron in unit tests: an unmocked import tries to download the binary.
const electron = vi.hoisted(() => ({
  ipcMain: {
    handle: vi.fn<(channel: string, listener: unknown) => void>(),
    removeHandler: vi.fn<(channel: string) => void>(),
  },
  BrowserWindow: { getAllWindows: vi.fn<() => { webContents: unknown }[]>(() => []) },
}))

vi.mock('electron', () => ({
  ipcMain: electron.ipcMain,
  BrowserWindow: electron.BrowserWindow,
}))

// The dev server address is ARCH-08's (src/main/security/protocol.ts): `undefined` in a production
// build, `ELECTRON_RENDERER_URL` otherwise. The test sets it directly, so that the result does not
// depend on NODE_ENV or on how the tests are started.
const protocol = vi.hoisted(() => ({ devServerUrl: undefined as string | undefined }))

vi.mock('../../../src/main/security/protocol', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/main/security/protocol')>()),
  currentDevServerUrl: () => protocol.devServerUrl,
}))

// The two fixture domains and the fixture handler file, found by the same globs the real router
// and registry use. Handlers are loaded lazily, as in production.
const registry = buildRegistry(
  import.meta.glob<unknown>('./fixtures/domains/*.ts', { eager: true, import: 'contract' }),
)
const handlerFiles: HandlerFiles = import.meta.glob<unknown>('./fixtures/handlers/*.ts')

const APP_URL = 'app://keyrec/index.html'

type Listener = (event: InvokeEventLike, ...args: unknown[]) => Promise<unknown>

/** Stands in for `ipcMain`: refuses a second handler the way Electron does. */
function createFakeIpc(): {
  ipc: IpcMainLike
  listeners: Map<string, Listener>
  invoke: (channel: string, event: InvokeEventLike, ...args: unknown[]) => Promise<unknown>
} {
  const listeners = new Map<string, Listener>()
  const ipc: IpcMainLike = {
    handle: vi.fn((channel: string, listener: Listener) => {
      if (listeners.has(channel)) {
        throw new Error(`Attempted to register a second handler for '${channel}'`)
      }
      listeners.set(channel, listener)
    }),
    removeHandler: vi.fn((channel: string) => {
      listeners.delete(channel)
    }),
  }
  const invoke = (
    channel: string,
    event: InvokeEventLike,
    ...args: unknown[]
  ): Promise<unknown> => {
    const listener = listeners.get(channel)
    if (listener === undefined) {
      return Promise.reject(new Error(`No handler registered for '${channel}'`))
    }
    return listener(event, ...args)
  }
  return { ipc, listeners, invoke }
}

interface MockLogger {
  warn: Mock<IpcLogger['warn']>
  error: Mock<IpcLogger['error']>
}

function createLogger(): MockLogger {
  return { warn: vi.fn<IpcLogger['warn']>(), error: vi.fn<IpcLogger['error']>() }
}

function from(url: string | null, id = 7): InvokeEventLike {
  return { sender: { id }, senderFrame: url === null ? null : { url } }
}

const started: IpcRouter[] = []

interface Started {
  router: IpcRouter
  fake: ReturnType<typeof createFakeIpc>
  logger: MockLogger
  /** What the router logged while starting, before the log was cleared for the test. */
  startup: { warn: unknown[][]; error: unknown[][] }
  invoke: (channel: string, url: string | null, ...args: unknown[]) => Promise<unknown>
}

async function start(options: RouterOptions = {}): Promise<Started> {
  const fake = createFakeIpc()
  const logger = createLogger()
  const router = await startIpcRouter({
    registry,
    handlerFiles,
    ipc: fake.ipc,
    logger,
    trustedOrigins: [APP_ORIGIN],
    windows: () => [],
    ...options,
  })
  started.push(router)
  const startup = { warn: [...logger.warn.mock.calls], error: [...logger.error.mock.calls] }
  // A test sees only what its own calls log.
  logger.warn.mockClear()
  logger.error.mockClear()
  return {
    router,
    fake,
    logger,
    startup,
    invoke: (channel, url, ...args) => fake.invoke(channel, from(url), ...args),
  }
}

/** Awaits a call that must be rejected with an `IpcError` and returns the error. */
async function failure(call: Promise<unknown>): Promise<IpcError> {
  try {
    await call
  } catch (error) {
    if (error instanceof IpcError) return error
    throw error
  }
  throw new Error('the call did not reject')
}

beforeEach(() => {
  protocol.devServerUrl = undefined
  calls.length = 0
  electron.ipcMain.handle.mockReset()
  electron.ipcMain.removeHandler.mockReset()
  electron.BrowserWindow.getAllWindows.mockReset().mockReturnValue([])
})

afterEach(() => {
  for (const router of started.splice(0)) router.dispose()
  vi.restoreAllMocks()
})

describe('the types the router relies on', () => {
  it("are satisfied by Electron's own", () => {
    expectTypeOf<IpcMain>().toExtend<IpcMainLike>()
    expectTypeOf<IpcMainInvokeEvent>().toExtend<InvokeEventLike>()
    expectTypeOf<WebContents>().toExtend<WebContentsLike>()
  })
})

describe('startIpcRouter', () => {
  it('registers one handler per invoke channel of the registry, and none for events', async () => {
    const { router, fake } = await start()
    const expected = ['demo.echo', 'demo.ping', 'demo.run', 'media.list', 'tools.version']
    expect(router.channels).toEqual(expected)
    expect([...fake.listeners.keys()]).toEqual(expected)
  })

  it('warns once, naming the channels, about contract channels that have no handler', async () => {
    const { startup } = await start()
    expect(startup.warn).toEqual([
      [
        'Some IPC channels have a contract but no handler',
        { code: 'IPC_E_NO_HANDLER', channels: ['media.list', 'tools.version'] },
      ],
    ])
    expect(startup.error).toEqual([])
  })

  it('removes its handlers on dispose, only once, and can start again', async () => {
    const { router, fake } = await start()
    router.dispose()
    expect(fake.listeners.size).toBe(0)
    expect(fake.ipc.removeHandler).toHaveBeenCalledTimes(5)
    router.dispose()
    expect(fake.ipc.removeHandler).toHaveBeenCalledTimes(5)

    // A second router on the same ipc works because the first one cleaned up.
    const again = await startIpcRouter({
      registry,
      handlerFiles,
      ipc: fake.ipc,
      logger: createLogger(),
      trustedOrigins: [APP_ORIGIN],
    })
    started.push(again)
    expect(fake.listeners.size).toBe(5)
  })

  it("uses Electron's ipcMain, defaultTrustedOrigins() and the open windows by default", async () => {
    protocol.devServerUrl = 'http://localhost:5199/'
    const send = vi.fn()
    const window = (url: string): { webContents: unknown } => ({
      webContents: { id: 3, isDestroyed: () => false, getURL: () => url, send },
    })
    electron.BrowserWindow.getAllWindows.mockReturnValue([
      window('app://keyrec/index.html'),
      window('http://localhost:5199/index.html'),
      window('http://localhost:5200/index.html'),
    ])

    const router = await startIpcRouter({ registry, handlerFiles, logger: createLogger() })
    started.push(router)

    expect(electron.ipcMain.handle.mock.calls.map(([channel]) => channel)).toEqual(router.channels)
    expect(electron.ipcMain.handle).toHaveBeenCalledTimes(5)
    // The app page and the dev server get the event, another port does not.
    expect(router.broadcast('demo.tick', { n: 1 })).toBe(2)
    expect(send).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenCalledWith('demo.tick', { n: 1 })

    router.dispose()
    expect(electron.ipcMain.removeHandler).toHaveBeenCalledTimes(5)
  })

  it('trusts only the app origin when there is no dev server', async () => {
    protocol.devServerUrl = undefined
    const router = await startIpcRouter({ registry, handlerFiles, logger: createLogger() })
    started.push(router)
    const listener = electron.ipcMain.handle.mock.calls.find(([name]) => name === 'demo.ping')?.[1]
    const call = (url: string): Promise<unknown> =>
      (listener as Listener)({ sender: { id: 1 }, senderFrame: { url } })

    await expect(call(APP_URL)).resolves.toBeUndefined()
    await expect(call('http://localhost:5199/index.html')).rejects.toMatchObject({
      code: 'IPC_E_SENDER',
    })
  })

  it('does nothing with Electron before it is started', () => {
    expect(electron.ipcMain.handle).not.toHaveBeenCalled()
  })

  it('stops before registering anything when a handler file is wrong', async () => {
    const fake = createFakeIpc()
    await expect(
      startIpcRouter({
        registry,
        handlerFiles: { './handlers/nowhere.ts': () => Promise.resolve({ default: {} }) },
        ipc: fake.ipc,
        logger: createLogger(),
      }),
    ).rejects.toThrow(/nowhere\.ts: there is no contract src\/shared\/ipc\/nowhere\.ts/)
    expect(fake.ipc.handle).not.toHaveBeenCalled()
  })
})

describe('a call from the app', () => {
  it('reaches the handler with the parsed payload and a context, and returns the parsed response', async () => {
    const { invoke } = await start()
    const result = await invoke('demo.echo', APP_URL, { text: 'hello' })

    // `extra` was returned by the handler but is not in the response schema.
    expect(result).toEqual({ text: 'hello', length: 5 })
    expect(calls).toEqual([
      {
        channel: 'demo.echo',
        payload: { text: 'hello' },
        context: { channel: 'demo.echo', senderId: 7, senderUrl: APP_URL },
      },
    ])
  })

  it('treats no argument as `undefined`, for a channel with a void request', async () => {
    const { invoke } = await start()
    await expect(invoke('demo.ping', APP_URL)).resolves.toBeUndefined()
    await expect(invoke('demo.ping', APP_URL, undefined)).resolves.toBeUndefined()
    expect(calls.map((call) => call.payload)).toEqual([undefined, undefined])
  })

  it('awaits an async handler, and tells the handler which page and window called', async () => {
    const { invoke, fake } = await start()
    const event = { sender: { id: 42 }, senderFrame: { url: 'app://keyrec/capture.html' } }
    await expect(fake.invoke('demo.run', event, { mode: 'ok' })).resolves.toEqual({ ok: true })
    expect(calls[0]?.context).toEqual({
      channel: 'demo.run',
      senderId: 42,
      senderUrl: 'app://keyrec/capture.html',
    })
    await expect(invoke('demo.run', APP_URL, { mode: 'ok' })).resolves.toEqual({ ok: true })
  })

  it('accepts every page of the app origin, whatever the case of the host', async () => {
    const { invoke } = await start()
    for (const url of [
      'app://keyrec/index.html',
      'app://keyrec/',
      'app://keyrec',
      'app://keyrec/capture.html?x=1#y',
      'APP://KeyRec/index.html',
    ]) {
      await expect(invoke('demo.ping', url), url).resolves.toBeUndefined()
    }
  })

  it('accepts the dev server only when it is configured', async () => {
    const dev = defaultTrustedOrigins('http://localhost:5173/')
    const withDev = await start({ trustedOrigins: dev })
    await expect(
      withDev.invoke('demo.ping', 'http://localhost:5173/index.html'),
    ).resolves.toBeUndefined()
    await expect(withDev.invoke('demo.ping', APP_URL)).resolves.toBeUndefined()
    await expect(withDev.invoke('demo.ping', 'http://localhost:5174/')).rejects.toMatchObject({
      code: 'IPC_E_SENDER',
    })
    await expect(
      withDev.invoke('demo.ping', 'http://localhost.evil.test:5173/'),
    ).rejects.toMatchObject({
      code: 'IPC_E_SENDER',
    })

    const without = await start({ trustedOrigins: [APP_ORIGIN] })
    await expect(without.invoke('demo.ping', 'http://localhost:5173/')).rejects.toMatchObject({
      code: 'IPC_E_SENDER',
    })
  })
})

describe('a call from a frame that is not the app (IPC_E_SENDER)', () => {
  const foreign = [
    'https://example.com/index.html',
    'http://app/keyrec',
    'app://keyrec.evil.test/index.html',
    'app://evilkeyrec/index.html',
    'app://keyrec:8080/index.html',
    'app://user@keyrec/index.html',
    'app://user:pass@keyrec/index.html',
    'app://other/index.html',
    'other://keyrec/index.html',
    'file:///C:/Users/someone/app/out/renderer/index.html',
    'devtools://devtools/bundled/inspector.html',
    'chrome-extension://abcdef/popup.html',
    'about:blank',
    'data:text/html,<script>1</script>',
    'blob:app://keyrec/1234',
    'javascript:1',
    'not a url',
    '',
    'http://localhost:5173/',
  ]

  it.each(foreign)('rejects %j, logs it and never runs the handler', async (url) => {
    const { invoke, logger } = await start()
    const error = await failure(invoke('demo.echo', url, { text: 'hi' }))

    expect(error.code).toBe('IPC_E_SENDER')
    expect(decodeIpcError(error)?.code).toBe('IPC_E_SENDER')
    expect(calls).toEqual([])
    expect(logger.warn).toHaveBeenCalledWith(
      'Rejected an IPC call from a frame that is not an app page',
      {
        code: 'IPC_E_SENDER',
        channel: 'demo.echo',
        origin: expect.any(String) as unknown,
        senderId: 7,
      },
    )
  })

  it('rejects a call from no frame at all (it navigated away or was destroyed)', async () => {
    const { invoke, logger } = await start()
    const error = await failure(invoke('demo.echo', null, { text: 'hi' }))
    expect(error.code).toBe('IPC_E_SENDER')
    expect(logger.warn).toHaveBeenCalledWith(
      'Rejected an IPC call from a frame that is not an app page',
      {
        code: 'IPC_E_SENDER',
        channel: 'demo.echo',
        origin: '(none)',
        senderId: 7,
      },
    )
  })

  it('rejects a call whose frame throws when read', async () => {
    const { fake } = await start()
    const event: InvokeEventLike = {
      sender: { id: 1 },
      get senderFrame(): { url: string } {
        throw new Error('Render frame was disposed before WebFrameMain could be accessed')
      },
    }
    const error = await failure(fake.invoke('demo.echo', event, { text: 'hi' }))
    expect(error.code).toBe('IPC_E_SENDER')
  })

  it('logs the origin and not the path, which can hold a user name or a token', async () => {
    const { invoke, logger } = await start()
    await failure(invoke('demo.ping', 'https://evil.test:8443/Users/someone/secret?token=abc'))
    await failure(invoke('demo.ping', 'file:///C:/Users/someone/out/renderer/index.html'))
    await failure(invoke('demo.ping', 'data:text/html,secret-in-data'))
    const origins = logger.warn.mock.calls.map(([, fields]) => fields?.['origin'])
    expect(origins).toEqual(['https://evil.test:8443', 'file:', 'data:'])
    expect(JSON.stringify(logger.warn.mock.calls)).not.toMatch(/someone|token|secret/)
  })

  it('looks at the sender before anything else: a bad payload gets no schema detail', async () => {
    const { invoke } = await start()
    const error = await failure(
      invoke('demo.echo', 'https://evil.test/', { wrong: true }, 'extra', 'args'),
    )
    expect(error.code).toBe('IPC_E_SENDER')
    expect(error.message).not.toMatch(/text|argument|Unrecognized/)
  })

  it('answers a channel without a handler the same way, so existence is not revealed', async () => {
    const { invoke } = await start()
    const error = await failure(invoke('media.list', 'https://evil.test/'))
    expect(error.code).toBe('IPC_E_SENDER')
  })
})

describe('a request that does not match its schema (IPC_E_PAYLOAD)', () => {
  it('is rejected with the failing paths, logged without values, and never reaches the handler', async () => {
    const { invoke, logger } = await start()
    const error = await failure(invoke('demo.echo', APP_URL, { text: 'TOP-SECRET', extra: 1 }))

    expect(error.code).toBe('IPC_E_PAYLOAD')
    expect(error.detail).toMatch(/^demo\.echo: /)
    expect(calls).toEqual([])
    expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
      'Rejected an IPC request that does not match its schema',
      {
        code: 'IPC_E_PAYLOAD',
        channel: 'demo.echo',
        senderId: 7,
        issues: [{ path: '(root)', code: 'unrecognized_keys' }],
      },
    )
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('TOP-SECRET')
    expect(error.message).not.toContain('TOP-SECRET')
  })

  it('names the property that failed, and caps the message', async () => {
    const { invoke, logger } = await start()
    const error = await failure(invoke('demo.echo', APP_URL, { text: '' }))
    expect(error.detail).toMatch(/^demo\.echo: text: /)
    expect(logger.warn).toHaveBeenCalledWith(expect.any(String), {
      code: 'IPC_E_PAYLOAD',
      channel: 'demo.echo',
      senderId: 7,
      issues: [{ path: 'text', code: 'too_small' }],
    })

    const wide = defineContract({
      invoke: {
        'wide.run': {
          request: z.object(
            Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`property${i}`, z.string()])),
          ),
          response: z.void(),
        },
      },
    })
    const wideRegistry = buildRegistry({ './wide.ts': wide })
    const wideRouter = await start({
      registry: wideRegistry,
      handlerFiles: {
        './handlers/wide.ts': () =>
          Promise.resolve({ default: defineHandlers(wide, { 'wide.run': () => undefined }) }),
      },
    })
    const wideError = await failure(wideRouter.invoke('wide.run', APP_URL, {}))
    // Three issues are listed, not twelve.
    expect(wideError.detail.split(';').length).toBe(3)
    expect(wideError.detail.length).toBeLessThanOrEqual(300 + 'wide.run: '.length)
  })

  it.each([
    ['no argument for a channel that needs one', []],
    ['the wrong type', ['hello']],
    ['null', [null]],
    ['an unknown key (strict schema)', [{ text: 'x', other: 1 }]],
  ] as const)('rejects %s', async (_name, args) => {
    const { invoke } = await start()
    await expect(invoke('demo.echo', APP_URL, ...args)).rejects.toMatchObject({
      code: 'IPC_E_PAYLOAD',
    })
    expect(calls).toEqual([])
  })

  it('rejects a value for a channel that takes none', async () => {
    const { invoke } = await start()
    for (const value of [null, 0, '', {}, false]) {
      await expect(invoke('demo.ping', APP_URL, value)).rejects.toMatchObject({
        code: 'IPC_E_PAYLOAD',
      })
    }
    expect(calls).toEqual([])
  })

  it('rejects more than one argument, whatever they are', async () => {
    const { invoke, logger } = await start()
    const error = await failure(invoke('demo.echo', APP_URL, { text: 'x' }, { text: 'y' }))
    expect(error.code).toBe('IPC_E_PAYLOAD')
    expect(error.detail).toBe('demo.echo: expected at most one argument')
    expect(logger.warn).toHaveBeenCalledWith('Rejected an IPC call with more than one argument', {
      argumentCount: 2,
      code: 'IPC_E_PAYLOAD',
      channel: 'demo.echo',
      senderId: 7,
    })
    await expect(invoke('demo.ping', APP_URL, undefined, undefined)).rejects.toMatchObject({
      code: 'IPC_E_PAYLOAD',
    })
    expect(calls).toEqual([])
  })

  it('accepts what the fixture domains declare as valid, and refuses what they declare as invalid', async () => {
    const { invoke } = await start()
    const samples = (await import('./fixtures/domains/demo')).samples
    for (const [channel, entry] of Object.entries(samples)) {
      if (!registry.invoke.has(channel)) continue
      for (const valid of entry.valid) {
        const args = valid === undefined ? [] : [valid]
        // A valid request may still fail further in (that is another test), but never as a payload.
        const outcome = await invoke(channel, APP_URL, ...args).then(
          () => 'ok',
          (error: unknown) => decodeIpcError(error)?.code,
        )
        expect(outcome, `${channel} valid ${JSON.stringify(valid)}`).not.toBe('IPC_E_PAYLOAD')
      }
      for (const invalid of entry.invalid) {
        const args = invalid === undefined ? [] : [invalid]
        await expect(
          invoke(channel, APP_URL, ...args),
          `${channel} invalid ${JSON.stringify(invalid)}`,
        ).rejects.toMatchObject({
          code: 'IPC_E_PAYLOAD',
        })
      }
    }
  })
})

describe('a handler that fails', () => {
  it('has an unexpected error masked (IPC_E_HANDLER), and keeps the original in the log', async () => {
    const { invoke, logger } = await start()
    const error = await failure(invoke('demo.run', APP_URL, { mode: 'plain' }))

    expect(error.code).toBe('IPC_E_HANDLER')
    expect(error.detail).toBe('the handler failed')
    // Nothing of the original (a path, here) reaches the renderer ...
    expect(error.message).not.toMatch(/secret|Users|boom/)
    // ... but it is kept for the developer, as the cause and in the log.
    expect(error.cause).toBeInstanceOf(Error)
    expect(logger.error).toHaveBeenCalledExactlyOnceWith('An IPC handler failed unexpectedly', {
      code: 'IPC_E_HANDLER',
      channel: 'demo.run',
      senderId: 7,
      err: error.cause,
    })
    expect((logger.error.mock.calls[0]?.[1]?.['err'] as Error).message).toMatch(/plain boom/)
  })

  it('lets an error with a registered code through, because the UI acts on it', async () => {
    const { invoke, logger } = await start()
    const error = await failure(invoke('demo.run', APP_URL, { mode: 'coded' }))

    expect(error.code).toBe('CAP_E_DISK')
    expect(error.detail).toBe('ENOSPC at chunk 42')
    expect(decodeIpcError(error)).toEqual({ code: 'CAP_E_DISK', message: 'ENOSPC at chunk 42' })
    expect(logger.error).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledWith('An IPC handler failed with an error code', {
      code: 'CAP_E_DISK',
      channel: 'demo.run',
      senderId: 7,
      err: error.cause,
    })
  })

  it('masks a code that is not in the registry', async () => {
    const { invoke } = await start()
    const error = await failure(invoke('demo.run', APP_URL, { mode: 'unregistered' }))
    expect(error.code).toBe('IPC_E_HANDLER')
    expect(error.message).not.toContain('ZZZ_E_UNKNOWN')
  })

  it('lets an IpcError thrown by the handler through unchanged', async () => {
    const { invoke, logger } = await start()
    const error = await failure(invoke('demo.run', APP_URL, { mode: 'ipc' }))
    expect(error.code).toBe('IPC_E_PAYLOAD')
    expect(error.detail).toBe('demo.run: rejected by the handler')
    expect(logger.warn).toHaveBeenCalledWith('An IPC handler failed with an error code', {
      code: 'IPC_E_PAYLOAD',
      channel: 'demo.run',
      senderId: 7,
      err: error,
    })
  })

  it('masks a thrown value that is not an Error', async () => {
    const { invoke } = await start()
    const error = await failure(invoke('demo.run', APP_URL, { mode: 'string' }))
    expect(error.code).toBe('IPC_E_HANDLER')
    expect(error.message).not.toContain('a string')
  })

  it('does not repeat the code when the message already starts with it, and caps long messages', async () => {
    const contract = defineContract({
      invoke: { 'x.run': { request: z.void(), response: z.void() } },
    })
    let thrown: Error = new Error('x')
    const { invoke } = await start({
      registry: buildRegistry({ './x.ts': contract }),
      handlerFiles: {
        './handlers/x.ts': () =>
          Promise.resolve({
            default: defineHandlers(contract, {
              'x.run': () => {
                throw thrown
              },
            }),
          }),
      },
    })

    thrown = Object.assign(new Error('CAP_E_DISK: already prefixed'), { code: 'CAP_E_DISK' })
    expect((await failure(invoke('x.run', APP_URL))).message).toBe('CAP_E_DISK: already prefixed')

    thrown = Object.assign(new Error('y'.repeat(2000)), { code: 'CAP_E_DISK' })
    expect((await failure(invoke('x.run', APP_URL))).detail).toHaveLength(500)

    thrown = Object.assign(new Error(''), { code: 'CAP_E_DISK' })
    expect((await failure(invoke('x.run', APP_URL))).message).toBe('CAP_E_DISK: ')
  })

  it('lets a KeyrecError (src/shared/errors.ts) through with its code and message', async () => {
    const contract = defineContract({
      invoke: { 'x.run': { request: z.void(), response: z.void() } },
    })
    let thrown: Error = new Error('x')
    const { invoke, logger } = await start({
      registry: buildRegistry({ './x.ts': contract }),
      handlerFiles: {
        './handlers/x.ts': () =>
          Promise.resolve({
            default: defineHandlers(contract, {
              'x.run': () => {
                throw thrown
              },
            }),
          }),
      },
    })

    thrown = new KeyrecError('CAP_E_DISK', 'ENOSPC at chunk 42', { details: { chunk: 42 } })
    const withDetail = await failure(invoke('x.run', APP_URL))
    expect(withDetail.code).toBe('CAP_E_DISK')
    expect(withDetail.detail).toBe('ENOSPC at chunk 42')
    expect(decodeIpcError(withDetail)).toEqual({
      code: 'CAP_E_DISK',
      message: 'ENOSPC at chunk 42',
    })
    // The structured details are for the log, not for the renderer.
    expect(withDetail.message).not.toContain('chunk: 42')
    expect(logger.warn).toHaveBeenCalledWith('An IPC handler failed with an error code', {
      code: 'CAP_E_DISK',
      channel: 'x.run',
      senderId: 7,
      err: thrown,
    })

    // Without a message the registry's own text is the message.
    thrown = new KeyrecError('TRX_E_MODEL_MISSING')
    const byDefault = await failure(invoke('x.run', APP_URL))
    expect(byDefault.code).toBe('TRX_E_MODEL_MISSING')
    expect(byDefault.detail).toBe(thrown.message)
    expect(byDefault.detail.length).toBeGreaterThan(0)
  })
})

describe('a handler that returns the wrong thing (IPC_E_RESPONSE)', () => {
  it('is rejected, logged with the paths only, and the value never leaves main', async () => {
    const { invoke, logger } = await start()
    const error = await failure(invoke('demo.run', APP_URL, { mode: 'bad-response' }))

    expect(error.code).toBe('IPC_E_RESPONSE')
    expect(error.detail).toBe('demo.run: the handler returned an invalid response')
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      'An IPC handler returned something that does not match its response schema',
      {
        code: 'IPC_E_RESPONSE',
        channel: 'demo.run',
        senderId: 7,
        issues: [{ path: 'ok', code: 'invalid_value' }],
      },
    )
  })
})

describe('a channel without a handler (IPC_E_NO_HANDLER)', () => {
  it('answers a trusted caller with IPC_E_NO_HANDLER', async () => {
    const { invoke } = await start()
    for (const channel of ['media.list', 'tools.version']) {
      const error = await failure(invoke(channel, APP_URL))
      expect(error.code).toBe('IPC_E_NO_HANDLER')
      expect(error.detail).toBe(`${channel} has no handler`)
    }
  })

  it('still checks the payload first: a bad request is IPC_E_PAYLOAD', async () => {
    const { invoke } = await start()
    await expect(invoke('media.list', APP_URL, 5)).rejects.toMatchObject({ code: 'IPC_E_PAYLOAD' })
  })
})

describe('loadHandlers', () => {
  const files = (name: string, exported: unknown): HandlerFiles => ({
    [`./handlers/${name}.ts`]: () => Promise.resolve(exported),
  })

  it('collects the handlers of every file by channel', async () => {
    const handlers = await loadHandlers(handlerFiles, registry)
    expect([...handlers.keys()].sort()).toEqual(['demo.echo', 'demo.ping', 'demo.run'])
    expect(await loadHandlers({}, registry)).toEqual(new Map())
  })

  it('rejects a handler file with no contract of that name', async () => {
    await expect(loadHandlers(files('ghost', { default: {} }), registry)).rejects.toThrow(
      /\.\/handlers\/ghost\.ts: there is no contract src\/shared\/ipc\/ghost\.ts/,
    )
  })

  it('rejects a file that does not default-export defineHandlers(...)', async () => {
    for (const exported of [
      {},
      { default: {} },
      { default: { handlers: {} } },
      { default: 5 },
      undefined,
    ]) {
      await expect(loadHandlers(files('demo', exported), registry)).rejects.toThrow(
        /\.\/handlers\/demo\.ts: the default export must be defineHandlers\(contract/,
      )
    }
  })

  it('rejects a handler for a channel the contract does not declare, or declares for an event or another domain', async () => {
    const set = (channel: string): unknown => ({
      default: { kind: 'ipc-handlers', handlers: { [channel]: () => undefined } },
    })
    for (const channel of ['demo.nope', 'demo.tick', 'media.list', 'x']) {
      await expect(loadHandlers(files('demo', set(channel)), registry), channel).rejects.toThrow(
        new RegExp(`"${channel}" is not an invoke channel of the "demo" contract`),
      )
    }
  })

  it('names the file when its module fails to load, and keeps the cause', async () => {
    const cause = new Error('Cannot find module ../services/settings')
    const failing: HandlerFiles = { './handlers/demo.ts': () => Promise.reject(cause) }
    const error: unknown = await loadHandlers(failing, registry).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe('./handlers/demo.ts: the handler module failed to load')
    expect((error as Error).cause).toBe(cause)
  })

  it('loads files one after the other, in name order', async () => {
    const order: string[] = []
    const track =
      (name: string): (() => Promise<unknown>) =>
      async () => {
        order.push(`start ${name}`)
        await Promise.resolve()
        order.push(`end ${name}`)
        return { default: { kind: 'ipc-handlers', handlers: {} } }
      }
    await loadHandlers(
      { './handlers/media-tools.ts': track('media-tools'), './handlers/demo.ts': track('demo') },
      registry,
    )
    expect(order).toEqual(['start demo', 'end demo', 'start media-tools', 'end media-tools'])
  })
})

describe('createOriginCheck and defaultTrustedOrigins', () => {
  it('matches scheme, host and port, not the path', () => {
    const isTrusted = createOriginCheck(['app://keyrec', 'http://localhost:5173'])
    expect(isTrusted('app://keyrec/index.html')).toBe(true)
    expect(isTrusted('http://localhost:5173/a/b?c#d')).toBe(true)
    expect(isTrusted('http://LOCALHOST:5173/')).toBe(true)
    expect(isTrusted('https://localhost:5173/')).toBe(false)
    expect(isTrusted('http://localhost/')).toBe(false)
    expect(isTrusted('http://localhost:5173@evil.test/')).toBe(false)
    expect(createOriginCheck(['http://localhost:80'])('http://localhost/x')).toBe(true)
  })

  it('never matches a value that is not a URL string', () => {
    const isTrusted = createOriginCheck([APP_ORIGIN])
    for (const value of [undefined, null, '', 'keyrec', '//keyrec/index.html', '/index.html']) {
      expect(isTrusted(value), String(value)).toBe(false)
    }
  })

  it('refuses to be configured with something that is not a bare origin', () => {
    for (const origin of [
      '',
      'keyrec',
      'localhost:5173',
      'app://keyrec/index.html',
      'app://keyrec?x=1',
      'app://keyrec#x',
      'app://user@keyrec',
      'file:///C:/app',
      'about:blank',
      'data:text/plain,x',
    ]) {
      expect(() => createOriginCheck([origin]), origin).toThrow(TypeError)
    }
    expect(() => createOriginCheck([])).not.toThrow()
    expect(createOriginCheck([])(APP_URL)).toBe(false)
  })

  it('trusts the app origin, plus the dev server address it is given, and nothing else', () => {
    expect(defaultTrustedOrigins('')).toEqual([APP_ORIGIN])
    expect(defaultTrustedOrigins('http://localhost:5173')).toEqual([
      APP_ORIGIN,
      'http://localhost:5173',
    ])
    // Only scheme, host and port are kept.
    expect(defaultTrustedOrigins('https://127.0.0.1:3000/some/path?q=1')).toEqual([
      APP_ORIGIN,
      'https://127.0.0.1:3000',
    ])
    expect(defaultTrustedOrigins('not a url')).toEqual([APP_ORIGIN])
  })

  it('takes the dev server address from currentDevServerUrl() (ARCH-08) by default', () => {
    protocol.devServerUrl = 'http://localhost:5199/'
    expect(defaultTrustedOrigins()).toEqual([APP_ORIGIN, 'http://localhost:5199'])
    // A production build has none: the address is undefined, whatever the environment says.
    protocol.devServerUrl = undefined
    expect(defaultTrustedOrigins()).toEqual([APP_ORIGIN])
    protocol.devServerUrl = ''
    expect(defaultTrustedOrigins()).toEqual([APP_ORIGIN])
  })
})

describe('events (main to renderer)', () => {
  interface FakeWindow extends WebContentsLike {
    send: ReturnType<typeof vi.fn<WebContentsLike['send']>>
  }
  function createWindow(url: string, overrides: Partial<FakeWindow> = {}): FakeWindow {
    return {
      id: 1,
      isDestroyed: () => false,
      getURL: () => url,
      send: vi.fn<WebContentsLike['send']>(),
      ...overrides,
    }
  }

  it('sends the parsed payload to every live app window and counts them', async () => {
    const a = createWindow(APP_URL)
    const b = createWindow('app://keyrec/capture.html')
    const { router, logger } = await start({ windows: () => [a, b] })

    expect(router.broadcast('demo.tick', { n: 3 })).toBe(2)
    expect(a.send).toHaveBeenCalledExactlyOnceWith('demo.tick', { n: 3 })
    expect(b.send).toHaveBeenCalledExactlyOnceWith('demo.tick', { n: 3 })
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('skips a destroyed window and a window that shows something else', async () => {
    const alive = createWindow(APP_URL)
    const destroyed = createWindow(APP_URL, { isDestroyed: () => true })
    const foreign = createWindow('https://example.com/')
    const blank = createWindow('')
    const { router } = await start({ windows: () => [destroyed, foreign, alive, blank] })

    expect(router.broadcast('demo.tick', { n: 1 })).toBe(1)
    expect(alive.send).toHaveBeenCalledOnce()
    for (const skipped of [destroyed, foreign, blank]) expect(skipped.send).not.toHaveBeenCalled()
  })

  it('sends a void payload as undefined', async () => {
    const a = createWindow(APP_URL)
    const { router } = await start({ windows: () => [a] })
    expect(router.broadcast('demo.reset', undefined)).toBe(1)
    expect(a.send).toHaveBeenCalledWith('demo.reset', undefined)
  })

  it('does not throw for an invalid payload: it logs IPC_E_EVENT, sends nothing and returns 0', async () => {
    const a = createWindow(APP_URL)
    const { router, logger } = await start({ windows: () => [a] })

    expect(router.broadcast('demo.tick', { n: 'SECRET' })).toBe(0)
    expect(router.broadcast('demo.tick', { n: 1, extra: true })).toBe(0)
    expect(router.broadcast('demo.reset', 1)).toBe(0)
    expect(a.send).not.toHaveBeenCalled()
    expect(logger.error).toHaveBeenNthCalledWith(
      1,
      'Refused to send an IPC event whose payload does not match its schema',
      {
        code: 'IPC_E_EVENT',
        channel: 'demo.tick',
        issues: [{ path: 'n', code: 'invalid_type' }],
      },
    )
    expect(logger.error).toHaveBeenCalledTimes(3)
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('SECRET')
  })

  it('does not send on a channel that is not an event, even if it is an invoke channel', async () => {
    const a = createWindow(APP_URL)
    const { router, logger } = await start({ windows: () => [a] })
    expect(router.broadcast('demo.echo', { text: 'x' })).toBe(0)
    expect(router.broadcast('nothing.here', 1)).toBe(0)
    expect(a.send).not.toHaveBeenCalled()
    expect(logger.error).toHaveBeenCalledWith(
      'Refused to send an IPC event that no contract declares',
      {
        code: 'IPC_E_EVENT',
        channel: 'demo.echo',
      },
    )
    expect(logger.error).toHaveBeenCalledTimes(2)
  })

  it('goes on to the next window when one cannot be reached', async () => {
    const broken = createWindow(APP_URL, {
      send: vi.fn<WebContentsLike['send']>(() => {
        throw new Error('Object has been destroyed')
      }),
    })
    const throwsOnUrl = createWindow(APP_URL, {
      getURL: () => {
        throw new Error('Object has been destroyed')
      },
    })
    const fine = createWindow(APP_URL)
    const { router, logger } = await start({ windows: () => [broken, throwsOnUrl, fine] })

    expect(router.broadcast('demo.tick', { n: 1 })).toBe(1)
    expect(fine.send).toHaveBeenCalledOnce()
    expect(logger.warn).toHaveBeenCalledWith('Could not deliver an IPC event to a window', {
      code: 'IPC_E_EVENT',
      channel: 'demo.tick',
      err: expect.any(Error) as unknown,
    })
    expect(logger.warn).toHaveBeenCalledTimes(2)
  })

  it('sendTo reaches one window, under the same rules', async () => {
    const target = createWindow(APP_URL)
    const other = createWindow(APP_URL)
    const { router, logger } = await start({ windows: () => [target, other] })

    expect(router.sendTo(target, 'media.progress', 50)).toBe(1)
    expect(target.send).toHaveBeenCalledExactlyOnceWith('media.progress', 50)
    expect(other.send).not.toHaveBeenCalled()

    expect(router.sendTo(target, 'media.progress', 101)).toBe(0)
    expect(router.sendTo(createWindow('https://example.com/'), 'media.progress', 5)).toBe(0)
    expect(
      router.sendTo(createWindow(APP_URL, { isDestroyed: () => true }), 'media.progress', 5),
    ).toBe(0)
    expect(target.send).toHaveBeenCalledOnce()
    expect(logger.error).toHaveBeenCalledTimes(1)
  })

  it('is reachable from services through emit and emitTo, while the router runs', async () => {
    const a = createWindow(APP_URL)
    const { router } = await start({ windows: () => [a] })
    // The typed signatures only know the events of the real domains, and there are none yet.
    const untypedEmit = emit as unknown as (channel: string, payload: unknown) => number
    const untypedEmitTo = emitTo as unknown as (
      target: WebContentsLike,
      channel: string,
      payload: unknown,
    ) => number

    expect(untypedEmit('demo.tick', { n: 9 })).toBe(1)
    expect(untypedEmitTo(a, 'demo.tick', { n: 10 })).toBe(1)
    expect(a.send.mock.calls).toEqual([
      ['demo.tick', { n: 9 }],
      ['demo.tick', { n: 10 }],
    ])

    // After dispose a default emitter answers: it validates against the real registry, which has
    // no `demo` domain, and reaches no window.
    router.dispose()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(untypedEmit('demo.tick', { n: 11 })).toBe(0)
    expect(a.send).toHaveBeenCalledTimes(2)
    expect(consoleError).toHaveBeenCalledOnce()
  })

  it('does not mix up the emitters of two routers: the newest started one answers emit', async () => {
    const first = createWindow(APP_URL)
    const second = createWindow(APP_URL)
    const one = await start({ windows: () => [first] })
    const two = await start({ windows: () => [second] })
    const untypedEmit = emit as unknown as (channel: string, payload: unknown) => number

    untypedEmit('demo.tick', { n: 1 })
    expect(second.send).toHaveBeenCalledOnce()
    expect(first.send).not.toHaveBeenCalled()

    // Disposing the older router must not take the newer one's emitter away.
    one.router.dispose()
    untypedEmit('demo.tick', { n: 2 })
    expect(second.send).toHaveBeenCalledTimes(2)
    two.router.dispose()
  })
})

describe('the default logger', () => {
  it('writes to the console, with an `ipc` prefix, when no logger is given', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    consoleIpcLogger.warn('a warning', { code: 'IPC_E_SENDER' })
    consoleIpcLogger.warn('a warning without fields')
    consoleIpcLogger.error('an error', { code: 'IPC_E_EVENT' })
    consoleIpcLogger.error('an error without fields')

    expect(warn.mock.calls).toEqual([
      ['[keyrec:ipc] a warning', { code: 'IPC_E_SENDER' }],
      ['[keyrec:ipc] a warning without fields', {}],
    ])
    expect(error.mock.calls).toEqual([
      ['[keyrec:ipc] an error', { code: 'IPC_E_EVENT' }],
      ['[keyrec:ipc] an error without fields', {}],
    ])
  })

  it('is what a router uses when it is given none', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const fake = createFakeIpc()
    const router = await startIpcRouter({
      registry,
      handlerFiles,
      ipc: fake.ipc,
      trustedOrigins: [APP_ORIGIN],
    })
    started.push(router)
    // The startup warning about the channels without a handler.
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      '[keyrec:ipc] Some IPC channels have a contract but no handler',
      { code: 'IPC_E_NO_HANDLER', channels: ['media.list', 'tools.version'] },
    )
  })
})

describe('registry given to the router', () => {
  it('serves a registry of its own, so tests and tools do not depend on the real domains', async () => {
    const contract = defineContract({
      invoke: { 'only.one': { request: z.string(), response: z.string() } },
    })
    const handlers = defineHandlers(contract, { 'only.one': (text) => text.toUpperCase() })
    const own: Registry = buildRegistry({ './only.ts': contract })
    const { invoke, router } = await start({
      registry: own,
      handlerFiles: { './handlers/only.ts': () => Promise.resolve({ default: handlers }) },
    })
    expect(router.channels).toEqual(['only.one'])
    await expect(invoke('only.one', APP_URL, 'abc')).resolves.toBe('ABC')
    await expect(invoke('demo.echo', APP_URL, { text: 'x' })).rejects.toThrow(
      /No handler registered/,
    )
  })
})
