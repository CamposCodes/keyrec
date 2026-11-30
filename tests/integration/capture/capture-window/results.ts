// What the capture harness (./main.ts, which runs inside Electron) tells the test
// (../capture-window.electron.test.ts, which runs in Node): one entry for each scenario, as JSON.
// The harness only records what it saw. The test decides what is right, so a failure shows up in
// the test report and not inside Electron.

export interface ScenarioResult {
  /** False when the scenario itself threw: something the harness did not expect. */
  readonly ok: boolean
  readonly error?: string
  readonly data?: unknown
  /** How long the scenario took. */
  readonly ms: number
}

export interface HarnessOutput {
  readonly electron: string
  readonly chromium: string
  readonly node: string
  readonly platform: string
  readonly scenarios: Readonly<Record<string, ScenarioResult>>
  /** What the pages printed and how they loaded, in order: for the report of a failure. */
  readonly pageEvents: readonly string[]
  /** Set when the harness stopped before it finished its scenarios. */
  readonly aborted?: string
  readonly finished: boolean
}

/** A chunk as the sink saw it: when it arrived (ms since the recorders started) and how big it was. */
export interface ChunkSample {
  readonly track: 'video' | 'audio'
  readonly at: number
  readonly size: number
}

/** What the meters read, when (ms since the scenario began), and what the capture was doing. */
export interface LevelSample {
  readonly at: number
  readonly phase: string
  readonly mic?: { readonly rms: number; readonly peak: number }
  readonly system?: { readonly rms: number; readonly peak: number }
}

/** What the capture asked of main's display-media handler, and what the handler answered. */
export interface DisplayRequestRecord {
  readonly videoRequested: boolean
  readonly audioRequested: boolean
  /** `refused`, `video` or `video+audio`. */
  readonly answered: string
}

/** What a failed promise was, as data. */
export interface Outcome {
  readonly ok: boolean
  readonly name?: string
  readonly code?: string
  readonly message?: string
  /** `isScreenRefusal(error)` of src/main/capture/capture-window.ts. */
  readonly refused?: boolean
}

/** A recording that a scenario made: where its files are, and what happened on the way. */
export interface RecordingSummary {
  readonly prepared: unknown
  readonly prepareMs: number
  readonly startedAt: number
  readonly stopped: { readonly stoppedAt: number; readonly complete: boolean }
  readonly chunks: readonly ChunkSample[]
  readonly levels: readonly LevelSample[]
  /** Files in the data folder, by track. */
  readonly files: Readonly<Partial<Record<'video' | 'audio', string>>>
  readonly marks: Readonly<Record<string, number>>
}

/** What a scenario saw around the recording. */
export interface RecordingExtras {
  /** Whether the fake screen was being captured while the recording ran, and after it stopped. */
  readonly capturedWhileRecording: boolean
  readonly capturedAfterStop: boolean
  /** The failures that the controller reported, and the sources that ended (`video@2372`: ms). */
  readonly failures: readonly { readonly code?: string; readonly message: string }[]
  readonly ended: readonly string[]
  readonly stateAfterStop: string
}

/** What `session` and the other recording scenarios return. */
export type RecordingResult = RecordingSummary &
  RecordingExtras & {
    /** The display-media request of this scenario, as the handler saw it. */
    readonly requests?: readonly DisplayRequestRecord[]
    /** How many display-media requests this scenario made (for one that should make none). */
    readonly displayRequests?: number
  }
