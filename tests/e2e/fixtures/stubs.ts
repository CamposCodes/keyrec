import type { StubCall, StubTool } from '../../../src/main/testing/seams/binaries'
import type { Seams } from './seams'

// The stub binaries of a test run (TEST-03; the stubs themselves are TEST-04, tests/fixtures/bin).
// The `binaries` seam of the app (src/main/testing/seams/binaries.ts) makes whisper-cli, ffmpeg and
// ffprobe resolve to scripts that run under `process.execPath` with ELECTRON_RUN_AS_NODE=1, and every
// run is written to a calls file, one JSON line each, which `calls()` reads back. Pick the first mode
// in the config (`testConfig: { binaries: { whisper: 'slow' } }`) and change it while the app runs
// with `stubs.whisper('crash')`: it counts for the runs that start afterwards.
//
//   whisper-cli   ok, slow, crash (exit 139 mid-way), badjson, hang (ignores SIGTERM), noModel
//   ffmpeg        ok, progress, slow, fail or fail:<job> (remux, recover, wav16k, exportMp4)
//   ffprobe       ok, progress, slow, fail. It takes `fail:<ffmpeg job>` as `ok`.
//
// The stubs only exist in a test build and need the `binaries` seam on, which it is unless the config
// says `binaries: false` (the real programs, for the `@real-binary` tests).

export type { StubCall, StubTool }

export interface Stubs {
  /** The mode of the whisper-cli stub (and extra STUB_* variables, such as STUB_SLOW_MS). */
  whisper(mode: string, env?: Record<string, string>): Promise<void>
  /** The mode of the ffmpeg stub, and of the ffprobe stub with it: the two share their modes. */
  ffmpeg(mode: string, env?: Record<string, string>): Promise<void>
  /** The mode of the ffprobe stub alone. */
  ffprobe(mode: string, env?: Record<string, string>): Promise<void>
  /** Every run so far, oldest first: the tool, the process id, the mode and the arguments. */
  calls(tool?: StubTool): Promise<StubCall[]>
  /** Forgets the runs so far. */
  clearCalls(): Promise<void>
  /** Which stubs the app's resolvers use. `pending` means that nothing makes the app start that one. */
  status(): Promise<Record<StubTool, 'applied' | 'pending'>>
}

export function createStubs(seams: Seams): Stubs {
  return {
    whisper: (mode, env) => seams.binaries.setMode('whisper-cli', mode, env),
    ffmpeg: async (mode, env) => {
      await seams.binaries.setMode('ffmpeg', mode, env)
      await seams.binaries.setMode('ffprobe', mode, env)
    },
    ffprobe: (mode, env) => seams.binaries.setMode('ffprobe', mode, env),
    calls: (tool) => seams.binaries.calls(tool),
    clearCalls: () => seams.binaries.clearCalls(),
    status: () => seams.binaries.status(),
  }
}
