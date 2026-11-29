import { defineModule } from '../lifecycle'
import { emit } from '../ipc/router'
import { disposePermissionsService, getPermissionsService } from '../services/permissions'

// OS permissions (ARCH-14). Creates the service at startup, which is what reads the OS for the first
// time and starts the memory behind `relaunchRequired` (a Screen Recording grant that arrives later
// in the same run needs a relaunch, and one that was already in place at startup does not). Pushes
// every change to the windows as `permissions.changed`, and stops the poll on quit. What the service
// does is in ../services/permissions.ts; the handlers that answer the renderer are in
// ../ipc/handlers/permissions.ts and find the same service.
//
// `ready` is early enough: no window exists yet, and a window that opens later asks with
// `permissions.status`.

let unsubscribe: (() => void) | undefined

export default defineModule({
  name: 'permissions',

  ready() {
    unsubscribe?.()
    unsubscribe = getPermissionsService().subscribe((snapshot) => {
      emit('permissions.changed', snapshot)
    })
  },

  dispose() {
    unsubscribe?.()
    unsubscribe = undefined
    disposePermissionsService()
  },
})
