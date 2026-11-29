import { defineHandlers } from '../../../shared/ipc/core'
import { contract } from '../../../shared/ipc/permissions'
import { getPermissionsService } from '../../services/permissions'

// Handlers of the `permissions` domain (ARCH-14). The router has already checked the sender and
// parsed the payload, so each handler only hands it to the service. The renderer can name a
// permission and nothing else: the settings links are constants inside the service.
//
// The service is looked up on each call, not when this file loads, so that loading the handler
// touches no Electron API, and so that `disposePermissionsService` followed by a new call starts
// from a clean service.

export default defineHandlers(contract, {
  'permissions.status': () => getPermissionsService().status(),

  'permissions.request': ({ kind }) => getPermissionsService().request(kind),

  'permissions.openSettings': async ({ kind }) => ({
    opened: await getPermissionsService().openSettings(kind),
  }),

  'permissions.startPolling': () => getPermissionsService().startPolling(),

  'permissions.stopPolling': () => {
    getPermissionsService().stopPolling()
  },

  'permissions.relaunch': () => {
    getPermissionsService().relaunch()
  },
})
