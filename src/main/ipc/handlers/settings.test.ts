import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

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

import {
  loadHandlers,
  startIpcRouter,
  type HandlerFiles,
  type InvokeEventLike,
  type IpcLogger,
  type IpcMainLike,
  type IpcRouter,
} from '../router'
import { APP_ORIGIN } from '../../security/protocol'
import { createMemorySettingsService, type MemorySettings } from '../../services/settings.testkit'
import { setSettingsService } from '../../services/settings'
import { decodeIpcError, buildRegistry, isHandlerSet } from '../../../shared/ipc/core'
import * as settingsDomain from '../../../shared/ipc/settings'
import { DEFAULT_SETTINGS } from '../../../shared/settingsSchema'
import settingsHandlers from './settings'

// The handlers of the `settings` domain (STO-01), run through the real router with the real contract
// and the real service over the memory store: what a page's call goes through, minus Electron.

const registry = buildRegistry({ './settings.ts': settingsDomain.contract })
const handlerFiles: HandlerFiles = { './handlers/settings.ts': () => import('./settings') }
const FROM_PAGE: InvokeEventLike = {
  sender: { id: 3 },
  senderFrame: { url: `${APP_ORIGIN}/index.html` },
}

type Listener = (event: InvokeEventLike, ...args: unknown[]) => Promise<unknown>

interface Logger {
  warn: Mock<IpcLogger['warn']>
  error: Mock<IpcLogger['error']>
}

let router: IpcRouter
let listeners: Map<string, Listener>
let logger: Logger
let settings: MemorySettings

beforeEach(async () => {
  listeners = new Map()
  const ipc: IpcMainLike = {
    handle: (channel, listener) => {
      listeners.set(channel, listener)
    },
    removeHandler: (channel) => {
      listeners.delete(channel)
    },
  }
  logger = { warn: vi.fn<IpcLogger['warn']>(), error: vi.fn<IpcLogger['error']>() }
  settings = createMemorySettingsService()
  setSettingsService(settings.service)
  router = await startIpcRouter({
    registry,
    handlerFiles,
    trustedOrigins: [APP_ORIGIN],
    logger,
    ipc,
    windows: () => [],
  })
})

afterEach(() => {
  router.dispose()
  setSettingsService(undefined)
})

async function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
  const listener = listeners.get(channel)
  if (listener === undefined) throw new Error(`no handler for ${channel}`)
  return listener(FROM_PAGE, ...args)
}

async function failure(
  channel: string,
  ...args: unknown[]
): Promise<{ code: string; message: string }> {
  try {
    await invoke(channel, ...args)
  } catch (error) {
    const decoded = decodeIpcError(error)
    if (decoded === undefined) throw error
    return decoded
  }
  throw new Error(`${channel} did not fail`)
}

describe('the settings handlers', () => {
  it('are the default export of the handler file, and answer exactly the invoke channels of the contract', async () => {
    expect(isHandlerSet(settingsHandlers)).toBe(true)
    expect(Object.keys(settingsHandlers.handlers).sort()).toEqual(['settings.get', 'settings.set'])
    // `loadHandlers` is what the router does with the file: it checks the channels against the contract.
    const loaded = await loadHandlers(handlerFiles, registry)
    expect([...loaded.keys()].sort()).toEqual(['settings.get', 'settings.set'])
  })

  it('register every channel with the router, with nothing left without a handler', () => {
    expect(router.channels).toEqual(['settings.get', 'settings.set'])
    expect(logger.warn).not.toHaveBeenCalled()
  })
})

describe('settings.get', () => {
  it('answers the settings of the service, whole', async () => {
    expect(await invoke('settings.get')).toEqual(DEFAULT_SETTINGS)

    settings.service.set({ general: { theme: 'dark' } })

    expect(await invoke('settings.get')).toEqual(settings.service.get())
  })

  it('takes no argument', async () => {
    expect(await failure('settings.get', {})).toMatchObject({ code: 'IPC_E_PAYLOAD' })
  })
})

describe('settings.set', () => {
  it('applies the patch, and answers the settings after it', async () => {
    const answer = await invoke('settings.set', { general: { theme: 'dark', countdownSec: 10 } })

    expect(answer).toEqual(settings.service.get())
    expect(settings.service.get().general).toEqual({
      ...DEFAULT_SETTINGS.general,
      theme: 'dark',
      countdownSec: 10,
    })
    expect(settings.store.writes).toHaveLength(1)
  })

  it('answers with the settings as they are for a patch that changes nothing, and writes nothing', async () => {
    expect(await invoke('settings.set', {})).toEqual(DEFAULT_SETTINGS)
    expect(settings.store.writes).toEqual([])
  })

  it('keeps what the patch does not name', async () => {
    await invoke('settings.set', { transcription: { model: 'small' } })
    await invoke('settings.set', { transcription: { preferCpu: true } })

    expect(settings.service.get().transcription).toEqual({
      ...DEFAULT_SETTINGS.transcription,
      model: 'small',
      preferCpu: true,
    })
  })

  it.each([
    ['a value that is not valid', { general: { theme: 'neon' } }],
    ['a field that does not exist', { general: { nope: 1 } }],
    ['a group that does not exist', { nope: {} }],
    ['no patch', undefined],
    ['something that is not a patch', 'dark'],
  ])('is refused by the router for %s, before the service sees it', async (_kind, patch) => {
    const set = vi.spyOn(settings.service, 'set')

    const error = await failure('settings.set', patch)

    expect(error.code).toBe('IPC_E_PAYLOAD')
    expect(set).not.toHaveBeenCalled()
    expect(settings.store.writes).toEqual([])
  })

  it.each([
    ['the output folder', { storage: { outputDir: '/home/ana/Videos' } }],
    ['the models folder', { transcription: { modelsDir: '/home/ana/models' } }],
    ['the window positions', { window: { positions: {} } }],
  ])('does not take %s from a page, which never sends file paths', async (_kind, patch) => {
    const set = vi.spyOn(settings.service, 'set')

    expect(await failure('settings.set', patch)).toMatchObject({ code: 'IPC_E_PAYLOAD' })

    expect(set).not.toHaveBeenCalled()
    expect(settings.service.get()).toBe(DEFAULT_SETTINGS)
  })

  it('passes STO_E_SETTINGS_INVALID on to the page when the settings as a whole would not be valid', async () => {
    // Valid as a patch, but it would make two actions share a hotkey.
    const error = await failure('settings.set', { hotkeys: { pause: 'CommandOrControl+Shift+R' } })

    expect(error.code).toBe('STO_E_SETTINGS_INVALID')
    expect(error.message).toContain('hotkeys.pause')
    expect(error.message).toContain('is already the hotkey of startStop')
    expect(settings.service.get()).toBe(DEFAULT_SETTINGS)
    expect(logger.warn).toHaveBeenCalledWith(
      'An IPC handler failed with an error code',
      expect.objectContaining({ code: 'STO_E_SETTINGS_INVALID', channel: 'settings.set' }),
    )
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('lets a swap of two hotkeys through, which is valid as a whole', async () => {
    await invoke('settings.set', {
      hotkeys: { startStop: 'CommandOrControl+Shift+P', pause: 'CommandOrControl+Shift+R' },
    })

    expect(settings.service.get().hotkeys).toMatchObject({
      startStop: 'CommandOrControl+Shift+P',
      pause: 'CommandOrControl+Shift+R',
    })
  })

  it('masks a failure of the disk as a failed handler, and keeps the settings as they were', async () => {
    settings.store.writeError = new Error(
      'ENOSPC: no space left on device, open C:\\Users\\ana\\config.json',
    )

    const error = await failure('settings.set', { general: { theme: 'dark' } })

    // The page learns that it failed, and nothing about the disk or the paths on it.
    expect(error).toEqual({ code: 'IPC_E_HANDLER', message: 'the handler failed' })
    expect(settings.service.get()).toBe(DEFAULT_SETTINGS)
    expect(logger.error).toHaveBeenCalledWith(
      'An IPC handler failed unexpectedly',
      expect.objectContaining({ code: 'IPC_E_HANDLER', channel: 'settings.set' }),
    )
  })
})

describe('before the settings service is there', () => {
  it('fails as a handler that has nothing to work with, rather than answer with made-up settings', async () => {
    setSettingsService(undefined)

    expect(await failure('settings.get')).toEqual({
      code: 'IPC_E_HANDLER',
      message: 'the handler failed',
    })
    expect(await failure('settings.set', {})).toMatchObject({ code: 'IPC_E_HANDLER' })
  })
})
