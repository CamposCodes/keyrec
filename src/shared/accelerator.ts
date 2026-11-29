import { z } from 'zod'

// Electron accelerators (STO-01): the strings of the hotkey settings, such as `CommandOrControl+Shift+R`.
// The grammar follows https://www.electronjs.org/docs/latest/api/accelerator: tokens joined with `+`,
// not case-sensitive, any number of modifiers and one key, in any order, ASCII only.
//
// It is stricter than Electron's own parser (shell/browser/ui/accelerator_util.cc), which trims the
// spaces around a token, drops an empty one and lets the last of several keys win. A stored hotkey
// has to be one clean string, with no space, no empty token, one key and no modifier twice, so that two
// spellings of one combination compare equal and a typo is refused instead of being read as something
// else.
//
// This file is the syntax check only. Whether the operating system lets KEYREC have a combination, or
// another program already holds it, is for the hotkey manager (UI-09) to find out by registering it, and
// so are the few combinations that Electron reads as the same and that look different here (`Ctrl+!`
// is `Ctrl+Shift+1`). It is used by `src/shared/settingsSchema.ts`, and by the rebinding UI, which has
// to give the same answer as the settings schema.
//
// It imports zod and nothing else, so main, the preload and the renderers can all load it, and it uses
// erasable TypeScript only (no enums, no parameter properties), like src/shared/errors.ts.

/**
 * The modifiers, by the one name each goes by here. `Option` is `Alt` (the same key on a Mac, and
 * Electron says to write `Alt` everywhere), `Meta` is `Super`, `Cmd`, `Ctrl` and `CmdOrCtrl` are the
 * short spellings. `CommandOrControl` stays a modifier of its own: it is Command on a Mac and Control
 * elsewhere, so it is not the same as either.
 */
const MODIFIER_NAMES = {
  commandorcontrol: 'commandorcontrol',
  cmdorctrl: 'commandorcontrol',
  command: 'command',
  cmd: 'command',
  control: 'control',
  ctrl: 'control',
  alt: 'alt',
  option: 'alt',
  altgr: 'altgr',
  shift: 'shift',
  super: 'super',
  meta: 'super',
} as const

export type AcceleratorModifier = (typeof MODIFIER_NAMES)[keyof typeof MODIFIER_NAMES]

// The order a combination is written in after `parseAccelerator`, so that two spellings of the same
// combination come out as the same string.
const MODIFIER_ORDER: readonly AcceleratorModifier[] = [
  'commandorcontrol',
  'command',
  'control',
  'alt',
  'altgr',
  'shift',
  'super',
]

const MODIFIERS: ReadonlyMap<string, AcceleratorModifier> = new Map(Object.entries(MODIFIER_NAMES))

// Keys that have a name. `Plus` is how the key `+` is written, since `+` separates the tokens.
const NAMED_KEYS: ReadonlySet<string> = new Set([
  'plus',
  'space',
  'tab',
  'capslock',
  'numlock',
  'scrolllock',
  'backspace',
  'delete',
  'insert',
  'return',
  'up',
  'down',
  'left',
  'right',
  'home',
  'end',
  'pageup',
  'pagedown',
  'escape',
  'volumeup',
  'volumedown',
  'volumemute',
  'medianexttrack',
  'mediaprevioustrack',
  'mediastop',
  'mediaplaypause',
  'printscreen',
  'numdec',
  'numadd',
  'numsub',
  'nummult',
  'numdiv',
])

const KEY_ALIASES: Readonly<Record<string, string>> = { enter: 'return', esc: 'escape' }

// A letter or a digit, F1 to F24, a keypad digit, or one punctuation character (the ones Electron's
// parser knows). Written without `+`, which is the separator.
const KEY_PATTERN =
  /^(?:[a-z0-9]|f(?:[1-9]|1[0-9]|2[0-4])|num[0-9]|[~!@#$%^&*()_\-=[\]{};:'",.<>/?\\|`])$/

// A key that is not typed text, so that it may be a hotkey on its own. Every other key needs a
// modifier: a global shortcut on `A` would take the letter away from every program.
const STANDALONE_KEY =
  /^(?:f(?:[1-9]|1[0-9]|2[0-4])|printscreen|volume(?:up|down|mute)|media(?:nexttrack|previoustrack|stop|playpause))$/

/** An accelerator taken apart. `key` is lower case and has one spelling (`return`, not `enter`). */
export interface ParsedAccelerator {
  readonly modifiers: readonly AcceleratorModifier[]
  readonly key: string
}

function keyOf(token: string): string | undefined {
  const name = KEY_ALIASES[token] ?? token
  return NAMED_KEYS.has(name) || KEY_PATTERN.test(name) ? name : undefined
}

/**
 * Reads an accelerator, or returns `undefined` when it is not one: not ASCII, a space, an empty token
 * (`Ctrl++R`, a leading or trailing `+`), an unknown token, two keys, a modifier twice, no key at
 * all, or a key that needs a modifier and has none. Tokens may come in any order, as in Electron.
 */
export function parseAccelerator(value: string): ParsedAccelerator | undefined {
  // Visible ASCII only: Electron refuses anything that is not ASCII, and a space is refused here so
  // that a hotkey has one spelling (Electron would trim it).
  if (!/^[\x21-\x7e]+$/.test(value)) return undefined
  const modifiers = new Set<AcceleratorModifier>()
  let key: string | undefined
  for (const token of value.toLowerCase().split('+')) {
    const modifier = MODIFIERS.get(token)
    if (modifier !== undefined) {
      if (modifiers.has(modifier)) return undefined
      modifiers.add(modifier)
      continue
    }
    const named = keyOf(token)
    if (named === undefined || key !== undefined) return undefined
    key = named
  }
  if (key === undefined) return undefined
  if (modifiers.size === 0 && !STANDALONE_KEY.test(key)) return undefined
  return { modifiers: MODIFIER_ORDER.filter((modifier) => modifiers.has(modifier)), key }
}

/** Whether `value` is an accelerator `parseAccelerator` reads. */
export function isAccelerator(value: string): boolean {
  return parseAccelerator(value) !== undefined
}

/**
 * One spelling for every way of writing the same combination (`ctrl+shift+r`, `Shift+Control+R`),
 * for telling whether two hotkeys are the same. `undefined` when `value` is not an accelerator.
 */
export function canonicalAccelerator(value: string): string | undefined {
  const parsed = parseAccelerator(value)
  return parsed === undefined ? undefined : [...parsed.modifiers, parsed.key].join('+')
}

/** The longest accelerator the settings take. A long realistic one (`CommandOrControl+Shift+Alt+MediaPreviousTrack`) is 45. */
export const ACCELERATOR_MAX_LENGTH = 64

/** zod schema of an accelerator string. It keeps the string as it is written (no normalizing). */
export const acceleratorSchema = z
  .string()
  .max(ACCELERATOR_MAX_LENGTH)
  .refine(isAccelerator, 'must be an Electron accelerator such as CommandOrControl+Shift+R')
