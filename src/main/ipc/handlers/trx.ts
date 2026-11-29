import { defineHandlers, IpcError, type HandlerContext } from '../../../shared/ipc/core'
import { contract } from '../../../shared/ipc/trx'

// Placeholder handlers of the `trx` domain (TRX-03). The contract, src/shared/ipc/trx.ts, lands in
// wave 3 and the service that answers it, TRX-10, in wave 6, so until then every channel answers
// IPC_E_NO_HANDLER, the code the router uses for a channel that has no handler. A handler file that
// covers the whole contract keeps the checks of the contract suite (docs/plan/05 section 6, a
// handler for every invoke channel) true, and a caller learns the truth from the code.
//
// TRX-10 replaces this file: `defineHandlers(contract, { ... })` over the TranscriptionService and
// the model downloader. Delete the helper below with it.

function notImplemented(context: HandlerContext): never {
  throw new IpcError('IPC_E_NO_HANDLER', `${context.channel} is not implemented yet (TRX-10)`)
}

export default defineHandlers(contract, {
  'trx.start': (_request, context) => notImplemented(context),
  'trx.cancel': (_request, context) => notImplemented(context),
  'trx.list': (_request, context) => notImplemented(context),
  'trx.get': (_request, context) => notImplemented(context),
  'trx.export': (_request, context) => notImplemented(context),
  'models.list': (_request, context) => notImplemented(context),
  'models.download': (_request, context) => notImplemented(context),
  'models.cancel': (_request, context) => notImplemented(context),
  'models.delete': (_request, context) => notImplemented(context),
})
