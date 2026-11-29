import { TEST_SEAM_MARKER } from '../marker'
import type { CallLog } from '../log'
import type { PermissionPlan, TestPermissionStatus } from '../config'

// The `permissions` seam (docs/plan/05-test-strategy.md, section 5.2): what the operating system says
// about screen recording and the microphone, chosen by the test. It uses the override that the
// permission service offers for this (`setPermissionsOverride`, src/main/services/permissions.ts,
// ARCH-14), which replaces the parts of the service's host that talk to the OS:
//
//   readMediaAccess          the configured status, and one that changes after N reads
//   platform                 `darwin` unless the config says otherwise, so that "screen recording
//                            denied" reads the same on Windows, macOS and Linux runners
//   askForMicrophone         answers the macOS dialog (`microphonePrompt`) and records that it was shown
//   registerScreenCapture    records the attempt; nothing real happens
//   relaunch                 records it; the app is not restarted
//
// `openExternal` is not replaced: the service reaches `shell.openExternal` at the time it opens a
// settings page, so the `shell` seam sees the deep links (`x-apple.systempreferences:...`).
//
// A status is `granted` unless the config says otherwise (`unknown` on a Linux platform, where the OS
// has no API). A test can also change it while the app runs, which is what the person does in System
// Settings: `__keyrecTest.permissions.set('screen', 'granted')`, and the service's 1 s poll sees it.

type Kind = 'screen' | 'microphone'

export interface PermissionsOverride {
  readonly platform?: NodeJS.Platform
  readMediaAccess?(kind: Kind): unknown
  askForMicrophone?(): Promise<boolean>
  registerScreenCapture?(): Promise<void>
  relaunch?(): void
}

export interface PermissionsOptions {
  readonly platform: 'darwin' | 'win32' | 'linux'
  readonly screen: PermissionPlan
  readonly microphone: PermissionPlan
  readonly microphonePrompt: 'allow' | 'deny'
}

/** A status that holds, or changes after N reads, and can be overwritten by the test. */
export class StatusPlan {
  private fixed: TestPermissionStatus | undefined
  private reads = 0

  constructor(private readonly plan: PermissionPlan) {}

  /** What the OS says to this read. Counts as a poll. */
  read(): TestPermissionStatus {
    this.reads += 1
    return this.fixed ?? this.at(this.reads)
  }

  /** What the next read will say, without counting it. */
  peek(): TestPermissionStatus {
    return this.fixed ?? this.at(this.reads + 1)
  }

  /** From now on this is the answer, the way a person's choice in System Settings is. */
  set(status: TestPermissionStatus): void {
    this.fixed = status
  }

  get count(): number {
    return this.reads
  }

  private at(read: number): TestPermissionStatus {
    if (typeof this.plan === 'string') return this.plan
    return read <= this.plan.afterPolls ? this.plan.initial : this.plan.then
  }
}

export interface PermissionsHandle {
  readonly tag: string
  readonly platform: string
  /** What the next read of a permission says. `mic` is another word for `microphone`. */
  status(kind: 'screen' | 'mic' | 'microphone'): TestPermissionStatus
  /** The person changes a permission in System Settings. */
  set(kind: 'screen' | 'mic' | 'microphone', status: TestPermissionStatus): void
  /** How often the service has read each permission. */
  reads(): Record<Kind, number>
  /** How often the macOS microphone dialog was shown. */
  prompts(): number
  /** How often a screen capture was attempted to make macOS list the app. */
  registrations(): number
  /** How often the app asked to relaunch itself. */
  relaunches(): number
}

export interface PermissionsDeps {
  readonly setOverride: (override: PermissionsOverride | undefined) => void
  readonly log: CallLog
}

export interface InstalledPermissions {
  readonly handle: PermissionsHandle
  dispose(): void
}

function kindOf(kind: 'screen' | 'mic' | 'microphone'): Kind {
  return kind === 'screen' ? 'screen' : 'microphone'
}

export function installPermissionsSeam(
  options: PermissionsOptions,
  deps: PermissionsDeps,
): InstalledPermissions {
  const plans: Record<Kind, StatusPlan> = {
    screen: new StatusPlan(options.screen),
    microphone: new StatusPlan(options.microphone),
  }
  let prompts = 0
  let registrations = 0
  let relaunches = 0

  deps.setOverride({
    platform: options.platform,
    readMediaAccess(kind) {
      const status = plans[kind].read()
      deps.log.record('permissions', 'read', { kind, status, read: plans[kind].count })
      return status
    },
    askForMicrophone() {
      prompts += 1
      const allowed = options.microphonePrompt === 'allow'
      plans.microphone.set(allowed ? 'granted' : 'denied')
      deps.log.record('permissions', 'prompt', { kind: 'microphone', allowed })
      return Promise.resolve(allowed)
    },
    registerScreenCapture() {
      registrations += 1
      deps.log.record('permissions', 'registerScreenCapture')
      return Promise.resolve()
    },
    relaunch() {
      relaunches += 1
      deps.log.record('permissions', 'relaunch')
    },
  })

  const handle: PermissionsHandle = {
    tag: `${TEST_SEAM_MARKER}:permissions`,
    platform: options.platform,
    status: (kind) => plans[kindOf(kind)].peek(),
    set(kind, status) {
      plans[kindOf(kind)].set(status)
      deps.log.record('permissions', 'set', { kind: kindOf(kind), status })
    },
    reads: () => ({ screen: plans.screen.count, microphone: plans.microphone.count }),
    prompts: () => prompts,
    registrations: () => registrations,
    relaunches: () => relaunches,
  }

  return {
    handle,
    dispose() {
      deps.setOverride(undefined)
    },
  }
}

/** The status a permission has when the config does not say: `unknown` where the OS has no API. */
export function defaultPermissionStatus(
  platform: 'darwin' | 'win32' | 'linux',
): TestPermissionStatus {
  return platform === 'linux' ? 'unknown' : 'granted'
}
