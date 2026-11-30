import { defineHandlers } from '../../../shared/ipc/core'
import { contract } from '../../../shared/ipc/capture-sources'
import { getSourceLister } from '../../capture/sources'

// Handlers of the `capture-sources` domain (CAP-05). The router has already checked the sender and
// parsed the request (the defaults are filled in); the answer is the listing of ../../capture/sources,
// which the router parses against the response schema on the way out. A failed listing throws a
// registered code (`CAP_E_STREAM`, or `CAP_E_PERMISSION_SCREEN` on a Mac that has not allowed screen
// recording), and the router passes the code on.

export default defineHandlers(contract, {
  'sources.list': (request) => getSourceLister().list(request),
})
