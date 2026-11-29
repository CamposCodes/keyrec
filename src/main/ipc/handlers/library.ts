import { defineHandlers } from '../../../shared/ipc/core'
import { contract } from '../../../shared/ipc/library'
import { requireLibrary, toLibraryRecording, toLibrarySearchHit } from '../../services/library'

// Handlers of the `library` domain (STO-02). The router has already checked the sender and parsed
// the request, so a handler asks the library and turns what it gets into the shapes of the contract
// (src/main/services/library/view.ts), which carry no file path. While the library is not open
// (the database could not be opened), `requireLibrary` throws `STO_E_DB_OPEN` and the router passes
// that code on.

export default defineHandlers(contract, {
  'library.list': (request) => {
    const page = requireLibrary().listRecordings(request)
    return { items: page.items.map(toLibraryRecording), total: page.total }
  },

  'library.get': ({ id }) => {
    const recording = requireLibrary().getRecording(id)
    return recording === undefined ? null : toLibraryRecording(recording)
  },

  'library.search': ({ query, limit, offset }) => {
    const page = requireLibrary().search(query, { limit, offset })
    return { hits: page.hits.map(toLibrarySearchHit), hasMore: page.hasMore }
  },
})
