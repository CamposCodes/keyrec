import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary. Everything the
// service reads from Electron is here, so a test can change what the OS says and see what was called.
const electron = vi.hoisted(() => {
  const mocks = {
    getMediaAccessStatus: vi.fn<(kind: string) => string>(),
    askForMediaAccess: vi.fn<(kind: string) => Promise<boolean>>(),
    getSources: vi.fn<(options: unknown) => Promise<unknown[]>>(),
    openExternal: vi.fn<(url: string) => Promise<void>>(),
    relaunch: vi.fn<() => void>(),
    quit: vi.fn<() => void>(),
  }
  // Optional members, because Linux has no getMediaAccessStatus and Windows no askForMediaAccess.
  const systemPreferences: {
    getMediaAccessStatus?: Mock<(kind: string) => string>
    askForMediaAccess?: Mock<(kind: string) => Promise<boolean>>
  } = {
    getMediaAccessStatus: mocks.getMediaAccessStatus,
    askForMediaAccess: mocks.askForMediaAccess,
  }
  return { mocks, systemPreferences }
})

vi.mock('electron', () => ({
  app: { relaunch: electron.mocks.relaunch, quit: electron.mocks.quit },
  desktopCapturer: { getSources: electron.mocks.getSources },
  shell: { openExternal: electron.mocks.openExternal },
  systemPreferences: electron.systemPreferences,
}))

import { errorCodeOf, KeyrecError } from '../../shared/errors'
import type { PermissionKind, PermissionsSnapshot } from '../../shared/ipc/permissions'
import { isWaylandSession } from '../capture/capabilities'
import { createMemoryLogger, type MemoryLogger } from '../log'
import {
  actionFor,
  buildSnapshot,
  createPermissionsService,
  disposePermissionsService,
  getPermissionsService,
  isSettled,
  normalizeStatus,
  platformOf,
  PermissionsService,
  POLL_INTERVAL_MS,
  REGISTER_TIMEOUT_MS,
  setPermissionsOverride,
  settingsLink,
  type PermissionsHost,
} from './permissions'

// Unit tests for ARCH-14, per operating system. The host is a set of fakes (plain functions), so a
// test says what "the OS" answers, changes it, and reads back what the service did. The macOS and
// Windows links are checked as the exact strings the service passes to `shell.openExternal`. Whether
// macOS accepts them could only be seen on a Mac (docs/plan/CHANGE-REQUESTS.md, "From ARCH-14").

const MAC_MICROPHONE = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'
const MAC_SCREEN = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
const WINDOWS_MICROPHONE = 'ms-settings:privacy-microphone'

type OsState = Record<PermissionKind, unknown>

interface Rig {
  readonly service: PermissionsService
  readonly host: PermissionsHost
  /** What the fake OS says. Change a field and the next read sees it. */
  readonly os: OsState
  /** Host actions in the order they happened (`ask`, `register`, `open <url>`, `relaunch`). */
  readonly calls: string[]
  readonly memory: MemoryLogger
}

interface RigOptions {
  readonly env?: Record<string, string | undefined>
  readonly calls?: string[]
  readonly host?: Partial<PermissionsHost>
}

function rig(platform: NodeJS.Platform, os: OsState, options: RigOptions = {}): Rig {
  const calls = options.calls ?? []
  const memory = createMemoryLogger('permissions')
  const host: PermissionsHost = {
    platform,
    env: options.env ?? {},
    readMediaAccess: vi.fn((kind: PermissionKind): unknown => os[kind]),
    askForMicrophone: vi.fn(() => {
      calls.push('ask')
      return Promise.resolve(true)
    }),
    registerScreenCapture: vi.fn(() => {
      calls.push('register')
      return Promise.resolve()
    }),
    openExternal: vi.fn((url: string) => {
      calls.push(`open ${url}`)
      return Promise.resolve()
    }),
    relaunch: vi.fn(() => {
      calls.push('relaunch')
    }),
    ...options.host,
  }
  const service = createPermissionsService({ host, logger: memory.logger })
  return { service, host, os, calls, memory }
}

/** How many times the service has asked the fake OS for a status. */
function reads(t: Rig): number {
  return vi.mocked(t.host.readMediaAccess).mock.calls.length
}

function recordsAt(t: Rig, level: 'info' | 'warn' | 'error'): { msg: string; data?: unknown }[] {
  return t.memory.records.filter((record) => record.level === level)
}

function thrownBy(run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    return error
  }
  throw new Error('expected the call to throw')
}

beforeEach(() => {
  for (const mock of Object.values(electron.mocks)) mock.mockReset()
  electron.systemPreferences.getMediaAccessStatus = electron.mocks.getMediaAccessStatus
  electron.systemPreferences.askForMediaAccess = electron.mocks.askForMediaAccess
  electron.mocks.getMediaAccessStatus.mockReturnValue('granted')
  electron.mocks.askForMediaAccess.mockResolvedValue(true)
  electron.mocks.getSources.mockResolvedValue([])
  electron.mocks.openExternal.mockResolvedValue(undefined)
})

afterEach(() => {
  disposePermissionsService()
  setPermissionsOverride(undefined)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------------------------
// Status per operating system
// ---------------------------------------------------------------------------------------------

describe('status on macOS', () => {
  it.each([
    ['granted', 'granted', 'none', 'none'],
    ['not-determined', 'denied', 'prompt', 'settings'],
    ['denied', 'denied', 'settings', 'settings'],
    ['restricted', 'granted', 'settings', 'none'],
    ['granted', 'not-determined', 'none', 'settings'],
    ['unknown', 'unknown', 'settings', 'settings'],
  ] as const)(
    'reads microphone %s and screen %s, and offers %s and %s',
    (microphone, screen, microphoneAction, screenAction) => {
      const t = rig('darwin', { microphone, screen })
      expect(t.service.status()).toEqual({
        platform: 'darwin',
        microphone: { status: microphone, action: microphoneAction },
        screen: { status: screen, action: screenAction },
        relaunchRequired: false,
        notes: [],
      })
      expect(t.host.readMediaAccess).toHaveBeenCalledWith('microphone')
      expect(t.host.readMediaAccess).toHaveBeenCalledWith('screen')
    },
  )

  it('has no Wayland note, whatever the environment says', () => {
    const t = rig(
      'darwin',
      { microphone: 'granted', screen: 'granted' },
      { env: { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' } },
    )
    expect(t.service.status().notes).toEqual([])
  })
})

describe('status on Windows', () => {
  it.each([
    ['granted', 'none'],
    ['denied', 'settings'],
    ['not-determined', 'settings'],
    ['restricted', 'settings'],
  ] as const)('reads microphone %s and offers %s; screen capture needs no grant', (mic, action) => {
    const t = rig('win32', { microphone: mic, screen: 'granted' })
    expect(t.service.status()).toEqual({
      platform: 'win32',
      microphone: { status: mic, action },
      screen: { status: 'granted', action: 'none' },
      relaunchRequired: false,
      notes: [],
    })
  })

  it('has no page to send a person to for the screen, even if the OS reported it short of granted', () => {
    const t = rig('win32', { microphone: 'granted', screen: 'denied' })
    expect(t.service.status().screen).toEqual({ status: 'denied', action: 'none' })
  })
})

describe('status on Linux', () => {
  it('reads unknown for both when the OS has no way to ask, and offers no action', () => {
    const t = rig('linux', { microphone: undefined, screen: undefined })
    expect(t.service.status()).toEqual({
      platform: 'linux',
      microphone: { status: 'unknown', action: 'none' },
      screen: { status: 'unknown', action: 'none' },
      relaunchRequired: false,
      notes: [],
    })
  })

  // The portal note follows the rule of the capture probe (isWaylandSession in ../capture/
  // capabilities.ts), which is Chromium's own: a session type that begins with "wayland" (case
  // sensitive) AND a WAYLAND_DISPLAY. Either one alone, or a stray WAYLAND_DISPLAY under X11, is not a
  // Wayland session, and Chromium then shows no portal picker.
  it.each([
    [{ XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' }, ['pipewire-portal']],
    [
      { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' },
      ['pipewire-portal'],
    ],
    [{ XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: '' }, ['pipewire-portal']],
    [{ XDG_SESSION_TYPE: 'wayland' }, []],
    [{ WAYLAND_DISPLAY: 'wayland-0' }, []],
    [{ XDG_SESSION_TYPE: 'WAYLAND', WAYLAND_DISPLAY: 'wayland-0' }, []],
    [{ XDG_SESSION_TYPE: 'x11', WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' }, []],
    [{ XDG_SESSION_TYPE: 'x11' }, []],
    [{ XDG_SESSION_TYPE: 'tty', WAYLAND_DISPLAY: '' }, []],
    [{}, []],
  ] as const)('with the environment %j says %j', (env, notes) => {
    const t = rig('linux', { microphone: undefined, screen: undefined }, { env })
    expect(t.service.status().notes).toEqual(notes)
    // One rule for the whole app: the service shows the note when the capture probe sees Wayland.
    expect(notes.length > 0).toBe(isWaylandSession(env))
  })

  it('treats every platform that is neither macOS nor Windows as Linux', () => {
    const t = rig('freebsd', { microphone: undefined, screen: undefined })
    expect(t.service.status().platform).toBe('linux')
  })
})

describe('what the OS may answer', () => {
  it.each(['allowed', 'GRANTED', '', 7, null, undefined, {}, ['granted']])(
    'reads %j as unknown',
    (raw) => {
      const t = rig('darwin', { microphone: raw, screen: 'granted' })
      expect(t.service.status().microphone).toEqual({ status: 'unknown', action: 'settings' })
    },
  )

  it('reads unknown and logs once per streak when the OS call throws, and logs again after a recovery', () => {
    let broken = true
    const t = rig(
      'darwin',
      { microphone: 'granted', screen: 'granted' },
      {
        host: {
          readMediaAccess: (kind) => {
            if (kind === 'microphone' && broken) throw new Error('TCC database is busy')
            return 'granted'
          },
        },
      },
    )

    expect(t.service.status().microphone.status).toBe('unknown')
    expect(t.service.status().microphone.status).toBe('unknown')
    const warnings = recordsAt(t, 'warn')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatchObject({
      msg: 'Could not read a permission status from the OS',
      data: { kind: 'microphone' },
    })

    broken = false
    expect(t.service.status().microphone.status).toBe('granted')
    broken = true
    t.service.status()
    expect(recordsAt(t, 'warn')).toHaveLength(2)
  })

  it('logs the state at startup, without anything a person said or a path', () => {
    const t = rig('darwin', { microphone: 'denied', screen: 'granted' })
    expect(recordsAt(t, 'info')[0]).toMatchObject({
      msg: 'Permission status at startup',
      data: { platform: 'darwin', microphone: 'denied', screen: 'granted' },
    })
  })
})

// ---------------------------------------------------------------------------------------------
// relaunchRequired
// ---------------------------------------------------------------------------------------------

describe('relaunchRequired on macOS', () => {
  it('turns on once Screen Recording is granted after it was short of granted in this run, and stays', () => {
    const t = rig('darwin', { microphone: 'granted', screen: 'denied' })
    expect(t.service.status().relaunchRequired).toBe(false)
    t.os.screen = 'granted'
    expect(t.service.status().relaunchRequired).toBe(true)
    // The process still has to restart, so it does not turn itself off.
    expect(t.service.status().relaunchRequired).toBe(true)
  })

  it('stays off for a run that started with everything granted', () => {
    const t = rig('darwin', { microphone: 'granted', screen: 'granted' })
    expect(t.service.status().relaunchRequired).toBe(false)
    expect(t.service.status().relaunchRequired).toBe(false)
  })

  it('follows a grant that is revoked and given again, since the memory outlives the status', () => {
    const t = rig('darwin', { microphone: 'granted', screen: 'denied' })
    t.os.screen = 'granted'
    expect(t.service.status().relaunchRequired).toBe(true)
    t.os.screen = 'denied'
    expect(t.service.status().relaunchRequired).toBe(false)
    t.os.screen = 'granted'
    expect(t.service.status().relaunchRequired).toBe(true)
  })

  it.each([
    ['denied', true],
    ['restricted', true],
    ['not-determined', false],
  ] as const)(
    'counts a microphone that was %s earlier: relaunch %s once it is granted',
    (before, expected) => {
      const t = rig('darwin', { microphone: before, screen: 'granted' })
      t.os.microphone = 'granted'
      expect(t.service.status().relaunchRequired).toBe(expected)
    },
  )

  it('does not count a Screen Recording reading of unknown', () => {
    const t = rig('darwin', { microphone: 'granted', screen: 'unknown' })
    t.os.screen = 'granted'
    expect(t.service.status().relaunchRequired).toBe(false)
  })

  it.each(['win32', 'linux'] as const)('is never on for %s', (platform) => {
    const t = rig(platform, { microphone: 'denied', screen: 'denied' })
    t.os.microphone = 'granted'
    t.os.screen = 'granted'
    expect(t.service.status().relaunchRequired).toBe(false)
  })
})

// ---------------------------------------------------------------------------------------------
// Deep links
// ---------------------------------------------------------------------------------------------

// SM-04: the deep link is opened. The exact strings below are what `shell.openExternal` receives.
describe('openSettings (SM-04)', () => {
  it.each([
    ['darwin', 'microphone', MAC_MICROPHONE],
    ['darwin', 'screen', MAC_SCREEN],
    ['win32', 'microphone', WINDOWS_MICROPHONE],
  ] as const)('on %s opens the %s page by its constant link', async (platform, kind, url) => {
    const t = rig(platform, { microphone: 'denied', screen: 'denied' })
    await expect(t.service.openSettings(kind)).resolves.toBe(true)
    expect(t.host.openExternal).toHaveBeenCalledExactlyOnceWith(url)
  })

  it.each([
    ['win32', 'screen'],
    ['linux', 'microphone'],
    ['linux', 'screen'],
    ['freebsd', 'microphone'],
  ] as const)('has no page for %s %s: it says so and opens nothing', async (platform, kind) => {
    const t = rig(platform, { microphone: 'denied', screen: 'denied' })
    await expect(t.service.openSettings(kind)).resolves.toBe(false)
    expect(t.host.openExternal).not.toHaveBeenCalled()
  })

  it('answers false and logs, without throwing, when the OS refuses', async () => {
    const t = rig(
      'darwin',
      { microphone: 'denied', screen: 'denied' },
      { host: { openExternal: () => Promise.reject(new Error('no handler for the scheme')) } },
    )
    await expect(t.service.openSettings('screen')).resolves.toBe(false)
    expect(recordsAt(t, 'warn')).toContainEqual(
      expect.objectContaining({
        msg: 'The system could not open a privacy settings page',
        data: expect.objectContaining({ platform: 'darwin', kind: 'screen' }) as unknown,
      }) as unknown,
    )
  })
})

describe('settingsLink', () => {
  it.each([
    ['darwin', 'microphone', MAC_MICROPHONE],
    ['darwin', 'screen', MAC_SCREEN],
    ['win32', 'microphone', WINDOWS_MICROPHONE],
    ['win32', 'screen', undefined],
    ['linux', 'microphone', undefined],
    ['linux', 'screen', undefined],
  ] as const)('on %s, %s is %s', (platform, kind, url) => {
    expect(settingsLink(platform, kind)).toBe(url)
  })
})

// ---------------------------------------------------------------------------------------------
// request
// ---------------------------------------------------------------------------------------------

describe('request', () => {
  it('does nothing for a permission that is granted already', async () => {
    const t = rig('darwin', { microphone: 'granted', screen: 'granted' })
    const result = await t.service.request('screen')
    expect(result.outcome).toBe('granted')
    expect(result.snapshot).toEqual(t.service.status())
    expect(t.calls).toEqual([])
  })

  describe('the macOS microphone that was never asked', () => {
    it('shows the system dialog and reports granted when the person allows it', async () => {
      const calls: string[] = []
      const os: OsState = { microphone: 'not-determined', screen: 'granted' }
      const t = rig('darwin', os, {
        calls,
        host: {
          askForMicrophone: () => {
            calls.push('ask')
            os.microphone = 'granted'
            return Promise.resolve(true)
          },
        },
      })
      const seen: PermissionsSnapshot[] = []
      t.service.subscribe((snapshot) => {
        seen.push(snapshot)
      })

      const result = await t.service.request('microphone')

      expect(result.outcome).toBe('granted')
      expect(result.snapshot.microphone).toEqual({ status: 'granted', action: 'none' })
      // An answer to the dialog takes effect at once: no relaunch.
      expect(result.snapshot.relaunchRequired).toBe(false)
      // The page is not opened, and the change reached the listeners once.
      expect(calls).toEqual(['ask'])
      expect(seen).toEqual([result.snapshot])
    })

    it('reports denied when the person says no, and then offers the settings page', async () => {
      const calls: string[] = []
      const os: OsState = { microphone: 'not-determined', screen: 'granted' }
      const t = rig('darwin', os, {
        calls,
        host: {
          askForMicrophone: () => {
            calls.push('ask')
            os.microphone = 'denied'
            return Promise.resolve(false)
          },
        },
      })

      const result = await t.service.request('microphone')

      expect(result.outcome).toBe('denied')
      expect(result.snapshot.microphone).toEqual({ status: 'denied', action: 'settings' })
      expect(calls).toEqual(['ask'])
    })

    it('reports denied, and logs, when the dialog itself fails', async () => {
      const t = rig(
        'darwin',
        { microphone: 'not-determined', screen: 'granted' },
        { host: { askForMicrophone: () => Promise.reject(new Error('no dialog')) } },
      )

      const result = await t.service.request('microphone')

      expect(result.outcome).toBe('denied')
      expect(result.snapshot.microphone).toEqual({ status: 'not-determined', action: 'prompt' })
      expect(recordsAt(t, 'warn').map((record) => record.msg)).toContain(
        'The system microphone dialog failed',
      )
    })
  })

  describe('a macOS permission that only System Settings can change', () => {
    it('opens the microphone page for a denied microphone, with no dialog', async () => {
      const t = rig('darwin', { microphone: 'denied', screen: 'granted' })
      const result = await t.service.request('microphone')
      expect(result.outcome).toBe('settings-opened')
      expect(t.calls).toEqual([`open ${MAC_MICROPHONE}`])
    })

    it('makes macOS list the app first, then opens the Screen Recording page', async () => {
      const t = rig('darwin', { microphone: 'granted', screen: 'denied' })
      const result = await t.service.request('screen')
      expect(result.outcome).toBe('settings-opened')
      expect(result.snapshot.screen).toEqual({ status: 'denied', action: 'settings' })
      expect(t.calls).toEqual(['register', `open ${MAC_SCREEN}`])
    })

    it('opens the page even when the capture attempt fails, and logs it', async () => {
      const calls: string[] = []
      const t = rig(
        'darwin',
        { microphone: 'granted', screen: 'denied' },
        {
          calls,
          host: { registerScreenCapture: () => Promise.reject(new Error('capture refused')) },
        },
      )
      const result = await t.service.request('screen')
      expect(result.outcome).toBe('settings-opened')
      expect(calls).toEqual([`open ${MAC_SCREEN}`])
      expect(recordsAt(t, 'warn').map((record) => record.msg)).toContain(
        'Could not make a screen capture attempt for macOS to list the app',
      )
    })

    it('opens the page without waiting for a capture attempt that never ends', async () => {
      vi.useFakeTimers()
      const calls: string[] = []
      const t = rig(
        'darwin',
        { microphone: 'granted', screen: 'denied' },
        {
          calls,
          // The attempt is still in flight when the page opens, and its late failure is harmless.
          host: { registerScreenCapture: () => new Promise<void>(() => undefined) },
        },
      )

      const pending = t.service.request('screen')
      await vi.advanceTimersByTimeAsync(REGISTER_TIMEOUT_MS - 1)
      expect(calls).toEqual([])
      await vi.advanceTimersByTimeAsync(1)

      await expect(pending).resolves.toMatchObject({ outcome: 'settings-opened' })
      expect(calls).toEqual([`open ${MAC_SCREEN}`])
      expect(recordsAt(t, 'warn').map((record) => record.msg)).toContain(
        'The screen capture attempt for macOS is slow, opening System Settings without it',
      )
      expect(vi.getTimerCount()).toBe(0)
    })

    it('leaves no timer behind when the capture attempt is quick', async () => {
      vi.useFakeTimers()
      const t = rig('darwin', { microphone: 'granted', screen: 'denied' })
      await t.service.request('screen')
      expect(vi.getTimerCount()).toBe(0)
      expect(recordsAt(t, 'warn')).toEqual([])
    })

    it('reports unavailable when the page cannot be opened', async () => {
      const t = rig(
        'darwin',
        { microphone: 'granted', screen: 'denied' },
        { host: { openExternal: () => Promise.reject(new Error('refused')) } },
      )
      const result = await t.service.request('screen')
      expect(result.outcome).toBe('unavailable')
    })

    it('reports granted, and a relaunch, when the grant arrives while the page opens', async () => {
      const os: OsState = { microphone: 'granted', screen: 'denied' }
      const t = rig('darwin', os, {
        host: {
          openExternal: () => {
            os.screen = 'granted'
            return Promise.resolve()
          },
        },
      })
      const result = await t.service.request('screen')
      expect(result.outcome).toBe('granted')
      expect(result.snapshot.relaunchRequired).toBe(true)
    })
  })

  describe('on Windows', () => {
    it('opens the microphone privacy page for a microphone that the setting blocks', async () => {
      const t = rig('win32', { microphone: 'denied', screen: 'granted' })
      const result = await t.service.request('microphone')
      expect(result.outcome).toBe('settings-opened')
      // No dialog, and no capture attempt: both are macOS's.
      expect(t.calls).toEqual([`open ${WINDOWS_MICROPHONE}`])
    })

    it('has nothing to do for the screen', async () => {
      const t = rig('win32', { microphone: 'granted', screen: 'denied' })
      const result = await t.service.request('screen')
      expect(result.outcome).toBe('unavailable')
      expect(t.calls).toEqual([])
    })
  })

  describe('on Linux', () => {
    it.each(['microphone', 'screen'] as const)('has nothing to do for the %s', async (kind) => {
      const t = rig('linux', { microphone: undefined, screen: undefined })
      const result = await t.service.request(kind)
      expect(result.outcome).toBe('unavailable')
      expect(result.snapshot.platform).toBe('linux')
      expect(t.calls).toEqual([])
    })
  })
})

// ---------------------------------------------------------------------------------------------
// assertGranted (the CAP_E_PERMISSION_* codes)
// ---------------------------------------------------------------------------------------------

// FR-01 (docs/plan/05 section 4.2): permission denied, for the screen (macOS) and the microphone
// (every OS). The E2E half of FR-01 waits for TEST-02's `permissions` seam.
describe('assertGranted (FR-01)', () => {
  it('returns the snapshot it checked when everything asked for is granted', () => {
    const t = rig('darwin', { microphone: 'granted', screen: 'granted' })
    expect(t.service.assertGranted(['screen', 'microphone'])).toEqual(t.service.status())
  })

  it('lets `unknown` through, because Linux cannot say and the stream fails by itself if it must', () => {
    const t = rig('linux', { microphone: undefined, screen: undefined })
    expect(() => t.service.assertGranted(['screen', 'microphone'])).not.toThrow()
  })

  it('throws CAP_E_PERMISSION_SCREEN for a screen that is not granted, with its context', () => {
    const t = rig('darwin', { microphone: 'granted', screen: 'denied' })
    const error = thrownBy(() => t.service.assertGranted(['screen']))
    expect(error).toBeInstanceOf(KeyrecError)
    expect(errorCodeOf(error)).toBe('CAP_E_PERMISSION_SCREEN')
    expect(error).toMatchObject({
      message: 'Screen recording permission is not granted',
      details: { kind: 'screen', status: 'denied', platform: 'darwin' },
    })
  })

  it('throws CAP_E_PERMISSION_MIC for a microphone that is not granted', () => {
    const t = rig('win32', { microphone: 'denied', screen: 'granted' })
    const error = thrownBy(() => t.service.assertGranted(['microphone']))
    expect(errorCodeOf(error)).toBe('CAP_E_PERMISSION_MIC')
    expect(error).toMatchObject({
      message: 'Microphone permission is not granted',
      details: { kind: 'microphone', status: 'denied', platform: 'win32' },
    })
  })

  it.each(['denied', 'not-determined', 'restricted'] as const)(
    'counts a %s microphone as not granted',
    (status) => {
      const t = rig('darwin', { microphone: status, screen: 'granted' })
      expect(errorCodeOf(thrownBy(() => t.service.assertGranted(['microphone'])))).toBe(
        'CAP_E_PERMISSION_MIC',
      )
    },
  )

  it('names the screen first when both are missing, in whatever order they were asked for', () => {
    const t = rig('darwin', { microphone: 'denied', screen: 'denied' })
    for (const kinds of [
      ['microphone', 'screen'],
      ['screen', 'microphone'],
    ] as const) {
      expect(errorCodeOf(thrownBy(() => t.service.assertGranted(kinds)))).toBe(
        'CAP_E_PERMISSION_SCREEN',
      )
    }
  })

  it('looks only at what it was asked about', () => {
    const t = rig('darwin', { microphone: 'granted', screen: 'denied' })
    expect(() => t.service.assertGranted(['microphone'])).not.toThrow()
    expect(() => t.service.assertGranted([])).not.toThrow()
    const u = rig('darwin', { microphone: 'denied', screen: 'granted' })
    expect(errorCodeOf(thrownBy(() => u.service.assertGranted(['microphone'])))).toBe(
      'CAP_E_PERMISSION_MIC',
    )
  })
})

// ---------------------------------------------------------------------------------------------
// Polling
// ---------------------------------------------------------------------------------------------

// SM-03 (docs/plan/05 section 4.1): "polling stops" once granted, under a fake clock.
describe('polling (SM-03)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('reads the OS once a second, and pushes nothing while nothing changes', () => {
    const t = rig('darwin', { microphone: 'not-determined', screen: 'denied' })
    const seen: PermissionsSnapshot[] = []
    t.service.subscribe((snapshot) => {
      seen.push(snapshot)
    })
    expect(t.service.polling).toBe(false)

    const snapshot = t.service.startPolling()
    expect(snapshot.screen.status).toBe('denied')
    expect(t.service.polling).toBe(true)
    expect(vi.getTimerCount()).toBe(1)

    const before = reads(t)
    vi.advanceTimersByTime(POLL_INTERVAL_MS - 1)
    expect(reads(t)).toBe(before)
    vi.advanceTimersByTime(1)
    // One tick reads both permissions.
    expect(reads(t)).toBe(before + 2)
    vi.advanceTimersByTime(2 * POLL_INTERVAL_MS)
    expect(reads(t)).toBe(before + 6)
    expect(seen).toEqual([])
    expect(t.service.polling).toBe(true)
  })

  it('pushes each change once, and stops by itself when everything is granted', () => {
    const t = rig('darwin', { microphone: 'not-determined', screen: 'denied' })
    const seen: PermissionsSnapshot[] = []
    t.service.subscribe((snapshot) => {
      seen.push(snapshot)
    })
    t.service.startPolling()

    t.os.microphone = 'granted'
    vi.advanceTimersByTime(POLL_INTERVAL_MS)
    expect(seen.map((snapshot) => snapshot.microphone.status)).toEqual(['granted'])
    // The screen is still short, so the poll goes on.
    expect(t.service.polling).toBe(true)

    vi.advanceTimersByTime(POLL_INTERVAL_MS)
    expect(seen).toHaveLength(1)

    t.os.screen = 'granted'
    vi.advanceTimersByTime(POLL_INTERVAL_MS)
    expect(seen).toHaveLength(2)
    expect(seen[1]).toEqual({
      platform: 'darwin',
      microphone: { status: 'granted', action: 'none' },
      screen: { status: 'granted', action: 'none' },
      // Screen Recording was short of granted in this run, so macOS wants a relaunch.
      relaunchRequired: true,
      notes: [],
    })
    expect(t.service.polling).toBe(false)
    expect(vi.getTimerCount()).toBe(0)

    // Stopped means stopped: no more reads, however long it waits.
    const after = reads(t)
    vi.advanceTimersByTime(10 * POLL_INTERVAL_MS)
    expect(reads(t)).toBe(after)
  })

  it('keeps going while a permission is denied or restricted, and notices a grant later', () => {
    const t = rig('win32', { microphone: 'restricted', screen: 'granted' })
    t.service.startPolling()
    vi.advanceTimersByTime(30 * POLL_INTERVAL_MS)
    expect(t.service.polling).toBe(true)
    t.os.microphone = 'granted'
    vi.advanceTimersByTime(POLL_INTERVAL_MS)
    expect(t.service.polling).toBe(false)
  })

  it('does not start when nothing is left to grant', () => {
    const granted = rig('darwin', { microphone: 'granted', screen: 'granted' })
    expect(granted.service.startPolling().microphone.status).toBe('granted')
    expect(granted.service.polling).toBe(false)

    // Linux reads unknown for both, and no reading will ever say more.
    const linux = rig('linux', { microphone: undefined, screen: undefined })
    expect(linux.service.startPolling().platform).toBe('linux')
    expect(linux.service.polling).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('never runs two polls at once', () => {
    const t = rig('darwin', { microphone: 'denied', screen: 'denied' })
    t.service.startPolling()
    t.service.startPolling()
    expect(vi.getTimerCount()).toBe(1)
    const before = reads(t)
    vi.advanceTimersByTime(POLL_INTERVAL_MS)
    expect(reads(t)).toBe(before + 2)
  })

  it('stops on request, and starts again on the next request', () => {
    const t = rig('darwin', { microphone: 'denied', screen: 'denied' })
    t.service.startPolling()
    t.service.stopPolling()
    expect(t.service.polling).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    // Stopping a poll that is not running is harmless.
    t.service.stopPolling()

    const before = reads(t)
    vi.advanceTimersByTime(5 * POLL_INTERVAL_MS)
    expect(reads(t)).toBe(before)

    t.service.startPolling()
    expect(t.service.polling).toBe(true)
  })

  it('stops, and forgets its listeners, on dispose; it never polls again', () => {
    const t = rig('darwin', { microphone: 'denied', screen: 'denied' })
    const listener = vi.fn<(snapshot: PermissionsSnapshot) => void>()
    t.service.subscribe(listener)
    t.service.startPolling()

    t.service.dispose()
    expect(t.service.polling).toBe(false)
    expect(vi.getTimerCount()).toBe(0)

    t.os.microphone = 'granted'
    t.service.status()
    expect(listener).not.toHaveBeenCalled()

    t.service.startPolling()
    expect(t.service.polling).toBe(false)
  })

  it('lets a listener leave', () => {
    const t = rig('darwin', { microphone: 'denied', screen: 'denied' })
    const listener = vi.fn<(snapshot: PermissionsSnapshot) => void>()
    const unsubscribe = t.service.subscribe(listener)
    t.os.microphone = 'granted'
    t.service.status()
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    t.os.microphone = 'denied'
    t.service.status()
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('also pushes a change that a plain status call noticed, and never twice for one change', () => {
    const t = rig('win32', { microphone: 'denied', screen: 'granted' })
    const listener = vi.fn<(snapshot: PermissionsSnapshot) => void>()
    t.service.subscribe(listener)
    t.os.microphone = 'granted'
    t.service.status()
    t.service.status()
    t.service.startPolling()
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('survives a listener that throws: the others are still called, and the poll goes on', () => {
    const t = rig('win32', { microphone: 'denied', screen: 'granted' })
    const second = vi.fn<(snapshot: PermissionsSnapshot) => void>()
    t.service.subscribe(() => {
      throw new Error('a listener bug')
    })
    t.service.subscribe(second)
    t.service.startPolling()

    t.os.microphone = 'not-determined'
    vi.advanceTimersByTime(POLL_INTERVAL_MS)

    expect(second).toHaveBeenCalledTimes(1)
    expect(t.service.polling).toBe(true)
    expect(recordsAt(t, 'error').map((record) => record.msg)).toEqual([
      'A permissions listener threw',
    ])
  })

  it('logs a poll that fails, and tries again at the next tick', () => {
    const t = rig('darwin', { microphone: 'denied', screen: 'denied' })
    let gone = false
    const service = new PermissionsService(() => {
      if (gone) throw new Error('the host is gone')
      return t.host
    }, t.memory.logger)
    service.startPolling()

    gone = true
    vi.advanceTimersByTime(2 * POLL_INTERVAL_MS)
    expect(service.polling).toBe(true)
    expect(recordsAt(t, 'error').map((record) => record.msg)).toEqual([
      'A permission poll failed',
      'A permission poll failed',
    ])

    gone = false
    t.os.microphone = 'granted'
    t.os.screen = 'granted'
    vi.advanceTimersByTime(POLL_INTERVAL_MS)
    expect(service.polling).toBe(false)
    service.dispose()
  })

  it('walks the macOS first run: allow the microphone, grant Screen Recording, relaunch', async () => {
    const os: OsState = { microphone: 'not-determined', screen: 'denied' }
    const t = rig('darwin', os, {
      host: {
        askForMicrophone: () => {
          os.microphone = 'granted'
          return Promise.resolve(true)
        },
      },
    })
    const seen: PermissionsSnapshot[] = []
    t.service.subscribe((snapshot) => {
      seen.push(snapshot)
    })
    expect(t.service.startPolling().relaunchRequired).toBe(false)

    // ALLOW on the microphone row: the system dialog answers it.
    await expect(t.service.request('microphone')).resolves.toMatchObject({ outcome: 'granted' })
    // ALLOW on the Screen Recording row: the page opens, and the person flips the switch in it.
    await expect(t.service.request('screen')).resolves.toMatchObject({ outcome: 'settings-opened' })
    expect(t.service.polling).toBe(true)
    os.screen = 'granted'
    vi.advanceTimersByTime(POLL_INTERVAL_MS)

    expect(t.service.polling).toBe(false)
    expect(seen.at(-1)).toMatchObject({ relaunchRequired: true })
    expect(t.calls).toEqual(['register', `open ${MAC_SCREEN}`])
    t.service.relaunch()
    expect(t.calls.at(-1)).toBe('relaunch')
  })
})

// ---------------------------------------------------------------------------------------------
// relaunch
// ---------------------------------------------------------------------------------------------

describe('relaunch', () => {
  it('relaunches once, however many times it is asked', () => {
    const t = rig('darwin', { microphone: 'granted', screen: 'granted' })
    t.service.relaunch()
    t.service.relaunch()
    expect(t.host.relaunch).toHaveBeenCalledTimes(1)
  })

  it('stops the poll before it goes', () => {
    vi.useFakeTimers()
    const t = rig('darwin', { microphone: 'denied', screen: 'denied' })
    t.service.startPolling()
    t.service.relaunch()
    expect(t.service.polling).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('can be tried again when the relaunch itself failed, and says why', () => {
    let fail = true
    const t = rig(
      'darwin',
      { microphone: 'granted', screen: 'granted' },
      {
        host: {
          relaunch: vi.fn(() => {
            if (fail) throw new Error('cannot relaunch')
          }),
        },
      },
    )
    expect(() => {
      t.service.relaunch()
    }).toThrow('cannot relaunch')
    fail = false
    expect(() => {
      t.service.relaunch()
    }).not.toThrow()
    expect(t.host.relaunch).toHaveBeenCalledTimes(2)
  })
})

// ---------------------------------------------------------------------------------------------
// The pure rules
// ---------------------------------------------------------------------------------------------

describe('the pure rules', () => {
  it.each([
    ['darwin', 'darwin'],
    ['win32', 'win32'],
    ['linux', 'linux'],
    ['freebsd', 'linux'],
    ['openbsd', 'linux'],
    ['sunos', 'linux'],
    ['aix', 'linux'],
  ] as const)('maps the platform %s to %s', (platform, expected) => {
    expect(platformOf(platform)).toBe(expected)
  })

  it.each(['granted', 'denied', 'not-determined', 'restricted', 'unknown'] as const)(
    'keeps the status %s as it is',
    (status) => {
      expect(normalizeStatus(status)).toBe(status)
    },
  )

  it('reads anything else as unknown', () => {
    for (const raw of ['', 'Granted', 'authorized', 0, false, null, undefined, [], {}]) {
      expect(normalizeStatus(raw)).toBe('unknown')
    }
  })

  it('offers no action for a granted permission, on any platform', () => {
    for (const platform of ['darwin', 'win32', 'linux'] as const) {
      for (const kind of ['microphone', 'screen'] as const) {
        expect(actionFor(platform, kind, 'granted')).toBe('none')
      }
    }
  })

  it('prompts only for the macOS microphone that was never asked', () => {
    expect(actionFor('darwin', 'microphone', 'not-determined')).toBe('prompt')
    expect(actionFor('darwin', 'screen', 'not-determined')).toBe('settings')
    expect(actionFor('darwin', 'microphone', 'denied')).toBe('settings')
    expect(actionFor('win32', 'microphone', 'not-determined')).toBe('settings')
    expect(actionFor('linux', 'microphone', 'not-determined')).toBe('none')
  })

  it('builds a snapshot from what the OS said and what the run has seen', () => {
    const current = { microphone: 'granted', screen: 'granted' } as const
    expect(
      buildSnapshot({
        platform: 'darwin',
        env: {},
        current,
        latch: { microphone: false, screen: true },
      }),
    ).toEqual({
      platform: 'darwin',
      microphone: { status: 'granted', action: 'none' },
      screen: { status: 'granted', action: 'none' },
      relaunchRequired: true,
      notes: [],
    })
    expect(
      buildSnapshot({
        platform: 'linux',
        env: { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' },
        current: { microphone: 'unknown', screen: 'unknown' },
        latch: { microphone: true, screen: true },
      }),
    ).toMatchObject({ relaunchRequired: false, notes: ['pipewire-portal'] })
  })

  it('calls a snapshot settled when every permission is granted or unknowable', () => {
    const snapshot = (
      microphone: PermissionsSnapshot['microphone']['status'],
      screen: PermissionsSnapshot['screen']['status'],
    ): PermissionsSnapshot =>
      buildSnapshot({
        platform: 'darwin',
        env: {},
        current: { microphone, screen },
        latch: { microphone: false, screen: false },
      })
    expect(isSettled(snapshot('granted', 'granted'))).toBe(true)
    expect(isSettled(snapshot('unknown', 'unknown'))).toBe(true)
    expect(isSettled(snapshot('granted', 'unknown'))).toBe(true)
    expect(isSettled(snapshot('denied', 'granted'))).toBe(false)
    expect(isSettled(snapshot('granted', 'not-determined'))).toBe(false)
    expect(isSettled(snapshot('restricted', 'granted'))).toBe(false)
  })
})

// ---------------------------------------------------------------------------------------------
// Against Electron (mocked): the default host
// ---------------------------------------------------------------------------------------------

describe('against Electron', () => {
  function service(platform: NodeJS.Platform): { service: PermissionsService; log: MemoryLogger } {
    const log = createMemoryLogger('permissions')
    return {
      service: createPermissionsService({ host: { platform, env: {} }, logger: log.logger }),
      log,
    }
  }

  it('reads each status through systemPreferences.getMediaAccessStatus', () => {
    electron.mocks.getMediaAccessStatus.mockImplementation((kind) =>
      kind === 'microphone' ? 'denied' : 'granted',
    )
    const { service: permissions } = service('darwin')
    expect(permissions.status()).toMatchObject({
      microphone: { status: 'denied', action: 'settings' },
      screen: { status: 'granted', action: 'none' },
    })
    expect(electron.mocks.getMediaAccessStatus).toHaveBeenCalledWith('microphone')
    expect(electron.mocks.getMediaAccessStatus).toHaveBeenCalledWith('screen')
  })

  it('reads unknown where Electron has no getMediaAccessStatus, as on Linux', () => {
    const saved = electron.systemPreferences.getMediaAccessStatus
    delete electron.systemPreferences.getMediaAccessStatus
    try {
      const { service: permissions } = service('linux')
      expect(permissions.status()).toMatchObject({
        microphone: { status: 'unknown', action: 'none' },
        screen: { status: 'unknown', action: 'none' },
      })
    } finally {
      electron.systemPreferences.getMediaAccessStatus = saved
    }
  })

  it('reads unknown when Electron throws, as it does for a media type it does not know', () => {
    electron.mocks.getMediaAccessStatus.mockImplementation(() => {
      throw new Error('Invalid media type')
    })
    const { service: permissions } = service('win32')
    expect(permissions.status()).toMatchObject({
      microphone: { status: 'unknown' },
      screen: { status: 'unknown' },
    })
  })

  it('asks for the microphone with the system dialog and reports the answer', async () => {
    electron.mocks.getMediaAccessStatus.mockImplementation((kind) =>
      kind === 'microphone' ? 'not-determined' : 'granted',
    )
    electron.mocks.askForMediaAccess.mockResolvedValue(true)
    const { service: permissions } = service('darwin')

    const result = await permissions.request('microphone')

    expect(electron.mocks.askForMediaAccess).toHaveBeenCalledExactlyOnceWith('microphone')
    expect(result.outcome).toBe('granted')
    expect(electron.mocks.openExternal).not.toHaveBeenCalled()
  })

  it('makes a screen capture attempt without thumbnails, then opens the Screen Recording page', async () => {
    electron.mocks.getMediaAccessStatus.mockImplementation((kind) =>
      kind === 'screen' ? 'denied' : 'granted',
    )
    const { service: permissions } = service('darwin')

    const result = await permissions.request('screen')

    expect(result.outcome).toBe('settings-opened')
    expect(electron.mocks.getSources).toHaveBeenCalledExactlyOnceWith({
      types: ['screen'],
      thumbnailSize: { width: 0, height: 0 },
    })
    expect(electron.mocks.openExternal).toHaveBeenCalledExactlyOnceWith(MAC_SCREEN)
    expect(electron.mocks.getSources.mock.invocationCallOrder[0]).toBeLessThan(
      electron.mocks.openExternal.mock.invocationCallOrder[0] ?? 0,
    )
  })

  it('hands the Windows microphone link to shell.openExternal', async () => {
    electron.mocks.getMediaAccessStatus.mockImplementation((kind) =>
      kind === 'microphone' ? 'denied' : 'granted',
    )
    const { service: permissions } = service('win32')

    await expect(permissions.request('microphone')).resolves.toMatchObject({
      outcome: 'settings-opened',
    })

    expect(electron.mocks.openExternal).toHaveBeenCalledExactlyOnceWith(WINDOWS_MICROPHONE)
    expect(electron.mocks.getSources).not.toHaveBeenCalled()
    expect(electron.mocks.askForMediaAccess).not.toHaveBeenCalled()
  })

  it('relaunches with app.relaunch and then app.quit, so that the dispose hooks run', () => {
    const { service: permissions } = service('darwin')
    permissions.relaunch()
    expect(electron.mocks.relaunch).toHaveBeenCalledTimes(1)
    expect(electron.mocks.quit).toHaveBeenCalledTimes(1)
    expect(electron.mocks.relaunch.mock.invocationCallOrder[0]).toBeLessThan(
      electron.mocks.quit.mock.invocationCallOrder[0] ?? 0,
    )
  })

  it('uses the platform and the environment of this process unless told otherwise', () => {
    const permissions = createPermissionsService({
      logger: createMemoryLogger('permissions').logger,
    })
    expect(permissions.status().platform).toBe(platformOf(process.platform))
  })
})

// ---------------------------------------------------------------------------------------------
// The app's service and the test override
// ---------------------------------------------------------------------------------------------

describe('the service of the app', () => {
  it('is one service, until it is disposed', () => {
    const first = getPermissionsService()
    expect(getPermissionsService()).toBe(first)
    disposePermissionsService()
    expect(getPermissionsService()).not.toBe(first)
  })

  it('stops what it was doing when it is disposed', () => {
    vi.useFakeTimers()
    electron.mocks.getMediaAccessStatus.mockReturnValue('denied')
    setPermissionsOverride({ platform: 'darwin', env: {} })
    getPermissionsService().startPolling()
    expect(vi.getTimerCount()).toBe(1)
    disposePermissionsService()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('takes the parts of the host that the test override replaces, at the next read', () => {
    const permissions = getPermissionsService()

    setPermissionsOverride({ platform: 'darwin', env: {}, readMediaAccess: () => 'denied' })
    expect(permissions.status()).toMatchObject({
      platform: 'darwin',
      microphone: { status: 'denied', action: 'settings' },
      screen: { status: 'denied', action: 'settings' },
    })

    // A status that changes after some reads, which is what the E2E seam needs to drive. One
    // `status()` reads both permissions, so the third read is the first of the second call.
    let readCount = 0
    setPermissionsOverride({
      platform: 'darwin',
      env: {},
      readMediaAccess: () => {
        readCount += 1
        return readCount > 2 ? 'granted' : 'denied'
      },
    })
    const first = permissions.status()
    const second = permissions.status()
    expect(first.microphone.status).toBe('denied')
    expect(second.microphone.status).toBe('granted')

    // Pretending to be Linux on any machine, with the other members left to Electron.
    setPermissionsOverride({
      platform: 'linux',
      env: { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' },
    })
    electron.mocks.getMediaAccessStatus.mockReturnValue('granted')
    expect(permissions.status()).toMatchObject({ platform: 'linux', notes: ['pipewire-portal'] })

    // Removed, it goes back to Electron and the platform of this process.
    setPermissionsOverride(undefined)
    electron.mocks.getMediaAccessStatus.mockReturnValue('denied')
    expect(permissions.status().microphone.status).toBe('denied')
  })

  it('can replace what opens the settings page, so that a `shell` seam sees the link', async () => {
    const opened: string[] = []
    setPermissionsOverride({
      platform: 'win32',
      env: {},
      readMediaAccess: () => 'denied',
      openExternal: (url) => {
        opened.push(url)
        return Promise.resolve()
      },
    })
    await getPermissionsService().request('microphone')
    expect(opened).toEqual([WINDOWS_MICROPHONE])
    expect(electron.mocks.openExternal).not.toHaveBeenCalled()
  })
})
