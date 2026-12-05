import { dirname } from 'node:path'
import { KeyrecError } from '../../../shared/errors'
import { defineHandlers } from '../../../shared/ipc/core'
import { contract } from '../../../shared/ipc/library'
import {
  requireLibrary,
  toLibraryRecording,
  toLibrarySearchHit,
  type LibraryService,
  type Recording,
} from '../../services/library'
import { getPathsService } from '../../services/paths'
import { sessionFiles } from '../../capture/manifest'
import { forgetDiscardable, isDiscardable, takeRecovered } from '../../capture/recovery-notice'

// Handlers of the `library` domain (STO-02, and STO-03 for the actions on files). The router has
// already checked the sender and parsed the request, so a handler asks the library and turns what it
// gets into the shapes of the contract (src/main/services/library/view.ts), which carry no file path.
// While the library is not open (the database could not be opened), `requireLibrary` throws
// `STO_E_DB_OPEN` and the router passes that code on.
//
// `library.open`, `library.reveal` and `library.trash` take a recording id and never a path. The path is
// the one the library holds, and PathsService (src/main/services/paths.ts) is what touches the file: it
// only works inside the folders that KEYREC manages, and hands the system the real path that it checked.

/** The recording, or `STO_E_FILE_MISSING` when the library has none by that id (or it was deleted). */
function requireRecording(library: LibraryService, id: string): Recording {
  const recording = library.getRecording(id)
  if (recording === undefined) {
    throw new KeyrecError('STO_E_FILE_MISSING', 'The recording is not in the library')
  }
  return recording
}

export default defineHandlers(contract, {
  // The notice of the crash recovery: it needs no open library.
  'library.takeRecovered': () => takeRecovered(),

  'library.list': (request) => {
    const page = requireLibrary().listRecordings(request)
    return {
      items: page.items.map(toLibraryRecording),
      total: page.total,
      totalCount: page.total,
      totalBytes: page.totalBytes,
    }
  },

  'library.get': ({ id }) => {
    const recording = requireLibrary().getRecording(id)
    return recording === undefined ? null : toLibraryRecording(recording)
  },

  'library.search': ({ query, limit, offset }) => {
    const page = requireLibrary().search(query, { limit, offset })
    return { hits: page.hits.map(toLibrarySearchHit), hasMore: page.hasMore }
  },

  'library.open': async ({ id }) => {
    const recording = requireRecording(requireLibrary(), id)
    return { opened: await getPathsService().openFile(recording.filePath) }
  },

  'library.reveal': async ({ id }) => {
    const recording = requireRecording(requireLibrary(), id)
    await getPathsService().revealFile(recording.filePath)
  },

  'library.trash': async ({ id }) => {
    const library = requireLibrary()
    requireRecording(library, id)
    // The files go first, and the recording only when they are gone: a failure leaves the recording
    // in the library, so that the person can try again.
    await getPathsService().trashFiles(library.listRecordingFiles(id))
    library.deleteRecording(id)
  },

  'library.discardRecovered': async ({ id }) => {
    const library = requireLibrary()
    const recording = requireRecording(library, id)
    if (!isDiscardable(id)) {
      throw new KeyrecError('STO_E_FILE_MISSING', 'The recording was not recovered in this run')
    }
    // As library.trash: the files first, the recording when they are gone, so a failure can be retried.
    await getPathsService().trashFiles([
      ...library.listRecordingFiles(id),
      ...sessionFiles(dirname(recording.filePath)),
    ])
    library.deleteRecording(id)
    forgetDiscardable(id)
  },
})
