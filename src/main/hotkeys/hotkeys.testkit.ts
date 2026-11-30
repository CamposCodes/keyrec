import { parseAccelerator } from '../../shared/accelerator'
import type { HotkeysSnapshot } from '../../shared/ipc/hotkeys'
import type { SettingsPatch } from '../../shared/settingsSchema'
import { createMemoryLogger, type MemoryLogger } from '../log'
import { createMemorySettingsService, type MemorySettings } from '../services/settings.testkit'
import type { HotkeyEvent } from './events'
import {
  createHotkeyManager,
  type HotkeyClock,
  type HotkeyManager,
  type HotkeyManagerDeps,
  type ShortcutRegistry,
} from './manager'

// Support code for the tests of the hotkeys (UI-09). Not part of the app: `*.testkit.ts` files are left
// out of the coverage measure and of every bundle, because only tests import them.
//
// `FakeShortcuts` is Electron's `globalShortcut` as Electron 45.5.0 behaves on Windows 11, where each
// row was checked with a real process (and with a second one that held the same combination), so that
// the tests of the manager meet the answers it will meet:
//
//   register     true; false when it is taken, by another program or by KEYREC under any spelling of
//                the same key press; false while suspended; a TypeError for what it cannot read
//   isRegistered whether KEYREC holds it, under any spelling; a TypeError for what it cannot read
//   unregister   quiet for one that is not registered, and works while suspended
//   setSuspended registered shortcuts stop firing, and fire again on `false`
//
// `FakeClock` is a clock that only moves when a test says so, with the timers that go with it.

/** The shifted symbols of a US keyboard that Electron reads as Shift and a digit: `Ctrl+!` is `Ctrl+Shift+1`. */
const SHIFTED_DIGITS: Readonly<Record<string, string>> = {
  '!': '1',
  '@': '2',
  '#': '3',
  $: '4',
  '%': '5',
  '^': '6',
  '&': '7',
  '*': '8',
  '(': '9',
  ')': '0',
}

export class FakeShortcuts implements ShortcutRegistry {
  /** Every call, as `method:accelerator`, in order. `setSuspended` is `setSuspended:true|false`. */
  readonly calls: string[] = []

  private readonly registrations = new Map<string, { accelerator: string; callback: () => void }>()
  private readonly heldByOthers = new Set<string>()
  private readonly unreadable = new Set<string>()
  private suspended = false

  /** What `CommandOrControl` is on the machine that this fake is: Command on a Mac, Control elsewhere. */
  constructor(private readonly platform: NodeJS.Platform = 'win32') {}

  /** The key press that an accelerator comes to, the same for every spelling. Throws what Electron throws. */
  private keyPressOf(accelerator: string): string {
    const parsed = parseAccelerator(accelerator)
    if (parsed === undefined || this.unreadable.has(accelerator)) {
      throw new TypeError(
        `Error processing argument at index 0, conversion failure from ${accelerator}`,
      )
    }
    const modifiers = new Set(
      parsed.modifiers.map((modifier) =>
        modifier === 'commandorcontrol'
          ? this.platform === 'darwin'
            ? 'command'
            : 'control'
          : modifier,
      ),
    )
    let key = parsed.key
    const digit = SHIFTED_DIGITS[key]
    if (digit !== undefined) {
      modifiers.add('shift')
      key = digit
    }
    return [...[...modifiers].sort(), key].join('+')
  }

  register(accelerator: string, callback: () => void): boolean {
    this.calls.push(`register:${accelerator}`)
    const key = this.keyPressOf(accelerator)
    if (this.suspended || this.heldByOthers.has(key) || this.registrations.has(key)) return false
    this.registrations.set(key, { accelerator, callback })
    return true
  }

  isRegistered(accelerator: string): boolean {
    this.calls.push(`isRegistered:${accelerator}`)
    return this.registrations.has(this.keyPressOf(accelerator))
  }

  unregister(accelerator: string): void {
    this.calls.push(`unregister:${accelerator}`)
    this.registrations.delete(this.keyPressOf(accelerator))
  }

  setSuspended(suspended: boolean): void {
    this.calls.push(`setSuspended:${String(suspended)}`)
    this.suspended = suspended
  }

  // What a test does to it, beyond what the manager asks.

  /** The accelerators that are registered, as they were written, oldest first. */
  registered(): string[] {
    return [...this.registrations.values()].map((entry) => entry.accelerator)
  }

  /** Presses a combination. `false` when nothing ran: it is not registered, or handling is suspended. */
  pressKeys(accelerator: string): boolean {
    const entry = this.registrations.get(this.keyPressOf(accelerator))
    if (entry === undefined || this.suspended) return false
    entry.callback()
    return true
  }

  /** Another program now holds this combination: `register` says no to it. */
  holdByAnotherProgram(accelerator: string): void {
    this.heldByOthers.add(this.keyPressOf(accelerator))
  }

  /** The other program let go of it. */
  releaseByAnotherProgram(accelerator: string): void {
    this.heldByOthers.delete(this.keyPressOf(accelerator))
  }

  /** Electron cannot read this one, though the grammar of KEYREC can. */
  makeUnreadable(accelerator: string): void {
    this.unreadable.add(accelerator)
  }

  get isSuspended(): boolean {
    return this.suspended
  }
}

export class FakeClock implements HotkeyClock {
  private time = 0
  private nextHandle = 1
  private readonly timers = new Map<number, { at: number; callback: () => void }>()

  now(): number {
    return this.time
  }

  setTimeout(callback: () => void, delayMs: number): unknown {
    const handle = this.nextHandle++
    this.timers.set(handle, { at: this.time + delayMs, callback })
    return handle
  }

  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number)
  }

  /** Moves time forward, running the timers that come due, in order. */
  advance(ms: number): void {
    const target = this.time + ms
    for (;;) {
      const due = [...this.timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .sort(([, a], [, b]) => a.at - b.at)[0]
      if (due === undefined) break
      this.timers.delete(due[0])
      this.time = Math.max(this.time, due[1].at)
      due[1].callback()
    }
    this.time = target
  }

  /** How many timers are waiting. */
  get pending(): number {
    return this.timers.size
  }
}

export interface HotkeyHarnessOptions {
  /** Settings that differ from the defaults. */
  readonly settings?: SettingsPatch
  readonly platform?: 'darwin' | 'win32' | 'linux'
  readonly wayland?: boolean
  /** 0 drops no key press. Default: the guard that the app has. */
  readonly repeatGuardMs?: number
  readonly suspendLeaseMs?: number
  /** What `emit` answers: how many listeners took the event. Default 1. */
  readonly heard?: number
}

export interface HotkeyHarness {
  readonly manager: HotkeyManager
  readonly shortcuts: FakeShortcuts
  readonly clock: FakeClock
  readonly settings: MemorySettings
  readonly log: MemoryLogger
  /** The recording hotkeys that were emitted, oldest first. */
  readonly events: HotkeyEvent[]
  /** How many times the Show/Hide hotkey asked for the pop-up to toggle. */
  readonly toggles: { count: number }
  /** The snapshots that a subscriber of the manager was told, oldest first. */
  readonly told: HotkeysSnapshot[]
  /** `deps` as the manager got them, for a test that makes a second manager. */
  readonly deps: HotkeyManagerDeps
}

/**
 * A manager over the real settings service (in memory), a fake `globalShortcut` and a clock of its
 * own. It is not started: a test calls `manager.start()`. A subscriber is already on it (`told`).
 */
export function createHotkeyHarness(options: HotkeyHarnessOptions = {}): HotkeyHarness {
  const shortcuts = new FakeShortcuts(options.platform)
  const clock = new FakeClock()
  const settings = createMemorySettingsService(
    options.settings === undefined ? {} : { settings: options.settings },
  )
  const log = createMemoryLogger('hotkeys')
  const events: HotkeyEvent[] = []
  const toggles = { count: 0 }
  const told: HotkeysSnapshot[] = []
  const deps: HotkeyManagerDeps = {
    shortcuts: () => shortcuts,
    settings: () => settings.service,
    emit: (event) => {
      events.push(event)
      return options.heard ?? 1
    },
    toggleWindow: () => {
      toggles.count += 1
    },
    log: log.logger,
    clock,
    platform: options.platform ?? 'win32',
    wayland: options.wayland ?? false,
    ...(options.repeatGuardMs === undefined ? {} : { repeatGuardMs: options.repeatGuardMs }),
    ...(options.suspendLeaseMs === undefined ? {} : { suspendLeaseMs: options.suspendLeaseMs }),
  }
  const manager = createHotkeyManager(deps)
  manager.subscribe((snapshot) => {
    told.push(snapshot)
  })
  return { manager, shortcuts, clock, settings, log, events, toggles, told, deps }
}
