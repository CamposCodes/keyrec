import { defineHandlers } from '../../../shared/ipc/core'
import { contract } from '../../../shared/ipc/settings'
import { getSettingsService } from '../../services/settings'

// Handlers of the `settings` domain (STO-01). The router has already checked the sender and parsed
// the payload against the schema of a page's patch, which has no folder and no window position in it,
// so each handler only hands it to the service. The service validates it again as a whole (two
// hotkeys cannot be the same) and throws STO_E_SETTINGS_INVALID, a code the router passes on to the
// page. What the service does, and when it tells the windows, is in ../../services/settings.ts and
// ../../modules/settings.ts.
//
// The service is looked up on each call, not when this file loads, so that loading the handler needs
// neither Electron nor the settings module.

export default defineHandlers(contract, {
  'settings.get': () => getSettingsService().get(),

  'settings.set': (patch) => getSettingsService().set(patch),
})
