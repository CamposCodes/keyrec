import { defineHandlers } from '../../../shared/ipc/core'
import { contract } from '../../../shared/ipc/recorder'
import { getCaptureWindow } from '../../capture/capture-window'

// Handlers of the `recorder` domain (CAP-06): what the hidden capture window reports. The router has
// already checked that the caller is an app page and parsed the payload. Each handler adds the check
// that only the capture window may call (`context.senderId` against the window main opened), because
// the pop-up is an app page too and has no business here: a page that is not the capture window gets
// IPC_E_SENDER and nothing else happens.
//
// `recorder.chunk` hands the chunk to the sink inside the handler, before any `await`, and answers at
// once. The ChunkWriter keeps the order of its `write` calls, and an `await` in front of one could
// swap two chunks (docs/plan/CHANGE-REQUESTS.md, "From CAP-03"). It does not wait for the disk
// either: a slow disk is the writer's backpressure to handle (CAP-03), not a reason to hold the page.
//
// The controller is looked up on each call and not when this file loads, so that loading the handler
// touches no Electron API.

export default defineHandlers(contract, {
  'recorder.chunk': (chunk, context) => {
    getCaptureWindow().receiveChunk(context.senderId, chunk)
  },

  'recorder.levels': (levels, context) => {
    getCaptureWindow().receiveLevels(context.senderId, levels)
  },

  'recorder.notify': (notification, context) => {
    getCaptureWindow().receiveNotification(context.senderId, notification)
  },

  'recorder.reply': (reply, context) => {
    getCaptureWindow().receiveReply(context.senderId, reply)
  },
})
