import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CaptureCapabilities } from '../../shared/ipc/capture-caps'
import { createMemoryLogger } from '../log'

// The Electron half of the region overlays (CAP-08), with a fake `screen` and a fake BrowserWindow: the
// options of every kind of window on every platform, the calls that make it a layer over the screen, what
// is read from the displays, and how a window is shown and told apart from one that is gone.

class FakeContents extends EventEmitter {
  id = 55
  readonly focus = vi.fn()
}

class FakeWindow extends EventEmitter {
  readonly webContents = new FakeContents()
  destroyed = false
  fullScreen = false
  bounds = { x: 0, y: 0, width: 800, height: 600 }
  readonly calls: string[] = []
  readonly loadURL = vi.fn<(url: string) => Promise<void>>(() => Promise.resolve())
  readonly setAlwaysOnTop = vi.fn<(flag: boolean, level?: string) => void>()
  readonly setVisibleOnAllWorkspaces = vi.fn<(flag: boolean, options?: unknown) => void>()
  readonly setContentProtection = vi.fn<(flag: boolean) => void>()
  readonly setIgnoreMouseEvents = vi.fn<(flag: boolean) => void>()
  readonly setFullScreen = vi.fn((flag: boolean) => {
    this.fullScreen = flag
  })

  isDestroyed(): boolean {
    return this.destroyed
  }

  isFullScreen(): boolean {
    return this.fullScreen
  }

  show(): void {
    this.calls.push('show')
  }

  showInactive(): void {
    this.calls.push('showInactive')
  }

  focus(): void {
    this.calls.push('focus')
  }

  getContentBounds(): { x: number; y: number; width: number; height: number } {
    return { ...this.bounds }
  }

  setBounds(bounds: { x: number; y: number; width: number; height: number }): void {
    this.calls.push('setBounds')
    this.bounds = bounds
  }

  destroy(): void {
    this.destroyed = true
    this.emit('closed')
  }
}

const electron = vi.hoisted(() => ({
  windows: [] as unknown[],
  createWindow: vi.fn<(kind: string, options: unknown) => unknown>(),
  emitTo: vi.fn<(target: unknown, channel: string, payload: unknown) => number>(),
  capabilities: vi.fn<() => CaptureCapabilities>(),
  displays: [] as unknown[],
  cursor: { x: 10, y: 10 },
  nearest: vi.fn<(point: { x: number; y: number }) => { id: number }>(),
  getCursorScreenPoint: vi.fn<() => { x: number; y: number }>(),
  screenOn: vi.fn<(event: string, listener: unknown) => void>(),
  screenOff: vi.fn<(event: string, listener: unknown) => void>(),
}))

vi.mock('electron', () => ({
  screen: {
    getAllDisplays: () => electron.displays,
    getCursorScreenPoint: () => electron.getCursorScreenPoint(),
    getDisplayNearestPoint: (point: { x: number; y: number }) => electron.nearest(point),
    on: electron.screenOn,
    off: electron.screenOff,
  },
}))
vi.mock('../windows/factory', () => ({ createWindow: electron.createWindow }))
vi.mock('../ipc/router', () => ({ emitTo: electron.emitTo }))
vi.mock('./capabilities', () => ({ getCaptureCapabilities: electron.capabilities }))

import {
  configureOverlay,
  createElectronRegionHost,
  MOVING_METRICS,
  OPAQUE_BLACK,
  OVERLAY_PAGE,
  OVERLAY_TITLE,
  overlayWindowOptions,
  READY_FALLBACK_MS,
  TRANSPARENT,
  type ConfigurableWindow,
} from './region-host'

function capabilities(changes: Partial<CaptureCapabilities> = {}): CaptureCapabilities {
  return {
    platform: 'win32',
    systemAudio: { available: true, backend: 'wasapi' },
    systemPicker: false,
    displayServer: null,
    ...changes,
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  electron.windows.length = 0
  electron.createWindow.mockReset().mockImplementation(() => {
    const window = new FakeWindow()
    electron.windows.push(window)
    return window
  })
  electron.emitTo.mockReset().mockReturnValue(1)
  electron.capabilities.mockReset().mockReturnValue(capabilities())
  electron.displays = []
  electron.nearest.mockReset().mockReturnValue({ id: 2 })
  electron.getCursorScreenPoint.mockReset().mockReturnValue({ x: 10, y: 10 })
  electron.screenOn.mockReset()
  electron.screenOff.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

const BOUNDS = { x: 100, y: 50, width: 1536, height: 864 }

describe('the options of an overlay window', () => {
  const common = {
    title: OVERLAY_TITLE,
    x: 100,
    y: 50,
    width: 1536,
    height: 864,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    hasShadow: false,
    roundedCorners: false,
    skipTaskbar: true,
    acceptFirstMouse: true,
  }

  it('is frameless, fixed, shadowless, square and off the taskbar, at the bounds of its display', () => {
    for (const platform of ['win32', 'darwin', 'linux']) {
      expect(overlayWindowOptions({ kind: 'select', bounds: BOUNDS }, platform), platform).toMatchObject(
        common,
      )
    }
  })

  it('is transparent with no fill, so that the screen shows through, and takes the keyboard', () => {
    expect(overlayWindowOptions({ kind: 'select', bounds: BOUNDS }, 'linux')).toMatchObject({
      transparent: true,
      backgroundColor: TRANSPARENT,
      focusable: true,
      fullscreen: false,
      fullscreenable: false,
    })
    expect(TRANSPARENT).toBe('#00000000')
  })

  it('has no thick frame on Windows, which would make it a few DIP bigger than its display', () => {
    expect(overlayWindowOptions({ kind: 'select', bounds: BOUNDS }, 'win32')).toMatchObject({
      thickFrame: false,
    })
    expect(overlayWindowOptions({ kind: 'select', bounds: BOUNDS }, 'darwin')).not.toHaveProperty(
      'thickFrame',
    )
  })

  it('is a panel on macOS, so that it floats over full-screen apps, and may cover the menu bar', () => {
    expect(overlayWindowOptions({ kind: 'select', bounds: BOUNDS }, 'darwin')).toMatchObject({
      type: 'panel',
      enableLargerThanScreen: true,
    })
    for (const platform of ['win32', 'linux']) {
      const options = overlayWindowOptions({ kind: 'select', bounds: BOUNDS }, platform)
      expect(options, platform).not.toHaveProperty('type')
      expect(options, platform).not.toHaveProperty('enableLargerThanScreen')
    }
  })

  it('takes neither the focus nor the mouse as a frame, which is a drawing', () => {
    expect(overlayWindowOptions({ kind: 'frame', bounds: BOUNDS }, 'win32')).toMatchObject({
      focusable: false,
      transparent: true,
    })
  })

  it('is an opaque full-screen window for a still frame, which is all that a Wayland client can be', () => {
    expect(overlayWindowOptions({ kind: 'still', bounds: BOUNDS }, 'linux')).toMatchObject({
      transparent: false,
      backgroundColor: OPAQUE_BLACK,
      fullscreen: true,
      fullscreenable: true,
      focusable: true,
    })
    // On a Mac, which has no Wayland, it is still a panel, but not one that is larger than the screen.
    const mac = overlayWindowOptions({ kind: 'still', bounds: BOUNDS }, 'darwin')
    expect(mac).toMatchObject({ type: 'panel' })
    expect(mac).not.toHaveProperty('enableLargerThanScreen')
  })

  it('never passes webPreferences, which the factory fixes for every window', () => {
    for (const kind of ['select', 'still', 'frame'] as const) {
      expect(overlayWindowOptions({ kind, bounds: BOUNDS }, 'win32')).not.toHaveProperty(
        'webPreferences',
      )
    }
  })
})

describe('what makes the window a layer over the screen', () => {
  function fakeWindow(): ConfigurableWindow & {
    readonly setAlwaysOnTop: ReturnType<typeof vi.fn>
    readonly setVisibleOnAllWorkspaces: ReturnType<typeof vi.fn>
    readonly setContentProtection: ReturnType<typeof vi.fn>
    readonly setIgnoreMouseEvents: ReturnType<typeof vi.fn>
  } {
    return {
      setAlwaysOnTop: vi.fn(),
      setVisibleOnAllWorkspaces: vi.fn(),
      setContentProtection: vi.fn(),
      setIgnoreMouseEvents: vi.fn(),
    }
  }

  it('is at the screen-saver level, kept out of captures and not click-through, on Windows', () => {
    const win = fakeWindow()
    configureOverlay(win, 'select', { platform: 'win32', wayland: false })
    expect(win.setAlwaysOnTop).toHaveBeenCalledWith(true, 'screen-saver')
    expect(win.setContentProtection).toHaveBeenCalledWith(true)
    expect(win.setVisibleOnAllWorkspaces).not.toHaveBeenCalled()
    expect(win.setIgnoreMouseEvents).not.toHaveBeenCalled()
  })

  it('is also on every workspace, over full-screen apps, on macOS', () => {
    const win = fakeWindow()
    configureOverlay(win, 'select', { platform: 'darwin', wayland: false })
    expect(win.setAlwaysOnTop).toHaveBeenCalledWith(true, 'screen-saver')
    expect(win.setVisibleOnAllWorkspaces).toHaveBeenCalledWith(true, { visibleOnFullScreen: true })
    expect(win.setContentProtection).toHaveBeenCalledWith(true)
  })

  it('has no way to be kept out of a capture on Linux, only the level', () => {
    const win = fakeWindow()
    configureOverlay(win, 'select', { platform: 'linux', wayland: false })
    expect(win.setAlwaysOnTop).toHaveBeenCalledWith(true, 'screen-saver')
    expect(win.setContentProtection).not.toHaveBeenCalled()
    expect(win.setVisibleOnAllWorkspaces).not.toHaveBeenCalled()
  })

  it('is not put on top under Wayland, where no window can be', () => {
    const win = fakeWindow()
    configureOverlay(win, 'select', { platform: 'linux', wayland: true })
    expect(win.setAlwaysOnTop).not.toHaveBeenCalled()
  })

  it('is not put on top as a still frame: it is an ordinary full-screen window', () => {
    const win = fakeWindow()
    configureOverlay(win, 'still', { platform: 'win32', wayland: false })
    expect(win.setAlwaysOnTop).not.toHaveBeenCalled()
  })

  it('lets every mouse event through as a frame, and only then', () => {
    const frame = fakeWindow()
    configureOverlay(frame, 'frame', { platform: 'win32', wayland: false })
    expect(frame.setIgnoreMouseEvents).toHaveBeenCalledWith(true)
    expect(frame.setContentProtection).toHaveBeenCalledWith(true)
    const selection = fakeWindow()
    configureOverlay(selection, 'select', { platform: 'win32', wayland: false })
    expect(selection.setIgnoreMouseEvents).not.toHaveBeenCalled()
  })
})

describe('the displays and the pointer', () => {
  const host = (): ReturnType<typeof createElectronRegionHost> =>
    createElectronRegionHost({ locale: () => 'en', log: createMemoryLogger('x').logger })

  it('lists the displays as the controller needs them: the id, the bounds and the scale', () => {
    electron.displays = [
      { id: 1, bounds: { x: 0, y: 0, width: 1536, height: 864 }, scaleFactor: 1.25, rotation: 0, label: 'a' },
      { id: 2, bounds: { x: 1536, y: 0, width: 2560, height: 1440 }, scaleFactor: 1, rotation: 0, label: 'b' },
    ]
    expect(host().displays()).toEqual([
      { id: 1, bounds: { x: 0, y: 0, width: 1536, height: 864 }, scaleFactor: 1.25 },
      { id: 2, bounds: { x: 1536, y: 0, width: 2560, height: 1440 }, scaleFactor: 1 },
    ])
  })

  it('says which display the pointer is on', () => {
    electron.getCursorScreenPoint.mockReturnValue({ x: 2000, y: 100 })
    electron.nearest.mockReturnValue({ id: 2 })
    expect(host().cursorDisplayId()).toBe(2)
    expect(electron.nearest).toHaveBeenCalledWith({ x: 2000, y: 100 })
  })

  it('says nothing when the pointer cannot be read, as on Wayland', () => {
    electron.getCursorScreenPoint.mockImplementation(() => {
      throw new Error('not supported')
    })
    expect(host().cursorDisplayId()).toBeUndefined()
  })

  it('takes its language from the app', () => {
    const portuguese = createElectronRegionHost({ locale: () => 'pt-BR' })
    expect(portuguese.locale()).toBe('pt-BR')
  })
})

describe('what the probe of the machine decides', () => {
  const host = (): ReturnType<typeof createElectronRegionHost> =>
    createElectronRegionHost({ locale: () => 'en' })

  it('is a Wayland session when the probe says so, which is the one rule of the app', () => {
    expect(host().isWayland()).toBe(false)
    electron.capabilities.mockReturnValue(capabilities({ platform: 'linux', displayServer: 'wayland' }))
    expect(host().isWayland()).toBe(true)
    electron.capabilities.mockReturnValue(capabilities({ platform: 'linux', displayServer: 'x11' }))
    expect(host().isWayland()).toBe(false)
  })

  it('draws the frame on Windows, on macOS and on X11, and not under Wayland, which cannot place a window', () => {
    for (const [platform, displayServer, expected] of [
      ['win32', null, true],
      ['darwin', null, true],
      ['linux', 'x11', true],
      ['linux', 'wayland', false],
      ['linux', 'unknown', false],
    ] as const) {
      electron.capabilities.mockReturnValue(capabilities({ platform, displayServer }))
      expect(host().canDrawFrame(), `${platform} ${String(displayServer)}`).toBe(expected)
    }
  })
})

describe('when the displays change', () => {
  const host = (): ReturnType<typeof createElectronRegionHost> =>
    createElectronRegionHost({ locale: () => 'en' })

  function handlers(): Record<string, (...args: unknown[]) => void> {
    const found: Record<string, (...args: unknown[]) => void> = {}
    for (const [event, listener] of electron.screenOn.mock.calls) {
      found[event] = listener as (...args: unknown[]) => void
    }
    return found
  }

  it('listens for a display that is added, one that is removed and a change of metrics', () => {
    const listener = vi.fn()
    host().onDisplaysChanged(listener)
    expect(electron.screenOn.mock.calls.map(([event]) => event).sort()).toEqual([
      'display-added',
      'display-metrics-changed',
      'display-removed',
    ])
    const found = handlers()
    found['display-added']?.({}, { id: 9 })
    found['display-removed']?.({}, { id: 9 })
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('counts the metrics that move a pixel: bounds, scale and rotation', () => {
    const listener = vi.fn()
    host().onDisplaysChanged(listener)
    const changed = handlers()['display-metrics-changed']
    for (const metric of ['bounds', 'scaleFactor', 'rotation']) {
      changed?.({}, { id: 1 }, [metric])
    }
    expect(listener).toHaveBeenCalledTimes(3)
    expect([...MOVING_METRICS].sort()).toEqual(['bounds', 'rotation', 'scaleFactor'])
  })

  it('does not count a change of the work area, which a menu bar or a taskbar makes by itself', () => {
    const listener = vi.fn()
    host().onDisplaysChanged(listener)
    handlers()['display-metrics-changed']?.({}, { id: 1 }, ['workArea'])
    expect(listener).not.toHaveBeenCalled()
    // But one list that has a metric that matters is a change.
    handlers()['display-metrics-changed']?.({}, { id: 1 }, ['workArea', 'bounds'])
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('stops listening to all three when it is told to', () => {
    const stop = host().onDisplaysChanged(vi.fn())
    stop()
    expect(electron.screenOff.mock.calls.map(([event]) => event).sort()).toEqual([
      'display-added',
      'display-metrics-changed',
      'display-removed',
    ])
    // The very functions that were added are the ones that are removed.
    for (const [event, listener] of electron.screenOff.mock.calls) {
      expect(electron.screenOn.mock.calls.some(([e, l]) => e === event && l === listener)).toBe(true)
    }
  })
})

describe('opening a window', () => {
  const logs = createMemoryLogger('capture.region')

  function open(kind: 'select' | 'still' | 'frame' = 'select', platform = 'win32') {
    const host = createElectronRegionHost({ locale: () => 'en', log: logs.logger, platform })
    const window = host.openOverlay({ kind, bounds: BOUNDS })
    const made = electron.windows.at(-1)
    if (!(made instanceof FakeWindow)) throw new Error('no window was made')
    return { window, made }
  }

  it('comes from the hardened factory as the overlay kind, with the options of its platform, and is not shown', () => {
    const { made } = open('select', 'darwin')
    expect(electron.createWindow).toHaveBeenCalledTimes(1)
    const [kind, options] = electron.createWindow.mock.calls[0] ?? []
    expect(kind).toBe('overlay')
    expect(options).toMatchObject({ type: 'panel', x: 100, width: 1536, transparent: true })
    expect(options).not.toHaveProperty('show', true)
    expect(made.calls).toEqual([])
  })

  it('is configured as a layer on top: its level, and the exclusion from captures', () => {
    const { made } = open('select', 'win32')
    expect(made.setAlwaysOnTop).toHaveBeenCalledWith(true, 'screen-saver')
    expect(made.setContentProtection).toHaveBeenCalledWith(true)
  })

  it('loads the overlay page of the app', () => {
    const { made } = open()
    expect(OVERLAY_PAGE).toBe('overlay.html')
    expect(made.loadURL).toHaveBeenCalledTimes(1)
    expect(made.loadURL.mock.calls[0]?.[0]).toMatch(/\/overlay\.html$/u)
  })

  it('is known by the id of its web contents, which is read at once', () => {
    expect(open().window.id).toBe(55)
  })

  it('reads and sets where the content is', () => {
    const { window, made } = open()
    expect(window.contentBounds()).toEqual({ x: 0, y: 0, width: 800, height: 600 })
    window.setBounds(BOUNDS)
    expect(made.getContentBounds()).toEqual(BOUNDS)
  })

  describe('loading', () => {
    it('settles when the page has loaded', async () => {
      const { window, made } = open()
      made.webContents.emit('did-finish-load')
      await expect(window.loaded).resolves.toBeUndefined()
    })

    it('fails when the main frame fails to load, and says why, and logs it', async () => {
      const { window, made } = open()
      logs.records.length = 0
      made.webContents.emit('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', 'app://keyrec/overlay.html', true)
      await expect(window.loaded).rejects.toThrow(/ERR_FILE_NOT_FOUND \(-6\)/u)
      expect(logs.records.map((record) => record.msg)).toContain('The overlay page could not be loaded')
    })

    it('fails when the load itself is refused', async () => {
      electron.createWindow.mockImplementationOnce(() => {
        const window = new FakeWindow()
        window.loadURL.mockRejectedValue(new Error('refused'))
        electron.windows.push(window)
        return window
      })
      const { window } = open()
      await expect(window.loaded).rejects.toThrow('refused')
    })

    it('does not call a navigation that was replaced, or the failure of a sub frame, a failure', async () => {
      const { window, made } = open()
      made.webContents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', 'x', true)
      made.webContents.emit('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', 'x', false)
      made.webContents.emit('did-finish-load')
      await expect(window.loaded).resolves.toBeUndefined()
    })
  })

  describe('showing', () => {
    it('waits for the first paint, so that no empty frame flashes', () => {
      const { window, made } = open()
      window.show({ focus: true })
      expect(made.calls).toEqual([])
      made.emit('ready-to-show')
      expect(made.calls).toEqual(['show', 'focus'])
      expect(made.webContents.focus).toHaveBeenCalledTimes(1)
    })

    it('shows at once when the page has painted already', () => {
      const { window, made } = open()
      made.emit('ready-to-show')
      window.show({ focus: true })
      expect(made.calls).toEqual(['show', 'focus'])
    })

    it('takes the focus only when asked to, and never as a frame', () => {
      const first = open('select')
      first.made.emit('ready-to-show')
      first.window.show({ focus: false })
      expect(first.made.calls).toEqual(['showInactive'])
      const frame = open('frame')
      frame.made.emit('ready-to-show')
      frame.window.show({ focus: true })
      expect(frame.made.calls).toEqual(['showInactive'])
    })

    it('is shown once its page has loaded and a moment has passed, if it never says it is ready', () => {
      const { window, made } = open()
      window.show({ focus: false })
      made.webContents.emit('did-finish-load')
      expect(made.calls).toEqual([])
      vi.advanceTimersByTime(READY_FALLBACK_MS)
      expect(made.calls).toEqual(['showInactive'])
    })

    it('shows only once, however many things say that it is ready', () => {
      const { window, made } = open()
      window.show({ focus: false })
      made.emit('ready-to-show')
      made.webContents.emit('did-finish-load')
      vi.advanceTimersByTime(READY_FALLBACK_MS)
      expect(made.calls).toEqual(['showInactive'])
    })

    it('is made full-screen again for a still frame that is not, once it is on screen', () => {
      const { window, made } = open('still', 'linux')
      made.emit('ready-to-show')
      window.show({ focus: true })
      expect(made.setFullScreen).toHaveBeenCalledWith(true)
    })

    it('is left alone as a still frame that is full-screen already, and as a selection', () => {
      const still = open('still', 'linux')
      still.made.fullScreen = true
      still.made.emit('ready-to-show')
      still.window.show({ focus: true })
      expect(still.made.setFullScreen).not.toHaveBeenCalled()
      const live = open('select')
      live.made.emit('ready-to-show')
      live.window.show({ focus: true })
      expect(live.made.setFullScreen).not.toHaveBeenCalled()
    })

    it('does nothing for a window that is gone', () => {
      const { window, made } = open()
      made.destroyed = true
      window.show({ focus: true })
      made.emit('ready-to-show')
      expect(made.calls).toEqual([])
    })
  })

  describe('talking to the page', () => {
    it('sends a command to this window only, and says whether it arrived', () => {
      const { window, made } = open()
      expect(window.send({ type: 'clear' })).toBe(true)
      expect(electron.emitTo).toHaveBeenCalledWith(made.webContents, 'overlay.command', { type: 'clear' })
      electron.emitTo.mockReturnValue(0)
      expect(window.send({ type: 'clear' })).toBe(false)
    })
  })

  describe('going away', () => {
    it('says so, once, when the renderer process is gone', () => {
      const { window, made } = open()
      const listener = vi.fn()
      window.onGone(listener)
      made.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 9 })
      made.emit('closed')
      expect(listener).toHaveBeenCalledTimes(1)
      expect(listener).toHaveBeenCalledWith('crashed')
    })

    it('says so when the window is closed by something else', () => {
      const { window, made } = open()
      const listener = vi.fn()
      window.onGone(listener)
      made.emit('closed')
      expect(listener).toHaveBeenCalledWith('closed')
    })

    it('destroys the window when it is closed, and does not do it twice', () => {
      const { window, made } = open()
      window.close()
      expect(made.destroyed).toBe(true)
      expect(() => {
        window.close()
      }).not.toThrow()
    })
  })
})
