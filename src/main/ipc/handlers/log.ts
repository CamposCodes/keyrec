import { defineHandlers } from '../../../shared/ipc/core'
import { contract } from '../../../shared/ipc/log'
import { reportRendererError } from '../../log'

// Handlers of the `log` domain (ARCH-20). The router has already checked the sender and parsed the
// report against its schema, so the handler only adds where the report came from.

export default defineHandlers(contract, {
  'log.rendererError': (report, context) => {
    reportRendererError(report, { webContentsId: context.senderId, url: context.senderUrl })
  },
})
