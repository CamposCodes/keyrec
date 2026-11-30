import type { ErrorCode } from '../../../../src/shared/errors'
import type { DownloadableFile } from '../../../../src/main/models/manifest'

// What the parent test tells the child process of the crash test, and what the child says back
// (downloader-child.ts, child.ts). Types only, so that both sides can import this file, the child
// under Node's type stripping.

export interface ChildConfig {
  /** The models folder. */
  readonly dir: string
  readonly file: DownloadableFile
  /** How often the child reports and checkpoints: short, so that a kill has something to find. */
  readonly progressIntervalMs: number
  readonly checkpointMs: number
  readonly checkpointBytes: number
}

export type ChildMessage =
  | { readonly type: 'progress'; readonly bytes: number }
  | { readonly type: 'installed'; readonly resumedFrom: number }
  | { readonly type: 'cancelled'; readonly bytes: number }
  | { readonly type: 'failed'; readonly code: ErrorCode | null; readonly message: string }
