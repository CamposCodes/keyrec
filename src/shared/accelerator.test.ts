import { describe, expect, it } from 'vitest'
import {
  ACCELERATOR_MAX_LENGTH,
  acceleratorSchema,
  canonicalAccelerator,
  isAccelerator,
  parseAccelerator,
} from './accelerator'

// The accelerator grammar of the hotkey settings (STO-01), which follows Electron's own parser.

describe('parseAccelerator', () => {
  it.each([
    ['CommandOrControl+Shift+R', ['commandorcontrol', 'shift'], 'r'],
    ['CmdOrCtrl+Shift+P', ['commandorcontrol', 'shift'], 'p'],
    ['Ctrl+Alt+Delete', ['control', 'alt'], 'delete'],
    ['Alt+F4', ['alt'], 'f4'],
    ['Super+Space', ['super'], 'space'],
    ['Meta+Enter', ['super'], 'return'],
    ['Command+Esc', ['command'], 'escape'],
    ['AltGr+Q', ['altgr'], 'q'],
    ['Control+Num7', ['control'], 'num7'],
    ['Control+NumAdd', ['control'], 'numadd'],
    ['Shift+Plus', ['shift'], 'plus'],
    ['Ctrl+Shift+PageDown', ['control', 'shift'], 'pagedown'],
  ])('reads %s', (value, modifiers, key) => {
    expect(parseAccelerator(value)).toEqual({ modifiers, key })
  })

  it('is case-insensitive and takes the tokens in any order, as Electron does', () => {
    expect(parseAccelerator('ctrl+shift+r')).toEqual({ modifiers: ['control', 'shift'], key: 'r' })
    expect(parseAccelerator('R+Shift+Ctrl')).toEqual({ modifiers: ['control', 'shift'], key: 'r' })
    expect(parseAccelerator('COMMANDORCONTROL+SHIFT+R')).toEqual({
      modifiers: ['commandorcontrol', 'shift'],
      key: 'r',
    })
  })

  it.each([
    'Control+,',
    'Control+.',
    'Control+/',
    'Control+;',
    "Control+'",
    'Control+[',
    'Control+]',
  ])('takes one punctuation character as the key: %s', (value) => {
    expect(isAccelerator(value)).toBe(true)
  })

  it.each([
    'Control+\\',
    'Control+`',
    'Control+-',
    'Control+=',
    'Control+~',
    'Control+|',
    'Control+!',
  ])('takes the characters that need care in a pattern as well: %s', (value) => {
    expect(isAccelerator(value)).toBe(true)
  })

  it.each([
    'F1',
    'F13',
    'F24',
    'PrintScreen',
    'MediaPlayPause',
    'MediaStop',
    'MediaNextTrack',
    'MediaPreviousTrack',
    'VolumeUp',
    'VolumeDown',
    'VolumeMute',
  ])('lets a key that is not typed text stand on its own: %s', (value) => {
    expect(isAccelerator(value)).toBe(true)
  })

  it.each(['R', 'A', '5', 'Space', 'Escape', 'Return', 'Tab', 'Delete', 'Left', ',', 'Num3'])(
    'needs a modifier for a key that is typed text: %s',
    (value) => {
      expect(isAccelerator(value)).toBe(false)
    },
  )

  it.each([
    ['nothing', ''],
    ['only a modifier', 'Ctrl+Shift'],
    ['a trailing +', 'Ctrl+'],
    ['a leading +', '+R'],
    ['an empty token', 'Ctrl++R'],
    ['two keys', 'Ctrl+R+S'],
    ['the same modifier twice', 'Ctrl+Ctrl+R'],
    ['the same modifier under two names', 'Cmd+Command+R'],
    ['a space around a +', 'Ctrl + R'],
    ['a space at the end', 'Ctrl+R '],
    ['a character outside ASCII', 'Ctrl+ñ'],
    ['a control character', 'Ctrl+\u0007'],
    ['an unknown key', 'Ctrl+Foo'],
    ['F25', 'Ctrl+F25'],
    ['F0', 'Ctrl+F0'],
    ['a second digit on a keypad key', 'Ctrl+Num10'],
    ['two characters', 'Ctrl+RR'],
    ['a + that is meant as the key', 'Ctrl++'],
  ])('refuses %s', (_reason, value) => {
    expect(parseAccelerator(value)).toBeUndefined()
    expect(isAccelerator(value)).toBe(false)
  })

  it('lists the modifiers in one order whatever order they were written in', () => {
    const order = parseAccelerator('Shift+Super+Alt+Control+Command+CommandOrControl+Z')
    expect(order?.modifiers).toEqual([
      'commandorcontrol',
      'command',
      'control',
      'alt',
      'shift',
      'super',
    ])
  })
})

describe('canonicalAccelerator', () => {
  it('gives every spelling of a combination the same string', () => {
    const spellings = ['ctrl+shift+r', 'Shift+Control+R', 'CONTROL+SHIFT+R', 'R+Ctrl+Shift']
    expect(new Set(spellings.map(canonicalAccelerator))).toEqual(new Set(['control+shift+r']))
  })

  it('treats the aliases as the same key and the same modifier', () => {
    expect(canonicalAccelerator('Option+R')).toBe(canonicalAccelerator('Alt+R'))
    expect(canonicalAccelerator('Meta+R')).toBe(canonicalAccelerator('Super+R'))
    expect(canonicalAccelerator('CmdOrCtrl+R')).toBe('commandorcontrol+r')
    expect(canonicalAccelerator('Ctrl+Esc')).toBe(canonicalAccelerator('Control+Escape'))
    expect(canonicalAccelerator('Ctrl+Enter')).toBe(canonicalAccelerator('Control+Return'))
  })

  it('keeps combinations that are different apart', () => {
    expect(canonicalAccelerator('Ctrl+R')).not.toBe(canonicalAccelerator('Shift+R'))
    expect(canonicalAccelerator('CommandOrControl+R')).not.toBe(canonicalAccelerator('Control+R'))
    expect(canonicalAccelerator('Ctrl+R')).not.toBe(canonicalAccelerator('Ctrl+Shift+R'))
  })

  it('is undefined for what is not an accelerator', () => {
    expect(canonicalAccelerator('nonsense')).toBeUndefined()
    expect(canonicalAccelerator('')).toBeUndefined()
  })
})

describe('acceleratorSchema', () => {
  it('accepts an accelerator and keeps it as it was written', () => {
    expect(acceleratorSchema.parse('cmdorctrl+SHIFT+r')).toBe('cmdorctrl+SHIFT+r')
  })

  it('rejects what is not one, with a message that says what to write', () => {
    const result = acceleratorSchema.safeParse('Ctrl+Foo')
    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.message).toContain('CommandOrControl+Shift+R')
    expect(acceleratorSchema.safeParse(42).success).toBe(false)
    expect(acceleratorSchema.safeParse(undefined).success).toBe(false)
  })

  it('has room for a long combination, and refuses what is over the limit even when it parses', () => {
    const long = 'CommandOrControl+Shift+Alt+MediaPreviousTrack'
    expect(long.length).toBe(45)
    expect(acceleratorSchema.safeParse(long).success).toBe(true)

    const tooLong = 'CommandOrControl+Command+Control+Alt+AltGr+Shift+Super+MediaPreviousTrack'
    expect(isAccelerator(tooLong)).toBe(true)
    expect(tooLong.length).toBeGreaterThan(ACCELERATOR_MAX_LENGTH)
    expect(acceleratorSchema.safeParse(tooLong).success).toBe(false)
  })
})
