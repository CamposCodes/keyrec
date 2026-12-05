import type { ResolvedTestConfig } from './config'
import type { EventFilter, TestEvent } from './log'
import type { TEST_SEAM_MARKER } from './marker'
import type { BinariesHandle } from './seams/binaries'
import type { CapabilitiesHandle } from './seams/capabilities'
import type { ClockHandle } from './seams/clock'
import type { DialogsHandle } from './seams/dialogs'
import type { FaultsHandle } from './seams/faults'
import type { HotkeysHandle } from './seams/hotkeys'
import type { NetworkHandle } from './seams/network'
import type { PermissionsHandle } from './seams/permissions'
import type { LibraryHandle } from './seams/library'
import type { ShellHandle } from './seams/shell'
import type { SourcesHandle } from './seams/sources'
import type { TrayHandle } from './seams/tray'

// The shape of `globalThis.__keyrecTest`, the object that an E2E test reaches in the main process:
//
//   const calls = await app.evaluate(() => globalThis.__keyrecTest?.shell?.calls('openExternal'))
//   await app.evaluate(() => globalThis.__keyrecTest?.hotkeys?.trigger('pause'))
//
// Playwright's `evaluate` runs the function inside the main process and brings back its JSON-safe
// result, so every method returns plain data. A seam that the config switched off (`shell: false`)
// has no handle. The types are for the tests (`import type`), nothing here exists in a production
// build.

export interface KeyrecTestBridge {
  /** The marker that the build test looks for. */
  readonly seam: typeof TEST_SEAM_MARKER
  readonly version: 1
  /** The profile of this run. */
  readonly userDataDir: string
  /** The checked configuration the run started with. */
  readonly config: ResolvedTestConfig
  /** What the seams did, in order. `seam` and `name` narrow it. */
  events(filter?: EventFilter): TestEvent[]
  clearEvents(): void
  /** Always there: a test can add a fault while the app runs. */
  readonly faults: FaultsHandle
  readonly binaries?: BinariesHandle
  readonly permissions?: PermissionsHandle
  readonly sources?: SourcesHandle
  readonly capabilities?: CapabilitiesHandle
  readonly clock?: ClockHandle
  readonly dialogs?: DialogsHandle
  readonly shell?: ShellHandle
  readonly hotkeys?: HotkeysHandle
  readonly tray?: TrayHandle
  readonly network?: NetworkHandle
  /** Always there in a test run, like `faults`: rows that only main can write (LIB-02). */
  readonly library?: LibraryHandle
}

declare global {
  // The one global of the test seams, set by src/main/testing/bridge.ts in a test run.
  var __keyrecTest: KeyrecTestBridge | undefined
}
