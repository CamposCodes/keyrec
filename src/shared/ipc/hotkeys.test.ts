import { describe, expect, expectTypeOf, it } from 'vitest'
import { HOTKEY_ACTIONS, type HotkeyAction } from '../settingsSchema'
import {
  buildRegistry,
  checkSamples,
  expectedApiKeys,
  type EventOutput,
  type InvokeInput,
  type InvokeOutput,
} from './core'
import * as hotkeysDomain from './hotkeys'
import { HOTKEY_NOTES, HOTKEY_PLATFORMS, HOTKEY_STATES, hotkeysSnapshotSchema } from './hotkeys'

// The `hotkeys` IPC domain (UI-09). The generic contract suite (TEST-05) checks every domain; this is
// the check for this one with the checker that ARCH-06 ships.

const registry = buildRegistry({ './hotkeys.ts': hotkeysDomain.contract })

const entry = { accelerator: 'CommandOrControl+Shift+R', state: 'registered' } as const
const snapshot = {
  platform: 'win32',
  hotkeys: { startStop: entry, pause: entry, marker: entry, micMute: entry, showHide: entry },
  suspended: false,
  notes: [],
}

describe('the hotkeys IPC domain', () => {
  it('has samples that its schemas accept and reject as declared', () => {
    expect(checkSamples({ './hotkeys.ts': hotkeysDomain })).toEqual([])
  })

  it('declares what a settings screen needs: the status, a retry, the suspension, and the event of a change', () => {
    expect([...registry.invoke.keys()]).toEqual([
      'hotkeys.status',
      'hotkeys.recheck',
      'hotkeys.suspend',
      'hotkeys.resume',
    ])
    expect([...registry.events.keys()]).toEqual(['hotkeys.changed'])
  })

  it('gives window.keyrec.hotkeys its four calls and an onChanged', () => {
    expect(expectedApiKeys(registry)).toEqual({
      hotkeys: ['onChanged', 'recheck', 'resume', 'status', 'suspend'],
    })
  })

  it('takes no argument on any call, so that a page can send nothing but its own request', () => {
    for (const channel of ['status', 'recheck', 'suspend', 'resume']) {
      const info = registry.invoke.get(`hotkeys.${channel}`)
      expect(info?.request.safeParse(undefined).success).toBe(true)
      expect(info?.request.safeParse({}).success).toBe(false)
      expect(info?.request.safeParse({ accelerator: 'Ctrl+Shift+R' }).success).toBe(false)
      expect(info?.response).toBe(hotkeysSnapshotSchema)
    }
  })

  it('carries the snapshot in its event', () => {
    expect(registry.events.get('hotkeys.changed')?.payload).toBe(hotkeysSnapshotSchema)
  })
})

describe('the snapshot', () => {
  it('has an entry for every action of the settings, and no more', () => {
    expect(hotkeysSnapshotSchema.safeParse(snapshot).success).toBe(true)
    for (const action of HOTKEY_ACTIONS) {
      const missing = { ...snapshot, hotkeys: { ...snapshot.hotkeys, [action]: undefined } }
      expect(hotkeysSnapshotSchema.safeParse(missing).success).toBe(false)
    }
    const extra = { ...snapshot, hotkeys: { ...snapshot.hotkeys, cancel: entry } }
    expect(hotkeysSnapshotSchema.safeParse(extra).success).toBe(false)
  })

  it('names the states, the notes and the platforms that the manager and a screen share', () => {
    expect(HOTKEY_STATES).toEqual(['inactive', 'registered', 'conflict', 'duplicate', 'invalid'])
    expect(HOTKEY_NOTES).toEqual(['wayland-portal'])
    expect(HOTKEY_PLATFORMS).toEqual(['darwin', 'win32', 'linux'])
  })

  it('only holds a combination that the settings schema would hold', () => {
    for (const accelerator of ['R', 'Ctrl+', '', 'Ctrl+Shift+Nope', 'x'.repeat(65)]) {
      const bad = {
        ...snapshot,
        hotkeys: { ...snapshot.hotkeys, pause: { ...entry, accelerator } },
      }
      expect(hotkeysSnapshotSchema.safeParse(bad).success).toBe(false)
    }
  })

  it('types the calls of the page from the schemas', () => {
    expectTypeOf<InvokeInput<'hotkeys.status'>>().toBeVoid()
    expectTypeOf<InvokeInput<'hotkeys.suspend'>>().toBeVoid()
    expectTypeOf<InvokeOutput<'hotkeys.recheck'>['suspended']>().toEqualTypeOf<boolean>()
    expectTypeOf<InvokeOutput<'hotkeys.status'>['hotkeys']>().toHaveProperty('showHide')
    expectTypeOf<keyof InvokeOutput<'hotkeys.status'>['hotkeys']>().toEqualTypeOf<HotkeyAction>()
    expectTypeOf<EventOutput<'hotkeys.changed'>['hotkeys']['pause']['state']>().toEqualTypeOf<
      'inactive' | 'registered' | 'conflict' | 'duplicate' | 'invalid'
    >()
  })
})
