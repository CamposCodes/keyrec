import { createLogger } from '../log'

// What a global hotkey tells the rest of main (UI-09). Show/Hide is not here: it moves the pop-up and
// nothing else, so the manager does it itself (`getPopup().toggle()`, ./manager.ts). The other four
// are about a recording, and the one recording machine of KEYREC (CAP-09, src/shared/machine) lives in
// main, so the hotkeys are plain objects with a `type`, which is the shape of an XState event:
//
//   import { onHotkeyEvent } from '../hotkeys'
//
//   const stop = onHotkeyEvent((event) => {      // in the `start` hook of the capture service
//     actor.send(event)                          // or a `switch (event.type)` that maps them
//   })
//
// What each one means is for the machine to say, by its state, which is why there is one event for
// Start/Stop and not a start and a stop: `idle` starts, `recording` and `paused` stop, and a state that
// has no use for it ignores it (docs/plan/05 section 4.1, SM-33). The hotkeys work while the pop-up is
// hidden, because they come from the operating system and not from a page.
//
// This is a plain emitter that does not depend on the manager, so a subscriber may subscribe in any
// phase and before or after the manager starts: nothing is lost, because nothing can be pressed before
// the manager has registered the hotkeys in the `start` phase. A subscriber that throws is logged and
// does not stop the others, nor the key press: an error out of a `globalShortcut` callback would be an
// uncaught exception in the main process.

/** The recording hotkeys, in the shape of a machine event. */
export type HotkeyEvent =
  | { readonly type: 'HOTKEY_START_STOP' }
  | { readonly type: 'HOTKEY_PAUSE' }
  | { readonly type: 'HOTKEY_MARKER' }
  | { readonly type: 'HOTKEY_MIC_MUTE' }

/** The actions of the settings that become a `HotkeyEvent`: every one but `showHide`. */
export type EventHotkeyAction = 'startStop' | 'pause' | 'marker' | 'micMute'

/** The `type` of the event of each action. */
export const HOTKEY_EVENT_TYPES: Readonly<Record<EventHotkeyAction, HotkeyEvent['type']>> = {
  startStop: 'HOTKEY_START_STOP',
  pause: 'HOTKEY_PAUSE',
  marker: 'HOTKEY_MARKER',
  micMute: 'HOTKEY_MIC_MUTE',
}

export type HotkeyEventListener = (event: HotkeyEvent) => void

const log = createLogger('hotkeys.events')
const listeners = new Set<HotkeyEventListener>()

/** Calls `listener` for every recording hotkey from now on. Returns the function that stops it. */
export function onHotkeyEvent(listener: HotkeyEventListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Hands `event` to every subscriber, in the order they subscribed, and returns how many got it. One
 * that throws is logged and the rest still hear it. Called by the manager.
 */
export function emitHotkeyEvent(event: HotkeyEvent): number {
  let delivered = 0
  for (const listener of [...listeners]) {
    // One that was stopped by an earlier listener of this round does not hear the event.
    if (!listeners.has(listener)) continue
    try {
      listener(event)
      delivered += 1
    } catch (error) {
      log.error('A hotkey event listener failed', { err: error, event: event.type })
    }
  }
  return delivered
}

/** Drops every subscriber. For tests, which share this module between cases. */
export function clearHotkeyListeners(): void {
  listeners.clear()
}
