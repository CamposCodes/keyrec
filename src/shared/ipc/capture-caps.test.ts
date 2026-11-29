import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  captureCapabilitiesSchema,
  systemAudioSchema,
  type CaptureCapabilities,
} from './capture-caps'
import * as captureCapsDomain from './capture-caps'
import { buildRegistry, checkSamples, expectedApiKeys, type KeyrecApi } from './core'
import { registry } from './index'

// The `capture-caps` IPC domain (CAP-01). The generic contract suite (TEST-05) will check every
// domain; this is the check for this one with the checker that ARCH-06 ships, plus the shape of the
// answer, which no generic suite knows.

const windows: CaptureCapabilities = {
  platform: 'win32',
  systemAudio: { available: true, backend: 'wasapi' },
  systemPicker: false,
  displayServer: null,
}

const valid: [string, CaptureCapabilities][] = [
  ['Windows with WASAPI loopback', windows],
  [
    'macOS 13 to 14.1 with ScreenCaptureKit',
    {
      platform: 'darwin',
      systemAudio: { available: true, backend: 'screencapturekit' },
      systemPicker: false,
      displayServer: null,
    },
  ],
  [
    'macOS 15 with the CoreAudio Tap and the system picker',
    {
      platform: 'darwin',
      systemAudio: { available: true, backend: 'coreaudio-tap' },
      systemPicker: true,
      displayServer: null,
    },
  ],
  [
    'macOS before 13, with the version that is needed',
    {
      platform: 'darwin',
      systemAudio: { available: false, reason: 'os-too-old', minOsVersion: '13' },
      systemPicker: false,
      displayServer: null,
    },
  ],
  [
    'macOS that did not say its version',
    {
      platform: 'darwin',
      systemAudio: { available: false, reason: 'os-version-unknown', minOsVersion: null },
      systemPicker: false,
      displayServer: null,
    },
  ],
  [
    'a Wayland session without system audio',
    {
      platform: 'linux',
      systemAudio: { available: false, reason: 'linux-loopback-disabled', minOsVersion: null },
      systemPicker: false,
      displayServer: 'wayland',
    },
  ],
  [
    'an X11 session with PulseAudio loopback',
    {
      platform: 'linux',
      systemAudio: { available: true, backend: 'pulseaudio' },
      systemPicker: false,
      displayServer: 'x11',
    },
  ],
  [
    'Linux with no display server',
    {
      platform: 'linux',
      systemAudio: { available: false, reason: 'linux-loopback-disabled', minOsVersion: null },
      systemPicker: false,
      displayServer: 'unknown',
    },
  ],
]

function without(value: object, key: string): object {
  return Object.fromEntries(Object.entries(value).filter(([name]) => name !== key))
}

const invalid: [string, unknown][] = [
  ['nothing', undefined],
  ['null', null],
  ['a string', 'win32'],
  ['an empty object', {}],
  ['an unknown platform', { ...windows, platform: 'freebsd' }],
  ['no platform', without(windows, 'platform')],
  ['no systemAudio', without(windows, 'systemAudio')],
  ['no systemPicker', without(windows, 'systemPicker')],
  ['no displayServer (null is the answer for "not Linux")', without(windows, 'displayServer')],
  ['an extra key', { ...windows, extra: true }],
  ['a picker that is not a boolean', { ...windows, systemPicker: 'yes' }],
  ['an unknown display server', { ...windows, displayServer: 'mir' }],
  ['an available flag that is a string', { ...windows, systemAudio: { available: 'true' } }],
  ['available without a backend', { ...windows, systemAudio: { available: true } }],
  [
    'available with a reason',
    { ...windows, systemAudio: { available: true, backend: 'wasapi', reason: 'os-too-old' } },
  ],
  ['an unknown backend', { ...windows, systemAudio: { available: true, backend: 'alsa' } }],
  [
    'unavailable without a reason',
    { ...windows, systemAudio: { available: false, minOsVersion: null } },
  ],
  [
    'unavailable without minOsVersion',
    { ...windows, systemAudio: { available: false, reason: 'os-too-old' } },
  ],
  [
    'an unknown reason',
    { ...windows, systemAudio: { available: false, reason: 'no-device', minOsVersion: null } },
  ],
  [
    'unavailable with a backend',
    {
      ...windows,
      systemAudio: {
        available: false,
        reason: 'os-too-old',
        minOsVersion: '13',
        backend: 'wasapi',
      },
    },
  ],
  [
    'a version with a patch number',
    { ...windows, systemAudio: { available: false, reason: 'os-too-old', minOsVersion: '13.0.1' } },
  ],
  [
    'a version that is a name',
    {
      ...windows,
      systemAudio: { available: false, reason: 'os-too-old', minOsVersion: 'Ventura' },
    },
  ],
]

describe('the capture-caps IPC domain', () => {
  it('has samples that its schemas accept and reject as declared', () => {
    expect(checkSamples({ './capture-caps.ts': captureCapsDomain })).toEqual([])
  })

  it('declares the one invoke channel, and no event: the answer cannot change while the app runs', () => {
    const own = buildRegistry({ './capture-caps.ts': captureCapsDomain.contract })
    expect([...own.invoke.keys()]).toEqual(['capture.getCapabilities'])
    expect([...own.events.keys()]).toEqual([])
    expect([...own.domains.keys()]).toEqual(['capture-caps'])
    expect(expectedApiKeys(own)).toEqual({ capture: ['getCapabilities'] })
  })

  it('takes no argument, and answers with the capabilities', () => {
    const info = buildRegistry({ './capture-caps.ts': captureCapsDomain.contract }).invoke.get(
      'capture.getCapabilities',
    )
    expect(info?.request.safeParse(undefined).success).toBe(true)
    for (const payload of [null, 0, 'x', [], {}, { refresh: true }]) {
      expect(info?.request.safeParse(payload).success).toBe(false)
    }
    expect(info?.response).toBe(captureCapabilitiesSchema)
  })

  it('types window.keyrec.capture.getCapabilities from the contract', () => {
    expectTypeOf<KeyrecApi['capture']['getCapabilities']>().toBeCallableWith()
    expectTypeOf<
      KeyrecApi['capture']['getCapabilities']
    >().returns.resolves.toEqualTypeOf<CaptureCapabilities>()
  })

  it('is found by the real registry, next to the other domains, without an edit to a core file', () => {
    expect(registry.domains.get('capture-caps')?.invoke.map((info) => info.channel)).toEqual([
      'capture.getCapabilities',
    ])
    expect(registry.invoke.get('capture.getCapabilities')?.namespace).toBe('capture')
    expect(expectedApiKeys(registry)['capture']).toEqual(['getCapabilities'])
  })
})

describe('captureCapabilitiesSchema', () => {
  it.each(valid)('accepts %s', (_name, capabilities) => {
    expect(captureCapabilitiesSchema.safeParse(capabilities).success).toBe(true)
  })

  it.each(invalid)('rejects %s', (_name, value) => {
    expect(captureCapabilitiesSchema.safeParse(value).success).toBe(false)
  })

  it('keeps every key it was given, and none it was not', () => {
    for (const [, capabilities] of valid) {
      expect(captureCapabilitiesSchema.parse(capabilities)).toEqual(capabilities)
    }
  })
})

describe('systemAudioSchema', () => {
  it('is told apart by `available`, and says which fields belong to which side', () => {
    expect(systemAudioSchema.safeParse({ available: true, backend: 'pulseaudio' }).success).toBe(
      true,
    )
    expect(
      systemAudioSchema.safeParse({ available: false, reason: 'os-too-old', minOsVersion: '14.2' })
        .success,
    ).toBe(true)
    expect(systemAudioSchema.safeParse({ backend: 'wasapi' }).success).toBe(false)
  })
})
