import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Command } from '../../shared/ipc/recorder'
import { createMemoryLogger } from '../log'

// The Electron half of the capture window, with a fake BrowserWindow: what it asks the hardened
// factory for, what it loads, how it tells the controller that the page loaded or is gone, and that
// a command goes to this window and no other.

class FakeContents extends EventEmitter {
  id = 42
}

class FakeWindow extends EventEmitter {
  readonly webContents = new FakeContents()
  destroyed = false
  readonly loadURL = vi.fn<(url: string) => Promise<void>>(() => Promise.resolve())
  readonly destroy = vi.fn(() => {
    this.destroyed = true
    this.emit('closed')
  })

  isDestroyed(): boolean {
    return this.destroyed
  }
}

// The spies are made before the modules are mocked (the factory of a mock runs when the module is first
// imported, which is before the classes above exist), and the classes are put in when a window is made.
const electron = vi.hoisted(() => ({
  windows: [] as unknown[],
  createWindow: vi.fn<(kind: string, options: unknown) => unknown>(),
  emitTo: vi.fn<(target: unknown, channel: string, payload: unknown) => number>(),
}))

vi.mock('../windows/factory', () => ({ createWindow: electron.createWindow }))
vi.mock('../ipc/router', () => ({ emitTo: electron.emitTo }))

/** A fake window is made by `makeWindow`, which `beforeEach` puts into the spy. */
function makeWindow(): FakeWindow {
  const window = new FakeWindow()
  electron.windows.push(window)
  return window
}

import {
  applyCaptureSwitches,
  CAPTURE_PAGE,
  CAPTURE_SWITCHES,
  createElectronCaptureHost,
} from './capture-window-host'

function open(): {
  window: FakeWindow
  host: ReturnType<ReturnType<typeof createElectronCaptureHost>['open']>
  logs: ReturnType<typeof createMemoryLogger>
} {
  const logs = createMemoryLogger('capture.window')
  const host = createElectronCaptureHost({ log: logs.logger }).open()
  const window = electron.windows.at(-1)
  if (!(window instanceof FakeWindow)) throw new Error('no window was made')
  return { window, host, logs }
}

beforeEach(() => {
  electron.windows.length = 0
  electron.createWindow.mockReset().mockImplementation(() => makeWindow())
  electron.emitTo.mockReset().mockReturnValue(1)
})

describe('the window', () => {
  it('comes from the hardened factory as the capture kind, small, and unable to take the focus', () => {
    open()
    expect(electron.createWindow).toHaveBeenCalledTimes(1)
    const [kind, options] = electron.createWindow.mock.calls[0] ?? []
    expect(kind).toBe('capture')
    expect(options).toMatchObject({ width: 320, height: 180, focusable: false })
    // `show` is the factory's to leave off: this file never asks for a visible window.
    expect(options).not.toHaveProperty('show', true)
    // And it passes no webPreferences: the factory refuses them.
    expect(options).not.toHaveProperty('webPreferences')
  })

  it('loads the capture page of the app', () => {
    const { window } = open()
    expect(CAPTURE_PAGE).toBe('capture.html')
    expect(window.loadURL).toHaveBeenCalledTimes(1)
    expect(window.loadURL.mock.calls[0]?.[0]).toMatch(/\/capture\.html$/u)
  })

  it('is known by the id of its web contents, which is read at once', () => {
    const { host } = open()
    expect(host.id).toBe(42)
  })
})

describe('loading', () => {
  it('settles when the page has loaded', async () => {
    const { window, host } = open()
    window.webContents.emit('did-finish-load')
    await expect(host.loaded).resolves.toBeUndefined()
  })

  it('fails when the main frame fails to load, and says why, and logs it', async () => {
    const { window, host, logs } = open()
    window.webContents.emit(
      'did-fail-load',
      {},
      -6,
      'ERR_FILE_NOT_FOUND',
      'app://keyrec/capture.html',
      true,
    )
    await expect(host.loaded).rejects.toThrow(/ERR_FILE_NOT_FOUND \(-6\)/u)
    expect(logs.records.map((record) => record.msg)).toEqual([
      'The capture page could not be loaded',
    ])
  })

  it('does not call a navigation that was replaced a failure', async () => {
    const { window, host } = open()
    window.webContents.emit(
      'did-fail-load',
      {},
      -3,
      'ERR_ABORTED',
      'app://keyrec/capture.html',
      true,
    )
    window.webContents.emit('did-finish-load')
    await expect(host.loaded).resolves.toBeUndefined()
  })

  it('does not call the failure of a sub frame a failure of the page', async () => {
    const { window, host } = open()
    window.webContents.emit('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', 'app://keyrec/x', false)
    window.webContents.emit('did-finish-load')
    await expect(host.loaded).resolves.toBeUndefined()
  })

  it('fails when the load itself is refused, whatever it is refused with', async () => {
    // A window that refuses to load from the start: the host asks for the page as soon as it has it.
    const refusingWith = (reason: unknown): void => {
      electron.createWindow.mockImplementationOnce(() => {
        const window = makeWindow()
        window.loadURL.mockRejectedValueOnce(reason)
        return window
      })
    }
    refusingWith(new Error('ERR_FAILED'))
    await expect(open().host.loaded).rejects.toThrow('ERR_FAILED')

    refusingWith('not an Error')
    await expect(open().host.loaded).rejects.toThrow('not an Error')
  })
})

describe('commands', () => {
  const command: Command = { type: 'start', id: 'c1' }

  it('go to this window and no other, checked against the schema by emitTo', () => {
    const { window, host } = open()
    expect(host.send(command)).toBe(true)
    expect(electron.emitTo).toHaveBeenCalledWith(window.webContents, 'recorder.command', command)
  })

  it('say when they did not reach the window', () => {
    const { host } = open()
    electron.emitTo.mockReturnValue(0)
    expect(host.send(command)).toBe(false)
  })
})

describe('going away', () => {
  it('tells the listener when the process is gone, and why', () => {
    const { window, host } = open()
    const reasons: string[] = []
    host.onGone((reason) => reasons.push(reason))
    window.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 139 })
    expect(reasons).toEqual(['crashed'])
  })

  it('tells the listener when the window is closed', () => {
    const { window, host } = open()
    const reasons: string[] = []
    host.onGone((reason) => reasons.push(reason))
    window.emit('closed')
    expect(reasons).toEqual(['closed'])
  })

  it('tells it once, whichever comes first', () => {
    const { window, host } = open()
    const reasons: string[] = []
    host.onGone((reason) => reasons.push(reason))
    window.webContents.emit('render-process-gone', {}, { reason: 'killed' })
    window.emit('closed')
    expect(reasons).toEqual(['killed'])
  })
})

describe('closing', () => {
  it('destroys the window, once', () => {
    const { window, host } = open()
    host.close()
    host.close()
    expect(window.destroy).toHaveBeenCalledTimes(1)
  })

  it('does not touch a window that is gone already', () => {
    const { window, host } = open()
    window.destroyed = true
    host.close()
    expect(window.destroy).not.toHaveBeenCalled()
  })
})

describe('the switches of Chromium', () => {
  it('keep the renderer of a hidden window from being backgrounded, and nothing else', () => {
    // Nothing else: `enable-features` and `disable-features` keep only the last value appended, so a
    // second module that sets them would replace this one's (docs/plan/CHANGE-REQUESTS.md, "From CAP-01").
    expect(CAPTURE_SWITCHES).toEqual(['disable-renderer-backgrounding'])
  })

  it('are put on the command line, one call each, without a value', () => {
    const appended: unknown[][] = []
    applyCaptureSwitches({
      appendSwitch: (...args: unknown[]) => {
        appended.push(args)
      },
    })
    expect(appended).toEqual([['disable-renderer-backgrounding']])
  })
})

describe('the logger', () => {
  it('is the one of the capture window when none is given: making the host needs no options', () => {
    expect(() => createElectronCaptureHost()).not.toThrow()
  })
})
