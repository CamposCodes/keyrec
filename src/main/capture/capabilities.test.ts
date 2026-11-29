import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary.
const electron = vi.hoisted(() => ({
  getSwitchValue: vi.fn<(name: string) => string>(() => ''),
}))

vi.mock('electron', () => ({
  app: { commandLine: { getSwitchValue: electron.getSwitchValue } },
}))

import {
  captureCapabilitiesSchema,
  type CaptureCapabilities,
  type SystemAudioCapability,
} from '../../shared/ipc/capture-caps'
import { defaultHub } from '../log'
import {
  currentProbeEnvironment,
  detectDisplayServer,
  formatVersion,
  getCaptureCapabilities,
  isChromiumFeatureEnabled,
  isWaylandSession,
  LINUX_LOOPBACK_FEATURE,
  parseVersion,
  platformOf,
  probeCaptureCapabilities,
  setCaptureCapabilitiesOverride,
  type ProbeEnvironment,
} from './capabilities'

// Unit tests of the capture capability probe (CAP-01). Every branch of the rules is walked with
// made-up inputs: Windows, macOS before 13, at 13.0 and 14.1 (ScreenCaptureKit), at 14.2 (the
// CoreAudio Tap), at 15 (the system picker) and at 26, an unreadable macOS version, Linux on X11,
// on Wayland and on neither, and Chromium's loopback feature on and off. What they cannot show is
// the behaviour of a real macOS or Linux machine: that is the manual part of CAP-14.

const FEATURE = LINUX_LOOPBACK_FEATURE

/** A complete environment, with `overrides` on top. Nothing in it is read from the real machine. */
function environment(overrides: Partial<ProbeEnvironment> = {}): ProbeEnvironment {
  return {
    platform: 'linux',
    systemVersion: undefined,
    env: {},
    commandLineSwitch: () => '',
    ...overrides,
  }
}

function linux(
  env: Record<string, string>,
  switches: Record<string, string> = {},
): ProbeEnvironment {
  return environment({
    platform: 'linux',
    systemVersion: '6.8.0-45-generic',
    env,
    commandLineSwitch: (name) => switches[name] ?? '',
  })
}

/** Probes, and checks on the way that the contract's response schema takes the answer. */
function probe(input: ProbeEnvironment): CaptureCapabilities {
  const capabilities = probeCaptureCapabilities(input)
  expect(captureCapabilitiesSchema.safeParse(capabilities).success).toBe(true)
  return capabilities
}

const unavailable = (
  reason: 'os-too-old' | 'os-version-unknown' | 'linux-loopback-disabled',
  minOsVersion: string | null = null,
): SystemAudioCapability => ({ available: false, reason, minOsVersion })

const XDG_WAYLAND = { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' }

let logWrite: MockInstance<typeof defaultHub.write>

beforeEach(() => {
  electron.getSwitchValue.mockReset().mockReturnValue('')
  setCaptureCapabilitiesOverride(undefined)
  logWrite = vi.spyOn(defaultHub, 'write').mockImplementation(() => undefined)
})

afterEach(() => {
  setCaptureCapabilitiesOverride(undefined)
  Reflect.deleteProperty(process, 'getSystemVersion')
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------------------------
// Small rules
// ---------------------------------------------------------------------------------------------

describe('platformOf', () => {
  it.each([
    ['win32', 'win32'],
    ['darwin', 'darwin'],
    ['linux', 'linux'],
    ['freebsd', 'linux'],
    ['aix', 'linux'],
    ['', 'linux'],
  ])('maps %j to %s, as the permissions service does', (platform, expected) => {
    expect(platformOf(platform)).toBe(expected)
  })
})

describe('parseVersion', () => {
  it.each<[string, [number, number]]>([
    ['14.2.1', [14, 2]],
    ['14.2', [14, 2]],
    ['15', [15, 0]],
    ['26.0.1', [26, 0]],
    ['10.0.26200', [10, 0]],
    ['6.8.0-45-generic', [6, 8]],
    [' 13.6 ', [13, 6]],
  ])('reads %j as %j', (text, expected) => {
    expect(parseVersion(text)).toEqual(expected)
  })

  it.each([undefined, '', '  ', 'abc', 'v14.2', '.5', '-1'])('has no answer for %j', (text) => {
    expect(parseVersion(text)).toBeUndefined()
  })
})

describe('formatVersion', () => {
  it.each<[[number, number], string]>([
    [[13, 0], '13'],
    [[15, 0], '15'],
    [[14, 2], '14.2'],
    [[26, 10], '26.10'],
  ])('writes %j as %s', (version, expected) => {
    expect(formatVersion(version)).toBe(expected)
  })
})

describe('detectDisplayServer', () => {
  it.each<[string, Record<string, string>, 'x11' | 'wayland' | 'unknown']>([
    ['a Wayland session with its socket', XDG_WAYLAND, 'wayland'],
    ['the same with XWayland next to it', { ...XDG_WAYLAND, DISPLAY: ':0' }, 'wayland'],
    [
      'a socket set to an empty value, as getenv sees it',
      { ...XDG_WAYLAND, WAYLAND_DISPLAY: '' },
      'wayland',
    ],
    [
      'a session type that merely begins with wayland',
      { ...XDG_WAYLAND, XDG_SESSION_TYPE: 'wayland-x' },
      'wayland',
    ],
    ['a plain X11 session', { XDG_SESSION_TYPE: 'x11', DISPLAY: ':0' }, 'x11'],
    ['X11 with no session type at all', { DISPLAY: ':1' }, 'x11'],
    [
      'a Wayland session without a socket but with XWayland',
      { XDG_SESSION_TYPE: 'wayland', DISPLAY: ':0' },
      'x11',
    ],
    // The rule is Chromium's AND. Either variable alone must not pull the app onto the portal.
    [
      'an X11 session that has a stray WAYLAND_DISPLAY',
      { XDG_SESSION_TYPE: 'x11', WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' },
      'x11',
    ],
    [
      'a socket and no session type, with XWayland',
      { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' },
      'x11',
    ],
    [
      'the session type in another case, which Chromium does not accept',
      { XDG_SESSION_TYPE: 'Wayland', WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' },
      'x11',
    ],
    [
      'a Wayland session with no socket and nothing else',
      { XDG_SESSION_TYPE: 'wayland' },
      'unknown',
    ],
    ['a socket with no session type and nothing else', { WAYLAND_DISPLAY: 'wayland-0' }, 'unknown'],
    ['an empty DISPLAY', { XDG_SESSION_TYPE: 'tty', DISPLAY: '' }, 'unknown'],
    ['an empty environment', {}, 'unknown'],
  ])('finds %s', (_name, env, expected) => {
    expect(detectDisplayServer(env)).toBe(expected)
  })
})

describe('isWaylandSession', () => {
  // The one test of a Wayland session, which the permissions service shares (ARCH-14). It is true
  // exactly when Chromium will use the portal, so a session type or a socket alone is not enough.
  it.each<[Record<string, string>, boolean]>([
    [XDG_WAYLAND, true],
    [{ ...XDG_WAYLAND, DISPLAY: ':0' }, true],
    [{ XDG_SESSION_TYPE: 'wayland' }, false],
    [{ WAYLAND_DISPLAY: 'wayland-0' }, false],
    [{ XDG_SESSION_TYPE: 'WAYLAND', WAYLAND_DISPLAY: 'wayland-0' }, false],
    [{ XDG_SESSION_TYPE: 'x11', WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' }, false],
    [{ XDG_SESSION_TYPE: 'x11', DISPLAY: ':0' }, false],
    [{}, false],
  ])('answers %j with %s', (env, expected) => {
    expect(isWaylandSession(env)).toBe(expected)
    expect(isWaylandSession(env)).toBe(detectDisplayServer(env) === 'wayland')
  })
})

describe('isChromiumFeatureEnabled', () => {
  const asSwitches =
    (enable: string, disable = '') =>
    (name: string): string =>
      name === 'enable-features' ? enable : name === 'disable-features' ? disable : 'unexpected'

  it.each([
    [FEATURE, true],
    [`Other,${FEATURE}`, true],
    [`${FEATURE},Other`, true],
    [`Other, ${FEATURE} ,Third`, true],
    [`${FEATURE}:param/value`, true],
    [`Other:a/b/c/d,${FEATURE}<Trial`, true],
    [`,,${FEATURE},,`, true],
    ['', false],
    ['Other,Third', false],
    [FEATURE.toLowerCase(), false],
    [`${FEATURE}Extra`, false],
    [`Not${FEATURE}`, false],
    [`Other:${FEATURE}/1`, false],
  ])('reads --enable-features=%j as %j', (enable, expected) => {
    expect(isChromiumFeatureEnabled(asSwitches(enable), FEATURE)).toBe(expected)
  })

  it('treats a feature that is also disabled as off, and ignores a disable that names another', () => {
    expect(isChromiumFeatureEnabled(asSwitches(FEATURE, FEATURE), FEATURE)).toBe(false)
    expect(isChromiumFeatureEnabled(asSwitches(FEATURE, `Other,${FEATURE}:x/y`), FEATURE)).toBe(
      false,
    )
    expect(isChromiumFeatureEnabled(asSwitches(FEATURE, 'Other'), FEATURE)).toBe(true)
    expect(isChromiumFeatureEnabled(asSwitches('', FEATURE), FEATURE)).toBe(false)
  })

  it('reads only the two switches of the feature list', () => {
    const read = vi.fn((name: string) => (name === 'enable-features' ? FEATURE : ''))
    expect(isChromiumFeatureEnabled(read, FEATURE)).toBe(true)
    expect(read.mock.calls.map(([name]) => name).sort()).toEqual([
      'disable-features',
      'enable-features',
    ])
  })
})

// ---------------------------------------------------------------------------------------------
// The probe, per platform
// ---------------------------------------------------------------------------------------------

describe('probeCaptureCapabilities on Windows', () => {
  it.each(['10.0.19045', '10.0.22631', '10.0.26200', undefined])(
    'offers WASAPI loopback on %s, with no picker and no display server',
    (systemVersion) => {
      expect(probe(environment({ platform: 'win32', systemVersion }))).toEqual({
        platform: 'win32',
        systemAudio: { available: true, backend: 'wasapi' },
        systemPicker: false,
        displayServer: null,
      })
    },
  )

  it('does not read the session or Chromium for what Windows does not use', () => {
    const read = vi.fn(() => '')
    const capabilities = probe(
      environment({ platform: 'win32', env: XDG_WAYLAND, commandLineSwitch: read }),
    )
    expect(capabilities.displayServer).toBeNull()
    expect(read).not.toHaveBeenCalled()
  })
})

describe('probeCaptureCapabilities on macOS', () => {
  const screenCaptureKit: SystemAudioCapability = { available: true, backend: 'screencapturekit' }
  const coreAudioTap: SystemAudioCapability = { available: true, backend: 'coreaudio-tap' }

  it.each<[string | undefined, SystemAudioCapability, boolean]>([
    // Before macOS 13 there is no way to get system audio. Electron 45 does not start there, so this
    // is a guard, but it is a branch of the plan's acceptance criterion.
    ['10.16', unavailable('os-too-old', '13'), false],
    ['12.7.6', unavailable('os-too-old', '13'), false],
    ['12.99', unavailable('os-too-old', '13'), false],
    // 13.0 to 14.1: ScreenCaptureKit.
    ['13', screenCaptureKit, false],
    ['13.0', screenCaptureKit, false],
    ['13.6.9', screenCaptureKit, false],
    ['14', screenCaptureKit, false],
    ['14.0', screenCaptureKit, false],
    ['14.1.2', screenCaptureKit, false],
    // 14.2 and later: the CoreAudio Tap. The system picker comes with 15.
    ['14.2', coreAudioTap, false],
    ['14.2.1', coreAudioTap, false],
    ['14.7.1', coreAudioTap, false],
    ['15', coreAudioTap, true],
    ['15.0', coreAudioTap, true],
    ['15.6.1', coreAudioTap, true],
    // Apple's year-based numbering: two digits, still later than 15.
    ['26.0.1', coreAudioTap, true],
    [' 14.2 ', coreAudioTap, false],
    // A machine that cannot say what it is gets no promise.
    [undefined, unavailable('os-version-unknown'), false],
    ['', unavailable('os-version-unknown'), false],
    ['Sonoma', unavailable('os-version-unknown'), false],
  ])('on macOS %j reports %j, system picker %s', (systemVersion, systemAudio, systemPicker) => {
    expect(probe(environment({ platform: 'darwin', systemVersion }))).toEqual({
      platform: 'darwin',
      systemAudio,
      systemPicker,
      displayServer: null,
    })
  })

  it('does not read the session or Chromium for what macOS does not use', () => {
    const read = vi.fn(() => '')
    probe(
      environment({
        platform: 'darwin',
        systemVersion: '15.1',
        env: XDG_WAYLAND,
        commandLineSwitch: read,
      }),
    )
    expect(read).not.toHaveBeenCalled()
  })
})

describe('probeCaptureCapabilities on Linux', () => {
  const loopbackOff = unavailable('linux-loopback-disabled')

  it('reports an X11 session, with system audio off while Chromium leaves loopback off', () => {
    expect(probe(linux({ XDG_SESSION_TYPE: 'x11', DISPLAY: ':0' }))).toEqual({
      platform: 'linux',
      systemAudio: loopbackOff,
      systemPicker: false,
      displayServer: 'x11',
    })
  })

  it('reports a Wayland session, which means the portal picker', () => {
    expect(probe(linux(XDG_WAYLAND))).toEqual({
      platform: 'linux',
      systemAudio: loopbackOff,
      systemPicker: false,
      displayServer: 'wayland',
    })
  })

  it('reports no display server when the environment has none', () => {
    expect(probe(linux({})).displayServer).toBe('unknown')
  })

  it.each([
    ['--enable-features names it', { 'enable-features': FEATURE }],
    ['among other features', { 'enable-features': `A,${FEATURE}:p/v,B` }],
  ])('offers PulseAudio loopback when %s', (_name, switches) => {
    expect(probe(linux({ DISPLAY: ':0' }, switches)).systemAudio).toEqual({
      available: true,
      backend: 'pulseaudio',
    })
  })

  it.each([
    ['nothing names it', {}],
    ['only another feature is enabled', { 'enable-features': 'Other' }],
    [
      '--disable-features names it too',
      { 'enable-features': FEATURE, 'disable-features': FEATURE },
    ],
    ['it is only disabled', { 'disable-features': FEATURE }],
  ])('keeps system audio off when %s', (_name, switches) => {
    expect(probe(linux({ DISPLAY: ':0' }, switches)).systemAudio).toEqual(loopbackOff)
  })

  it('answers the same for the session and for system audio independently', () => {
    const capabilities = probe(linux(XDG_WAYLAND, { 'enable-features': FEATURE }))
    expect(capabilities.displayServer).toBe('wayland')
    expect(capabilities.systemAudio).toEqual({ available: true, backend: 'pulseaudio' })
  })

  it('does not use the kernel release it is given as a macOS version', () => {
    // `6.8.0-45-generic` is what getSystemVersion answers on Linux. A kernel at 15 or later must not
    // switch on the system picker.
    const capabilities = probe(
      environment({ platform: 'linux', systemVersion: '15.2.0-generic', env: { DISPLAY: ':0' } }),
    )
    expect(capabilities.systemPicker).toBe(false)
  })

  it.each(['freebsd', 'openbsd', 'aix'])('treats %s as Linux', (platform) => {
    const capabilities = probe(environment({ platform, env: { DISPLAY: ':0' } }))
    expect(capabilities.platform).toBe('linux')
    expect(capabilities.displayServer).toBe('x11')
  })
})

describe('the answer', () => {
  it('is frozen at every level, so that sharing it is safe', () => {
    const cases = [
      probe(environment({ platform: 'win32' })),
      probe(environment({ platform: 'darwin', systemVersion: '14.5' })),
      probe(environment({ platform: 'darwin', systemVersion: '12.0' })),
      probe(linux(XDG_WAYLAND)),
      probe(linux(XDG_WAYLAND, { 'enable-features': FEATURE })),
    ]
    for (const capabilities of cases) {
      expect(Object.isFrozen(capabilities)).toBe(true)
      expect(Object.isFrozen(capabilities.systemAudio)).toBe(true)
      expect(() => {
        ;(capabilities as { platform: string }).platform = 'win32'
      }).toThrow(TypeError)
      expect(() => {
        ;(capabilities.systemAudio as { available: boolean }).available = true
      }).toThrow(TypeError)
    }
  })

  it('has a new, equal object for every probe of the same input', () => {
    const input = environment({ platform: 'darwin', systemVersion: '15.0' })
    const first = probeCaptureCapabilities(input)
    const second = probeCaptureCapabilities(input)
    expect(first).toEqual(second)
    expect(first).not.toBe(second)
  })
})

// ---------------------------------------------------------------------------------------------
// This process
// ---------------------------------------------------------------------------------------------

function stubSystemVersion(read: (() => string) | undefined): void {
  if (read === undefined) Reflect.deleteProperty(process, 'getSystemVersion')
  else
    Object.defineProperty(process, 'getSystemVersion', {
      value: read,
      configurable: true,
      writable: true,
    })
}

describe('currentProbeEnvironment', () => {
  it('reports the platform and the environment of the process', () => {
    const current = currentProbeEnvironment()
    expect(current.platform).toBe(process.platform)
    expect(current.env).toBe(process.env)
  })

  it('reads the OS version from process.getSystemVersion where Electron provides it', () => {
    const read = vi.fn(() => '14.2.1')
    stubSystemVersion(read)
    expect(currentProbeEnvironment().systemVersion).toBe('14.2.1')
    expect(read).toHaveBeenCalledOnce()
  })

  it('has no OS version in a plain Node process, instead of failing', () => {
    stubSystemVersion(undefined)
    expect(currentProbeEnvironment().systemVersion).toBeUndefined()
  })

  it("reads Chromium's command line through app.commandLine, and only when asked", () => {
    electron.getSwitchValue.mockReturnValue('SomeFeature')
    const current = currentProbeEnvironment()
    expect(electron.getSwitchValue).not.toHaveBeenCalled()
    expect(current.commandLineSwitch('enable-features')).toBe('SomeFeature')
    expect(electron.getSwitchValue).toHaveBeenCalledExactlyOnceWith('enable-features')
  })
})

describe('getCaptureCapabilities', () => {
  it("probes this machine by default: the platform is the process's", () => {
    const capabilities = getCaptureCapabilities()
    expect(capabilities.platform).toBe(platformOf(process.platform))
    expect(captureCapabilitiesSchema.safeParse(capabilities).success).toBe(true)
    // Chromium's command line is read on Linux and nowhere else.
    expect(electron.getSwitchValue).toHaveBeenCalledTimes(capabilities.platform === 'linux' ? 2 : 0)
  })

  it('finds the answer once and hands every caller the same object', () => {
    const read = vi.fn(() => '')
    setCaptureCapabilitiesOverride({ platform: 'linux', env: XDG_WAYLAND, commandLineSwitch: read })
    const first = getCaptureCapabilities()
    const second = getCaptureCapabilities()
    expect(second).toBe(first)
    expect(first).toEqual({
      platform: 'linux',
      systemAudio: unavailable('linux-loopback-disabled'),
      systemPicker: false,
      displayServer: 'wayland',
    })
    expect(read).toHaveBeenCalledTimes(2)
    expect(logWrite).toHaveBeenCalledTimes(1)
  })

  it('applies the parts of the environment that the override replaces, and keeps the rest', () => {
    stubSystemVersion(() => '13.4')
    setCaptureCapabilitiesOverride({ platform: 'darwin' })
    expect(getCaptureCapabilities()).toEqual({
      platform: 'darwin',
      systemAudio: { available: true, backend: 'screencapturekit' },
      systemPicker: false,
      displayServer: null,
    })
  })

  it('lets the override say that the OS version cannot be read', () => {
    stubSystemVersion(() => '15.0')
    setCaptureCapabilitiesOverride({ platform: 'darwin', systemVersion: undefined })
    expect(getCaptureCapabilities().systemAudio).toEqual(unavailable('os-version-unknown'))
  })

  it('drops the remembered answer when the override changes, and again when it is removed', () => {
    setCaptureCapabilitiesOverride({ platform: 'win32' })
    expect(getCaptureCapabilities().platform).toBe('win32')

    setCaptureCapabilitiesOverride({ platform: 'darwin', systemVersion: '15.2' })
    expect(getCaptureCapabilities()).toMatchObject({ platform: 'darwin', systemPicker: true })

    setCaptureCapabilitiesOverride(undefined)
    expect(getCaptureCapabilities().platform).toBe(platformOf(process.platform))
  })

  describe('logging', () => {
    it('logs the answer once, as information, without the environment', () => {
      setCaptureCapabilitiesOverride({
        platform: 'darwin',
        systemVersion: '14.2.1',
        env: { HOME: '/Users/someone', XDG_SESSION_TYPE: 'wayland' },
      })
      getCaptureCapabilities()
      getCaptureCapabilities()
      expect(logWrite).toHaveBeenCalledExactlyOnceWith(
        'info',
        'capture.capabilities',
        'Capture capabilities probed',
        {
          platform: 'darwin',
          osVersion: '14.2.1',
          systemAudio: 'coreaudio-tap',
          systemPicker: false,
          displayServer: null,
        },
      )
    })

    it('names the reason in the log when system audio is off', () => {
      setCaptureCapabilitiesOverride({ platform: 'darwin', systemVersion: '12.0' })
      getCaptureCapabilities()
      expect(logWrite).toHaveBeenCalledWith(
        'info',
        'capture.capabilities',
        'Capture capabilities probed',
        expect.objectContaining({ systemAudio: 'os-too-old' }),
      )
    })

    it('warns when the OS version could not be read, because the answer is then a guess', () => {
      setCaptureCapabilitiesOverride({ platform: 'darwin', systemVersion: undefined })
      getCaptureCapabilities()
      expect(logWrite).toHaveBeenCalledExactlyOnceWith(
        'warn',
        'capture.capabilities',
        'Capture capabilities probed from an incomplete environment',
        expect.objectContaining({ systemAudio: 'os-version-unknown' }),
      )
    })

    it('warns when a Linux session has no display server', () => {
      setCaptureCapabilitiesOverride({ platform: 'linux', env: {} })
      getCaptureCapabilities()
      expect(logWrite).toHaveBeenCalledExactlyOnceWith(
        'warn',
        'capture.capabilities',
        'Capture capabilities probed from an incomplete environment',
        expect.objectContaining({ displayServer: 'unknown' }),
      )
    })
  })
})
