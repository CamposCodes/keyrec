import { parseAccelerator, type AcceleratorModifier } from '../../../shared/accelerator-core'

// Hotkeys as the settings screen shows and records them (DESIGN_SPEC 3.9 KeyComboField): a row of
// small keycaps, `⌘ ⇧ R` on macOS and `Ctrl Shift R` on Windows and Linux (the platform is
// detected, never chosen), and the Electron accelerator made from a key press.

export type KeyPlatform = 'darwin' | 'win32' | 'linux'

const MAC: Readonly<Record<AcceleratorModifier, string>> = {
  commandorcontrol: '⌘',
  command: '⌘',
  control: '⌃',
  alt: '⌥',
  altgr: '⌥',
  shift: '⇧',
  super: '⌘',
}

const PC: Readonly<Record<AcceleratorModifier, string>> = {
  commandorcontrol: 'Ctrl',
  command: 'Win',
  control: 'Ctrl',
  alt: 'Alt',
  altgr: 'AltGr',
  shift: 'Shift',
  super: 'Win',
}

const KEY_NAMES: Readonly<Record<string, string>> = {
  plus: '+',
  space: 'Space',
  return: '↩',
  escape: 'Esc',
  backspace: '⌫',
  delete: 'Del',
  tab: 'Tab',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
  pageup: 'PgUp',
  pagedown: 'PgDn',
  home: 'Home',
  end: 'End',
  insert: 'Ins',
}

/** The legends of the keycaps of an accelerator, or an empty list for one that does not parse. */
export function acceleratorKeys(accelerator: string, platform: KeyPlatform): string[] {
  const parsed = parseAccelerator(accelerator)
  if (!parsed) return []
  const names = platform === 'darwin' ? MAC : PC
  const key = KEY_NAMES[parsed.key] ?? parsed.key.toUpperCase()
  return [...new Set(parsed.modifiers.map((modifier) => names[modifier])), key]
}

/** The combination as one string for a label or a toast: `⌘⇧R`, `Ctrl+Shift+R`. */
export function acceleratorText(accelerator: string, platform: KeyPlatform): string {
  return acceleratorKeys(accelerator, platform).join(platform === 'darwin' ? '' : '+')
}

const CODE_KEYS: Readonly<Record<string, string>> = {
  Space: 'Space',
  Enter: 'Return',
  NumpadEnter: 'Return',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Tab: 'Tab',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Home: 'Home',
  End: 'End',
  Insert: 'Insert',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Backslash: '\\',
  Comma: ',',
  Period: '.',
  Slash: '/',
}

export type CaptureResult =
  | { readonly kind: 'pending' }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'combo'; readonly accelerator: string }

/**
 * Reads a keydown while a combination is being recorded. Modifiers alone keep waiting; Escape with
 * no modifier cancels; a key with no modifier (other than a function key) is not a hotkey. The key
 * comes from `event.code`, so the layout does not change it (Shift+1 stays `1`, not `!`).
 */
export function acceleratorFromEvent(
  event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
  platform: KeyPlatform,
): CaptureResult {
  if (['Control', 'Meta', 'Alt', 'Shift', 'AltGraph', 'OS'].includes(event.key))
    return { kind: 'pending' }
  const modifiers: string[] = []
  const primary = platform === 'darwin' ? event.metaKey : event.ctrlKey
  if (primary) modifiers.push('CommandOrControl')
  if (platform === 'darwin' && event.ctrlKey) modifiers.push('Control')
  if (platform !== 'darwin' && event.metaKey) modifiers.push('Super')
  if (event.altKey) modifiers.push('Alt')
  if (event.shiftKey) modifiers.push('Shift')
  if (event.key === 'Escape' && modifiers.length === 0) return { kind: 'cancel' }
  let key: string | undefined
  const code = event.code
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3)
  else if (/^Digit[0-9]$/.test(code)) key = code.slice(5)
  else if (/^Numpad[0-9]$/.test(code)) key = `num${code.slice(6)}`
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) key = code
  else key = CODE_KEYS[code]
  if (key === undefined) return { kind: 'invalid' }
  const accelerator = [...modifiers, key].join('+')
  return parseAccelerator(accelerator) ? { kind: 'combo', accelerator } : { kind: 'invalid' }
}
