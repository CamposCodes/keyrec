import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  installRendererErrorForwarding,
  KeyrecError,
  type RendererErrorForwarder,
  type RendererErrorReport,
} from '../../../src/shared/errors'
import {
  buildRegistry,
  decodeIpcError,
  expectedApiKeys,
  type Registry,
} from '../../../src/shared/ipc/core'
import { contract } from '../../../src/shared/ipc/log'

// Integration test for FR-12 (docs/plan/05 section 4.2): a renderer error is forwarded to the log.
// Everything between the renderer and the file is the real thing: the forwarder of the renderer,
// the ARCH-06 router (sender check, schema check, response check) with the real `log` handler file,
// the logger with its redaction and rate limit, and a rotating file on disk. Only Electron's
// `ipcMain` and `ipcRenderer` are replaced, by a pair of functions that clone what they carry the
// way IPC does.

vi.mock('electron', () => ({
  app: {},
  ipcMain: {},
  BrowserWindow: { getAllWindows: (): unknown[] => [] },
}))

import {
  startIpcRouter,
  type InvokeEventLike,
  type IpcMainLike,
  type IpcRouter,
} from '../../../src/main/ipc/router'
import type { DiagnosticsApp, DiagnosticsProcess } from '../../../src/main/log/diagnostics'
import { defaultHub } from '../../../src/main/log/logger'
import { startLogging, type LoggingHandle } from '../../../src/main/log/start'
import type { LogRecord } from '../../../src/main/log/types'

type Listener = (event: InvokeEventLike, ...args: unknown[]) => Promise<unknown>

const APP_PAGE = 'app://keyrec/index.html'
const SENDER_ID = 7

/** `ipcMain` and `ipcRenderer.invoke` as far as the router can tell. */
function fakeIpc() {
  const listeners = new Map<string, Listener>()
  const ipc: IpcMainLike = {
    handle: (channel, listener) => {
      listeners.set(channel, listener)
    },
    removeHandler: (channel) => {
      listeners.delete(channel)
    },
  }
  const invoke = async (
    channel: string,
    senderUrl: string,
    ...args: unknown[]
  ): Promise<unknown> => {
    const listener = listeners.get(channel)
    if (listener === undefined) throw new Error(`No handler registered for '${channel}'`)
    // Arguments cross the process boundary by structured clone, so anything that is not plain data
    // would not survive. The event carries the sender, as Electron's does.
    return listener(
      { sender: { id: SENDER_ID }, senderFrame: { url: senderUrl } },
      ...structuredClone(args),
    )
  }
  return { ipc, invoke }
}

let dir: string
let logging: LoggingHandle | undefined
let router: IpcRouter | undefined
let registry: Registry
let invoke: ReturnType<typeof fakeIpc>['invoke']
let rendererWindow: EventTarget
let forwarder: RendererErrorForwarder
/** The `invoke` calls of the forwarder, so that a test can wait for them. */
let inFlight: Promise<unknown>[]

const logFile = (): string => join(dir, 'logs', 'keyrec.log')

function records(): LogRecord[] {
  return readFileSync(logFile(), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as LogRecord)
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'keyrec-integration-'))
  vi.spyOn(console, 'error').mockImplementation(() => undefined)

  logging = startLogging({
    logsDir: join(dir, 'logs'),
    level: 'info',
    console: false,
    app: new EventEmitter() as unknown as DiagnosticsApp,
    process: new EventEmitter() as unknown as DiagnosticsProcess,
  })

  const ipc = fakeIpc()
  invoke = ipc.invoke
  registry = buildRegistry({ './log.ts': contract })
  router = await startIpcRouter({
    registry,
    handlerFiles: { './handlers/log.ts': () => import('../../../src/main/ipc/handlers/log') },
    trustedOrigins: ['app://keyrec'],
    logger: defaultHub.logger('ipc'),
    ipc: ipc.ipc,
    windows: () => [],
  })

  // The renderer: what `window.keyrec.log.rendererError` is once the preload exists.
  inFlight = []
  rendererWindow = new EventTarget()
  forwarder = installRendererErrorForwarding(
    rendererWindow,
    (report: RendererErrorReport) => {
      const call = invoke('log.rendererError', APP_PAGE, report)
      inFlight.push(call)
      return call
    },
    { page: '/index.html' },
  )
})

afterEach(() => {
  forwarder.dispose()
  router?.dispose()
  logging?.dispose()
  router = undefined
  logging = undefined
  defaultHub.setLevel('info')
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

function raise(type: 'error' | 'unhandledrejection', fields: Record<string, unknown>): void {
  rendererWindow.dispatchEvent(Object.assign(new Event(type), fields))
}

async function settled(): Promise<void> {
  await Promise.allSettled(inFlight)
}

describe('FR-12: a renderer error is forwarded to the log', () => {
  it('writes an uncaught error with its stack, position and origin, and hides the person', async () => {
    const error = Object.assign(
      new TypeError('Cannot read properties of undefined for ann@example.com'),
      {
        stack:
          'TypeError: Cannot read properties of undefined for ann@example.com\n' +
          '    at start (/home/ann/keyrec/out/renderer/assets/index.js:10:5)',
      },
    )
    raise('error', {
      error,
      message: 'Uncaught TypeError: ...',
      filename: 'app://keyrec/assets/index.js',
      lineno: 10,
      colno: 5,
    })
    await settled()

    const record = records().find((entry) => entry.scope === 'renderer')
    expect(record).toMatchObject({
      level: 'error',
      scope: 'renderer',
      msg: 'Uncaught error in the renderer',
      err: {
        name: 'TypeError',
        message: 'Cannot read properties of undefined for <email>',
        stack: expect.stringContaining('~/keyrec/out/renderer/assets/index.js:10:5') as string,
      },
      data: {
        kind: 'error',
        source: 'app://keyrec/assets/index.js',
        line: 10,
        column: 5,
        page: '/index.html',
        webContentsId: SENDER_ID,
        url: APP_PAGE,
      },
    })
    const text = readFileSync(logFile(), 'utf8')
    expect(text).not.toContain('ann@example.com')
    expect(text).not.toContain('/home/ann')
  })

  it('carries the code of an unhandled rejection that is a KeyrecError', async () => {
    raise('unhandledrejection', { reason: new KeyrecError('CAP_E_DISK', 'ENOSPC at chunk 42') })
    await settled()

    const record = records().find((entry) => entry.scope === 'renderer')
    expect(record).toMatchObject({
      level: 'error',
      code: 'CAP_E_DISK',
      msg: 'Unhandled promise rejection in the renderer',
      err: { name: 'KeyrecError', message: 'ENOSPC at chunk 42' },
      data: { kind: 'unhandledrejection' },
    })
  })

  it('logs an error that no DOM event delivers, such as a Vue render error', async () => {
    forwarder.report('vue', new Error('render failed'), { info: 'render function' })
    await settled()

    expect(records().find((entry) => entry.scope === 'renderer')).toMatchObject({
      msg: 'Vue error in the renderer',
      err: { message: 'render failed' },
      data: { kind: 'vue', info: 'render function' },
    })
  })

  it('keeps one record per line, whatever the report contains', async () => {
    const hostile = 'line one\n{"ts":"forged","level":"info","scope":"x","msg":"forged record"}\r\n'
    forwarder.report('vue', new Error(hostile + 'x'.repeat(5_000)))
    await settled()

    const lines = readFileSync(logFile(), 'utf8').trim().split('\n')
    const parsed = lines.map((line) => JSON.parse(line) as LogRecord)
    expect(parsed.every((entry) => typeof entry.ts === 'string')).toBe(true)
    expect(parsed.filter((entry) => entry.msg === 'forged record')).toEqual([])
    expect(parsed.at(-1)?.scope).toBe('renderer')
  })

  it('refuses a call from a frame that is not an app page, and logs it with its code', async () => {
    const report: RendererErrorReport = {
      kind: 'error',
      name: 'Error',
      message: 'SECRET-TEXT-FROM-A-FOREIGN-FRAME',
    }
    const rejection: unknown = await invoke(
      'log.rendererError',
      'https://evil.example/page',
      report,
    ).then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(decodeIpcError(rejection)?.code).toBe('IPC_E_SENDER')

    const all = records()
    expect(all.find((entry) => entry.scope === 'renderer')).toBeUndefined()
    expect(all.find((entry) => entry.code === 'IPC_E_SENDER')).toMatchObject({
      level: 'warn',
      scope: 'ipc',
      data: { channel: 'log.rendererError', origin: 'https://evil.example', senderId: SENDER_ID },
    })
    // The payload of a refused call is never logged.
    expect(readFileSync(logFile(), 'utf8')).not.toContain('SECRET-TEXT')
  })

  it('refuses a malformed report from an app page, and logs it with its code', async () => {
    const rejection: unknown = await invoke('log.rendererError', APP_PAGE, {
      kind: 'console',
      name: 'Error',
      message: 'm',
    }).then(
      () => undefined,
      (error: unknown) => error,
    )
    expect(decodeIpcError(rejection)?.code).toBe('IPC_E_PAYLOAD')

    const all = records()
    expect(all.find((entry) => entry.scope === 'renderer')).toBeUndefined()
    expect(all.find((entry) => entry.code === 'IPC_E_PAYLOAD')).toMatchObject({
      level: 'warn',
      scope: 'ipc',
    })
  })

  it('answers the renderer with nothing, as the contract says', async () => {
    await expect(
      invoke('log.rendererError', APP_PAGE, { kind: 'error', name: 'Error', message: 'm' }),
    ).resolves.toBeUndefined()
  })

  it('writes an error that repeats on every frame once, not once per frame', async () => {
    // The usual runaway renderer: the same render error, over and over.
    for (let index = 0; index < 300; index += 1) {
      raise('error', {
        error: new Error('Cannot read properties of null (reading "width")'),
        filename: 'app://keyrec/assets/index.js',
        lineno: 41,
        colno: 7,
      })
    }
    await settled()

    const all = records()
    const errors = all.filter((entry) => entry.scope === 'renderer' && entry.level === 'error')
    expect(errors).toHaveLength(1)
    // Repeats cost no rate-limit budget, so there is no notice either.
    expect(all.filter((entry) => entry.level === 'warn')).toEqual([])
  })

  // Every test here reports through the app-wide intake, whose rate limit the flood leaves empty.
  // This test must stay the last one that reports an error.
  it('limits a flood, so a runaway renderer cannot fill the log', async () => {
    const started = performance.now()
    for (let index = 0; index < 300; index += 1) {
      raise('error', { error: new Error(`flood ${String(index)}`) })
    }
    await settled()
    const seconds = (performance.now() - started) / 1000

    const all = records()
    const errors = all.filter((entry) => entry.scope === 'renderer' && entry.level === 'error')
    // A burst of 30, plus what the bucket refilled (2 per second) while the loop ran.
    expect(errors.length).toBeLessThanOrEqual(30 + Math.ceil(2 * seconds) + 1)
    expect(errors.length).toBeGreaterThan(0)
    expect(
      all.filter(
        (entry) => entry.msg === 'Renderer log rate limit reached: records are being dropped',
      ),
    ).toHaveLength(1)
  })
})

describe('the log domain', () => {
  it('is reachable as window.keyrec.log.rendererError', () => {
    expect(expectedApiKeys(registry)).toEqual({ log: ['rendererError'] })
    expect(router?.channels).toEqual(['log.rendererError'])
  })
})
