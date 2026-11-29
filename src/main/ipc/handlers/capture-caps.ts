import { defineHandlers } from '../../../shared/ipc/core'
import { contract } from '../../../shared/ipc/capture-caps'
import { getCaptureCapabilities } from '../../capture/capabilities'

// Handlers of the `capture-caps` domain (CAP-01). The router has already checked the sender and the
// (empty) request; the answer is the probe's, which was found out once and is the same for every
// window. The router parses it against the response schema on the way out.

export default defineHandlers(contract, {
  'capture.getCapabilities': () => getCaptureCapabilities(),
})
