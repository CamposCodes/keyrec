import type { GlobalShortcut } from 'electron'
import { canonicalAccelerator } from '../../shared/accelerator'
import type {
  HotkeyEntry,
  HotkeyNote,
  HotkeyPlatform,
  HotkeysSnapshot,
  HotkeyState,
} from '../../shared/ipc/hotkeys'
import { HOTKEY_ACTIONS, type HotkeyAction } from '../../shared/settingsSchema'
import type { Logger } from '../log'
import type { SettingsService } from '../services/settings'
import { HOTKEY_EVENT_TYPES, type HotkeyEvent } from './events'

// The HotkeyManager (UI-09): registers the global hotkeys of the settings with the operating system,
// keeps them in step with the settings, says what became of each one, and turns a key press into what
// it is for. The module that starts it, with the single-instance lock, is src/main/modules/hotkeys.ts;
// the way a page learns the outcome is the `hotkeys` IPC domain (src/shared/ipc/hotkeys.ts, which has
// the words for each state and what a settings screen does with them).
//
// What a press does.
//   Start/Stop, Pause, Marker   a machine event (./events.ts), for the recording machine of CAP-09 to
//                               take by its state. The hotkeys work while the pop-up is hidden: they
//                               come from the operating system, and the window plays no part.
//   Show/Hide                   `getPopup().toggle()`: it hides a visible pop-up and shows a hidden one.
//
// What it asks of Electron, and what Electron 45.5.0 does (documented, and checked on Windows 11 with
// a second process that held the same combination; macOS and Linux rest on the documentation):
//
//   register(accelerator, callback)  `true`; `false` when anyone holds it, another program or KEYREC
//                                    itself, silently; a `TypeError` for an accelerator it cannot read;
//                                    `false` while handling is suspended
//   isRegistered(accelerator)        whether KEYREC holds it, under any spelling of the same key press
//                                    (`Ctrl+!` is `Ctrl+Shift+1`), so `register` = false with
//                                    `isRegistered` = false is another program, and with `true` is
//                                    another action of KEYREC
//   unregister(accelerator)          fine for one that is not registered, and fine while suspended
//   setSuspended(boolean)            registered shortcuts stop firing (and start again on `false`)
//
// `globalShortcut` is looked up through `deps.shortcuts()` on every call and its methods are called as
// methods, never kept in a variable: the test seam of TEST-02 replaces them on the object, in the
// `ready` phase, and a reference that was taken earlier would keep calling the real ones.
//
// ## Applying the settings
//
// `apply` makes the registrations match the settings in two steps, so that a swap of two hotkeys (which
// the settings accept in one patch) works: first it lets go of every hotkey whose combination changed,
// then it registers every action that holds nothing. An action that holds nothing is tried on every
// `apply`, so a conflict is tried again when anything in `hotkeys` changes and on `recheck`, and a
// combination that is spelled another way but is the same key press (`ctrl+shift+r` for
// `Control+Shift+R`) keeps its registration. While suspended nothing is registered (Electron refuses),
// and what changed waits for `resume`; the old combination is still let go at once, because it would
// start to fire again on `resume`.
//
// A failure is a state of that action (`conflict`, `duplicate`, `invalid`) and never an exception: one
// hotkey that cannot be had must not take the others with it, nor stop the app at start-up.
//
// ## Key repeat
//
// Windows (and X11) call the callback again for every repeat of a key that is held, and Electron does
// not ask for the repeats to be dropped: on Windows 11, 10 repeated key-downs gave 10 callbacks. A
// person who holds Start/Stop for a second would start and stop a recording a dozen times. So a press
// of an action that comes less than `HOTKEY_REPEAT_GUARD_MS` after the last callback of the same action
// is dropped, and a dropped one keeps the guard going, so a key held for any length of time is one press.
// 800 ms is longer than the delay before the repeats start (about 500 ms by default on Windows and
// GNOME, 660 ms on a plain X11 server), and a guard that is shorter lets the first repeat through. The
// price is that the same hotkey twice within 0.8 s counts once, and a person who has set a longer repeat
// delay than that gets one repeat. A build made for the E2E tests turns the guard off
// (./modules/hotkeys.ts), because a test presses a hotkey through the seam as fast as it likes.
//
// ## Suspending
//
// A combination that is registered never reaches a page, so a field that captures a new one has to be
// able to switch the hotkeys off (`suspend`, which is `globalShortcut.setSuspended(true)`). The
// suspension is a lease of `SUSPEND_LEASE_MS`, so a page that goes away cannot leave the hotkeys off,
// and `suspend` again renews it. `resume` and `dispose` end it.

/** A press of an action within this many ms of the last callback of that action is a key repeat. */
export const HOTKEY_REPEAT_GUARD_MS = 800

/** How long the hotkeys stay suspended unless `suspend` is called again. */
export const SUSPEND_LEASE_MS = 30_000

/** The part of Electron's `globalShortcut` that the manager uses. */
export type ShortcutRegistry = Pick<
  GlobalShortcut,
  'register' | 'unregister' | 'isRegistered' | 'setSuspended'
>

/** Time and timers, so that a test decides when the guard and the lease run out. */
export interface HotkeyClock {
  /** Milliseconds from a fixed point, never going back. */
  now(): number
  setTimeout(callback: () => void, delayMs: number): unknown
  clearTimeout(handle: unknown): void
}

/** The part of the settings service (src/main/services/settings.ts) that the manager uses. */
export type HotkeySettings = Pick<SettingsService, 'get' | 'onDidChange'>

export interface HotkeyManagerDeps {
  /** Electron's `globalShortcut`, looked up on every use (see the top of this file). */
  readonly shortcuts: () => ShortcutRegistry
  /** The settings service, looked up when needed: it does not exist before the `ready` phase. */
  readonly settings: () => HotkeySettings
  /** Hands a recording hotkey to whoever listens (./events.ts). Answers how many took it. */
  readonly emit: (event: HotkeyEvent) => number
  /** The Show/Hide hotkey: `findPopup()?.toggle()`. */
  readonly toggleWindow: () => void
  readonly log: Logger
  readonly clock: HotkeyClock
  readonly platform: HotkeyPlatform
  /** A Wayland session: global shortcuts go through the desktop's portal. */
  readonly wayland: boolean
  /** Default `HOTKEY_REPEAT_GUARD_MS`. 0 drops nothing. */
  readonly repeatGuardMs?: number
  /** Default `SUSPEND_LEASE_MS`. */
  readonly suspendLeaseMs?: number
}

/** A hotkey that KEYREC holds: what it asked for, and the key press it comes to (for comparing). */
interface Held {
  readonly accelerator: string
  readonly canonical: string
}

type Hotkeys = Readonly<Record<HotkeyAction, string>>

export type SnapshotListener = (snapshot: HotkeysSnapshot) => void

export class HotkeyManager {
  private readonly deps: HotkeyManagerDeps
  private readonly repeatGuardMs: number
  private readonly suspendLeaseMs: number

  private started = false
  private disposed = false
  private suspended = false

  /** The hotkeys that the operating system gave KEYREC, by action. */
  private readonly held = new Map<HotkeyAction, Held>()
  /** What the last attempt came to, by action. An action with no entry is `inactive`. */
  private readonly states = new Map<HotkeyAction, HotkeyState>()
  /** The key press (canonical form) that the last attempt of each action was about. */
  private readonly attempted = new Map<HotkeyAction, string>()
  /** When each action's callback last ran, whether it was acted on or dropped. */
  private readonly lastCallbackAt = new Map<HotkeyAction, number>()

  private leaseTimer: unknown
  private stopListeningToSettings: (() => void) | undefined
  private readonly listeners = new Set<SnapshotListener>()
  /** The last snapshot that the listeners were told, as text, to tell them only about a change. */
  private lastTold: string | undefined

  constructor(deps: HotkeyManagerDeps) {
    this.deps = deps
    this.repeatGuardMs = deps.repeatGuardMs ?? HOTKEY_REPEAT_GUARD_MS
    this.suspendLeaseMs = deps.suspendLeaseMs ?? SUSPEND_LEASE_MS
  }

  // -------------------------------------------------------------------------------------------
  // Life
  // -------------------------------------------------------------------------------------------

  /**
   * Registers the hotkeys of the settings and follows the settings from now on. Does nothing for a
   * manager that has started. Call it in the `start` phase: global shortcuts need the app to be ready.
   */
  start(): void {
    if (this.started) return
    this.started = true
    this.disposed = false
    const settings = this.deps.settings()
    this.stopListeningToSettings = settings.onDidChange((next, previous) => {
      // A group that did not change is the same object (src/main/services/settings.ts).
      if (next.hotkeys === previous.hotkeys) return
      this.apply(next.hotkeys)
      this.tell()
    })
    this.apply(settings.get().hotkeys)
    this.summarize('Global hotkeys registered')
    this.tell()
  }

  /**
   * Lets go of every hotkey and stops following the settings. Safe to call twice. A key press that
   * comes after it is ignored, so a hotkey cannot reach a machine that is shutting down.
   */
  dispose(): void {
    this.disposed = true
    this.stopListeningToSettings?.()
    this.stopListeningToSettings = undefined
    this.clearLease()
    if (!this.started) return
    const shortcuts = this.deps.shortcuts()
    for (const [action, held] of [...this.held]) this.release(shortcuts, action, held)
    if (this.suspended) {
      this.suspended = false
      try {
        shortcuts.setSuspended(false)
      } catch (error) {
        this.deps.log.warn('The hotkeys could not be turned on again', { err: error })
      }
    }
    this.started = false
    this.states.clear()
    this.attempted.clear()
    this.lastCallbackAt.clear()
    this.listeners.clear()
    this.lastTold = undefined
    this.deps.log.info('Global hotkeys let go')
  }

  // -------------------------------------------------------------------------------------------
  // What a page asks
  // -------------------------------------------------------------------------------------------

  /** What became of each hotkey, as the `hotkeys` IPC domain says it. */
  snapshot(): HotkeysSnapshot {
    const { hotkeys } = this.deps.settings().get()
    const entry = (action: HotkeyAction): HotkeyEntry => ({
      accelerator: hotkeys[action],
      state: this.states.get(action) ?? 'inactive',
    })
    const notes: HotkeyNote[] = this.deps.wayland ? ['wayland-portal'] : []
    return {
      platform: this.deps.platform,
      // Written out, so that a new action in HOTKEY_ACTIONS does not compile until it is here.
      hotkeys: {
        startStop: entry('startStop'),
        pause: entry('pause'),
        marker: entry('marker'),
        micMute: entry('micMute'),
        showHide: entry('showHide'),
      },
      suspended: this.suspended,
      notes,
    }
  }

  /**
   * Calls `listener` with the snapshot after every change that is worth telling: a state, a
   * combination, the suspension. Returns the function that stops it.
   */
  subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Tries again every hotkey that holds nothing. A manager that has not started does nothing. */
  recheck(): HotkeysSnapshot {
    if (this.started && !this.disposed) {
      this.apply(this.deps.settings().get().hotkeys)
      this.summarize('Global hotkeys checked again')
      this.tell()
    }
    return this.snapshot()
  }

  /**
   * Turns the hotkeys off for `suspendLeaseMs`, so that a combination that is registered can be typed
   * into a field. Calling it again renews the lease. A manager that has not started does nothing.
   */
  suspend(): HotkeysSnapshot {
    if (!this.started || this.disposed) return this.snapshot()
    if (!this.suspended) {
      try {
        this.deps.shortcuts().setSuspended(true)
      } catch (error) {
        this.deps.log.warn('The hotkeys could not be suspended', { err: error })
        return this.snapshot()
      }
      this.suspended = true
      this.deps.log.info('Global hotkeys suspended')
    }
    this.clearLease()
    this.leaseTimer = this.deps.clock.setTimeout(() => {
      this.leaseTimer = undefined
      this.deps.log.warn('The hotkeys were suspended for too long, so they are turned on again')
      this.resume()
    }, this.suspendLeaseMs)
    this.tell()
    return this.snapshot()
  }

  /** Turns the hotkeys on and registers what was saved while they were off. Does nothing if they are on. */
  resume(): HotkeysSnapshot {
    if (!this.suspended) return this.snapshot()
    this.clearLease()
    this.suspended = false
    try {
      this.deps.shortcuts().setSuspended(false)
    } catch (error) {
      this.deps.log.warn('The hotkeys could not be turned on again', { err: error })
    }
    this.deps.log.info('Global hotkeys resumed')
    // Only a manager that has started and has not let go is ever suspended, so this is safe to apply.
    this.apply(this.deps.settings().get().hotkeys)
    this.tell()
    return this.snapshot()
  }

  private clearLease(): void {
    if (this.leaseTimer === undefined) return
    this.deps.clock.clearTimeout(this.leaseTimer)
    this.leaseTimer = undefined
  }

  // -------------------------------------------------------------------------------------------
  // Registering
  // -------------------------------------------------------------------------------------------

  /** Makes the registrations match `hotkeys`: see "Applying the settings" at the top of this file. */
  private apply(hotkeys: Hotkeys): void {
    const shortcuts = this.deps.shortcuts()

    // Let go of what changed first, so that a hotkey can take the combination another one just left.
    for (const action of HOTKEY_ACTIONS) {
      const held = this.held.get(action)
      if (held !== undefined && held.canonical !== canonicalAccelerator(hotkeys[action])) {
        this.release(shortcuts, action, held)
      }
    }

    for (const action of HOTKEY_ACTIONS) {
      if (this.held.has(action)) continue
      if (this.suspended) {
        // Electron refuses a registration while suspended. `resume` comes back to it. What was found
        // out about the same combination before stays true, and a new one has not been tried yet.
        if (this.attempted.get(action) !== canonicalAccelerator(hotkeys[action])) {
          this.states.set(action, 'inactive')
        }
        continue
      }
      this.take(shortcuts, action, hotkeys[action])
    }
  }

  /** Asks for `accelerator` for `action`, and records what came of it. */
  private take(shortcuts: ShortcutRegistry, action: HotkeyAction, accelerator: string): void {
    const canonical = canonicalAccelerator(accelerator)
    const before = this.states.get(action)
    // The settings schema does not let an accelerator through that has no canonical form. A file that
    // was edited by hand and was not repaired could still reach this, and it must not reach Electron
    // as something to guess at.
    const state =
      canonical === undefined ? 'invalid' : this.register(shortcuts, action, accelerator, canonical)
    this.states.set(action, state)
    if (canonical === undefined) this.attempted.delete(action)
    else this.attempted.set(action, canonical)
    // A conflict that is still there is not news every time it is tried again.
    if (state !== 'registered' && state !== before) {
      this.deps.log.warn('A global hotkey could not be registered', { action, accelerator, state })
    }
  }

  private register(
    shortcuts: ShortcutRegistry,
    action: HotkeyAction,
    accelerator: string,
    canonical: string,
  ): HotkeyState {
    let registered: boolean
    try {
      registered = shortcuts.register(accelerator, () => {
        this.fire(action)
      })
    } catch (error) {
      // Electron refuses an accelerator it cannot read with a TypeError. The schema is stricter than
      // Electron, so this is for a combination that the two do not read alike.
      this.deps.log.warn('Electron could not read a global hotkey', {
        action,
        accelerator,
        err: error,
      })
      return 'invalid'
    }
    if (registered) {
      this.held.set(action, { accelerator, canonical })
      return 'registered'
    }
    // `false` is "someone holds it". Whether that someone is another action of KEYREC, which writes
    // the same key press another way, is what `isRegistered` answers: it is about KEYREC only.
    let ours = false
    try {
      ours = shortcuts.isRegistered(accelerator)
    } catch {
      // Not knowing is the same as "another program": the caption is about the combination.
    }
    return ours ? 'duplicate' : 'conflict'
  }

  private release(shortcuts: ShortcutRegistry, action: HotkeyAction, held: Held): void {
    this.held.delete(action)
    this.states.set(action, 'inactive')
    this.attempted.delete(action)
    try {
      shortcuts.unregister(held.accelerator)
    } catch (error) {
      this.deps.log.warn('A global hotkey could not be unregistered', {
        action,
        accelerator: held.accelerator,
        err: error,
      })
    }
  }

  // -------------------------------------------------------------------------------------------
  // A press
  // -------------------------------------------------------------------------------------------

  /** The callback of every registration. Whatever happens in it, nothing may escape to Electron. */
  private fire(action: HotkeyAction): void {
    if (this.disposed) return
    try {
      const now = this.deps.clock.now()
      const previous = this.lastCallbackAt.get(action)
      this.lastCallbackAt.set(action, now)
      if (previous !== undefined && now - previous < this.repeatGuardMs) return

      this.deps.log.info('A global hotkey was pressed', { action })
      if (action === 'showHide') {
        this.deps.toggleWindow()
        return
      }
      const heard = this.deps.emit({ type: HOTKEY_EVENT_TYPES[action] })
      if (heard === 0) {
        this.deps.log.debug('Nothing is listening for hotkey events', { action })
      }
    } catch (error) {
      this.deps.log.error('A global hotkey failed', { action, err: error })
    }
  }

  // -------------------------------------------------------------------------------------------
  // Telling
  // -------------------------------------------------------------------------------------------

  private summarize(message: string): void {
    const registered = HOTKEY_ACTIONS.filter((action) => this.held.has(action))
    const failed = Object.fromEntries(
      HOTKEY_ACTIONS.flatMap((action) => {
        const state = this.states.get(action)
        return state === undefined || state === 'registered' || state === 'inactive'
          ? []
          : [[action, state]]
      }),
    )
    this.deps.log.info(message, { registered, failed })
  }

  /** Tells the subscribers, if the snapshot is not the one they last heard. One that throws is logged. */
  private tell(): void {
    if (this.listeners.size === 0) return
    const snapshot = this.snapshot()
    const text = JSON.stringify(snapshot)
    if (text === this.lastTold) return
    this.lastTold = text
    for (const listener of [...this.listeners]) {
      try {
        listener(snapshot)
      } catch (error) {
        this.deps.log.error('A hotkey listener failed', { err: error })
      }
    }
  }
}

export function createHotkeyManager(deps: HotkeyManagerDeps): HotkeyManager {
  return new HotkeyManager(deps)
}

// ---------------------------------------------------------------------------------------------
// The one manager of the app
// ---------------------------------------------------------------------------------------------

let active: HotkeyManager | undefined

/**
 * Registers the manager the handlers of the `hotkeys` domain find with `getHotkeyManager`. The hotkeys
 * module does this in its `ready` phase and with `undefined` on quit.
 */
export function setHotkeyManager(manager: HotkeyManager | undefined): void {
  active = manager
}

/** The manager, or `undefined` before the hotkeys module is ready and after it is disposed. */
export function findHotkeyManager(): HotkeyManager | undefined {
  return active
}

/**
 * The manager. It exists from the `ready` phase of src/main/modules/hotkeys.ts, and it registers
 * nothing until that module's `start`. It throws before that, so look it up when you need it, in a
 * handler or a hook, and not when your file loads.
 */
export function getHotkeyManager(): HotkeyManager {
  if (active === undefined) {
    throw new Error(
      'The hotkey manager is not available: it is created in the ready phase of src/main/modules/hotkeys.ts',
    )
  }
  return active
}
