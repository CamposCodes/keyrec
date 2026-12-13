import type { BrowserWindow, MenuItemConstructorOptions } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary.
const electron = vi.hoisted(() => {
  const display = {
    id: 1,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  }
  return {
    app: {
      isPackaged: false,
      on: vi.fn<(event: string, listener: (...args: unknown[]) => void) => void>(),
      off: vi.fn<(event: string, listener: (...args: unknown[]) => void) => void>(),
      getLoginItemSettings: vi.fn<() => { wasOpenedAtLogin: boolean }>(() => ({
        wasOpenedAtLogin: false,
      })),
    },
    Menu: {
      setApplicationMenu: vi.fn<(menu: unknown) => void>(),
      buildFromTemplate: vi.fn<(template: unknown) => unknown>(() => ({ built: true })),
    },
    nativeTheme: {
      shouldUseDarkColors: false,
      on: vi.fn<(event: string, listener: () => void) => void>(),
      off: vi.fn<(event: string, listener: () => void) => void>(),
    },
    screen: {
      getPrimaryDisplay: () => display,
      getAllDisplays: () => [display],
      getDisplayMatching: () => display,
      getDisplayNearestPoint: () => display,
      getCursorScreenPoint: () => ({ x: 10, y: 10 }),
      on: vi.fn<(event: string, listener: () => void) => void>(),
      off: vi.fn<(event: string, listener: () => void) => void>(),
    },
    systemPreferences: {
      getAnimationSettings: vi.fn<() => { prefersReducedMotion: boolean }>(() => ({
        prefersReducedMotion: false,
      })),
    },
  }
})

vi.mock('electron', () => electron)

// The factory builds real windows. The module asks it for the pop-up, so a window of the testkit
// stands in, and the test sees the kind and the options it was asked for.
const factory = vi.hoisted(() => {
  const state: { create: (kind: string, options: unknown) => unknown } = {
    create: () => {
      throw new Error('the test has not set the window factory')
    },
  }
  return state
})

vi.mock('../windows/factory', () => ({
  createWindow: (kind: string, options: unknown) => factory.create(kind, options),
}))

import { collectModules } from '../lifecycle'
import { setSettingsService } from '../services/settings'
import { createMemorySettingsService } from '../services/settings.testkit'
import type { WindowOptions } from '../windows/factory'
import { findPopup, getPopup } from '../windows/popup'
import { FakeWindow } from '../windows/windows.testkit'
import popupModule from './popup'

// The wiring of the pop-up (UI-05): what the module does in each phase. What the window does is
// tested in src/main/windows/popup.test.ts, with a fake window and a clock.

const windows: FakeWindow[] = []
const asked: { kind: string; options: WindowOptions }[] = []

/** The listeners the module registered on `app` for an event. */
function appListeners(event: string): ((...args: unknown[]) => void)[] {
  return electron.app.on.mock.calls
    .filter(([name]) => name === event)
    .map(([, listener]) => listener)
}

/** The last window the module made, as the fake it is. */
function window(): FakeWindow {
  const newest = windows.at(-1)
  if (newest === undefined) throw new Error('the module has not made a window')
  return newest
}

function setPlatform(platform: string): () => void {
  const original = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  return () => {
    if (original !== undefined) Object.defineProperty(process, 'platform', original)
  }
}

function setSystemVersion(version: string | undefined): () => void {
  const original = Object.getOwnPropertyDescriptor(process, 'getSystemVersion')
  Object.defineProperty(process, 'getSystemVersion', {
    value: version === undefined ? undefined : () => version,
    configurable: true,
    writable: true,
  })
  return () => {
    if (original === undefined) Reflect.deleteProperty(process, 'getSystemVersion')
    else Object.defineProperty(process, 'getSystemVersion', original)
  }
}

const restore: (() => void)[] = []

beforeEach(() => {
  windows.length = 0
  asked.length = 0
  factory.create = (kind, options) => {
    const created = new FakeWindow(options as WindowOptions)
    windows.push(created)
    asked.push({ kind, options: options as WindowOptions })
    return created.asWindow() satisfies BrowserWindow
  }
  electron.app.isPackaged = false
  electron.app.on.mockClear()
  electron.app.off.mockClear()
  electron.app.getLoginItemSettings.mockReset().mockReturnValue({ wasOpenedAtLogin: false })
  electron.Menu.setApplicationMenu.mockClear()
  electron.Menu.buildFromTemplate.mockClear()
  electron.nativeTheme.on.mockClear()
  electron.nativeTheme.off.mockClear()
  electron.screen.on.mockClear()
  electron.screen.off.mockClear()
  setSettingsService(createMemorySettingsService().service)
})

afterEach(async () => {
  await popupModule.dispose?.()
  setSettingsService(undefined)
  for (const undo of restore.splice(0).reverse()) undo()
  vi.unstubAllEnvs()
})

describe('the pop-up module', () => {
  it('is a valid main module that starts before the default order, so that a module that drives the window finds it', () => {
    const [module] = collectModules({ './modules/popup.ts': { default: popupModule } })
    expect(module?.name).toBe('popup')
    expect(popupModule.order).toBe(0)
    expect(popupModule.order).toBeLessThan(100)
    expect(typeof popupModule.ready).toBe('function')
    expect(typeof popupModule.start).toBe('function')
    expect(typeof popupModule.dispose).toBe('function')
    // Nothing here has to run before Electron is ready.
    expect(popupModule.init).toBeUndefined()
  })
})

describe('the application menu', () => {
  it.each(['win32', 'linux'])('is gone on %s: Menu.setApplicationMenu(null)', async (platform) => {
    restore.push(setPlatform(platform))
    await popupModule.ready?.()

    expect(electron.Menu.setApplicationMenu).toHaveBeenCalledExactlyOnceWith(null)
    expect(electron.Menu.buildFromTemplate).not.toHaveBeenCalled()
  })

  it('is only the app and Edit menus on macOS, which clipboard shortcuts and Cmd+Q need', async () => {
    restore.push(setPlatform('darwin'))
    await popupModule.ready?.()

    const template = electron.Menu.buildFromTemplate.mock
      .calls[0]?.[0] as MenuItemConstructorOptions[]
    expect(template).toEqual([{ role: 'appMenu' }, { role: 'editMenu' }])
    expect(electron.Menu.setApplicationMenu).toHaveBeenCalledExactlyOnceWith({ built: true })
    // The default menu that it replaces has View > Reload, Toggle Developer Tools and Zoom.
    expect(template.map((item) => item.role)).not.toContain('viewMenu')
  })

  it('is set before any window exists', async () => {
    restore.push(setPlatform('win32'))
    await popupModule.ready?.()
    expect(windows).toHaveLength(0)
  })
})

describe('starting', () => {
  it('makes the one pop-up window through the factory, and registers it for the rest of main', async () => {
    await popupModule.start?.()

    expect(windows).toHaveLength(1)
    expect(asked[0]?.kind).toBe('popup')
    expect(asked[0]?.options).toMatchObject({ title: 'KEYREC', frame: false, resizable: false })
    expect(findPopup()?.getWindow()).toBe(window().asWindow())
    expect(getPopup().state).toBe('idle')
    expect(window().loads).toHaveLength(1)
  })

  it('loads the page from the app protocol, with the solid material in a test build', async () => {
    await popupModule.start?.()
    expect(window().loads).toEqual(['app://keyrec/index.html?material=solid'])
    expect(getPopup().windowMaterial).toBe('solid')
  })

  it('makes a transparent window with the solid material on Windows 11, outside a test build', async () => {
    vi.stubEnv('MODE', 'production')
    restore.push(setPlatform('win32'), setSystemVersion('10.0.26200'))

    await popupModule.start?.()

    expect(window().loads).toEqual(['app://keyrec/index.html?material=solid'])
    expect(asked[0]?.options).toMatchObject({ transparent: true })
    expect(asked[0]?.options).not.toHaveProperty('backgroundMaterial')
  })

  it('tells the page that the blur is solid on Windows 10', async () => {
    vi.stubEnv('MODE', 'production')
    restore.push(setPlatform('win32'), setSystemVersion('10.0.19045'))

    await popupModule.start?.()

    expect(window().loads).toEqual(['app://keyrec/index.html?material=solid'])
  })

  it('shows the window as soon as its page is ready', async () => {
    await popupModule.start?.()
    expect(window().isVisible()).toBe(false)

    window().emit('ready-to-show')

    expect(window().isVisible()).toBe(true)
    expect(window().callsLike('show')).toEqual(['show'])
  })

  it('reads the settings, the screen, the theme and the motion setting of the real Electron', async () => {
    await popupModule.start?.()
    window().emit('ready-to-show')

    expect(electron.screen.on).toHaveBeenCalledWith('display-added', expect.any(Function))
    expect(electron.screen.on).toHaveBeenCalledWith('display-removed', expect.any(Function))
    expect(electron.screen.on).toHaveBeenCalledWith('display-metrics-changed', expect.any(Function))
    expect(electron.nativeTheme.on).toHaveBeenCalledWith('updated', expect.any(Function))

    getPopup().setState('sourceSelect')
    expect(electron.systemPreferences.getAnimationSettings).toHaveBeenCalled()
  })

  it('stays hidden when the command line says --hidden', async () => {
    const argv = process.argv
    process.argv = [...argv, '--hidden']
    restore.push(() => {
      process.argv = argv
    })

    await popupModule.start?.()
    window().emit('ready-to-show')

    expect(window().isVisible()).toBe(false)
    expect(getPopup().getWindow()).toBeDefined()
  })

  it('stays hidden when macOS started the app at login', async () => {
    restore.push(setPlatform('darwin'))
    electron.app.getLoginItemSettings.mockReturnValue({ wasOpenedAtLogin: true })

    await popupModule.start?.()
    window().emit('ready-to-show')

    expect(window().isVisible()).toBe(false)
  })

  it('does not ask a Windows app whether it was opened at login: only macOS can say', async () => {
    restore.push(setPlatform('win32'))
    await popupModule.start?.()
    expect(electron.app.getLoginItemSettings).not.toHaveBeenCalled()
  })

  it('starts again cleanly when it is started twice, with one set of listeners', async () => {
    await popupModule.start?.()
    await popupModule.start?.()

    expect(electron.app.off).toHaveBeenCalledWith('activate', expect.any(Function))
    expect(electron.app.off).toHaveBeenCalledWith('before-quit', expect.any(Function))
    expect(windows).toHaveLength(2)
  })
})

describe('the app events', () => {
  it('shows the pop-up when the Dock icon is clicked, with the one activate handler of the app', async () => {
    await popupModule.start?.()
    window().emit('ready-to-show')
    getPopup().hide()
    expect(window().isVisible()).toBe(false)

    const [onActivate, ...others] = appListeners('activate')
    expect(others).toEqual([])
    onActivate?.()

    expect(window().isVisible()).toBe(true)
  })

  it('keeps the app running when the last window closes, because it lives in the tray', async () => {
    await popupModule.start?.()

    // A listener is what stops Electron's default, which is to quit.
    const [onAllClosed, ...others] = appListeners('window-all-closed')
    expect(typeof onAllClosed).toBe('function')
    expect(others).toEqual([])
    expect(() => onAllClosed?.()).not.toThrow()

    await popupModule.dispose?.()
    expect(electron.app.off).toHaveBeenCalledWith('window-all-closed', onAllClosed)
  })

  it('does not hide on blur in a test build until a test asks, so that parallel E2E runs do not hide each other', async () => {
    await popupModule.start?.()
    window().emit('ready-to-show')
    expect(getPopup().hidesOnBlur).toBe(false)

    window().emit('blur')
    expect(window().isVisible()).toBe(true)

    getPopup().setHidesOnBlur(true)
    window().emit('blur')
    expect(window().isVisible()).toBe(false)
  })

  it('hides on blur in a build that is not a test build', async () => {
    vi.stubEnv('MODE', 'production')
    await popupModule.start?.()
    window().emit('ready-to-show')
    expect(getPopup().hidesOnBlur).toBe(true)

    window().emit('blur')
    expect(window().isVisible()).toBe(false)
  })

  it('lets the window close once the app starts to quit', async () => {
    await popupModule.start?.()
    window().emit('ready-to-show')
    expect(window().requestClose()).toBe(true)

    const [onBeforeQuit] = appListeners('before-quit')
    onBeforeQuit?.()

    expect(window().requestClose()).toBe(false)
  })
})

describe('the handle for E2E tests, in a test build', () => {
  it('puts the window on globalThis under a name that starts like the one that TEST-02 refuses in production', async () => {
    await popupModule.start?.()
    const handle = Reflect.get(globalThis, '__keyrecTestPopup') as unknown
    expect(handle).toBe(getPopup())
    expect(Object.keys(globalThis)).not.toContain('__keyrecTestPopup')
  })

  it('is not there outside a test build', async () => {
    vi.stubEnv('MODE', 'production')
    await popupModule.start?.()
    expect(Reflect.get(globalThis, '__keyrecTestPopup')).toBeUndefined()
  })
})

describe('disposing', () => {
  it('destroys the window, unregisters it and removes its listeners from the app', async () => {
    await popupModule.start?.()
    window().emit('ready-to-show')
    const created = window()

    await popupModule.dispose?.()

    expect(created.destroyed).toBe(true)
    expect(findPopup()).toBeUndefined()
    expect(electron.app.off).toHaveBeenCalledWith('activate', appListeners('activate')[0])
    expect(electron.app.off).toHaveBeenCalledWith('before-quit', appListeners('before-quit')[0])
    expect(electron.screen.off).toHaveBeenCalledWith('display-removed', expect.any(Function))
    expect(electron.nativeTheme.off).toHaveBeenCalledWith('updated', expect.any(Function))
    expect(Reflect.get(globalThis, '__keyrecTestPopup')).toBeUndefined()
  })

  it('survives a dispose before start', async () => {
    await expect(Promise.resolve(popupModule.dispose?.())).resolves.toBeUndefined()
  })
})
