import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary. `globalShortcut`
// is a plain object whose methods the tests replace, which is what the seam of TEST-02 does to the real
// one: the module must not hold on to the functions it found when it was loaded.
const electron = vi.hoisted(() => {
  const globalShortcut = {
    register: vi.fn<(accelerator: string, callback: () => void) => boolean>(),
    unregister: vi.fn<(accelerator: string) => void>(),
    isRegistered: vi.fn<(accelerator: string) => boolean>(),
    setSuspended: vi.fn<(suspended: boolean) => void>(),
  }
  const app = {
    requestSingleInstanceLock: vi.fn<() => boolean>(),
    on: vi.fn<(event: string, listener: (...args: unknown[]) => void) => void>(),
    off: vi.fn<(event: string, listener: (...args: unknown[]) => void) => void>(),
    exit: vi.fn<(exitCode?: number) => void>(),
  }
  return { app, globalShortcut }
})
vi.mock('electron', () => electron)

// The windows are told through `emit`, which is the router's and has its own tests.
const router = vi.hoisted(() => ({ emit: vi.fn<(channel: string, payload: unknown) => number>() }))
vi.mock('../ipc/router', () => ({ emit: router.emit }))

import { DEFAULT_HOTKEYS } from '../../shared/settingsSchema'
import { clearHotkeyListeners, onHotkeyEvent, type HotkeyEvent } from '../hotkeys/events'
import { FakeShortcuts } from '../hotkeys/hotkeys.testkit'
import { findHotkeyManager, getHotkeyManager } from '../hotkeys/manager'
import { collectModules, DEFAULT_ORDER } from '../lifecycle'
import { setSettingsService } from '../services/settings'
import { createMemorySettingsService, type MemorySettings } from '../services/settings.testkit'
import { setPopup, type PopupManager } from '../windows/popup'
import hotkeysModule from './hotkeys'

// The wiring of the hotkeys and the single instance (UI-09): what the module does in each phase, over
// the settings service in memory and a fake `globalShortcut`. What the manager does with a hotkey is in
// src/main/hotkeys/manager.test.ts, and the real thing (two Electron processes, the seam, a quit) is in
// tests/e2e/hotkeys.spec.ts.

const START_STOP = DEFAULT_HOTKEYS.startStop
const PAUSE = DEFAULT_HOTKEYS.pause
const MARKER = DEFAULT_HOTKEYS.marker
const MIC_MUTE = DEFAULT_HOTKEYS.micMute
const SHOW_HIDE = DEFAULT_HOTKEYS.showHide

type AppListener = (...args: unknown[]) => void

let fake: FakeShortcuts
let settings: MemorySettings
let popup: { show: ReturnType<typeof vi.fn>; toggle: ReturnType<typeof vi.fn> }
const restore: (() => void)[] = []

/** Gives the fake the object that Electron's `globalShortcut` is, one function at a time. */
function wireShortcuts(): void {
  electron.globalShortcut.register = vi.fn((accelerator: string, callback: () => void) =>
    fake.register(accelerator, callback),
  )
  electron.globalShortcut.unregister = vi.fn((accelerator: string) => {
    fake.unregister(accelerator)
  })
  electron.globalShortcut.isRegistered = vi.fn((accelerator: string) =>
    fake.isRegistered(accelerator),
  )
  electron.globalShortcut.setSuspended = vi.fn((suspended: boolean) => {
    fake.setSuspended(suspended)
  })
}

beforeEach(() => {
  fake = new FakeShortcuts()
  wireShortcuts()
  electron.app.requestSingleInstanceLock.mockReset().mockReturnValue(true)
  electron.app.on.mockReset()
  electron.app.off.mockReset()
  electron.app.exit.mockReset()
  router.emit.mockReset().mockReturnValue(1)
  settings = createMemorySettingsService()
  setSettingsService(settings.service)
  popup = { show: vi.fn(), toggle: vi.fn() }
  setPopup(popup as unknown as PopupManager)
  // The tests run as a built app does: with the lock (`DEV` is true for `electron-vite dev` only) and,
  // being a test build, with no guard against key repeat (`MODE` is `test`).
  vi.stubEnv('DEV', false)
})

afterEach(async () => {
  await hotkeysModule.dispose?.()
  setPopup(undefined)
  setSettingsService(undefined)
  clearHotkeyListeners()
  for (const undo of restore.splice(0).reverse()) undo()
  vi.unstubAllEnvs()
})

async function runAllPhases(): Promise<void> {
  hotkeysModule.init?.()
  await hotkeysModule.ready?.()
  await hotkeysModule.start?.()
}

/** The listeners that the module put on `app` for an event, in the order it did. */
function appListeners(event: string): AppListener[] {
  return electron.app.on.mock.calls
    .filter(([name]) => name === event)
    .map(([, listener]) => listener)
}

function listenerOf(event: string): AppListener {
  const [listener] = appListeners(event)
  if (listener === undefined) throw new Error(`the module put no listener on app for ${event}`)
  return listener
}

function recordEvents(): HotkeyEvent[] {
  const events: HotkeyEvent[] = []
  restore.push(
    onHotkeyEvent((event) => {
      events.push(event)
    }),
  )
  return events
}

/** The snapshot of the last `hotkeys.changed` that the module sent to the windows. */
function lastTold(): unknown {
  const call = router.emit.mock.calls.at(-1)
  expect(call?.[0]).toBe('hotkeys.changed')
  return call?.[1]
}

function setPlatform(platform: string): () => void {
  const original = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  return () => {
    if (original !== undefined) Object.defineProperty(process, 'platform', original)
  }
}

describe('the hotkeys module', () => {
  it('is a valid main module of the default order: its `init` comes after the testing module, which sets the folder the lock is for, and its `start` after the pop-up', () => {
    expect(hotkeysModule.name).toBe('hotkeys')
    expect(hotkeysModule.order ?? DEFAULT_ORDER).toBe(DEFAULT_ORDER)
    // The testing module has `order` -2000 and the pop-up 0.
    expect(hotkeysModule.order ?? DEFAULT_ORDER).toBeGreaterThan(0)
    expect(collectModules({ './modules/hotkeys.ts': { default: hotkeysModule } })).toEqual([
      hotkeysModule,
    ])
    for (const hook of ['init', 'ready', 'start', 'dispose'] as const) {
      expect(hotkeysModule[hook]).toBeTypeOf('function')
    }
  })
})

describe('the single instance', () => {
  it('takes the lock in `init`, which is before the app is ready, and listens for a second copy', () => {
    hotkeysModule.init?.()

    expect(electron.app.requestSingleInstanceLock).toHaveBeenCalledTimes(1)
    expect(appListeners('second-instance')).toHaveLength(1)
    expect(electron.app.exit).not.toHaveBeenCalled()
  })

  it('shows the pop-up of the first copy when a second one is started', async () => {
    await runAllPhases()

    listenerOf('second-instance')()

    expect(popup.show).toHaveBeenCalledTimes(1)
    // Show, and not toggle: a person who starts KEYREC again does not want it to go away.
    expect(popup.toggle).not.toHaveBeenCalled()
  })

  it('shows the pop-up as soon as it exists when the second copy comes before it does', async () => {
    setPopup(undefined)
    hotkeysModule.init?.()
    await hotkeysModule.ready?.()

    expect(() => {
      listenerOf('second-instance')()
    }).not.toThrow()
    setPopup(popup as unknown as PopupManager)
    expect(popup.show).not.toHaveBeenCalled()

    await hotkeysModule.start?.()

    expect(popup.show).toHaveBeenCalledTimes(1)
  })

  it('exits at once, and starts nothing, when it is the second copy', async () => {
    electron.app.requestSingleInstanceLock.mockReturnValue(false)

    await runAllPhases()

    expect(electron.app.exit).toHaveBeenCalledExactlyOnceWith(0)
    // Were the process still here, it must not take the hotkeys that the first copy holds.
    expect(fake.calls).toEqual([])
    expect(findHotkeyManager()).toBeUndefined()
    expect(appListeners('second-instance')).toEqual([])
    expect(appListeners('will-quit')).toEqual([])
  })

  it('asks for no lock under electron-vite dev, which restarts the app without waiting for the last one', async () => {
    vi.stubEnv('DEV', true)

    await runAllPhases()

    expect(electron.app.requestSingleInstanceLock).not.toHaveBeenCalled()
    expect(electron.app.exit).not.toHaveBeenCalled()
    // The hotkeys still work.
    expect(fake.registered()).toHaveLength(5)
  })

  it('stops listening for a second copy when it is disposed', async () => {
    await runAllPhases()
    const onSecond = listenerOf('second-instance')

    await hotkeysModule.dispose?.()

    expect(electron.app.off).toHaveBeenCalledWith('second-instance', onSecond)
  })
})

describe('the phases (HK-01)', () => {
  it('makes the manager in `ready`, so that the handlers find it, and registers nothing yet', async () => {
    hotkeysModule.init?.()
    expect(findHotkeyManager()).toBeUndefined()

    await hotkeysModule.ready?.()

    expect(getHotkeyManager().snapshot().hotkeys.startStop.state).toBe('inactive')
    expect(fake.calls).toEqual([])
    expect(router.emit).not.toHaveBeenCalled()
  })

  it('registers the five default hotkeys (with Mute mic, DESIGN_SPEC 4.4) in `start`, through globalShortcut', async () => {
    await runAllPhases()

    expect(electron.globalShortcut.register).toHaveBeenCalledTimes(5)
    expect(fake.registered()).toEqual([START_STOP, PAUSE, MARKER, MIC_MUTE, SHOW_HIDE])
    expect(getHotkeyManager().snapshot().hotkeys.showHide.state).toBe('registered')
  })

  it('tells the windows what became of the hotkeys, with `hotkeys.changed`', async () => {
    await runAllPhases()

    expect(router.emit).toHaveBeenCalledTimes(1)
    expect(lastTold()).toMatchObject({
      platform:
        process.platform === 'darwin' || process.platform === 'win32' ? process.platform : 'linux',
      suspended: false,
      hotkeys: { startStop: { accelerator: START_STOP, state: 'registered' } },
    })
  })

  it('shows a conflict to the windows (HK-03)', async () => {
    fake.holdByAnotherProgram(MARKER)

    await runAllPhases()

    expect(lastTold()).toMatchObject({
      hotkeys: { marker: { accelerator: MARKER, state: 'conflict' } },
    })
    expect(fake.registered()).toEqual([START_STOP, PAUSE, MIC_MUTE, SHOW_HIDE])
  })

  it('follows the settings service: a rebinding is registered and told (HK-04)', async () => {
    await runAllPhases()
    router.emit.mockClear()

    settings.service.set({ hotkeys: { pause: 'CommandOrControl+Alt+P' } })

    expect(fake.registered()).toEqual([
      START_STOP,
      MARKER,
      MIC_MUTE,
      SHOW_HIDE,
      'CommandOrControl+Alt+P',
    ])
    expect(router.emit).toHaveBeenCalledTimes(1)
    expect(lastTold()).toMatchObject({
      hotkeys: { pause: { accelerator: 'CommandOrControl+Alt+P', state: 'registered' } },
    })
  })

  it('makes a new manager, and lets go of the old one, when it is made ready again', async () => {
    await runAllPhases()
    const first = getHotkeyManager()

    await hotkeysModule.ready?.()

    expect(getHotkeyManager()).not.toBe(first)
    expect(fake.registered()).toEqual([])
  })

  it('does not register anything in `start` before `ready` has made the manager', async () => {
    hotkeysModule.init?.()

    await hotkeysModule.start?.()

    expect(fake.calls).toEqual([])
  })

  it('reports Wayland, where the desktop decides which shortcuts work', async () => {
    restore.push(setPlatform('linux'))
    vi.stubEnv('XDG_SESSION_TYPE', 'wayland')
    vi.stubEnv('WAYLAND_DISPLAY', 'wayland-0')

    await runAllPhases()

    expect(getHotkeyManager().snapshot()).toMatchObject({
      platform: 'linux',
      notes: ['wayland-portal'],
    })
  })

  it('does not report it on Linux with X11, nor on Windows and macOS', async () => {
    restore.push(setPlatform('linux'))
    vi.stubEnv('XDG_SESSION_TYPE', 'x11')
    vi.stubEnv('WAYLAND_DISPLAY', '')
    vi.stubEnv('DISPLAY', ':0')
    await runAllPhases()
    expect(getHotkeyManager().snapshot().notes).toEqual([])
    await hotkeysModule.dispose?.()

    restore.push(setPlatform('darwin'))
    await runAllPhases()
    expect(getHotkeyManager().snapshot()).toMatchObject({ platform: 'darwin', notes: [] })
  })
})

describe('a key press (HK-02)', () => {
  it('reaches whoever listens for hotkey events, as an event of the recording machine', async () => {
    const events = recordEvents()
    await runAllPhases()

    fake.pressKeys(START_STOP)
    fake.pressKeys(PAUSE)
    fake.pressKeys(MARKER)
    // Mute mic (DESIGN_SPEC 4.4): Ctrl+Shift+U from anywhere, the pill's mic button.
    fake.pressKeys(MIC_MUTE)

    expect(events).toEqual([
      { type: 'HOTKEY_START_STOP' },
      { type: 'HOTKEY_PAUSE' },
      { type: 'HOTKEY_MARKER' },
      { type: 'HOTKEY_MIC_MUTE' },
    ])
    expect(popup.toggle).not.toHaveBeenCalled()
  })

  it('toggles the pop-up for Show/Hide, which works when the pop-up is hidden and needs no page', async () => {
    const events = recordEvents()
    await runAllPhases()

    fake.pressKeys(SHOW_HIDE)

    expect(popup.toggle).toHaveBeenCalledTimes(1)
    expect(events).toEqual([])
  })

  it('looks the pop-up up when the key is pressed, so a pop-up made after `start` is the one toggled', async () => {
    setPopup(undefined)
    await runAllPhases()
    const later = { show: vi.fn(), toggle: vi.fn() }
    setPopup(later as unknown as PopupManager)

    fake.pressKeys(SHOW_HIDE)

    expect(later.toggle).toHaveBeenCalledTimes(1)
  })

  it('does nothing, and does not fail, when there is no pop-up to toggle', async () => {
    setPopup(undefined)
    await runAllPhases()

    expect(() => fake.pressKeys(SHOW_HIDE)).not.toThrow()
  })

  it('counts a key that is held as one press in the app, though not in a test build', async () => {
    vi.stubEnv('MODE', 'production')
    const events = recordEvents()
    await runAllPhases()

    fake.pressKeys(PAUSE)
    fake.pressKeys(PAUSE)
    fake.pressKeys(PAUSE)

    expect(events).toEqual([{ type: 'HOTKEY_PAUSE' }])
  })

  it('takes every press in a test build, where the E2E tests press as fast as they like', async () => {
    const events = recordEvents()
    await runAllPhases()

    fake.pressKeys(PAUSE)
    fake.pressKeys(PAUSE)

    expect(events).toEqual([{ type: 'HOTKEY_PAUSE' }, { type: 'HOTKEY_PAUSE' }])
  })
})

describe('globalShortcut is met when it is used (the seam of TEST-02)', () => {
  it('uses the function that is on the object when the hotkeys are registered, though it was put there after the module was loaded', async () => {
    const calls: string[] = []
    // What the seam does in its own `ready` hook, which comes before this module's.
    electron.globalShortcut.register = vi.fn((accelerator: string, callback: () => void) => {
      calls.push(accelerator)
      return fake.register(accelerator, callback)
    })

    await runAllPhases()

    expect(calls).toEqual([START_STOP, PAUSE, MARKER, MIC_MUTE, SHOW_HIDE])
  })

  it('uses a replacement that arrives later, for a rebinding', async () => {
    await runAllPhases()
    const calls: string[] = []
    electron.globalShortcut.register = vi.fn((accelerator: string, callback: () => void) => {
      calls.push(accelerator)
      return fake.register(accelerator, callback)
    })

    settings.service.set({ hotkeys: { marker: 'CommandOrControl+Alt+M' } })

    expect(calls).toEqual(['CommandOrControl+Alt+M'])
  })
})

describe('quitting (HK-05)', () => {
  it('lets go of every hotkey at `will-quit`, before the other modules are disposed one by one', async () => {
    const events = recordEvents()
    await runAllPhases()
    expect(fake.registered()).toHaveLength(5)

    listenerOf('will-quit')()

    expect(fake.registered()).toEqual([])
    // A press that was already on its way does not reach a machine that is shutting down.
    expect(fake.pressKeys(START_STOP)).toBe(false)
    expect(events).toEqual([])
  })

  it('does not stack listeners for `will-quit`: each start takes the old one off before it puts one on', async () => {
    await runAllPhases()
    await hotkeysModule.start?.()

    expect(electron.app.off).toHaveBeenCalledWith('will-quit', listenerOf('will-quit'))
    expect(appListeners('will-quit')).toHaveLength(2)
  })

  it('lets go of every hotkey in `dispose` as well, which is what a quit without `will-quit` has', async () => {
    await runAllPhases()

    await hotkeysModule.dispose?.()

    expect(fake.registered()).toEqual([])
    expect(electron.app.off).toHaveBeenCalledWith('will-quit', listenerOf('will-quit'))
  })

  it('takes the manager away, so that the handlers fail rather than answer for hotkeys that are gone', async () => {
    await runAllPhases()

    await hotkeysModule.dispose?.()

    expect(findHotkeyManager()).toBeUndefined()
    expect(() => getHotkeyManager()).toThrow('not available')
  })

  it('stops telling the windows, and stops following the settings', async () => {
    await runAllPhases()
    await hotkeysModule.dispose?.()
    router.emit.mockClear()
    fake.calls.length = 0

    settings.service.set({ hotkeys: { marker: 'CommandOrControl+Alt+M' } })

    expect(router.emit).not.toHaveBeenCalled()
    expect(fake.calls).toEqual([])
  })

  it('has nothing to stop when it never started, and can be disposed twice', async () => {
    await expect(Promise.resolve(hotkeysModule.dispose?.())).resolves.toBeUndefined()
    await runAllPhases()
    await hotkeysModule.dispose?.()
    await expect(Promise.resolve(hotkeysModule.dispose?.())).resolves.toBeUndefined()
  })
})
