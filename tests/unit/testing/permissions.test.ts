import { afterEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  app: { relaunch: vi.fn(), quit: vi.fn() },
  desktopCapturer: { getSources: vi.fn(() => Promise.resolve([])) },
  shell: { openExternal: vi.fn(() => Promise.resolve()) },
  systemPreferences: {
    getMediaAccessStatus: vi.fn(() => 'denied'),
    askForMediaAccess: vi.fn(() => Promise.resolve(false)),
  },
}))
vi.mock('electron', () => electron)

import {
  createPermissionsService,
  disposePermissionsService,
  getPermissionsService,
  setPermissionsOverride,
} from '../../../src/main/services/permissions'
import { CallLog } from '../../../src/main/testing/log'
import {
  StatusPlan,
  defaultPermissionStatus,
  installPermissionsSeam,
  type PermissionsOptions,
  type PermissionsOverride,
} from '../../../src/main/testing/seams/permissions'

afterEach(() => {
  setPermissionsOverride(undefined)
  disposePermissionsService()
  vi.clearAllMocks()
})

const GRANTED: PermissionsOptions = {
  platform: 'darwin',
  screen: 'granted',
  microphone: 'granted',
  microphonePrompt: 'allow',
}

function install(options: Partial<PermissionsOptions> = {}) {
  const setOverride = vi.fn<(override: PermissionsOverride | undefined) => void>()
  const log = new CallLog()
  const installed = installPermissionsSeam({ ...GRANTED, ...options }, { setOverride, log })
  const override = setOverride.mock.calls[0]?.[0]
  if (override === undefined) throw new Error('the seam set no override')
  return { setOverride, log, installed, override }
}

describe('StatusPlan', () => {
  it('holds a plain status', () => {
    const plan = new StatusPlan('denied')
    expect([plan.read(), plan.read(), plan.peek()]).toEqual(['denied', 'denied', 'denied'])
    expect(plan.count).toBe(2)
  })

  it('changes after N reads: `denied` for N polls, then `granted`', () => {
    const plan = new StatusPlan({ initial: 'denied', then: 'granted', afterPolls: 3 })
    expect([plan.read(), plan.read(), plan.read(), plan.read(), plan.read()]).toEqual([
      'denied',
      'denied',
      'denied',
      'granted',
      'granted',
    ])
  })

  it('peeks at the next read without counting it', () => {
    const plan = new StatusPlan({ initial: 'not-determined', then: 'granted', afterPolls: 1 })
    expect(plan.peek()).toBe('not-determined')
    expect(plan.peek()).toBe('not-determined')
    expect(plan.count).toBe(0)
    plan.read()
    expect(plan.peek()).toBe('granted')
  })

  it('is overridden for good by `set`, which is what a person does in System Settings', () => {
    const plan = new StatusPlan({ initial: 'denied', then: 'denied', afterPolls: 5 })
    plan.set('granted')
    expect([plan.read(), plan.peek()]).toEqual(['granted', 'granted'])
  })
})

describe('defaultPermissionStatus', () => {
  it('is granted, and unknown where the OS has no API', () => {
    expect(defaultPermissionStatus('darwin')).toBe('granted')
    expect(defaultPermissionStatus('win32')).toBe('granted')
    expect(defaultPermissionStatus('linux')).toBe('unknown')
  })
})

describe('installPermissionsSeam', () => {
  it('replaces the parts of the host that talk to the OS, and leaves openExternal to the shell seam', () => {
    const { override } = install()
    expect(Object.keys(override).sort()).toEqual([
      'askForMicrophone',
      'platform',
      'readMediaAccess',
      'registerScreenCapture',
      'relaunch',
    ])
    expect(override.platform).toBe('darwin')
  })

  it('answers each read with the configured status, per permission', () => {
    const { override } = install({ screen: 'denied', microphone: 'not-determined' })
    expect(override.readMediaAccess?.('screen')).toBe('denied')
    expect(override.readMediaAccess?.('microphone')).toBe('not-determined')
  })

  it('counts the reads of each permission', () => {
    const { override, installed } = install()
    override.readMediaAccess?.('screen')
    override.readMediaAccess?.('screen')
    override.readMediaAccess?.('microphone')
    expect(installed.handle.reads()).toEqual({ screen: 2, microphone: 1 })
  })

  it('answers the microphone dialog with the configured answer, and the status follows it', async () => {
    const allow = install({ microphone: 'not-determined', microphonePrompt: 'allow' })
    expect(await allow.override.askForMicrophone?.()).toBe(true)
    expect(allow.override.readMediaAccess?.('microphone')).toBe('granted')
    expect(allow.installed.handle.prompts()).toBe(1)

    const deny = install({ microphone: 'not-determined', microphonePrompt: 'deny' })
    expect(await deny.override.askForMicrophone?.()).toBe(false)
    expect(deny.override.readMediaAccess?.('microphone')).toBe('denied')
  })

  it('records a screen capture attempt and a relaunch, and does neither', async () => {
    const { override, installed, log } = install()
    await override.registerScreenCapture?.()
    override.relaunch?.()
    expect(installed.handle.registrations()).toBe(1)
    expect(installed.handle.relaunches()).toBe(1)
    expect(log.list({ seam: 'permissions' }).map((entry) => entry.name)).toEqual([
      'registerScreenCapture',
      'relaunch',
    ])
  })

  it('lets a test change a permission at run time, under either name of the microphone', () => {
    const { override, installed } = install({ screen: 'denied', microphone: 'denied' })
    installed.handle.set('screen', 'granted')
    installed.handle.set('mic', 'granted')
    expect(override.readMediaAccess?.('screen')).toBe('granted')
    expect(installed.handle.status('microphone')).toBe('granted')
    expect(installed.handle.status('mic')).toBe('granted')
  })

  it('removes the override when it is disposed', () => {
    const { setOverride, installed } = install()
    installed.dispose()
    expect(setOverride).toHaveBeenLastCalledWith(undefined)
  })
})

describe('with the real permission service of ARCH-14', () => {
  it('shows the Permissions view data on any OS: screen denied reads as macOS', () => {
    installPermissionsSeam(
      { ...GRANTED, screen: 'denied' },
      { setOverride: setPermissionsOverride, log: new CallLog() },
    )
    const snapshot = getPermissionsService().status()
    expect(snapshot.platform).toBe('darwin')
    expect(snapshot.screen).toEqual({ status: 'denied', action: 'settings' })
    expect(snapshot.microphone).toEqual({ status: 'granted', action: 'none' })
    // The seam read it, not the mocked Electron.
    expect(electron.systemPreferences.getMediaAccessStatus).not.toHaveBeenCalled()
  })

  it('turns `denied` into `granted` after N polls, and asks for a relaunch', () => {
    const installed = installPermissionsSeam(
      { ...GRANTED, screen: { initial: 'denied', then: 'granted', afterPolls: 3 } },
      { setOverride: setPermissionsOverride, log: new CallLog() },
    )
    const service = getPermissionsService() // the first read, at start-up
    const seen = [service.status().screen.status, service.status().screen.status]
    expect(seen).toEqual(['denied', 'denied'])
    const changed = service.status()
    expect(changed.screen.status).toBe('granted')
    expect(changed.relaunchRequired).toBe(true)
    expect(installed.handle.reads().screen).toBe(4)
  })

  it('follows a grant made by the test while the service polls', () => {
    vi.useFakeTimers()
    try {
      const installed = installPermissionsSeam(
        { ...GRANTED, screen: 'denied' },
        { setOverride: setPermissionsOverride, log: new CallLog() },
      )
      const service = getPermissionsService()
      const listener = vi.fn()
      service.subscribe(listener)
      service.startPolling()
      expect(service.polling).toBe(true)

      installed.handle.set('screen', 'granted')
      vi.advanceTimersByTime(1_000)
      expect(listener).toHaveBeenCalledOnce()
      expect(service.polling).toBe(false) // nothing is left to grant
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows the macOS microphone dialog through the seam when the person presses ALLOW', async () => {
    const installed = installPermissionsSeam(
      { ...GRANTED, microphone: 'not-determined' },
      { setOverride: setPermissionsOverride, log: new CallLog() },
    )
    const result = await getPermissionsService().request('microphone')
    expect(result.outcome).toBe('granted')
    expect(installed.handle.prompts()).toBe(1)
    expect(electron.systemPreferences.askForMediaAccess).not.toHaveBeenCalled()
  })

  it('opens the settings page through shell.openExternal, which the shell seam records', async () => {
    installPermissionsSeam(
      { ...GRANTED, screen: 'denied' },
      { setOverride: setPermissionsOverride, log: new CallLog() },
    )
    const result = await getPermissionsService().request('screen')
    expect(result.outcome).toBe('settings-opened')
    expect(electron.shell.openExternal).toHaveBeenCalledWith(
      'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
    )
  })

  it('does not relaunch the app when the service is told to', () => {
    const installed = installPermissionsSeam(GRANTED, {
      setOverride: setPermissionsOverride,
      log: new CallLog(),
    })
    getPermissionsService().relaunch()
    expect(installed.handle.relaunches()).toBe(1)
    expect(electron.app.relaunch).not.toHaveBeenCalled()
    expect(electron.app.quit).not.toHaveBeenCalled()
  })

  it('behaves as Windows or Linux when the config says so', () => {
    installPermissionsSeam(
      { ...GRANTED, platform: 'linux', screen: 'unknown', microphone: 'unknown' },
      { setOverride: setPermissionsOverride, log: new CallLog() },
    )
    const snapshot = createPermissionsService({ host: { platform: 'linux' } }).status()
    expect(snapshot.platform).toBe('linux')
  })
})
