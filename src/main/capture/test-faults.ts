import * as nodeFs from 'node:fs/promises'
import { basename } from 'node:path'
import type { ChunkWriterFs } from './chunk-writer'
import { TRACK_FILES, type WritableFile } from './manifest'

// The faults of a test run that the capture acts on (docs/plan/05-test-strategy.md, section 5.2; the
// grammar is in src/main/testing/seams/faults.ts). The test seams hand their fault registry over with
// `setCaptureFaults` when the app runs with KEYREC_TEST_CONFIG (src/main/testing/install.ts), the same
// way they hand over the capabilities override. In any other run nothing sets it and `captureFaults()`
// is undefined, so the capture behaves as it always does.
//
//   stopTimeout        CaptureWindow.stop does not send `stop`: the page never answers, and the stop
//                      timeout runs (src/main/capture/capture-window.ts).
//   trackEnded@<ms>    that long after `start`, the capture reports that the screen track ended, the
//                      way the page does when the OS stops sharing (capture-window.ts).
//   micEnded@<ms>      that long after `start`, the capture reports that the microphone track ended,
//                      the way the page does when the device is unplugged (capture-window.ts).
//   enospc@chunk:<n>   the n-th chunk the ChunkWriter writes fails with ENOSPC (`faultyChunkFs`, given
//                      to ChunkWriter.open by src/main/capture/commands.ts).

/** What the capture asks of the fault registry. `FaultRegistry` of the test seams has these. */
export interface CaptureFaults {
  stopTimeout(): boolean
  trackEndedAfterMs(): number | undefined
  /** Optional: a registry without it never ends the microphone. */
  micEndedAfterMs?(): number | undefined
  enospcChunk(): number | undefined
}

let current: CaptureFaults | undefined

/** Called by the test seams only. `undefined` takes the faults away. */
export function setCaptureFaults(faults: CaptureFaults | undefined): void {
  current = faults
}

/** The faults of a test run, or `undefined` outside one. */
export function captureFaults(): CaptureFaults | undefined {
  return current
}

function enospc(file: string): Error {
  return Object.assign(new Error(`ENOSPC: no space left on device, write '${file}'`), {
    code: 'ENOSPC',
    errno: -28,
    syscall: 'write',
  })
}

/**
 * The real file system, but the `chunk`-th write to a track file of the recording (from 1) fails with
 * ENOSPC, as a full disk would. One chunk is one write (chunk-writer.ts), so writes count chunks.
 */
export function faultyChunkFs(chunk: number, base: ChunkWriterFs = nodeFs): ChunkWriterFs {
  const trackFiles = new Set<string>(Object.values(TRACK_FILES))
  let written = 0
  const wrap = (path: string, file: WritableFile): WritableFile => ({
    write: async (buffer, offset, length, position) => {
      if (trackFiles.has(basename(path))) {
        written += 1
        if (written === chunk) throw enospc(path)
      }
      return file.write(buffer, offset, length, position)
    },
    datasync: () => file.datasync(),
    sync: () => file.sync(),
    close: () => file.close(),
  })
  return {
    mkdir: (path, options) => base.mkdir(path, options),
    open: async (path, flags, mode) => wrap(path, await base.open(path, flags, mode)),
    rename: (from, to) => base.rename(from, to),
    rm: (path, options) => base.rm(path, options),
    readFile: (path, encoding) => base.readFile(path, encoding),
    stat: (path) => base.stat(path),
    rmdir: (path) => base.rmdir(path),
  }
}
