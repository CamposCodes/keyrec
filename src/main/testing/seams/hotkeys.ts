import { TEST_SEAM_MARKER } from '../marker'
import type { CallLog } from '../log'
import { Patches } from '../patch'

// The `hotkeys` seam (docs/plan/05-test-strategy.md, sections 4.4 and 5.2): `globalShortcut` is
// replaced by a fake that registers nothing with the operating system. A key press cannot be made
// from Playwright, and a real global shortcut would also fire from whatever else runs on the
// machine, so neither is used in a test. The fake keeps what the HotkeyManager registered and lets
// the test press it:
//
//   __keyrecTest.hotkeys.registered()          the accelerators registered now (HK-01, HK-05)
//   __keyrecTest.hotkeys.trigger('pause')      runs the callback of that hotkey (HK-02)
//   __keyrecTest.hotkeys.trigger('Ctrl+Shift+P')   the same, by accelerator (after a rebinding, HK-04)
//   hotkeys.conflicts in the config            accelerators that "another app owns": `register` says false
//
// It behaves as Electron 45 does where a test can tell. `register` returns true, and false for an
// accelerator that is already taken (here: by the app itself, or by `conflicts`). An accelerator
// that Electron cannot parse makes `register`, `isRegistered` and `unregister` throw a TypeError, so
// that "invalid combo rejected" (HK-06) is tested against the same behaviour.
//
// `trigger(id)` takes the id of a hotkey and finds its accelerator in `bindings`, which starts as the
// defaults of the plan (docs/plan/BACKLOG.md, UI-09) and can be changed with `setBinding`. The
// HotkeyManager never tells the seam its ids, so a rebinding is followed by `setBinding`, or by
// `trigger` with the accelerator.

/** The default hotkeys: id to accelerator (docs/plan/BACKLOG.md UI-09, docs/plan/04 section 3.3). */
export const DEFAULT_BINDINGS: Readonly<Record<string, string>> = {
  'start-stop': 'CommandOrControl+Shift+R',
  pause: 'CommandOrControl+Shift+P',
  marker: 'CommandOrControl+Shift+M',
  'show-hide': 'CommandOrControl+Shift+K',
  cancel: 'CommandOrControl+Shift+Backspace',
}

// ---------------------------------------------------------------------------------------------
// Accelerators
// ---------------------------------------------------------------------------------------------

type Platform = NodeJS.Platform

const MODIFIERS: Readonly<Record<string, string>> = {
  command: 'cmd',
  cmd: 'cmd',
  control: 'ctrl',
  ctrl: 'ctrl',
  commandorcontrol: 'cmdorctrl',
  cmdorctrl: 'cmdorctrl',
  alt: 'alt',
  option: 'alt',
  altgr: 'altgr',
  shift: 'shift',
  super: 'super',
  meta: 'super',
}

// The keys of the Electron documentation ("Accelerators"), lower case, with the aliases folded.
const NAMED_KEYS: Readonly<Record<string, string>> = {
  plus: 'plus',
  space: 'space',
  tab: 'tab',
  capslock: 'capslock',
  numlock: 'numlock',
  scrolllock: 'scrolllock',
  backspace: 'backspace',
  delete: 'delete',
  insert: 'insert',
  return: 'enter',
  enter: 'enter',
  up: 'up',
  down: 'down',
  left: 'left',
  right: 'right',
  home: 'home',
  end: 'end',
  pageup: 'pageup',
  pagedown: 'pagedown',
  escape: 'escape',
  esc: 'escape',
  volumeup: 'volumeup',
  volumedown: 'volumedown',
  volumemute: 'volumemute',
  medianexttrack: 'medianexttrack',
  mediaprevioustrack: 'mediaprevioustrack',
  mediastop: 'mediastop',
  mediaplaypause: 'mediaplaypause',
  printscreen: 'printscreen',
  numdec: 'numdec',
  numadd: 'numadd',
  numsub: 'numsub',
  nummult: 'nummult',
  numdiv: 'numdiv',
}

const PUNCTUATION = ')!@#$%^&*(:;<=>,_-./?~`[]{}|\\\'"'

function keyOf(token: string): string | undefined {
  const lower = token.toLowerCase()
  if (/^[a-z0-9]$/.test(lower)) return lower
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(lower)) return lower
  if (/^num[0-9]$/.test(lower)) return lower
  if (token.length === 1 && PUNCTUATION.includes(token)) return token
  return NAMED_KEYS[lower]
}

/**
 * The accelerator in a form that two spellings of the same shortcut share: modifiers in a fixed
 * order, lower case, `CommandOrControl` as the one this platform means. `undefined` for a string
 * that Electron would not accept: no key, two keys, an unknown token, an empty part.
 */
export function normalizeAccelerator(text: string, platform: Platform): string | undefined {
  if (typeof text !== 'string' || text === '') return undefined
  const parts = text.split('+')
  const keyToken = parts.pop()
  if (keyToken === undefined || keyToken === '') return undefined
  const key = keyOf(keyToken)
  if (key === undefined) return undefined
  const modifiers = new Set<string>()
  for (const part of parts) {
    const modifier = MODIFIERS[part.toLowerCase()]
    if (modifier === undefined) return undefined
    modifiers.add(modifier === 'cmdorctrl' ? (platform === 'darwin' ? 'cmd' : 'ctrl') : modifier)
  }
  const order = ['cmd', 'ctrl', 'alt', 'altgr', 'shift', 'super']
  const sorted = order.filter((modifier) => modifiers.has(modifier))
  return [...sorted, key].join('+')
}

export function isAcceleratorValid(text: string): boolean {
  return normalizeAccelerator(text, 'linux') !== undefined
}

/** What Electron throws for an accelerator it cannot read (Electron 45.5.0, checked on Windows). */
function invalidAccelerator(text: unknown): TypeError {
  return new TypeError(
    `Error processing argument at index 0, conversion failure from ${String(text)}`,
  )
}

// ---------------------------------------------------------------------------------------------
// The fake
// ---------------------------------------------------------------------------------------------

/** The part of Electron's `globalShortcut` that the seam replaces. */
export interface GlobalShortcutLike {
  register(accelerator: string, callback: () => void): boolean
  registerAll(accelerators: string[], callback: () => void): void
  isRegistered(accelerator: string): boolean
  unregister(accelerator: string): void
  unregisterAll(): void
  isSuspended?(): boolean
  setSuspended?(suspended: boolean): void
}

export interface TriggerResult {
  /** Whether a callback ran. */
  readonly delivered: boolean
  /** The accelerator that was meant, as registered. */
  readonly accelerator?: string
  /** Why nothing ran. */
  readonly reason?: 'not-registered' | 'suspended' | 'invalid'
}

export interface HotkeysHandle {
  readonly tag: string
  /** The accelerators registered now, as the app spelled them, oldest first. */
  registered(): string[]
  /** Runs the callback of a hotkey: `target` is an id of `bindings()` or an accelerator. */
  trigger(target: string): TriggerResult
  bindings(): Record<string, string>
  setBinding(id: string, accelerator: string): void
  conflicts(): string[]
  setConflicts(accelerators: string[]): void
  suspended(): boolean
}

export interface HotkeysOptions {
  readonly conflicts: readonly string[]
}

export interface HotkeysDeps {
  readonly platform?: Platform
  readonly log: CallLog
}

export interface InstalledHotkeys {
  readonly handle: HotkeysHandle
  dispose(): void
}

interface Registration {
  readonly accelerator: string
  readonly callback: () => void
}

export function installHotkeysSeam(
  shortcuts: GlobalShortcutLike,
  options: HotkeysOptions,
  deps: HotkeysDeps,
): InstalledHotkeys {
  const platform = deps.platform ?? process.platform
  const patches = new Patches()
  const registrations = new Map<string, Registration>()
  const bindings = new Map<string, string>(Object.entries(DEFAULT_BINDINGS))
  const conflicts = new Set<string>()
  let suspended = false

  const normalize = (accelerator: unknown): string => {
    const normal =
      typeof accelerator === 'string' ? normalizeAccelerator(accelerator, platform) : undefined
    if (normal === undefined) throw invalidAccelerator(accelerator)
    return normal
  }
  const setConflicts = (list: readonly string[]): void => {
    conflicts.clear()
    for (const accelerator of list) conflicts.add(normalize(accelerator))
  }
  setConflicts(options.conflicts)

  const register = (accelerator: string, callback: () => void): boolean => {
    const key = normalize(accelerator)
    const taken = registrations.has(key) || conflicts.has(key)
    if (!taken) registrations.set(key, { accelerator, callback })
    deps.log.record('hotkeys', 'register', { accelerator, registered: !taken })
    return !taken
  }

  patches.replace(shortcuts, 'register', register)
  patches.replace(shortcuts, 'registerAll', (accelerators: string[], callback: () => void) => {
    for (const accelerator of accelerators) register(accelerator, callback)
  })
  patches.replace(shortcuts, 'isRegistered', (accelerator: string) =>
    registrations.has(normalize(accelerator)),
  )
  patches.replace(shortcuts, 'unregister', (accelerator: string) => {
    const removed = registrations.delete(normalize(accelerator))
    deps.log.record('hotkeys', 'unregister', { accelerator, removed })
  })
  patches.replace(shortcuts, 'unregisterAll', () => {
    deps.log.record('hotkeys', 'unregisterAll', { count: registrations.size })
    registrations.clear()
  })
  if (shortcuts.isSuspended !== undefined) {
    patches.replace(shortcuts, 'isSuspended', () => suspended)
  }
  if (shortcuts.setSuspended !== undefined) {
    patches.replace(shortcuts, 'setSuspended', (value: boolean) => {
      suspended = value
    })
  }

  const handle: HotkeysHandle = {
    tag: `${TEST_SEAM_MARKER}:hotkeys`,
    registered: () => [...registrations.values()].map((entry) => entry.accelerator),
    trigger(target) {
      const accelerator = bindings.get(target) ?? target
      const key = normalizeAccelerator(accelerator, platform)
      if (key === undefined) {
        deps.log.record('hotkeys', 'trigger', { target, delivered: false, reason: 'invalid' })
        return { delivered: false, reason: 'invalid' }
      }
      const entry = registrations.get(key)
      if (entry === undefined) {
        deps.log.record('hotkeys', 'trigger', {
          target,
          delivered: false,
          reason: 'not-registered',
        })
        return { delivered: false, accelerator, reason: 'not-registered' }
      }
      if (suspended) {
        deps.log.record('hotkeys', 'trigger', { target, delivered: false, reason: 'suspended' })
        return { delivered: false, accelerator: entry.accelerator, reason: 'suspended' }
      }
      deps.log.record('hotkeys', 'trigger', { target, delivered: true })
      entry.callback()
      return { delivered: true, accelerator: entry.accelerator }
    },
    bindings: () => Object.fromEntries(bindings),
    setBinding(id, accelerator) {
      normalize(accelerator)
      bindings.set(id, accelerator)
    },
    conflicts: () => [...conflicts],
    setConflicts,
    suspended: () => suspended,
  }

  return {
    handle,
    dispose() {
      patches.restoreAll()
      registrations.clear()
    },
  }
}
