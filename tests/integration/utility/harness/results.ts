// What the harness (./main.ts, which runs inside Electron) tells the test (../spawn.integration.test.ts,
// which runs in Node): one entry per scenario, as JSON. The harness only records what it saw. The
// test decides what is right, so a failure shows up in the test report and not inside Electron.

export interface RecordedLog {
  readonly scope: string
  readonly level: string
  readonly msg: string
  readonly code?: string
  readonly data?: unknown
  readonly err?: unknown
}

export interface RecordedFailure {
  readonly kind: string
  readonly code: string
  readonly message: string
  readonly details?: unknown
}

export interface ScenarioResult {
  /** False when the scenario itself threw: something the harness did not expect. */
  readonly ok: boolean
  readonly error?: string
  readonly data?: unknown
  /** How long the scenario took. */
  readonly ms: number
}

export interface HarnessOutput {
  /** The process id of the Electron main process that ran the harness. */
  readonly mainPid: number
  readonly electron: string
  readonly node: string
  readonly platform: string
  readonly scenarios: Readonly<Record<string, ScenarioResult>>
  /** Set when the harness stopped before it finished its scenarios. */
  readonly aborted?: string
  readonly finished: boolean
}
