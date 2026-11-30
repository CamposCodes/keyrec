import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary.
const electron = vi.hoisted(() => ({
  session: {
    defaultSession: { setDisplayMediaRequestHandler: vi.fn<(...args: unknown[]) => void>() },
  },
  desktopCapturer: { getSources: vi.fn<(options: unknown) => Promise<unknown[]>>() },
  webContents: { fromFrame: vi.fn<(frame: unknown) => { id: number } | undefined>() },
  app: {
    commandLine: {
      getSwitchValue: vi.fn<(name: string) => string>(() => ''),
      appendSwitch: vi.fn<(name: string, value?: string) => void>(),
    },
  },
}))

vi.mock('electron', () => electron)

import { armDisplayMedia, getDisplayMediaController } from '../capture/display-media'
import { setCaptureCapabilitiesOverride } from '../capture/capabilities'
import { collectModules } from '../lifecycle'
import displayMediaModule from './display-media'

// The wiring that CAP-05 adds to main: src/main/index.ts finds this file by its glob. The handler is
// tested in ../capture/display-media.test.ts.

const handlerCalls = electron.session.defaultSession.setDisplayMediaRequestHandler.mock

beforeEach(() => {
  electron.session.defaultSession.setDisplayMediaRequestHandler.mockReset()
  electron.app.commandLine.getSwitchValue.mockReset().mockReturnValue('')
  electron.app.commandLine.appendSwitch.mockReset()
  setCaptureCapabilitiesOverride({
    platform: 'win32',
    systemVersion: '10.0.26200',
    env: {},
    commandLineSwitch: () => '',
  })
})

afterEach(async () => {
  await displayMediaModule.dispose?.()
  setCaptureCapabilitiesOverride(undefined)
  vi.restoreAllMocks()
})

describe('the display-media module', () => {
  it('is a valid main module with a `ready` that installs and a `dispose` that cleans up', () => {
    const [module] = collectModules({
      './modules/display-media.ts': { default: displayMediaModule },
    })
    expect(module?.name).toBe('display-media')
    expect(typeof displayMediaModule.ready).toBe('function')
    expect(typeof displayMediaModule.dispose).toBe('function')
    // Nothing here has to run before Electron is ready, or waits for a window.
    expect(displayMediaModule.init).toBeUndefined()
    expect(displayMediaModule.start).toBeUndefined()
  })

  it('registers the handler on the default session at `ready`, with the system picker off', async () => {
    await displayMediaModule.ready?.()
    expect(handlerCalls.calls).toHaveLength(1)
    expect(handlerCalls.calls[0]).toEqual([expect.any(Function), { useSystemPicker: false }])
  })

  it('lets the recording machine arm a plan once it is ready, and not before', async () => {
    expect(() => armDisplayMedia({ systemAudio: false })).toThrow(
      expect.objectContaining({ code: 'CAP_E_STREAM' }) as Error,
    )
    await displayMediaModule.ready?.()
    expect(
      armDisplayMedia({ source: { id: 'screen:0:0', name: 'Screen 1' }, systemAudio: true }).mode,
    ).toBe('source')
  })

  it('gives Electron’s default handler back at `dispose`, and the next controller starts clean', async () => {
    await displayMediaModule.ready?.()
    const first = getDisplayMediaController()
    await displayMediaModule.dispose?.()
    expect(handlerCalls.lastCall).toEqual([null])
    expect(getDisplayMediaController()).not.toBe(first)
  })

  it('survives a `dispose` before `ready`', async () => {
    await expect(Promise.resolve(displayMediaModule.dispose?.())).resolves.toBeUndefined()
    expect(handlerCalls.calls).toHaveLength(0)
  })

  it('leaves the command line of Chromium alone, at `ready` and when a plan is armed', async () => {
    await displayMediaModule.ready?.()
    armDisplayMedia({ source: { id: 'screen:0:0', name: 'Screen 1' }, systemAudio: true })
    expect(electron.app.commandLine.appendSwitch).not.toHaveBeenCalled()
  })
})
