import { z } from 'zod'
import { acceleratorSchema } from '../accelerator'
import { DEFAULT_HOTKEYS, HOTKEY_ACTIONS } from '../settingsSchema'
import { defineContract, defineSamples } from './core'

// The `hotkeys` IPC domain (UI-09): what became of the global hotkeys, which is what the settings screen
// needs to show a conflict, and the way to let a combination be typed there. The hotkeys themselves are
// settings (`hotkeys.startStop`, `.pause`, `.marker`, `.micMute`, `.showHide` of src/shared/settingsSchema.ts) and a
// page changes them with `settings.set`; this domain only reports what the operating system did with
// them. The manager is src/main/hotkeys/manager.ts, and the handlers that answer these channels are
// src/main/ipc/handlers/hotkeys.ts. This file holds no Node or Electron code: main, the preload and the
// renderers all load it.
//
// ## Why a setting can be saved and still not work
//
// The operating system decides whether KEYREC may have a combination, and it says so only when KEYREC
// asks for it: another program may hold `Ctrl+Shift+K`, and a combination that two spellings write
// (`Ctrl+!` and `Ctrl+Shift+1`) is one key press. So `settings.set` saves what a person chose, the
// manager registers it, and the outcome is here, per action:
//
//   registered  the hotkey works
//   conflict    the system did not let KEYREC have it: another program holds it, or on Wayland the
//               desktop said no. Words for the caption: "in use by another app"
//   duplicate   another action of KEYREC already holds the same key press, written another way
//   invalid     Electron could not read the combination at all (the settings schema is stricter than
//               Electron, so this is a combination that no one should have been able to save)
//   inactive    not registered, and no attempt to explain: the manager has not started, a rebinding is
//               waiting for `resume`, or the app is quitting
//
// A conflict does not undo the setting. The row keeps the combination that was chosen, with the caption
// under it, and the old combination of that action is let go. The manager tries a combination that is
// not registered again on the next start, and when a page asks (`hotkeys.recheck`, which is what a
// "try again" link or opening the screen is for), so closing the other program is enough.
//
// ## Typing a new combination
//
// A combination that is registered never reaches a page: the system hands the key press to KEYREC and
// the page sees nothing, so a field that waits for keys could not be given `Ctrl+Shift+R` while that is
// the Start/Stop hotkey, and the press would start a recording. A field that captures a combination
// calls `hotkeys.suspend` when it starts to listen and `hotkeys.resume` when it is done or loses focus
// (Electron's `globalShortcut.setSuspended`, which exists for this). A suspension is a lease of 30
// seconds, so a page that is closed or crashes cannot leave the hotkeys off: call `suspend` again to
// keep it going. A hotkey that is saved while suspended is registered on `resume`.
//
// ## Wayland
//
// A Wayland compositor does not let a program grab keys, so Electron asks the desktop's
// GlobalShortcuts portal for them (org.freedesktop.portal.GlobalShortcuts). GNOME shows a consent
// dialog the first time, KDE binds without asking, and the answer arrives later than `register`
// returns, so a refusal cannot be told apart from a success. The `wayland-portal` note is there so that
// the screen can say that the desktop decides and that the tray menu always works. The packaged app
// carries the portal identity the desktop needs (`desktopName` in electron-builder.yml).
//
// Typical use in the settings screen:
//
//   const snapshot = await window.keyrec.hotkeys.recheck()          // when the hotkeys section opens
//   const stop = window.keyrec.hotkeys.onChanged((next) => { ... })
//   await window.keyrec.hotkeys.suspend()                           // the field starts to listen
//   await window.keyrec.settings.set({ hotkeys: { pause: 'CommandOrControl+Alt+P' } })
//   await window.keyrec.hotkeys.resume()                            // and the caption is in `hotkeys.pause`

export const HOTKEY_STATES = ['inactive', 'registered', 'conflict', 'duplicate', 'invalid'] as const

/** What became of one hotkey: see the top of this file. */
export type HotkeyState = (typeof HOTKEY_STATES)[number]

export const hotkeyStateSchema = z.enum(HOTKEY_STATES)

export const HOTKEY_NOTES = ['wayland-portal'] as const

/**
 * A fact the screen may want to explain. `wayland-portal`: this is a Wayland session, where global
 * shortcuts go through the desktop's portal and its consent.
 */
export type HotkeyNote = (typeof HOTKEY_NOTES)[number]

export const hotkeyNoteSchema = z.enum(HOTKEY_NOTES)

export const HOTKEY_PLATFORMS = ['darwin', 'win32', 'linux'] as const

/** `process.platform`, with every platform that is not macOS or Windows reported as `linux`. */
export type HotkeyPlatform = (typeof HOTKEY_PLATFORMS)[number]

export const hotkeyEntrySchema = z.strictObject({
  /** The combination of the setting, as saved: the one that the state is about. */
  accelerator: acceleratorSchema,
  state: hotkeyStateSchema,
})

export type HotkeyEntry = z.infer<typeof hotkeyEntrySchema>

export const hotkeysSnapshotSchema = z.strictObject({
  platform: z.enum(HOTKEY_PLATFORMS),
  /** One entry for every action of `HOTKEY_ACTIONS`. */
  hotkeys: z.record(z.enum(HOTKEY_ACTIONS), hotkeyEntrySchema),
  /** The hotkeys are off while a combination is typed (`hotkeys.suspend`), and no state changes with it. */
  suspended: z.boolean(),
  notes: z.array(hotkeyNoteSchema),
})

export type HotkeysSnapshot = z.infer<typeof hotkeysSnapshotSchema>

export const contract = defineContract({
  invoke: {
    // What the manager has now. Cheap, and the same answer as the last `hotkeys.changed`.
    'hotkeys.status': { request: z.void(), response: hotkeysSnapshotSchema },
    // Tries again every hotkey that is not registered (a conflict that has gone, a rebinding that waited
    // for `resume`), and answers with what came of it.
    'hotkeys.recheck': { request: z.void(), response: hotkeysSnapshotSchema },
    // Turns the hotkeys off for at most 30 seconds, so that a field can capture a combination that is
    // registered. Calling it again keeps the suspension going. Answers with the state after it.
    'hotkeys.suspend': { request: z.void(), response: hotkeysSnapshotSchema },
    // Turns them on again and registers what was saved while they were off. Does nothing if they are on.
    'hotkeys.resume': { request: z.void(), response: hotkeysSnapshotSchema },
  },
  events: {
    // Sent when a state, a combination, `suspended` or a note changed, from a setting, a retry or a
    // suspension. Not sent for what changes nothing.
    'hotkeys.changed': { payload: hotkeysSnapshotSchema },
  },
})

const allRegistered: HotkeysSnapshot = {
  platform: 'win32',
  hotkeys: {
    startStop: { accelerator: DEFAULT_HOTKEYS.startStop, state: 'registered' },
    pause: { accelerator: DEFAULT_HOTKEYS.pause, state: 'registered' },
    marker: { accelerator: DEFAULT_HOTKEYS.marker, state: 'registered' },
    micMute: { accelerator: DEFAULT_HOTKEYS.micMute, state: 'registered' },
    showHide: { accelerator: DEFAULT_HOTKEYS.showHide, state: 'registered' },
  },
  suspended: false,
  notes: [],
}

// A bit of everything: each state, the suspension and the Wayland note.
const troubled: HotkeysSnapshot = {
  platform: 'linux',
  hotkeys: {
    startStop: { accelerator: 'CommandOrControl+Alt+!', state: 'registered' },
    pause: { accelerator: 'CommandOrControl+Alt+Shift+1', state: 'duplicate' },
    marker: { accelerator: DEFAULT_HOTKEYS.marker, state: 'conflict' },
    micMute: { accelerator: DEFAULT_HOTKEYS.micMute, state: 'registered' },
    showHide: { accelerator: DEFAULT_HOTKEYS.showHide, state: 'inactive' },
  },
  suspended: true,
  notes: ['wayland-portal'],
}

// Values that match no schema above: not a snapshot, not a request, and not `undefined` either.
const notAPayload = [1, 'x', null, [], {}] as const

// Contract-suite hooks (docs/plan/05 section 6). A channel without a request takes `undefined` only.
export const samples = defineSamples(contract, {
  'hotkeys.status': { valid: [undefined], invalid: [...notAPayload] },
  'hotkeys.recheck': { valid: [undefined], invalid: [...notAPayload] },
  'hotkeys.suspend': { valid: [undefined], invalid: [...notAPayload] },
  'hotkeys.resume': { valid: [undefined], invalid: [...notAPayload] },
  'hotkeys.changed': {
    valid: [allRegistered, troubled, { ...allRegistered, platform: 'darwin' }],
    invalid: [
      undefined,
      ...notAPayload,
      { ...allRegistered, platform: 'freebsd' },
      { ...allRegistered, suspended: 'yes' },
      { ...allRegistered, notes: ['x11'] },
      { ...allRegistered, notes: undefined },
      { ...allRegistered, extra: true },
      { platform: 'win32', hotkeys: allRegistered.hotkeys, suspended: false },
      // An action that is missing, one that does not exist, and an entry that is not valid.
      { ...allRegistered, hotkeys: { ...allRegistered.hotkeys, marker: undefined } },
      {
        ...allRegistered,
        hotkeys: { ...allRegistered.hotkeys, cancel: allRegistered.hotkeys.pause },
      },
      {
        ...allRegistered,
        hotkeys: { ...allRegistered.hotkeys, pause: { accelerator: 'P', state: 'registered' } },
      },
      {
        ...allRegistered,
        hotkeys: { ...allRegistered.hotkeys, pause: { accelerator: 'Ctrl+P', state: 'taken' } },
      },
      {
        ...allRegistered,
        hotkeys: { ...allRegistered.hotkeys, pause: { accelerator: 'Ctrl+P' } },
      },
      {
        ...allRegistered,
        hotkeys: {
          ...allRegistered.hotkeys,
          pause: { accelerator: 'Ctrl+P', state: 'registered', extra: 1 },
        },
      },
    ],
  },
})

declare module './core' {
  interface IpcContracts {
    hotkeys: typeof contract
  }
}
