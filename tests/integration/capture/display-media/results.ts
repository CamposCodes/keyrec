// What the harness (./harness.ts, which runs inside Electron) tells the test
// (../display-media.electron.test.ts, which runs in Node): one entry per scenario, as JSON. The
// harness only records what it saw. The test decides what is right, so a failure shows up in the test
// report and not inside Electron.

export interface TrackInfo {
  readonly kind: string
  readonly readyState: string
}

/** What `navigator.mediaDevices.getDisplayMedia` came to in a page. */
export type StreamResult =
  | {
      readonly ok: true
      /** The tracks the moment the stream arrived. */
      readonly first: readonly TrackInfo[]
      /** And 400 ms later: a track that ends by itself shows here. */
      readonly later: readonly TrackInfo[]
    }
  | { readonly ok: false; readonly name: string; readonly message: string }

/** One display-media request of TEST-02's `sources` seam: what the app asked for, what Electron got. */
export interface SeamRequest {
  readonly asked: { readonly video: string | null; readonly audio: string | null }
  readonly answered: { readonly video: string | null; readonly audio: string | null }
}

/** A listing of `sources.list`, without a title: what a window is called is nobody's business here. */
export interface ListSummary {
  readonly picker: string
  readonly sources: readonly {
    readonly id: string
    readonly kind: string
    readonly hasDisplayId: boolean
    /** The size of the thumbnail as Electron decodes it, `null` when there is none. */
    readonly thumbnail: {
      readonly width: number
      readonly height: number
      readonly bytes: number
    } | null
  }[]
  readonly ms: number
}

/** How long one thing took, for a run that was slow to say where. */
export interface Timing {
  readonly label: string
  readonly ms: number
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
  readonly electron: string
  readonly node: string
  readonly platform: string
  /** What the probe says about the machine that ran the harness. */
  readonly capabilities: unknown
  readonly realCapture: boolean
  readonly scenarios: Readonly<Record<string, ScenarioResult>>
  /** The windows that were opened, and how long each took. */
  readonly timings: readonly Timing[]
  /** Set when the harness stopped before it finished its scenarios. */
  readonly aborted?: string
  readonly finished: boolean
}
