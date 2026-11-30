import type { DownloadableFile } from '../../../../src/main/models/manifest'

// What the test (../electron-net.integration.test.ts, in Node) tells the harness (./main.ts, in a real
// Electron main process), and what the harness tells it back. The harness decides nothing: it records,
// and the test makes the assertions, so a failure shows in the test report and not inside Electron.

export interface HarnessConfig {
  /** Where the harness writes its result (JSON). */
  readonly resultFile: string
  /** The models folder. */
  readonly dir: string
  /** The fixture server: the network seam maps the Hugging Face hosts to it. */
  readonly base: string
  /** Three files with the same content, one for each scenario, so that the requests can be told apart. */
  readonly full: DownloadableFile
  readonly resume: DownloadableFile
  /** The same file, but the manifest pins another SHA-256. */
  readonly bad: DownloadableFile
  /** The resume scenario cancels the first download once this many bytes are on disk. */
  readonly cancelAtBytes: number
}

export interface RecordedOutcome {
  readonly kind: 'installed' | 'cancelled' | 'failed'
  readonly bytes?: number
  readonly resumedFrom?: number
  readonly downloadedBytes?: number
  readonly code?: string
  readonly message?: string
}

export interface ScenarioResult {
  /** False when the scenario itself threw: something the harness did not expect. */
  readonly ok: boolean
  readonly error?: string
  readonly outcomes: readonly RecordedOutcome[]
  /** The names of the files in the models folder when the scenario ended. */
  readonly files: readonly string[]
  readonly ms: number
}

export interface SeamRequest {
  readonly via: string
  readonly method: string
  readonly url: string
  readonly action: string
  readonly target?: string
}

export interface HarnessOutput {
  readonly electron: string
  readonly node: string
  readonly scenarios: Readonly<Record<string, ScenarioResult>>
  /** Every request that the network seam saw, oldest first. */
  readonly seamRequests: readonly SeamRequest[]
  readonly denied: readonly string[]
  readonly finished: boolean
  readonly aborted?: string
}
