import { describe, expect, it, vi } from 'vitest'
import { KeyrecError } from '../../../shared/errors'
import { buildRegistry, decodeIpcError, isHandlerSet } from '../../../shared/ipc/core'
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
  BrowserWindow: { getAllWindows: vi.fn(() => []), fromWebContents: vi.fn(() => null) },
  webContents: { fromId: vi.fn(() => undefined) },
  dialog: { showOpenDialog: vi.fn(() => Promise.resolve({ canceled: true, filePaths: [] })) },
}))

const { service, downloader } = vi.hoisted(() => ({
  service: {
    start: vi.fn(() => Promise.resolve({ jobId: 'job-1' })),
    cancel: vi.fn(() => Promise.resolve()),
    list: vi.fn(() => []),
    get: vi.fn(() => Promise.resolve(null)),
    export: vi.fn(() => Promise.resolve(['/x/transcript.srt', '/x/transcript.vtt'])),
  },
  downloader: {
    list: vi.fn(() => Promise.resolve([])),
    get: vi.fn((): Promise<unknown> => Promise.resolve({ name: 'base' })),
    download: vi.fn(() => Promise.resolve()),
    cancel: vi.fn(() => Promise.resolve()),
    delete: vi.fn(() => Promise.resolve()),
    space: vi.fn(() => Promise.resolve({ requiredBytes: 100, freeBytes: 1000, drive: 'C:' })),
  },
}))
vi.mock('../../transcription/service', () => ({ getTranscriptionService: () => service }))
vi.mock('../../models/downloader', () => ({ getModelDownloader: () => downloader }))

// The handlers of the `trx` domain (TRX-10), over a mocked TranscriptionService and model
// downloader: every channel is covered, delegates, and keeps the router's checks.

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

describe('the handlers of the trx domain (TRX-10)', () => {
  it('are the default export of defineHandlers, as the router expects', () => {
    expect(isHandlerSet(handlers)).toBe(true)
  })

  it('cover every invoke channel of the contract, and no other', () => {
    expect(Object.keys(handlers.handlers).sort()).toEqual([...channels].sort())
    expect(channels).toHaveLength(10)
  })

  it('load through the router without a complaint', async () => {
    const loaded = await loadHandlers(handlerFiles, registry)
    expect([...loaded.keys()].sort()).toEqual([...channels].sort())
    const { warn, error, registered } = await withRouter(() => Promise.resolve())
    expect(registered).toEqual(channels)
    expect(warn).toEqual([])
    expect(error).toEqual([])
  })

  it('answer every valid call from an app page through the service and the downloader', async () => {
    await withRouter(async (call) => {
      for (const channel of channels) {
        const result = await call(channel, APP_PAGE, ...validCall(channel)).then(
          (value) => ({ ok: true, value }),
          (failure: unknown) => ({ ok: false, value: decodeIpcError(failure) }),
        )
        expect(result, channel).toMatchObject({ ok: true })
      }
    })
    expect(service.start).toHaveBeenCalledWith(validCall('trx.start')[0])
    expect(service.cancel).toHaveBeenCalledWith(expect.any(String))
    expect(service.export).toHaveBeenCalledWith(expect.any(String), ['srt', 'vtt'])
    expect(downloader.download).toHaveBeenCalledWith('base')
    expect(downloader.cancel).toHaveBeenCalledWith('base')
    expect(downloader.delete).toHaveBeenCalledWith('tiny.en-q5_1')
    expect(downloader.space).toHaveBeenCalledWith('tiny')
  })

  it('refuse a model the manifest does not list with TRX_E_MODEL_MISSING', async () => {
    downloader.get.mockResolvedValueOnce(undefined)
    await withRouter(async (call) => {
      expect(await codeOf(call('models.download', APP_PAGE, { name: 'base' }))).toBe(
        'TRX_E_MODEL_MISSING',
      )
    })
  })

  it('pass the codes of the service on', async () => {
    service.start.mockRejectedValueOnce(new KeyrecError('TRX_E_MODEL_MISSING'))
    await withRouter(async (call) => {
      expect(await codeOf(call('trx.start', APP_PAGE, ...validCall('trx.start')))).toBe(
        'TRX_E_MODEL_MISSING',
      )
    })
  })

  it('still check the request first, and the sender before that', async () => {
    await withRouter(async (call) => {
      for (const channel of channels) {
        expect(await codeOf(call(channel, APP_PAGE, ...invalidCall(channel))), channel).toBe(
          'IPC_E_PAYLOAD',
        )
        expect(await codeOf(call(channel, FOREIGN_PAGE, ...validCall(channel))), channel).toBe(
          'IPC_E_SENDER',
        )
      }
    })
  })
})
