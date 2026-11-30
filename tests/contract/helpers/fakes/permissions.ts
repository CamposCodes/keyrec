import {
  disposePermissionsService,
  setPermissionsOverride,
  type PermissionsHost,
} from '../../../../src/main/services/permissions'
import { defineDomainFake, type Scenario } from '../domain-fake'

// The `permissions` domain (ARCH-14). The service reads the OS through `PermissionsHost`, and
// `setPermissionsOverride` (the seam of TEST-02's `permissions` seam) replaces every member of it, so
// nothing real is read, opened or relaunched. One scenario per platform, because the answer has a
// different shape on each: macOS has the system dialog and the relaunch, Windows only the microphone
// page, Linux nothing to read.

type Reading = (kind: 'microphone' | 'screen') => unknown

function scenario(
  name: string,
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
  read: () => Reading,
): Scenario {
  return {
    name,
    setup() {
      const host: PermissionsHost = {
        platform,
        env,
        // A new reader for every setup, so a scenario whose answer changes over time starts again.
        readMediaAccess: read(),
        askForMicrophone: () => Promise.resolve(true),
        registerScreenCapture: () => Promise.resolve(),
        openExternal: () => Promise.resolve(),
        relaunch: () => undefined,
      }
      setPermissionsOverride(host)
      return () => {
        // Stops the 1 s poll that `permissions.startPolling` started, and forgets the service.
        disposePermissionsService()
        setPermissionsOverride(undefined)
      }
    },
  }
}

export default defineDomainFake({
  scenarios: [
    scenario(
      'macOS, nothing allowed yet',
      'darwin',
      {},
      () => (kind) => (kind === 'microphone' ? 'not-determined' : 'denied'),
    ),
    // The service starts on `denied` and the person then allows both in System Settings: the next
    // reading is `granted`, which macOS applies after a relaunch (`relaunchRequired`).
    scenario('macOS, allowed after a denial', 'darwin', {}, () => {
      let reads = 0
      return () => (reads++ < 2 ? 'denied' : 'granted')
    }),
    scenario(
      'Windows, microphone off in the privacy settings',
      'win32',
      {},
      () => (kind) => (kind === 'microphone' ? 'denied' : 'granted'),
    ),
    // The OS has no API to read here, and a Wayland session has the portal note.
    scenario(
      'Linux on Wayland',
      'linux',
      { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' },
      () => () => undefined,
    ),
  ],
})
