import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary.
const electron = vi.hoisted(() => {
  type QuitEvent = { preventDefault: () => void }
  const listeners = new Map<string, (event: QuitEvent) => void>()
  return {
    listeners,
    app: {
      isPackaged: false,
      whenReady: vi.fn<() => Promise<void>>(),
      on: vi.fn((name: string, listener: (event: QuitEvent) => void) => {
        listeners.set(name, listener)
      }),
      exit: vi.fn<(code: number) => void>(),
    },
    dialog: { showErrorBox: vi.fn<(title: string, content: string) => void>() },
    ipcMain: {
      handle: vi.fn<(channel: string, listener: unknown) => void>(),
      removeHandler: vi.fn<(channel: string) => void>(),
    },
    BrowserWindow: { getAllWindows: vi.fn<() => unknown[]>(() => []) },
  }
})

vi.mock('electron', () => ({
  app: electron.app,
  dialog: electron.dialog,
  ipcMain: electron.ipcMain,
  BrowserWindow: electron.BrowserWindow,
}))

import { collectModules, runLifecycle } from '../../../src/main/lifecycle'
import { defaultHub } from '../../../src/main/log'
import { MemorySink } from '../../../src/main/log/sinks'
import ipcModule from '../../../src/main/modules/ipc'
import type { InvokeEventLike } from '../../../src/main/ipc/router'
import { registry } from '../../../src/shared/ipc'

// The module is the only wiring ARCH-06 needs in main: src/main/index.ts finds it by its glob.
// These tests run it with the real registry and the real (lazy) handler glob, so they hold
// whatever domains and handlers exist when they run.

const channelCount = registry.invoke.size

beforeEach(() => {
  electron.listeners.clear()
  electron.app.isPackaged = false
  electron.app.whenReady.mockReset().mockResolvedValue(undefined)
  electron.app.on.mockClear()
  electron.app.exit.mockReset()
  electron.dialog.showErrorBox.mockReset()
  electron.ipcMain.handle.mockReset()
  electron.ipcMain.removeHandler.mockReset()
  // The router warns about a contract whose handler file does not exist yet.
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(async () => {
  await ipcModule.dispose?.()
  vi.restoreAllMocks()
})

// The first test of each block pays for cold work that the default 5 s does not cover once the
// whole suite runs (dozens of forks on Windows, with the virus scanner reading every file a fork
// opens): `ready` imports every handler file through the lazy glob. It is quick once warm, so the
// blocks get the integration project's 30 s instead of the default.
describe('the ipc module', { timeout: 30_000 }, () => {
  it('is a valid main module that registers in `ready` and cleans up in `dispose`', () => {
    const [module] = collectModules({ './modules/ipc.ts': { default: ipcModule } })
    expect(module?.name).toBe('ipc')
    expect(typeof ipcModule.ready).toBe('function')
    expect(typeof ipcModule.dispose).toBe('function')
    // Handlers exist before any window loads: nothing waits for `start`.
    expect(ipcModule.init).toBeUndefined()
    expect(ipcModule.start).toBeUndefined()
  })

  it('registers a handler per invoke channel when `ready` runs, and awaits it', async () => {
    await ipcModule.ready?.()
    expect(electron.ipcMain.handle).toHaveBeenCalledTimes(channelCount)
    expect(electron.ipcMain.handle.mock.calls.map(([channel]) => channel)).toEqual([
      ...registry.invoke.keys(),
    ])
    expect(electron.ipcMain.removeHandler).not.toHaveBeenCalled()
  })

  it('removes every handler in `dispose`, once, and survives a dispose before `ready`', async () => {
    await ipcModule.dispose?.()
    expect(electron.ipcMain.removeHandler).not.toHaveBeenCalled()

    await ipcModule.ready?.()
    await ipcModule.dispose?.()
    expect(electron.ipcMain.removeHandler).toHaveBeenCalledTimes(channelCount)
    await ipcModule.dispose?.()
    expect(electron.ipcMain.removeHandler).toHaveBeenCalledTimes(channelCount)
  })

  // The `log` domain (ARCH-20) is the first real domain: its contract is src/shared/ipc/log.ts and
  // its handler src/main/ipc/handlers/log.ts. Neither was registered anywhere, so this is also the
  // proof that a domain needs no edit to the core: the glob found both.
  describe.skipIf(!registry.invoke.has('log.rendererError'))('with the real log domain', () => {
    const appPage: InvokeEventLike = {
      sender: { id: 5 },
      senderFrame: { url: 'app://keyrec/index.html' },
    }
    const report = { kind: 'error', name: 'TypeError', message: 'x is not a function' }

    type Listener = (event: InvokeEventLike, ...args: unknown[]) => Promise<unknown>
    function listenerFor(channel: string): Listener {
      const call = electron.ipcMain.handle.mock.calls.find(([name]) => name === channel)
      if (call === undefined) throw new Error(`nothing registered for ${channel}`)
      return call[1] as Listener
    }

    async function withRecords(run: () => Promise<void>): Promise<MemorySink['records']> {
      const sink = new MemorySink()
      const detach = defaultHub.addSink(sink)
      try {
        await ipcModule.ready?.()
        await run()
      } finally {
        detach()
      }
      return sink.records
    }

    it('serves the handler that the lazy glob found, to a page of the app', async () => {
      const records = await withRecords(async () => {
        await expect(listenerFor('log.rendererError')(appPage, report)).resolves.toBeUndefined()
      })
      // The handler passed the report on to the renderer-error intake of the logger.
      expect(records).toContainEqual(
        expect.objectContaining({ scope: 'renderer', level: 'error' }) as unknown,
      )
    })

    it('logs a call from another origin as IPC_E_SENDER, in the ipc scope, and runs nothing', async () => {
      const records = await withRecords(async () => {
        const foreign = { sender: { id: 9 }, senderFrame: { url: 'https://evil.test/page' } }
        await expect(listenerFor('log.rendererError')(foreign, report)).rejects.toMatchObject({
          code: 'IPC_E_SENDER',
        })
      })
      expect(records).toContainEqual(
        expect.objectContaining({
          scope: 'ipc',
          level: 'warn',
          code: 'IPC_E_SENDER',
          msg: 'Rejected an IPC call from a frame that is not an app page',
          data: expect.objectContaining({
            channel: 'log.rendererError',
            origin: 'https://evil.test',
            senderId: 9,
          }) as unknown,
        }) as unknown,
      )
      expect(records.some((record) => record.scope === 'renderer')).toBe(false)
    })

    it('logs an invalid report as IPC_E_PAYLOAD, with the failing path and no value', async () => {
      const records = await withRecords(async () => {
        await expect(
          listenerFor('log.rendererError')(appPage, { ...report, kind: 'SECRET-KIND' }),
        ).rejects.toMatchObject({ code: 'IPC_E_PAYLOAD' })
      })
      expect(records).toContainEqual(
        expect.objectContaining({
          scope: 'ipc',
          level: 'warn',
          code: 'IPC_E_PAYLOAD',
          data: expect.objectContaining({
            channel: 'log.rendererError',
            issues: [{ path: 'kind', code: 'invalid_value' }],
          }) as unknown,
        }) as unknown,
      )
      expect(JSON.stringify(records)).not.toContain('SECRET-KIND')
    })
  })

  it('runs through the app lifecycle: handlers before the windows, removed on quit', async () => {
    const calls: string[] = []
    electron.ipcMain.handle.mockImplementation(() => void calls.push('handle'))
    electron.ipcMain.removeHandler.mockImplementation(() => void calls.push('removeHandler'))

    await runLifecycle({
      './modules/ipc.ts': { default: ipcModule },
      './modules/window.ts': {
        default: { name: 'window', start: () => void calls.push('window opens') },
      },
    })
    expect(electron.app.exit).not.toHaveBeenCalled()
    const opened = calls.indexOf('window opens')
    expect(calls.filter((call) => call === 'handle')).toHaveLength(channelCount)
    expect(calls.lastIndexOf('handle')).toBeLessThan(opened === -1 ? Infinity : opened)

    const listener = electron.listeners.get('will-quit')
    expect(listener).toBeDefined()
    listener?.({ preventDefault: () => undefined })
    await vi.waitFor(() => {
      expect(electron.app.exit).toHaveBeenCalledExactlyOnceWith(0)
    })
    expect(calls.filter((call) => call === 'removeHandler')).toHaveLength(channelCount)
  })
})
