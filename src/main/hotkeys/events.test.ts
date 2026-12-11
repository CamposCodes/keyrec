import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearHotkeyListeners,
  emitHotkeyEvent,
  HOTKEY_EVENT_TYPES,
  onHotkeyEvent,
  type HotkeyEvent,
} from './events'
import { HOTKEY_ACTIONS } from '../../shared/settingsSchema'

// The events that a recording hotkey hands to the recording machine (UI-09, CAP-09).

afterEach(() => {
  clearHotkeyListeners()
})

describe('the events of the recording hotkeys', () => {
  it('have a type for every action of the settings except Show/Hide, which moves the pop-up and nothing else', () => {
    expect(Object.keys(HOTKEY_EVENT_TYPES).sort()).toEqual(
      HOTKEY_ACTIONS.filter((action) => action !== 'showHide').sort(),
    )
    expect(HOTKEY_EVENT_TYPES).toEqual({
      startStop: 'HOTKEY_START_STOP',
      pause: 'HOTKEY_PAUSE',
      marker: 'HOTKEY_MARKER',
      micMute: 'HOTKEY_MIC_MUTE',
    })
  })

  it('are plain objects with a `type`, which is what an XState event is', () => {
    const event: HotkeyEvent = { type: 'HOTKEY_PAUSE' }
    expect(JSON.parse(JSON.stringify(event))).toEqual(event)
  })
})

describe('subscribing', () => {
  it('hands each event to every subscriber, in the order they subscribed, and says how many took it', () => {
    const seen: string[] = []
    onHotkeyEvent((event) => seen.push(`first:${event.type}`))
    onHotkeyEvent((event) => seen.push(`second:${event.type}`))

    expect(emitHotkeyEvent({ type: 'HOTKEY_MARKER' })).toBe(2)

    expect(seen).toEqual(['first:HOTKEY_MARKER', 'second:HOTKEY_MARKER'])
  })

  it('has nobody to tell before anyone subscribes, which is the case until the recording machine starts', () => {
    expect(emitHotkeyEvent({ type: 'HOTKEY_START_STOP' })).toBe(0)
  })

  it('stops telling a subscriber that unsubscribes, and unsubscribing twice is fine', () => {
    const listener = vi.fn()
    const stop = onHotkeyEvent(listener)

    stop()
    stop()

    expect(emitHotkeyEvent({ type: 'HOTKEY_PAUSE' })).toBe(0)
    expect(listener).not.toHaveBeenCalled()
  })

  it('does not tell one that an earlier subscriber unsubscribed in the same round', () => {
    const late = vi.fn()
    let stopLate: () => void = () => undefined
    onHotkeyEvent(() => {
      stopLate()
    })
    stopLate = onHotkeyEvent(late)

    emitHotkeyEvent({ type: 'HOTKEY_PAUSE' })

    expect(late).not.toHaveBeenCalled()
  })

  it('goes on to the others when a subscriber throws, and does not throw itself: a hotkey is a callback of Electron', () => {
    const after = vi.fn()
    onHotkeyEvent(() => {
      throw new Error('the machine failed')
    })
    onHotkeyEvent(after)

    expect(() => emitHotkeyEvent({ type: 'HOTKEY_START_STOP' })).not.toThrow()

    expect(after).toHaveBeenCalledExactlyOnceWith({ type: 'HOTKEY_START_STOP' })
  })

  it('counts only the subscribers that took the event without failing', () => {
    onHotkeyEvent(() => {
      throw new Error('no')
    })
    onHotkeyEvent(() => undefined)

    expect(emitHotkeyEvent({ type: 'HOTKEY_PAUSE' })).toBe(1)
  })
})
