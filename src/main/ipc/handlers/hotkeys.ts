import { defineHandlers } from '../../../shared/ipc/core'
import { contract } from '../../../shared/ipc/hotkeys'
import { getHotkeyManager } from '../../hotkeys/manager'

// Handlers of the `hotkeys` domain (UI-09). The router has already checked the sender and that the
// call carries no argument, so each handler hands the call to the manager, which answers with the
// snapshot of what became of the hotkeys. What the states mean, and how a settings screen uses
// `suspend` and `resume` to capture a combination, is at the top of src/shared/ipc/hotkeys.ts; what
// the manager does is in ../../hotkeys/manager.ts.
//
// The manager is looked up on each call, not when this file loads, so that loading the handler needs
// neither Electron nor the hotkeys module. Before that module is ready the lookup throws, and the
// router answers the page with a failed handler rather than with made-up hotkeys.

export default defineHandlers(contract, {
  'hotkeys.status': () => getHotkeyManager().snapshot(),

  'hotkeys.recheck': () => getHotkeyManager().recheck(),

  'hotkeys.suspend': () => getHotkeyManager().suspend(),

  'hotkeys.resume': () => getHotkeyManager().resume(),
})
