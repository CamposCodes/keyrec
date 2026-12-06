import { defineHandlers } from '../../../shared/ipc/core'
import { contract } from '../../../shared/ipc/popup'
import { findPopup } from '../../windows/popup'

// Handlers of the `popup` domain (UI-05). The router has already checked that the caller is an app
// page and that the request is empty. The window is looked up on each call: before the popup module
// has started it, or after it is gone, there is nothing to reset, and the call does nothing.

export default defineHandlers(contract, {
  'popup.resetPosition': () => {
    findPopup()?.resetPosition()
  },
})
