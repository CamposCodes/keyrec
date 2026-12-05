import { describe, expect, it } from 'vitest'
import { acceleratorFromEvent, acceleratorKeys, acceleratorText } from './hotkeys'

const key = (
  code: string,
  mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>> = {},
  k = code,
) => ({
  key: k,
  code,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
})

describe('hotkey display and capture', () => {
  it('shows the keys of the platform', () => {
    expect(acceleratorKeys('CommandOrControl+Shift+R', 'darwin')).toEqual(['⌘', '⇧', 'R'])
    expect(acceleratorKeys('CommandOrControl+Shift+R', 'win32')).toEqual(['Ctrl', 'Shift', 'R'])
    expect(acceleratorText('CommandOrControl+Shift+R', 'linux')).toBe('Ctrl+Shift+R')
    expect(acceleratorKeys('nope', 'darwin')).toEqual([])
  })
  it('builds an accelerator from a key press', () => {
    expect(acceleratorFromEvent(key('KeyO', { ctrlKey: true, shiftKey: true }), 'win32')).toEqual({
      kind: 'combo',
      accelerator: 'CommandOrControl+Shift+O',
    })
    expect(
      acceleratorFromEvent(key('Digit1', { metaKey: true, shiftKey: true }, '!'), 'darwin'),
    ).toEqual({ kind: 'combo', accelerator: 'CommandOrControl+Shift+1' })
    expect(acceleratorFromEvent(key('ShiftLeft', { shiftKey: true }, 'Shift'), 'win32')).toEqual({
      kind: 'pending',
    })
    expect(acceleratorFromEvent(key('Escape', {}, 'Escape'), 'win32')).toEqual({ kind: 'cancel' })
    expect(acceleratorFromEvent(key('KeyR'), 'win32')).toEqual({ kind: 'invalid' })
    expect(acceleratorFromEvent(key('F9'), 'win32')).toEqual({ kind: 'combo', accelerator: 'F9' })
  })
})
