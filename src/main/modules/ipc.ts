import { defineModule } from '../lifecycle'
import { startIpcRouter, type IpcRouter } from '../ipc/router'
import { createLogger } from '../log'

// ARCH-06: answers the `invoke` channels of the IPC contracts (src/shared/ipc/*.ts) with the
// handlers in src/main/ipc/handlers/*.ts. See src/main/ipc/router.ts for what every call goes
// through, and src/shared/ipc/core.ts for how a domain adds its contract and handlers.
//
// `ready` runs before any window exists (windows open in `start`), so a page never loads without
// its handlers. Events are sent with `emit` from src/main/ipc/router.ts, which needs no setup.
//
// Rejected calls (a foreign sender, an invalid payload, a failing handler) are logged under the
// `ipc` scope, with their IPC_E_* code, through the app logger (src/main/log).

let router: IpcRouter | undefined

export default defineModule({
  name: 'ipc',

  async ready() {
    router = await startIpcRouter({ logger: createLogger('ipc') })
  },

  dispose() {
    router?.dispose()
    router = undefined
  },
})
