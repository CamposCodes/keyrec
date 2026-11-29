import { describe, expect, it, vi } from 'vitest'
import { CallLog } from '../../../src/main/testing/log'
import {
  DEFAULT_BINDINGS,
  installHotkeysSeam,
  isAcceleratorValid,
  normalizeAccelerator,
  type GlobalShortcutLike,
} from '../../../src/main/testing/seams/hotkeys'

describe('normalizeAccelerator', () => {
  it.each([
    ['CommandOrControl+Shift+R', 'win32', 'ctrl+shift+r'],
    ['CommandOrControl+Shift+R', 'linux', 'ctrl+shift+r'],
    ['CommandOrControl+Shift+R', 'darwin', 'cmd+shift+r'],
    ['Ctrl+Shift+r', 'win32', 'ctrl+shift+r'],
    ['Shift+Control+R', 'win32', 'ctrl+shift+r'],
    ['Option+Cmd+Up', 'darwin', 'cmd+alt+up'],
    ['Alt+F12', 'win32', 'alt+f12'],
    ['CmdOrCtrl+Plus', 'win32', 'ctrl+plus'],
    ['Super+Space', 'linux', 'super+space'],
    ['Esc', 'win32', 'escape'],
    ['Return', 'win32', 'enter'],
    ['Ctrl+num5', 'win32', 'ctrl+num5'],
    ['Ctrl+-', 'win32', 'ctrl+-'],
    ['Ctrl+Ctrl+R', 'win32', 'ctrl+r'],
    ['F24', 'win32', 'f24'],
    ['CommandOrControl+Shift+Backspace', 'win32', 'ctrl+shift+backspace'],
  ] as const)('reads %s on %s as %s', (text, platform, expected) => {
    expect(normalizeAccelerator(text, platform)).toBe(expected)
  })

  it.each([
    '',
    'Ctrl+',
    '+R',
    'Shift+Shift',
    'Ctrl+Shift',
    'Ctrl+Foo',
    'not-an-accelerator',
    'Ctrl+R+T',
    'F25',
    'Hyper+R',
    'Ctrl+ +R',
    'Ctrl+ab',
  ])('refuses %j, as Electron does', (text) => {
    expect(normalizeAccelerator(text, 'win32')).toBeUndefined()
    expect(isAcceleratorValid(text)).toBe(false)
  })

  it('accepts the accelerators of the plan', () => {
    for (const accelerator of Object.values(DEFAULT_BINDINGS))
      expect(isAcceleratorValid(accelerator)).toBe(true)
  })
})

function fakeShortcut(): GlobalShortcutLike {
  const osCall = (): never => {
    throw new Error('the operating system was asked to register a global shortcut')
  }
  return {
    register: osCall,
    registerAll: osCall,
    isRegistered: osCall,
    unregister: osCall,
    unregisterAll: osCall,
    isSuspended: osCall,
    setSuspended: osCall,
  }
}

function install(options: { conflicts?: string[]; platform?: NodeJS.Platform } = {}) {
  const shortcuts = fakeShortcut()
  const log = new CallLog()
  const installed = installHotkeysSeam(
    shortcuts,
    { conflicts: options.conflicts ?? [] },
    { platform: options.platform ?? 'win32', log },
  )
  return { shortcuts, log, installed }
}

describe('registering', () => {
  it('registers without asking the operating system, and returns true', () => {
    const { shortcuts, installed } = install()
    expect(shortcuts.register('CommandOrControl+Shift+R', vi.fn())).toBe(true)
    expect(shortcuts.isRegistered('Ctrl+Shift+R')).toBe(true)
    expect(installed.handle.registered()).toEqual(['CommandOrControl+Shift+R'])
  })

  it('says false for an accelerator that is already taken, here by the app itself', () => {
    const { shortcuts, installed } = install()
    expect(shortcuts.register('Ctrl+Shift+R', vi.fn())).toBe(true)
    expect(shortcuts.register('Shift+Ctrl+r', vi.fn())).toBe(false)
    expect(installed.handle.registered()).toEqual(['Ctrl+Shift+R'])
  })

  it('says false for an accelerator that another app owns (the conflicts of the config)', () => {
    const { shortcuts, installed } = install({ conflicts: ['Ctrl+Shift+P'] })
    expect(shortcuts.register('CommandOrControl+Shift+P', vi.fn())).toBe(false)
    expect(shortcuts.isRegistered('Ctrl+Shift+P')).toBe(false)
    expect(installed.handle.conflicts()).toEqual(['ctrl+shift+p'])
    expect(installed.handle.registered()).toEqual([])
  })

  it('lets a test add and remove a conflict while the app runs', () => {
    const { shortcuts, installed } = install()
    installed.handle.setConflicts(['Alt+K'])
    expect(shortcuts.register('Alt+K', vi.fn())).toBe(false)
    installed.handle.setConflicts([])
    expect(shortcuts.register('Alt+K', vi.fn())).toBe(true)
  })

  it('throws what Electron throws for an accelerator it cannot read, in all three calls', () => {
    const { shortcuts } = install()
    const message =
      'Error processing argument at index 0, conversion failure from not-an-accelerator'
    expect(() => shortcuts.register('not-an-accelerator', vi.fn())).toThrow(new TypeError(message))
    expect(() => shortcuts.isRegistered('not-an-accelerator')).toThrow(TypeError)
    expect(() => {
      shortcuts.unregister('not-an-accelerator')
    }).toThrow(TypeError)
    expect(() => shortcuts.register('', vi.fn())).toThrow(TypeError)
  })

  it('rejects a conflict that is not an accelerator, at install', () => {
    expect(() => install({ conflicts: ['nope'] })).toThrow(TypeError)
  })

  it('registers several accelerators with one callback', () => {
    const { shortcuts, installed } = install()
    shortcuts.registerAll(['Ctrl+1', 'Ctrl+2'], vi.fn())
    expect(installed.handle.registered()).toEqual(['Ctrl+1', 'Ctrl+2'])
  })

  it('unregisters one accelerator or all of them', () => {
    const { shortcuts, installed } = install()
    shortcuts.register('Ctrl+1', vi.fn())
    shortcuts.register('Ctrl+2', vi.fn())
    shortcuts.unregister('ctrl+1')
    expect(installed.handle.registered()).toEqual(['Ctrl+2'])
    shortcuts.unregisterAll()
    expect(installed.handle.registered()).toEqual([])
    expect(shortcuts.isRegistered('Ctrl+2')).toBe(false)
  })

  it('records the calls, with whether each one registered', () => {
    const { shortcuts, log } = install()
    shortcuts.register('Ctrl+1', vi.fn())
    shortcuts.register('Ctrl+1', vi.fn())
    shortcuts.unregisterAll()
    expect(log.list({ seam: 'hotkeys' }).map((entry) => [entry.name, entry.data])).toEqual([
      ['register', { accelerator: 'Ctrl+1', registered: true }],
      ['register', { accelerator: 'Ctrl+1', registered: false }],
      ['unregisterAll', { count: 1 }],
    ])
  })
})

describe('trigger', () => {
  it('runs the callback of a hotkey by its id, as the plan calls them', () => {
    const { shortcuts, installed } = install()
    const pause = vi.fn()
    shortcuts.register('CommandOrControl+Shift+P', pause)
    expect(installed.handle.trigger('pause')).toEqual({
      delivered: true,
      accelerator: 'CommandOrControl+Shift+P',
    })
    expect(pause).toHaveBeenCalledOnce()
  })

  it('runs it by accelerator too, whatever the spelling', () => {
    const { shortcuts, installed } = install()
    const toggle = vi.fn()
    shortcuts.register('CommandOrControl+Shift+R', toggle)
    expect(installed.handle.trigger('Ctrl+Shift+R').delivered).toBe(true)
    expect(installed.handle.trigger('Shift+Control+r').delivered).toBe(true)
    expect(toggle).toHaveBeenCalledTimes(2)
  })

  it('follows a rebinding once the test says which id moved', () => {
    const { shortcuts, installed } = install()
    const marker = vi.fn()
    shortcuts.register('Alt+M', marker)
    expect(installed.handle.trigger('marker')).toEqual({
      delivered: false,
      accelerator: 'CommandOrControl+Shift+M',
      reason: 'not-registered',
    })
    installed.handle.setBinding('marker', 'Alt+M')
    expect(installed.handle.trigger('marker').delivered).toBe(true)
    expect(installed.handle.bindings()['marker']).toBe('Alt+M')
  })

  it('says why nothing ran, and runs nothing', () => {
    const { shortcuts, installed } = install()
    expect(installed.handle.trigger('start-stop')).toMatchObject({
      delivered: false,
      reason: 'not-registered',
    })
    expect(installed.handle.trigger('no such hotkey')).toEqual({
      delivered: false,
      reason: 'invalid',
    })

    const callback = vi.fn()
    shortcuts.register('CommandOrControl+Shift+K', callback)
    shortcuts.setSuspended?.(true)
    expect(installed.handle.suspended()).toBe(true)
    expect(installed.handle.trigger('show-hide')).toMatchObject({
      delivered: false,
      reason: 'suspended',
    })
    shortcuts.setSuspended?.(false)
    expect(installed.handle.trigger('show-hide').delivered).toBe(true)
    expect(callback).toHaveBeenCalledOnce()
  })

  it('does not trigger what was unregistered, as on quit', () => {
    const { shortcuts, installed } = install()
    shortcuts.register('CommandOrControl+Shift+R', vi.fn())
    shortcuts.unregisterAll()
    expect(installed.handle.trigger('start-stop').delivered).toBe(false)
  })

  it('lets what the callback throws reach the caller', () => {
    const { shortcuts, installed } = install()
    shortcuts.register('CommandOrControl+Shift+R', () => {
      throw new Error('the machine refused')
    })
    expect(() => installed.handle.trigger('start-stop')).toThrow('the machine refused')
  })

  it('matches CommandOrControl to Cmd on macOS and to Ctrl elsewhere', () => {
    const mac = install({ platform: 'darwin' })
    mac.shortcuts.register('CommandOrControl+Shift+R', vi.fn())
    expect(mac.installed.handle.trigger('Cmd+Shift+R').delivered).toBe(true)
    expect(mac.installed.handle.trigger('Ctrl+Shift+R').delivered).toBe(false)

    const windows = install({ platform: 'win32' })
    windows.shortcuts.register('CommandOrControl+Shift+R', vi.fn())
    expect(windows.installed.handle.trigger('Ctrl+Shift+R').delivered).toBe(true)
  })

  it('refuses a binding that is not an accelerator', () => {
    const { installed } = install()
    expect(() => {
      installed.handle.setBinding('pause', 'whatever')
    }).toThrow(TypeError)
  })

  it('has the default hotkeys of the plan', () => {
    expect(install().installed.handle.bindings()).toEqual({
      'start-stop': 'CommandOrControl+Shift+R',
      pause: 'CommandOrControl+Shift+P',
      marker: 'CommandOrControl+Shift+M',
      'show-hide': 'CommandOrControl+Shift+K',
      cancel: 'CommandOrControl+Shift+Backspace',
    })
  })
})

describe('dispose', () => {
  it('puts the real functions back and forgets the registrations', () => {
    const shortcuts = fakeShortcut()
    const before = { ...shortcuts }
    const installed = installHotkeysSeam(
      shortcuts,
      { conflicts: [] },
      { platform: 'win32', log: new CallLog() },
    )
    shortcuts.register('Ctrl+1', vi.fn())
    installed.dispose()
    expect({ ...shortcuts }).toEqual(before)
    expect(installed.handle.registered()).toEqual([])
  })

  it('works on a globalShortcut that has no suspend calls', () => {
    const { register, registerAll, isRegistered, unregister, unregisterAll } = fakeShortcut()
    const shortcuts: GlobalShortcutLike = {
      register,
      registerAll,
      isRegistered,
      unregister,
      unregisterAll,
    }
    const installed = installHotkeysSeam(
      shortcuts,
      { conflicts: [] },
      { platform: 'win32', log: new CallLog() },
    )
    expect(shortcuts.register('Ctrl+1', vi.fn())).toBe(true)
    expect(installed.handle.suspended()).toBe(false)
  })
})
