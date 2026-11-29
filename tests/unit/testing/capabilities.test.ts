import { afterEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  app: { commandLine: { getSwitchValue: vi.fn(() => '') } },
}))
vi.mock('electron', () => electron)

import {
  getCaptureCapabilities,
  setCaptureCapabilitiesOverride,
} from '../../../src/main/capture/capabilities'
import { CallLog } from '../../../src/main/testing/log'
import {
  buildCapabilitiesOverride,
  installCapabilitiesSeam,
  type CapabilitiesOptions,
  type CapabilitiesOverride,
} from '../../../src/main/testing/seams/capabilities'

afterEach(() => {
  setCaptureCapabilitiesOverride(undefined)
})

describe('buildCapabilitiesOverride', () => {
  it('has only the fields that the options name', () => {
    expect(buildCapabilitiesOverride({})).toEqual({})
    expect(buildCapabilitiesOverride({ platform: 'win32' })).toEqual({ platform: 'win32' })
    expect(buildCapabilitiesOverride({ platform: 'darwin', systemVersion: '15.1' })).toEqual({
      platform: 'darwin',
      systemVersion: '15.1',
    })
  })

  it('copies the environment, and answers a switch that is not set with an empty string', () => {
    const env = { XDG_SESSION_TYPE: 'wayland' }
    const override = buildCapabilitiesOverride({
      env,
      commandLineSwitches: { 'enable-features': 'A,B' },
    })
    expect(override.env).toEqual(env)
    expect(override.env).not.toBe(env)
    expect(override.commandLineSwitch?.('enable-features')).toBe('A,B')
    expect(override.commandLineSwitch?.('disable-features')).toBe('')
  })
})

describe('installCapabilitiesSeam', () => {
  function install(options: CapabilitiesOptions) {
    const log = new CallLog()
    const installed = installCapabilitiesSeam(options, {
      setOverride: setCaptureCapabilitiesOverride,
      getCapabilities: getCaptureCapabilities,
      log,
    })
    return { installed, log }
  }

  it('hands the override to the probe and removes it on dispose', () => {
    const setOverride = vi.fn<(override: CapabilitiesOverride | undefined) => void>()
    const installed = installCapabilitiesSeam(
      { platform: 'linux' },
      { setOverride, getCapabilities: () => ({}), log: new CallLog() },
    )
    expect(setOverride).toHaveBeenCalledWith({ platform: 'linux' })
    installed.dispose()
    expect(setOverride).toHaveBeenLastCalledWith(undefined)
  })

  it('makes the real probe say what each macOS version can do', () => {
    const answer = (systemVersion?: string): unknown => {
      const { installed } = install({
        platform: 'darwin',
        ...(systemVersion === undefined ? {} : { systemVersion }),
      })
      return installed.handle.current()
    }
    expect(answer('14.2.1')).toMatchObject({
      platform: 'darwin',
      systemAudio: { available: true, backend: 'coreaudio-tap' },
      systemPicker: false,
    })
    expect(answer('13.5')).toMatchObject({
      systemAudio: { available: true, backend: 'screencapturekit' },
    })
    expect(answer('15.1')).toMatchObject({ systemPicker: true })
    expect(answer('12.7')).toMatchObject({
      systemAudio: { available: false, reason: 'os-too-old' },
    })
    expect(answer()).toMatchObject({
      systemAudio: { available: false, reason: 'os-version-unknown' },
    })
  })

  it('makes it say Windows has loopback, whatever machine runs the test', () => {
    expect(install({ platform: 'win32' }).installed.handle.current()).toMatchObject({
      platform: 'win32',
      systemAudio: { available: true, backend: 'wasapi' },
      displayServer: null,
    })
  })

  it('fakes a Wayland or an X11 session from the environment given, not from the real one', () => {
    const wayland = install({
      platform: 'linux',
      env: { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' },
    })
    expect(wayland.installed.handle.current()).toMatchObject({
      platform: 'linux',
      displayServer: 'wayland',
    })
    const x11 = install({ platform: 'linux', env: { DISPLAY: ':0' } })
    expect(x11.installed.handle.current()).toMatchObject({ displayServer: 'x11' })
    const none = install({ platform: 'linux', env: {} })
    expect(none.installed.handle.current()).toMatchObject({ displayServer: 'unknown' })
  })

  it('turns Linux system audio on through the Chromium feature switch', () => {
    const without = install({ platform: 'linux', env: { DISPLAY: ':0' } })
    expect(without.installed.handle.current()).toMatchObject({
      systemAudio: { available: false, reason: 'linux-loopback-disabled' },
    })
    const withFeature = install({
      platform: 'linux',
      env: { DISPLAY: ':0' },
      commandLineSwitches: { 'enable-features': 'PulseaudioLoopbackForScreenShare' },
    })
    expect(withFeature.installed.handle.current()).toMatchObject({
      systemAudio: { available: true, backend: 'pulseaudio' },
    })
  })

  it('shows what the config replaced, and records it', () => {
    const { installed, log } = install({ platform: 'darwin', systemVersion: '14.4' })
    expect(installed.handle.override()).toEqual({ platform: 'darwin', systemVersion: '14.4' })
    expect(installed.handle.tag).toContain('__KEYREC_TEST_SEAM__')
    expect(log.list({ seam: 'capabilities' })).toHaveLength(1)
  })

  it('goes back to the real machine after dispose', () => {
    const { installed } = install({ platform: 'darwin', systemVersion: '12.0' })
    expect(installed.handle.current()).toMatchObject({ platform: 'darwin' })
    installed.dispose()
    expect(getCaptureCapabilities().platform).toBe(
      process.platform === 'darwin' || process.platform === 'win32' ? process.platform : 'linux',
    )
  })
})
