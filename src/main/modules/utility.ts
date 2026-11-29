import { defineModule } from '../lifecycle'
import { disposeAllUtilityProcesses } from '../utility/spawn'

// Utility processes (ARCH-13). A feature creates its process with `createUtilityProcess` (src/main/
// utility/spawn.ts) and starts it when it has work. This module is what makes sure that none is
// left running when the app quits: it stops every live process while the app is disposed.
//
// `dispose` runs in reverse order, so a feature module (order 100) goes first and can cancel its
// jobs through the process, and the log (order -1000) goes last, so that what is logged while the
// processes stop is still written. The whole dispose phase has 5 s (DISPOSE_TIMEOUT_MS), and one
// process takes at most about 3.5 s to go, even when it hangs (see `stopGraceMs` in spawn.ts).

export default defineModule({
  name: 'utility',
  order: -500,

  async dispose() {
    await disposeAllUtilityProcesses()
  },
})
