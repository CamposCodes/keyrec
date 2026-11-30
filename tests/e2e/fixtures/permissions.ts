import type { TestPermissionStatus } from '../../../src/main/testing/config'
import type { Seams } from './seams'

// What the operating system says about screen recording and the microphone, in a test run (TEST-03;
// the seam is TEST-02, src/main/testing/seams/permissions.ts). The fixture is called `osPermissions`,
// because `permissions` is a built-in option of Playwright Test (the permissions of a browser
// context), and a second meaning under the same name would turn every `test.use` into a puzzle.
//
// Start in a state through the config, the way a scenario reads:
//
//   test.use({ testConfig: { permissions: { screen: 'denied', mic: 'granted' } } })
//   test.use({ testConfig: { permissions: { screen: { initial: 'denied', then: 'granted', afterPolls: 3 } } } })
//
// and change it while the app runs, as the person does in System Settings:
//
//   await osPermissions.set('screen', 'granted')    // the 1 s poll of the permission service sees it
//
// With a `permissions` section the app behaves as macOS, the one OS where something can be missing,
// on all three runners (`platform` in the section says otherwise). Without one it keeps the real
// platform and answers `granted` (`unknown` on Linux, where the OS has no API).

export type PermissionKind = 'screen' | 'mic' | 'microphone'
export type { TestPermissionStatus }

export interface OsPermissions {
  /** What the next read of the permission says. `mic` and `microphone` are the same permission. */
  status(kind: PermissionKind): Promise<TestPermissionStatus>
  /** From now on the OS says this. */
  set(kind: PermissionKind, status: TestPermissionStatus): Promise<void>
  /** The person turns it off in System Settings (FR-02). */
  revoke(kind: PermissionKind): Promise<void>
  /** The person turns it on. */
  grant(kind: PermissionKind): Promise<void>
  /** How often the permission service has read each permission: the polling can be counted. */
  reads(): Promise<{ screen: number; microphone: number }>
  /** How often the macOS microphone dialog was shown. */
  prompts(): Promise<number>
  /** How often a screen capture was attempted to make macOS list the app in Screen Recording. */
  registrations(): Promise<number>
  /** How often the app asked to relaunch itself (it does not: the seam only counts). */
  relaunches(): Promise<number>
}

export function createOsPermissions(seams: Seams): OsPermissions {
  const { permissions } = seams
  return {
    status: (kind) => permissions.status(kind),
    set: (kind, status) => permissions.set(kind, status),
    revoke: (kind) => permissions.set(kind, 'denied'),
    grant: (kind) => permissions.set(kind, 'granted'),
    reads: () => permissions.reads(),
    prompts: () => permissions.prompts(),
    registrations: () => permissions.registrations(),
    relaunches: () => permissions.relaunches(),
  }
}
