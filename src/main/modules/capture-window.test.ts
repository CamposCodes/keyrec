import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary.
const electron = vi.hoisted(() => ({
  app: {
    on: vi.fn(),
    exit: vi.fn(),
    isPackaged: false,
    commandLine: { appendSwitch: vi.fn<(name: string, value?: string) => void>() },
  },
  dialog: {},
}))
vi.mock('electron', () => electron)

// The Electron window is the host's business (../capture/capture-window-host.test.ts). Here it is a
// stand-in, so that the module is tested for what it wires, and nothing is opened.
const host = vi.hoisted(() => ({
  open: vi.fn(() => {
    throw new Error('not opened in this test')
  }),
}))
vi.mock('../capture/capture-window-host', async (importOriginal) => {
  const original = await importOriginal<typeof import('../capture/capture-window-host')>()
  return { ...original, createElectronCaptureHost: () => host }
})

import { collectModules } from '../lifecycle'
import { getCaptureWindow, setCaptureHost } from '../capture/capture-window'
import { CAPTURE_SWITCHES } from '../capture/capture-window-host'
import captureWindowModule from './capture-window'

beforeEach(() => {
  electron.app.commandLine.appendSwitch.mockClear()
})

afterEach(() => {
  setCaptureHost(undefined)
})

describe('the capture window module', () => {
  it('is a valid main module with an `init`, a `ready` that wires and a `dispose` that cleans up', () => {
    const [module] = collectModules({
      './modules/capture-window.ts': { default: captureWindowModule },
    })
    expect(module?.name).toBe('capture-window')
    expect(typeof captureWindowModule.init).toBe('function')
    expect(typeof captureWindowModule.ready).toBe('function')
    expect(typeof captureWindowModule.dispose).toBe('function')
    // No window is made at startup.
    expect(captureWindowModule.start).toBeUndefined()
  })

  it('stops Chromium from backgrounding the renderer of a hidden window, before the app is ready', () => {
    captureWindowModule.init?.()
    expect(CAPTURE_SWITCHES).toEqual(['disable-renderer-backgrounding'])
    expect(electron.app.commandLine.appendSwitch.mock.calls).toEqual([
      ['disable-renderer-backgrounding'],
    ])
  })

  it('does not touch a switch that the app or another module sets as a list: those replace each other', () => {
    captureWindowModule.init?.()
    const names = electron.app.commandLine.appendSwitch.mock.calls.map(([name]) => name)
    // `enable-features` and `disable-features` keep only the last value that is appended
    // (docs/plan/CHANGE-REQUESTS.md, "From CAP-01"), so this module leaves them alone.
    expect(names).not.toContain('enable-features')
    expect(names).not.toContain('disable-features')
  })

  it('tells the app how to open the window when it is ready, and opens none', async () => {
    expect(() => getCaptureWindow()).toThrow(/no host yet/u)
    await captureWindowModule.ready?.()
    expect(getCaptureWindow().isOpen).toBe(false)
    expect(host.open).not.toHaveBeenCalled()
  })

  it('closes the window and forgets the host when the app quits', async () => {
    await captureWindowModule.ready?.()
    const controller = getCaptureWindow()
    await captureWindowModule.dispose?.()
    await expect(controller.warmUp()).rejects.toThrow(/disposed/u)
    expect(() => getCaptureWindow()).toThrow(/no host yet/u)
  })

  it('sorts before the recording machine, so that it is disposed of after it', () => {
    // Dispose runs in reverse order: `recording` (CAP-09) stops a recording that is still running
    // while the window is there, and this module closes the window after.
    const names = ['recording', captureWindowModule.name].sort()
    expect(names[0]).toBe('capture-window')
  })
})
