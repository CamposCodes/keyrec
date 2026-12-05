import { defineHandlers } from '../../../shared/ipc/core'
import { contract } from '../../../shared/ipc/updates'
import { getUpdateService } from '../../services/updater'

// Handlers of the `updates` domain (PKG-06). The router has already checked that the caller is an
// app page and parsed the payload. The service is looked up on each call: in a test build, or a run
// from source, it is the disabled one, which answers `phase: 'disabled'` and refuses to install.
// The install guard (no install during a recording session) lives in the service, not here, so that
// every way in goes through it.

export default defineHandlers(contract, {
  'updates.getStatus': () => getUpdateService().status(),
  'updates.check': () => getUpdateService().check(),
  'updates.download': () => getUpdateService().download(),
  'updates.install': () => getUpdateService().install(),
})
