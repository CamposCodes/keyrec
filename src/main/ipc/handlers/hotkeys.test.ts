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

import { decodeIpcError, buildRegistry, isHandlerSet } from '../../../shared/ipc/core'
import * as hotkeysDomain from '../../../shared/ipc/hotkeys'
import { DEFAULT_HOTKEYS } from '../../../shared/settingsSchema'
import { createHotkeyHarness, type HotkeyHarness } from '../../hotkeys/hotkeys.testkit'
import { setHotkeyManager, SUSPEND_LEASE_MS } from '../../hotkeys/manager'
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
import hotkeysHandlers from './hotkeys'

// The handlers of the `hotkeys` domain (UI-09), run through the real router with the real contract and
// the real manager over a fake `globalShortcut`: what a page's call goes through, minus Electron.

const registry = buildRegistry({ './hotkeys.ts': hotkeysDomain.contract })
const handlerFiles: HandlerFiles = { './handlers/hotkeys.ts': () => import('./hotkeys') }
const FROM_PAGE: InvokeEventLike = {
  sender: { id: 3 },
  senderFrame: { url: `${APP_ORIGIN}/index.html` },
}
const CHANNELS = ['hotkeys.recheck', 'hotkeys.resume', 'hotkeys.status', 'hotkeys.suspend']

type Listener = (event: InvokeEventLike, ...args: unknown[]) => Promise<unknown>

interface Logger {
  warn: Mock<IpcLogger['warn']>
  error: Mock<IpcLogger['error']>
}

let router: IpcRouter
let listeners: Map<string, Listener>
let logger: Logger
let harness: HotkeyHarness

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
  harness = createHotkeyHarness()
  harness.manager.start()
  setHotkeyManager(harness.manager)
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
  harness.manager.dispose()
  setHotkeyManager(undefined)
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

describe('the hotkeys handlers', () => {
  it('are the default export of the handler file, and answer exactly the invoke channels of the contract', async () => {
    expect(isHandlerSet(hotkeysHandlers)).toBe(true)
    expect(Object.keys(hotkeysHandlers.handlers).sort()).toEqual(CHANNELS)
    // `loadHandlers` is what the router does with the file: it checks the channels against the contract.
    const loaded = await loadHandlers(handlerFiles, registry)
    expect([...loaded.keys()].sort()).toEqual(CHANNELS)
  })

  it('register every channel with the router, with nothing left without a handler', () => {
    expect([...router.channels].sort()).toEqual(CHANNELS)
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it('take no argument', async () => {
    for (const channel of CHANNELS) {
      expect(await failure(channel, {})).toMatchObject({ code: 'IPC_E_PAYLOAD' })
    }
  })
})

describe('hotkeys.status', () => {
  it('answers what became of the four hotkeys, as the response schema says', async () => {
    const answer = await invoke('hotkeys.status')

    expect(answer).toEqual(harness.manager.snapshot())
    expect(answer).toMatchObject({
      platform: 'win32',
      suspended: false,
      notes: [],
      hotkeys: {
        startStop: { accelerator: DEFAULT_HOTKEYS.startStop, state: 'registered' },
        showHide: { accelerator: DEFAULT_HOTKEYS.showHide, state: 'registered' },
      },
    })
  })

  it('shows a conflict to the settings screen (HK-03)', async () => {
    harness.shortcuts.holdByAnotherProgram('CommandOrControl+Alt+P')
    harness.settings.service.set({ hotkeys: { pause: 'CommandOrControl+Alt+P' } })

    expect(await invoke('hotkeys.status')).toMatchObject({
      hotkeys: { pause: { accelerator: 'CommandOrControl+Alt+P', state: 'conflict' } },
    })
  })
})

describe('hotkeys.recheck', () => {
  it('tries a hotkey again that holds nothing, and answers with the result', async () => {
    harness.shortcuts.holdByAnotherProgram('CommandOrControl+Alt+P')
    harness.settings.service.set({ hotkeys: { pause: 'CommandOrControl+Alt+P' } })
    harness.shortcuts.releaseByAnotherProgram('CommandOrControl+Alt+P')

    expect(await invoke('hotkeys.recheck')).toMatchObject({
      hotkeys: { pause: { state: 'registered' } },
    })
  })
})

describe('hotkeys.suspend and hotkeys.resume', () => {
  it('turn the hotkeys off for a field that captures a combination, and on again', async () => {
    expect(await invoke('hotkeys.suspend')).toMatchObject({ suspended: true })
    expect(harness.shortcuts.isSuspended).toBe(true)

    expect(await invoke('hotkeys.resume')).toMatchObject({ suspended: false })
    expect(harness.shortcuts.isSuspended).toBe(false)
  })

  it('leave the hotkeys on once the lease of the suspension is over, though the page never resumed', async () => {
    await invoke('hotkeys.suspend')

    harness.clock.advance(SUSPEND_LEASE_MS)

    expect(await invoke('hotkeys.status')).toMatchObject({ suspended: false })
  })
})

describe('before the hotkeys module is ready', () => {
  it('fails as a handler that has nothing to work with, rather than answer with made-up hotkeys', async () => {
    setHotkeyManager(undefined)

    for (const channel of CHANNELS) {
      expect(await failure(channel)).toEqual({
        code: 'IPC_E_HANDLER',
        message: 'the handler failed',
      })
    }
  })
})
