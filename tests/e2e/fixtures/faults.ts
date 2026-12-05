import type { FaultKind } from '../../../src/main/testing/seams/faults'
import type { Seams } from './seams'

// Things that go wrong on purpose (TEST-03; the seam is TEST-02, src/main/testing/seams/faults.ts).
// A scenario names its faults in the config, which is how the failure rows of docs/plan/05 section
// 4.2 read, or adds one while the app runs:
//
//   test.use({ testConfig: { faults: [fault.enospcAtChunk(5)] } })      // FR-03
//   test.use({ testConfig: { faults: [fault.lowDisk('50MB')] } })       // FR-04
//   await faults.add(fault.trackEnded(2_000))                           // FR-02, from now on
//
// One fault per kind is active at a time: adding a second `enospc` replaces the first.
//
// Who acts on a fault. `statfs` and `ffmpegFail` work by themselves (the first replaces `fs.statfs`,
// the second starts the ffmpeg stub in `fail:<job>`). The others are read by the code that owns the
// behaviour (the ChunkWriter for `enospc`, the capture window for `trackEnded`, the recording machine
// for `stopTimeout`), which has to ask the registry; the seam notes the wiring that is still to be
// done (docs/plan/CHANGE-REQUESTS.md, "From TEST-02").

export type { FaultKind }

/** The strings that `testConfig.faults` and `faults.add` take, so that nobody spells them by hand. */
export const fault = {
  /** The n-th chunk the ChunkWriter writes fails with ENOSPC. Counted from 1. */
  enospcAtChunk: (n: number): string => `enospc@chunk:${String(n)}`,
  /** `fs.statfs` says that only this much is free: `50MB`, `1.5GB`, or a number of bytes. */
  lowDisk: (free: string | number): string => `statfs:free=${String(free)}`,
  /** This many milliseconds into a recording the screen track ends, as when the OS stops sharing. */
  trackEnded: (afterMs: number): string => `trackEnded@${String(afterMs)}`,
  /** This many milliseconds into a recording the microphone track ends, as when it is unplugged. */
  micEnded: (afterMs: number): string => `micEnded@${String(afterMs)}`,
  /** The ffmpeg stub fails this job (remux, recover, wav16k, exportMp4) or, with `all`, every job. */
  ffmpegFails: (job: 'remux' | 'recover' | 'wav16k' | 'exportMp4' | 'all'): string =>
    `ffmpegFail:${job}`,
  /** The capture window never answers the stop, so that the 5 s timeout of the machine runs. */
  stopTimeout: 'stopTimeout',
} as const

export interface Faults {
  /** Adds a fault, replacing the one of its kind. Answers its normal form. */
  add(fault: string): Promise<string>
  /** Removes the fault of a kind, or all of them. Answers how many there were. */
  remove(kind?: FaultKind): Promise<number>
  /** The active faults, as strings. */
  list(): Promise<string[]>
  has(kind: FaultKind): Promise<boolean>
}

export function createFaults(seams: Seams): Faults {
  const { faults } = seams
  return {
    add: (text) => faults.add(text),
    remove: (kind) => faults.remove(kind),
    list: () => faults.list(),
    has: (kind) => faults.has(kind),
  }
}
