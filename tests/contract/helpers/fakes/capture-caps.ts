import {
  setCaptureCapabilitiesOverride,
  type ProbeEnvironment,
} from '../../../../src/main/capture/capabilities'
import { defineDomainFake, type Scenario } from '../domain-fake'

// The `capture-caps` domain (CAP-01). The probe is a pure function of four facts (platform, OS
// version, environment, Chromium's command line), and TEST-02's seam `setCaptureCapabilitiesOverride`
// replaces them, so any OS and session can be played on any machine and the real rules still run.
// Without it the answer would depend on the machine that runs the suite, and on Linux the probe asks
// `app.commandLine`, which the `electron` fake answers (helpers/electron.ts).
//
// The answer is a union (system audio is available through a backend, or it is not, for a reason), and
// it differs by platform, so every shape the probe can give has a scenario.

function scenario(name: string, environment: Partial<ProbeEnvironment>): Scenario {
  return {
    name,
    setup() {
      setCaptureCapabilitiesOverride({ env: {}, commandLineSwitch: () => '', ...environment })
      return () => {
        setCaptureCapabilitiesOverride(undefined)
      }
    },
  }
}

export default defineDomainFake({
  scenarios: [
    scenario('Windows 11', { platform: 'win32', systemVersion: '10.0.26200' }),
    scenario('macOS 15 (the system picker)', { platform: 'darwin', systemVersion: '15.1' }),
    scenario('macOS 14.2 (the CoreAudio tap)', { platform: 'darwin', systemVersion: '14.2.1' }),
    scenario('macOS 13 (ScreenCaptureKit)', { platform: 'darwin', systemVersion: '13.6' }),
    scenario('macOS older than the loopback', { platform: 'darwin', systemVersion: '12.7' }),
    scenario('macOS whose version cannot be read', {
      platform: 'darwin',
      systemVersion: undefined,
    }),
    scenario('Linux on X11', {
      platform: 'linux',
      systemVersion: '6.8.0',
      env: { XDG_SESSION_TYPE: 'x11', DISPLAY: ':0' },
    }),
    scenario('Linux on Wayland', {
      platform: 'linux',
      systemVersion: '6.8.0',
      env: { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' },
    }),
  ],
})
