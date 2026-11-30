import { defineHandlers } from '../../../shared/ipc/core'
import { contract } from '../../../shared/ipc/overlay'
import { getRegionSelector } from '../../capture/region'

// Handlers of the `overlay` domain (CAP-08): what the region overlay pages report. The router has
// already checked that the caller is an app page and parsed the payload. Each call goes to the region
// selector, which adds the check that only an overlay window that main opened may call
// (`context.senderId` against its windows): the pop-up is an app page too and has no business here, and a
// page that is not an overlay gets IPC_E_SENDER and nothing else happens.
//
// The selector is looked up on each call and not when this file loads, so that loading the handler
// touches no Electron API.

export default defineHandlers(contract, {
  'overlay.ready': (_request, context) => getRegionSelector().receiveReady(context.senderId),

  'overlay.begin': (_request, context) => {
    getRegionSelector().receiveBegin(context.senderId)
  },

  'overlay.confirm': (confirm, context) => {
    getRegionSelector().receiveConfirm(context.senderId, confirm)
  },

  'overlay.cancel': ({ reason }, context) => {
    getRegionSelector().receiveCancel(context.senderId, reason)
  },
})
