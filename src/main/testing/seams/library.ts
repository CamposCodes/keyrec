import { TEST_SEAM_MARKER } from '../marker'
import type { CallLog } from '../log'

// The `library` seam (docs/plan/05-test-strategy.md, section 5.2; LIB-02 of section 4.4). Only main
// writes the library, so a test cannot make a recording whose file lies outside the library folders,
// which is what the gate of `library.open` and `library.reveal` must refuse (STO_E_PATH_OUTSIDE_ROOT,
// src/main/services/paths.ts `resolveLibraryFile`). `insertRecording` adds that row, as CAP-09 would
// add a finished recording: through the library service, so the row is a real one.
//
//   const id = await seams.library.insertRecording({ filePath: 'C:\elsewhere\video.webm' })
//
// The library opens in its own module's `ready`, after the seams: the service is looked up when a
// test calls, not when the seam is installed.

/** The part of the library service that the seam uses. */
export interface LibraryLike {
  createRecording(input: { filePath: string; title?: string }): { readonly id: string }
}

export interface InsertedRecording {
  /** An absolute path. The file is the test's business: the row only names it. */
  readonly filePath: string
  readonly title?: string
}

export interface LibraryHandle {
  readonly tag: string
  /** Adds a finished recording with this file to the library. Answers its id. */
  insertRecording(input: InsertedRecording): string
}

export interface LibrarySeamDeps {
  readonly getLibrary: () => LibraryLike | undefined
  readonly log: CallLog
}

export function installLibrarySeam(deps: LibrarySeamDeps): { readonly handle: LibraryHandle } {
  return {
    handle: {
      tag: `${TEST_SEAM_MARKER}:library`,
      insertRecording(input) {
        const library = deps.getLibrary()
        if (library === undefined) {
          throw new Error(`${TEST_SEAM_MARKER}: the library is not open yet`)
        }
        const { id } = library.createRecording({
          filePath: input.filePath,
          ...(input.title === undefined ? {} : { title: input.title }),
        })
        deps.log.record('library', 'insertRecording', { id, filePath: input.filePath })
        return id
      },
    },
  }
}
