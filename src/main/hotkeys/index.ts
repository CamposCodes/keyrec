// The global hotkeys of KEYREC (UI-09). Other main-process code imports from here:
//
//   import { onHotkeyEvent } from '../hotkeys'
//
//   // The recording machine (CAP-09), in its `start` hook:
//   const stop = onHotkeyEvent((event) => { actor.send(event) })   // HOTKEY_START_STOP, _PAUSE, _MARKER
//
// What the hotkeys are, which one does what, and why they work while the pop-up is hidden: ./manager.ts
// and ./events.ts. The module that starts them and takes the single-instance lock is
// src/main/modules/hotkeys.ts, and how a settings screen learns about a conflict is the `hotkeys` IPC
// domain (src/shared/ipc/hotkeys.ts).

export { HOTKEY_EVENT_TYPES, onHotkeyEvent } from './events'
export type { EventHotkeyAction, HotkeyEvent, HotkeyEventListener } from './events'
export {
  createHotkeyManager,
  findHotkeyManager,
  getHotkeyManager,
  HOTKEY_REPEAT_GUARD_MS,
  HotkeyManager,
  setHotkeyManager,
  SUSPEND_LEASE_MS,
} from './manager'
export type { HotkeyClock, HotkeyManagerDeps, ShortcutRegistry, SnapshotListener } from './manager'
