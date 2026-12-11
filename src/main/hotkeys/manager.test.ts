import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_HOTKEYS, type ReadonlySettings } from '../../shared/settingsSchema'
import { createHotkeyManager } from './manager'
import {
  FakeClock,
  FakeShortcuts,
  createHotkeyHarness,
  type HotkeyHarness,
  type HotkeyHarnessOptions,
} from './hotkeys.testkit'
import {
  findHotkeyManager,
  getHotkeyManager,
  HOTKEY_REPEAT_GUARD_MS,
  SUSPEND_LEASE_MS,
  setHotkeyManager,
} from './manager'

// The HotkeyManager (UI-09), over the real settings service in memory, a fake `globalShortcut` that
// answers as Electron 45.5.0 does (src/main/hotkeys/hotkeys.testkit.ts), and a clock that a test moves.
// Covers HK-01 to HK-06 at the unit level: defaults registered, hotkeys that work with no window,
// conflicts, rebinding, all unregistered on quit, and a combination that cannot be had.

const START_STOP = DEFAULT_HOTKEYS.startStop
const PAUSE = DEFAULT_HOTKEYS.pause
const MARKER = DEFAULT_HOTKEYS.marker
const MIC_MUTE = DEFAULT_HOTKEYS.micMute
const SHOW_HIDE = DEFAULT_HOTKEYS.showHide

/** A guard that drops nothing, for the tests that press a hotkey twice on purpose. */
const NO_GUARD: HotkeyHarnessOptions = { repeatGuardMs: 0 }

function started(options: HotkeyHarnessOptions = {}): HotkeyHarness {
  const harness = createHotkeyHarness(options)
  harness.manager.start()
  return harness
}

function logged(harness: HotkeyHarness, message: string): readonly { data?: unknown }[] {
  return harness.log.records.filter((record) => record.msg === message)
}

describe('starting (HK-01)', () => {
  it('registers the five default hotkeys (Mute mic joined in DESIGN_SPEC 4.4) of the settings, each with a callback of its own', () => {
    const { manager, shortcuts } = createHotkeyHarness()
    expect(shortcuts.registered()).toEqual([])

    manager.start()

    expect(shortcuts.registered()).toEqual([START_STOP, PAUSE, MARKER, MIC_MUTE, SHOW_HIDE])
    expect(START_STOP).toBe('CommandOrControl+Shift+R')
    expect(manager.snapshot()).toEqual({
      platform: 'win32',
      hotkeys: {
        startStop: { accelerator: START_STOP, state: 'registered' },
        pause: { accelerator: PAUSE, state: 'registered' },
        marker: { accelerator: MARKER, state: 'registered' },
        micMute: { accelerator: MIC_MUTE, state: 'registered' },
        showHide: { accelerator: SHOW_HIDE, state: 'registered' },
      },
      suspended: false,
      notes: [],
    })
  })

  it('registers what the settings say, not the defaults, when the person has changed them', () => {
    const { manager, shortcuts } = createHotkeyHarness({
      settings: { hotkeys: { startStop: 'Alt+F9', showHide: 'CommandOrControl+Alt+K' } },
    })

    manager.start()

    expect(shortcuts.registered()).toEqual([
      'Alt+F9',
      PAUSE,
      MARKER,
      MIC_MUTE,
      'CommandOrControl+Alt+K',
    ])
  })

  it('registers nothing before it starts, and says that every hotkey is inactive', () => {
    const { manager, shortcuts } = createHotkeyHarness()

    expect(shortcuts.calls).toEqual([])
    expect(Object.values(manager.snapshot().hotkeys).map((entry) => entry.state)).toEqual([
      'inactive',
      'inactive',
      'inactive',
      'inactive',
      'inactive',
    ])
  })

  it('registers once however many times it is started', () => {
    const { manager, shortcuts } = createHotkeyHarness()

    manager.start()
    manager.start()

    expect(shortcuts.calls).toEqual([
      `register:${START_STOP}`,
      `register:${PAUSE}`,
      `register:${MARKER}`,
      `register:${MIC_MUTE}`,
      `register:${SHOW_HIDE}`,
    ])
  })

  it('logs what it registered and what it could not', () => {
    const clean = started()
    expect(logged(clean, 'Global hotkeys registered')).toEqual([
      expect.objectContaining({
        data: {
          registered: ['startStop', 'pause', 'marker', 'micMute', 'showHide'],
          failed: {},
        },
      }),
    ])

    const crowded = createHotkeyHarness()
    crowded.shortcuts.holdByAnotherProgram(MARKER)
    crowded.manager.start()
    expect(logged(crowded, 'Global hotkeys registered')).toEqual([
      expect.objectContaining({
        data: {
          registered: ['startStop', 'pause', 'micMute', 'showHide'],
          failed: { marker: 'conflict' },
        },
      }),
    ])
  })
})

describe('a key press (HK-02)', () => {
  it('becomes the machine event of its action, with no pop-up involved: the hotkeys come from the OS', () => {
    const { shortcuts, events, toggles } = started(NO_GUARD)

    shortcuts.pressKeys(START_STOP)
    shortcuts.pressKeys(PAUSE)
    shortcuts.pressKeys(MARKER)

    expect(events).toEqual([
      { type: 'HOTKEY_START_STOP' },
      { type: 'HOTKEY_PAUSE' },
      { type: 'HOTKEY_MARKER' },
    ])
    expect(toggles.count).toBe(0)
  })

  it('toggles the pop-up for Show/Hide, which is no business of the recording machine', () => {
    const { shortcuts, events, toggles } = started(NO_GUARD)

    shortcuts.pressKeys(SHOW_HIDE)
    shortcuts.pressKeys(SHOW_HIDE)

    expect(toggles.count).toBe(2)
    expect(events).toEqual([])
  })

  it('follows a rebinding: the new combination does the work of the action', () => {
    const { shortcuts, events, settings } = started(NO_GUARD)

    settings.service.set({ hotkeys: { pause: 'CommandOrControl+Alt+P' } })

    expect(shortcuts.pressKeys(PAUSE)).toBe(false)
    expect(shortcuts.pressKeys('CommandOrControl+Alt+P')).toBe(true)
    expect(events).toEqual([{ type: 'HOTKEY_PAUSE' }])
  })

  it('logs the action that was pressed', () => {
    const harness = started(NO_GUARD)

    harness.shortcuts.pressKeys(MARKER)

    expect(logged(harness, 'A global hotkey was pressed')).toEqual([
      expect.objectContaining({ data: { action: 'marker' } }),
    ])
  })

  it('goes on when nobody listens for the event, and says so at debug level', () => {
    const harness = started({ ...NO_GUARD, heard: 0 })

    expect(() => harness.shortcuts.pressKeys(START_STOP)).not.toThrow()

    expect(logged(harness, 'Nothing is listening for hotkey events')).toHaveLength(1)
    expect(harness.log.records.some((record) => record.level === 'error')).toBe(false)
  })

  it('keeps an error of a subscriber or of the pop-up from reaching Electron, which would be an uncaught exception', () => {
    const harness = createHotkeyHarness(NO_GUARD)
    const failing = createHotkeyManager({
      ...harness.deps,
      emit: () => {
        throw new Error('the machine is gone')
      },
      toggleWindow: () => {
        throw new Error('the window is gone')
      },
    })
    failing.start()

    expect(() => harness.shortcuts.pressKeys(START_STOP)).not.toThrow()
    expect(() => harness.shortcuts.pressKeys(SHOW_HIDE)).not.toThrow()

    const errors = harness.log.records.filter((record) => record.level === 'error')
    expect(errors.map((record) => record.msg)).toEqual([
      'A global hotkey failed',
      'A global hotkey failed',
    ])
  })

  it('ignores a key press that arrives after it has let go, so that nothing reaches a machine that is shutting down', () => {
    const harness = createHotkeyHarness(NO_GUARD)
    // Electron could still deliver a press that was already on its way when the hotkeys were let go.
    const callbacks: (() => void)[] = []
    vi.spyOn(harness.shortcuts, 'register').mockImplementation((_accelerator, callback) => {
      callbacks.push(callback)
      return true
    })
    harness.manager.start()
    harness.manager.dispose()

    // One per action: five since Mute mic (DESIGN_SPEC 4.4).
    expect(callbacks).toHaveLength(5)
    for (const callback of callbacks) callback()

    expect(harness.events).toEqual([])
    expect(harness.toggles.count).toBe(0)
  })
})

describe('key repeat', () => {
  // On Windows 11, 10 repeated key-downs gave 10 callbacks, and Electron has no way to drop the repeats.
  /**
   * What a keyboard does to a key that is held: one press, the delay before the repeats start (500 ms),
   * then a repeat every 33 ms (30 a second). The clock is left at the last repeat.
   */
  function hold(harness: HotkeyHarness, accelerator: string, forMs: number): void {
    const started = harness.clock.now()
    harness.shortcuts.pressKeys(accelerator)
    for (let at = 500; at <= forMs; at += 33) {
      harness.clock.advance(started + at - harness.clock.now())
      harness.shortcuts.pressKeys(accelerator)
    }
  }

  it('counts a key that is held, for any length of time, as one press', () => {
    const harness = started()

    hold(harness, START_STOP, 3_000)

    expect(harness.events).toEqual([{ type: 'HOTKEY_START_STOP' }])
  })

  it('takes the next press once the key has been let go for longer than the guard', () => {
    const harness = started()
    hold(harness, PAUSE, 1_500)

    harness.clock.advance(HOTKEY_REPEAT_GUARD_MS - 1)
    harness.shortcuts.pressKeys(PAUSE)
    expect(harness.events).toHaveLength(1)

    // That one was a repeat too, and kept the guard going: a full guard after the last callback.
    harness.clock.advance(HOTKEY_REPEAT_GUARD_MS)
    harness.shortcuts.pressKeys(PAUSE)
    expect(harness.events).toEqual([{ type: 'HOTKEY_PAUSE' }, { type: 'HOTKEY_PAUSE' }])
  })

  it('is longer than the delay before the repeats start on Windows (500 ms) and on X11 and GNOME (500 to 660 ms)', () => {
    expect(HOTKEY_REPEAT_GUARD_MS).toBeGreaterThan(660)
  })

  it('is for one action at a time: another hotkey pressed in the meantime is its own press', () => {
    const harness = started()

    harness.shortcuts.pressKeys(START_STOP)
    harness.clock.advance(10)
    harness.shortcuts.pressKeys(MARKER)
    harness.clock.advance(10)
    harness.shortcuts.pressKeys(START_STOP)

    expect(harness.events).toEqual([{ type: 'HOTKEY_START_STOP' }, { type: 'HOTKEY_MARKER' }])
  })

  it('drops nothing when the guard is 0, which is how the E2E tests press a hotkey as fast as they like', () => {
    const harness = started({ repeatGuardMs: 0 })

    harness.shortcuts.pressKeys(PAUSE)
    harness.shortcuts.pressKeys(PAUSE)

    expect(harness.events).toEqual([{ type: 'HOTKEY_PAUSE' }, { type: 'HOTKEY_PAUSE' }])
  })

  it('guards Show/Hide as well, which would otherwise flicker for as long as the key is down', () => {
    const harness = started()

    hold(harness, SHOW_HIDE, 1_000)

    expect(harness.toggles.count).toBe(1)
  })
})

describe('a combination that cannot be had (HK-03)', () => {
  it('is a conflict when another program holds it: the others are registered, and the setting stays as it is', () => {
    const harness = createHotkeyHarness()
    harness.shortcuts.holdByAnotherProgram(MARKER)

    harness.manager.start()

    expect(harness.shortcuts.registered()).toEqual([START_STOP, PAUSE, MIC_MUTE, SHOW_HIDE])
    expect(harness.manager.snapshot().hotkeys).toEqual({
      startStop: { accelerator: START_STOP, state: 'registered' },
      pause: { accelerator: PAUSE, state: 'registered' },
      marker: { accelerator: MARKER, state: 'conflict' },
      micMute: { accelerator: MIC_MUTE, state: 'registered' },
      showHide: { accelerator: SHOW_HIDE, state: 'registered' },
    })
    expect(harness.settings.service.get().hotkeys.marker).toBe(MARKER)
    expect(logged(harness, 'A global hotkey could not be registered')).toEqual([
      expect.objectContaining({
        data: { action: 'marker', accelerator: MARKER, state: 'conflict' },
      }),
    ])
  })

  it('tells a combination that KEYREC holds already under another spelling from one that another program holds', () => {
    // Electron reads `Ctrl+!` as `Ctrl+Shift+1`, so these are one key press that two actions want.
    const harness = createHotkeyHarness({
      settings: {
        hotkeys: { startStop: 'CommandOrControl+Alt+!', pause: 'CommandOrControl+Alt+Shift+1' },
      },
    })

    harness.manager.start()

    const { hotkeys } = harness.manager.snapshot()
    expect(hotkeys.startStop.state).toBe('registered')
    expect(hotkeys.pause).toEqual({
      accelerator: 'CommandOrControl+Alt+Shift+1',
      state: 'duplicate',
    })
    // The one that has it works, and the other is not pressed by mistake.
    expect(harness.shortcuts.registered()).toEqual([
      'CommandOrControl+Alt+!',
      MARKER,
      MIC_MUTE,
      SHOW_HIDE,
    ])
  })

  it('is invalid when Electron cannot read what the grammar of KEYREC accepts', () => {
    const harness = createHotkeyHarness()
    harness.shortcuts.makeUnreadable(PAUSE)

    harness.manager.start()

    expect(harness.manager.snapshot().hotkeys.pause.state).toBe('invalid')
    expect(harness.shortcuts.registered()).toEqual([START_STOP, MARKER, MIC_MUTE, SHOW_HIDE])
    expect(logged(harness, 'Electron could not read a global hotkey')).toHaveLength(1)
  })

  it('does not ask Electron to guess at a combination that the grammar of KEYREC rejects', () => {
    // The schema does not let one through, but the settings file may be edited by hand.
    const harness = createHotkeyHarness()
    const odd = {
      hotkeys: {
        startStop: 'R',
        pause: PAUSE,
        marker: MARKER,
        micMute: MIC_MUTE,
        showHide: SHOW_HIDE,
      },
    } as unknown as ReadonlySettings
    const manager = createHotkeyManager({
      ...harness.deps,
      settings: () => ({ get: () => odd, onDidChange: () => () => undefined }),
    })

    manager.start()

    expect(manager.snapshot().hotkeys.startStop).toEqual({ accelerator: 'R', state: 'invalid' })
    expect(harness.shortcuts.calls).not.toContain('register:R')
    expect(harness.shortcuts.registered()).toEqual([PAUSE, MARKER, MIC_MUTE, SHOW_HIDE])
  })

  it('is a conflict when Electron cannot even say whether KEYREC holds it', () => {
    const harness = createHotkeyHarness()
    harness.shortcuts.holdByAnotherProgram(MARKER)
    vi.spyOn(harness.shortcuts, 'isRegistered').mockImplementation(() => {
      throw new Error('no answer')
    })

    harness.manager.start()

    expect(harness.manager.snapshot().hotkeys.marker.state).toBe('conflict')
  })

  it('is tried again when asked, and works once the other program has let go', () => {
    const harness = createHotkeyHarness()
    harness.shortcuts.holdByAnotherProgram(MARKER)
    harness.manager.start()
    harness.told.length = 0

    harness.shortcuts.releaseByAnotherProgram(MARKER)
    const snapshot = harness.manager.recheck()

    expect(snapshot.hotkeys.marker.state).toBe('registered')
    expect(harness.shortcuts.registered()).toContain(MARKER)
    expect(harness.told).toEqual([snapshot])
    expect(logged(harness, 'Global hotkeys checked again')).toHaveLength(1)
  })

  it('does not make a noise every time a conflict is found to be still there', () => {
    const harness = createHotkeyHarness()
    harness.shortcuts.holdByAnotherProgram(MARKER)
    harness.manager.start()
    harness.told.length = 0

    harness.manager.recheck()
    harness.manager.recheck()

    expect(logged(harness, 'A global hotkey could not be registered')).toHaveLength(1)
    // Nor tells the subscribers, which have the answer already.
    expect(harness.told).toEqual([])
  })

  it('is tried again when any hotkey changes, because the other program may have gone', () => {
    const harness = createHotkeyHarness()
    harness.shortcuts.holdByAnotherProgram(MARKER)
    harness.manager.start()

    harness.shortcuts.releaseByAnotherProgram(MARKER)
    harness.settings.service.set({ hotkeys: { pause: 'CommandOrControl+Alt+P' } })

    expect(harness.manager.snapshot().hotkeys.marker.state).toBe('registered')
  })

  it('does nothing when asked to check before it has started, or after it has let go', () => {
    const harness = createHotkeyHarness()

    expect(harness.manager.recheck().hotkeys.marker.state).toBe('inactive')
    expect(harness.shortcuts.calls).toEqual([])

    harness.manager.start()
    harness.manager.dispose()
    harness.shortcuts.calls.length = 0
    harness.manager.recheck()
    expect(harness.shortcuts.calls).toEqual([])
  })
})

describe('following the settings (HK-04)', () => {
  it('lets go of the old combination and takes the new one when the person rebinds an action', () => {
    const harness = started()
    harness.shortcuts.calls.length = 0

    harness.settings.service.set({ hotkeys: { pause: 'CommandOrControl+Alt+P' } })

    expect(harness.shortcuts.calls).toEqual([
      `unregister:${PAUSE}`,
      'register:CommandOrControl+Alt+P',
    ])
    expect(harness.shortcuts.registered()).toEqual([
      START_STOP,
      MARKER,
      MIC_MUTE,
      SHOW_HIDE,
      'CommandOrControl+Alt+P',
    ])
    expect(harness.manager.snapshot().hotkeys.pause).toEqual({
      accelerator: 'CommandOrControl+Alt+P',
      state: 'registered',
    })
  })

  it('swaps two hotkeys in one change, which the settings accept: both are let go before either is taken', () => {
    const harness = started(NO_GUARD)
    harness.shortcuts.calls.length = 0

    harness.settings.service.set({ hotkeys: { startStop: PAUSE, pause: START_STOP } })

    expect(harness.shortcuts.calls).toEqual([
      `unregister:${START_STOP}`,
      `unregister:${PAUSE}`,
      `register:${PAUSE}`,
      `register:${START_STOP}`,
    ])
    const { hotkeys } = harness.manager.snapshot()
    expect(hotkeys.startStop.state).toBe('registered')
    expect(hotkeys.pause.state).toBe('registered')
    harness.shortcuts.pressKeys(PAUSE)
    harness.shortcuts.pressKeys(START_STOP)
    expect(harness.events).toEqual([{ type: 'HOTKEY_START_STOP' }, { type: 'HOTKEY_PAUSE' }])
  })

  it('keeps the registration when only the spelling changes, and shows the new spelling', () => {
    const harness = started(NO_GUARD)
    harness.shortcuts.calls.length = 0

    harness.settings.service.set({ hotkeys: { startStop: 'commandorcontrol+shift+r' } })

    expect(harness.shortcuts.calls).toEqual([])
    expect(harness.manager.snapshot().hotkeys.startStop).toEqual({
      accelerator: 'commandorcontrol+shift+r',
      state: 'registered',
    })
    harness.shortcuts.pressKeys(START_STOP)
    expect(harness.events).toEqual([{ type: 'HOTKEY_START_STOP' }])
  })

  it('touches nothing for a change to the settings that is not about the hotkeys', () => {
    const harness = started()
    harness.shortcuts.calls.length = 0
    harness.told.length = 0

    harness.settings.service.set({ general: { theme: 'dark' }, capture: { micEnabled: false } })

    expect(harness.shortcuts.calls).toEqual([])
    expect(harness.told).toEqual([])
  })

  it('keeps the combination a person chose when the system will not give it, and drops the old one (a conflict does not undo the setting)', () => {
    const harness = started()
    harness.shortcuts.holdByAnotherProgram('CommandOrControl+Alt+P')

    harness.settings.service.set({ hotkeys: { pause: 'CommandOrControl+Alt+P' } })

    expect(harness.settings.service.get().hotkeys.pause).toBe('CommandOrControl+Alt+P')
    expect(harness.manager.snapshot().hotkeys.pause).toEqual({
      accelerator: 'CommandOrControl+Alt+P',
      state: 'conflict',
    })
    expect(harness.shortcuts.pressKeys(PAUSE)).toBe(false)

    // Picking another one is the way out.
    harness.settings.service.set({ hotkeys: { pause: 'CommandOrControl+Alt+O' } })
    expect(harness.manager.snapshot().hotkeys.pause.state).toBe('registered')
    expect(harness.shortcuts.registered()).toContain('CommandOrControl+Alt+O')
  })

  it('tells the subscribers about a rebinding once, with the settled state', () => {
    const harness = started()
    harness.told.length = 0

    harness.settings.service.set({ hotkeys: { marker: 'CommandOrControl+Alt+M' } })

    expect(harness.told).toHaveLength(1)
    expect(harness.told[0]?.hotkeys.marker).toEqual({
      accelerator: 'CommandOrControl+Alt+M',
      state: 'registered',
    })
  })

  it('stops following the settings when it lets go', () => {
    const harness = started()
    harness.manager.dispose()
    harness.shortcuts.calls.length = 0

    harness.settings.service.set({ hotkeys: { marker: 'CommandOrControl+Alt+M' } })

    expect(harness.shortcuts.calls).toEqual([])
  })
})

describe('the Wayland note', () => {
  it('is in the snapshot on a Wayland session, where the desktop decides which shortcuts work', () => {
    const harness = started({ platform: 'linux', wayland: true })
    expect(harness.manager.snapshot()).toMatchObject({
      platform: 'linux',
      notes: ['wayland-portal'],
    })
  })

  it('is not there on X11, Windows or macOS', () => {
    expect(started({ platform: 'linux' }).manager.snapshot().notes).toEqual([])
    expect(started({ platform: 'darwin' }).manager.snapshot()).toMatchObject({
      platform: 'darwin',
      notes: [],
    })
  })
})

describe('suspending, to capture a combination', () => {
  it('turns Electron off, tells the subscribers, and puts the combinations back when it resumes', () => {
    const harness = started(NO_GUARD)
    harness.told.length = 0

    const suspended = harness.manager.suspend()

    expect(suspended.suspended).toBe(true)
    expect(harness.shortcuts.isSuspended).toBe(true)
    expect(harness.shortcuts.pressKeys(START_STOP)).toBe(false)
    expect(harness.told).toHaveLength(1)

    const resumed = harness.manager.resume()

    expect(resumed.suspended).toBe(false)
    expect(harness.shortcuts.isSuspended).toBe(false)
    expect(harness.shortcuts.pressKeys(START_STOP)).toBe(true)
    expect(harness.events).toEqual([{ type: 'HOTKEY_START_STOP' }])
    expect(harness.told).toHaveLength(2)
  })

  it('does not suspend twice, and does not resume what is not suspended', () => {
    const harness = started()
    harness.shortcuts.calls.length = 0

    harness.manager.resume()
    expect(harness.shortcuts.calls).toEqual([])

    harness.manager.suspend()
    harness.manager.suspend()
    expect(harness.shortcuts.calls).toEqual(['setSuspended:true'])
  })

  it('saves a rebinding made while it is suspended, lets go of the old combination at once and takes the new one on resume', () => {
    const harness = started(NO_GUARD)
    harness.manager.suspend()
    harness.shortcuts.calls.length = 0

    harness.settings.service.set({ hotkeys: { pause: 'CommandOrControl+Alt+P' } })

    // Electron refuses a registration now, and the old combination would fire again on resume.
    expect(harness.shortcuts.calls).toEqual([`unregister:${PAUSE}`])
    expect(harness.manager.snapshot().hotkeys.pause).toEqual({
      accelerator: 'CommandOrControl+Alt+P',
      state: 'inactive',
    })

    const resumed = harness.manager.resume()

    expect(resumed.hotkeys.pause.state).toBe('registered')
    expect(harness.shortcuts.pressKeys('CommandOrControl+Alt+P')).toBe(true)
    expect(harness.shortcuts.pressKeys(PAUSE)).toBe(false)
  })

  it('does not forget a conflict across a suspension, nor warn about it again', () => {
    const harness = createHotkeyHarness()
    harness.shortcuts.holdByAnotherProgram(MARKER)
    harness.manager.start()

    harness.manager.suspend()
    expect(harness.manager.snapshot().hotkeys.marker.state).toBe('conflict')
    harness.manager.resume()

    expect(harness.manager.snapshot().hotkeys.marker.state).toBe('conflict')
    expect(logged(harness, 'A global hotkey could not be registered')).toHaveLength(1)
  })

  it('keeps what it found out about a conflict when another hotkey is rebound during a suspension, and has not tried the new one yet', () => {
    const harness = createHotkeyHarness()
    harness.shortcuts.holdByAnotherProgram(MARKER)
    harness.manager.start()
    harness.manager.suspend()

    harness.settings.service.set({ hotkeys: { pause: 'CommandOrControl+Alt+P' } })

    const { hotkeys } = harness.manager.snapshot()
    expect(hotkeys.marker.state).toBe('conflict')
    expect(hotkeys.pause.state).toBe('inactive')

    expect(harness.manager.resume().hotkeys).toMatchObject({
      marker: { state: 'conflict' },
      pause: { state: 'registered' },
    })
  })

  it('turns itself off after the lease, so that a page that went away cannot leave the hotkeys off', () => {
    const harness = started(NO_GUARD)
    harness.manager.suspend()

    harness.clock.advance(SUSPEND_LEASE_MS - 1)
    expect(harness.manager.snapshot().suspended).toBe(true)

    harness.clock.advance(1)

    expect(harness.manager.snapshot().suspended).toBe(false)
    expect(harness.shortcuts.isSuspended).toBe(false)
    expect(harness.shortcuts.pressKeys(START_STOP)).toBe(true)
    expect(
      logged(harness, 'The hotkeys were suspended for too long, so they are turned on again'),
    ).toHaveLength(1)
    expect(harness.clock.pending).toBe(0)
  })

  it('is renewed by suspending again', () => {
    const harness = started()
    harness.manager.suspend()
    harness.clock.advance(SUSPEND_LEASE_MS - 10_000)

    harness.manager.suspend()
    harness.clock.advance(SUSPEND_LEASE_MS - 10_000)
    expect(harness.manager.snapshot().suspended).toBe(true)

    harness.clock.advance(10_000)
    expect(harness.manager.snapshot().suspended).toBe(false)
    expect(harness.clock.pending).toBe(0)
  })

  it('does not wait for the lease once it is resumed', () => {
    const harness = started()
    harness.manager.suspend()

    harness.manager.resume()

    expect(harness.clock.pending).toBe(0)
  })

  it('does nothing before it has started, or after it has let go', () => {
    const harness = createHotkeyHarness()

    expect(harness.manager.suspend().suspended).toBe(false)
    expect(harness.shortcuts.calls).toEqual([])

    harness.manager.start()
    harness.manager.dispose()
    expect(harness.manager.suspend().suspended).toBe(false)
  })

  it('stays on when Electron will not suspend, and says so', () => {
    const harness = started()
    vi.spyOn(harness.shortcuts, 'setSuspended').mockImplementation(() => {
      throw new Error('not supported')
    })

    expect(harness.manager.suspend().suspended).toBe(false)

    expect(logged(harness, 'The hotkeys could not be suspended')).toHaveLength(1)
    expect(harness.clock.pending).toBe(0)
  })

  it('says so when Electron will not turn them on again, and goes on', () => {
    const harness = started()
    harness.manager.suspend()
    vi.spyOn(harness.shortcuts, 'setSuspended').mockImplementation(() => {
      throw new Error('not supported')
    })

    expect(harness.manager.resume().suspended).toBe(false)

    expect(logged(harness, 'The hotkeys could not be turned on again')).toHaveLength(1)
  })
})

describe('quitting (HK-05)', () => {
  it('unregisters every hotkey it holds', () => {
    const harness = started()
    expect(harness.shortcuts.registered()).toHaveLength(5)

    harness.manager.dispose()

    expect(harness.shortcuts.registered()).toEqual([])
    expect(harness.shortcuts.calls.filter((call) => call.startsWith('unregister:'))).toEqual([
      `unregister:${START_STOP}`,
      `unregister:${PAUSE}`,
      `unregister:${MARKER}`,
      `unregister:${MIC_MUTE}`,
      `unregister:${SHOW_HIDE}`,
    ])
    expect(Object.values(harness.manager.snapshot().hotkeys).map((entry) => entry.state)).toEqual([
      'inactive',
      'inactive',
      'inactive',
      'inactive',
      'inactive',
    ])
  })

  it('lets go of its own hotkeys only: what something else registered stays', () => {
    const harness = started()
    harness.shortcuts.register('CommandOrControl+Alt+Z', () => undefined)

    harness.manager.dispose()

    expect(harness.shortcuts.registered()).toEqual(['CommandOrControl+Alt+Z'])
  })

  it('does not unregister a hotkey that it never got', () => {
    const harness = createHotkeyHarness()
    harness.shortcuts.holdByAnotherProgram(MARKER)
    harness.manager.start()
    harness.shortcuts.calls.length = 0

    harness.manager.dispose()

    expect(harness.shortcuts.calls).not.toContain(`unregister:${MARKER}`)
  })

  it('can be called twice, and before it has started', () => {
    const fresh = createHotkeyHarness()
    expect(() => {
      fresh.manager.dispose()
    }).not.toThrow()
    expect(fresh.shortcuts.calls).toEqual([])

    const harness = started()
    harness.manager.dispose()
    harness.shortcuts.calls.length = 0
    harness.manager.dispose()
    expect(harness.shortcuts.calls).toEqual([])
  })

  it('turns Electron back on if it was suspended, after it has let go', () => {
    const harness = started()
    harness.manager.suspend()

    harness.manager.dispose()

    expect(harness.shortcuts.registered()).toEqual([])
    expect(harness.shortcuts.isSuspended).toBe(false)
    expect(harness.clock.pending).toBe(0)
    expect(harness.shortcuts.calls.at(-1)).toBe('setSuspended:false')
  })

  it('says if it could not turn Electron back on, and still lets go of everything', () => {
    const harness = started()
    harness.manager.suspend()
    vi.spyOn(harness.shortcuts, 'setSuspended').mockImplementation(() => {
      throw new Error('gone')
    })

    harness.manager.dispose()

    expect(harness.shortcuts.registered()).toEqual([])
    expect(logged(harness, 'The hotkeys could not be turned on again')).toHaveLength(1)
  })

  it('goes on when Electron will not unregister one, and says so', () => {
    const harness = started()
    const unregister = vi.spyOn(harness.shortcuts, 'unregister')
    unregister.mockImplementationOnce(() => {
      throw new Error('gone')
    })

    expect(() => {
      harness.manager.dispose()
    }).not.toThrow()

    expect(unregister).toHaveBeenCalledTimes(5)
    expect(logged(harness, 'A global hotkey could not be unregistered')).toHaveLength(1)
  })

  it('can start again after it has let go', () => {
    const harness = started()
    harness.manager.dispose()

    harness.manager.start()

    expect(harness.shortcuts.registered()).toEqual([START_STOP, PAUSE, MARKER, MIC_MUTE, SHOW_HIDE])
  })
})

describe('telling the subscribers', () => {
  it('sends the snapshot when it starts and after each change, and nothing for a change that changes nothing', () => {
    const harness = createHotkeyHarness()
    harness.manager.start()
    expect(harness.told).toHaveLength(1)
    expect(harness.told[0]?.hotkeys.startStop.state).toBe('registered')

    harness.manager.recheck()
    expect(harness.told).toHaveLength(1)

    harness.settings.service.set({ hotkeys: { pause: 'CommandOrControl+Alt+P' } })
    expect(harness.told).toHaveLength(2)
  })

  it('stops telling one that unsubscribes, and goes on when one throws', () => {
    const harness = createHotkeyHarness()
    const quiet = vi.fn()
    const stop = harness.manager.subscribe(quiet)
    harness.manager.subscribe(() => {
      throw new Error('a listener failed')
    })
    stop()

    harness.manager.start()

    expect(quiet).not.toHaveBeenCalled()
    expect(harness.told).toHaveLength(1)
    expect(logged(harness, 'A hotkey listener failed')).toHaveLength(1)
  })

  it('does not tell anyone after it has let go', () => {
    const harness = started()
    harness.manager.dispose()
    harness.told.length = 0

    harness.manager.start()
    harness.manager.suspend()

    // A manager that was disposed has dropped its subscribers: they are the module's to renew.
    expect(harness.told).toEqual([])
  })
})

describe('globalShortcut is met when it is used (the seam of TEST-02)', () => {
  it('calls the methods that are on the object now, so a replacement made after the manager was made is used', () => {
    const fake = new FakeShortcuts()
    const harness = createHotkeyHarness()
    const calls: string[] = []
    // What the seam does in the `ready` phase: it puts its own functions on the object.
    const original = fake.register.bind(fake)
    fake.register = (accelerator, callback) => {
      calls.push(accelerator)
      return original(accelerator, callback)
    }
    const manager = createHotkeyManager({ ...harness.deps, shortcuts: () => fake })

    manager.start()
    harness.settings.service.set({ hotkeys: { pause: 'CommandOrControl+Alt+P' } })

    expect(calls).toEqual([
      START_STOP,
      PAUSE,
      MARKER,
      MIC_MUTE,
      SHOW_HIDE,
      'CommandOrControl+Alt+P',
    ])
    manager.dispose()
  })

  it('asks for the object on every use rather than keeping it', () => {
    const harness = createHotkeyHarness()
    const lookups = vi.fn(() => harness.shortcuts)
    const manager = createHotkeyManager({ ...harness.deps, shortcuts: lookups })
    expect(lookups).not.toHaveBeenCalled()

    manager.start()
    const afterStart = lookups.mock.calls.length
    harness.settings.service.set({ hotkeys: { pause: 'CommandOrControl+Alt+P' } })

    expect(afterStart).toBeGreaterThan(0)
    expect(lookups.mock.calls.length).toBeGreaterThan(afterStart)
    manager.dispose()
  })
})

describe('the one manager of the app', () => {
  it('is found with getHotkeyManager once it is registered, and not before or after', () => {
    expect(findHotkeyManager()).toBeUndefined()
    expect(() => getHotkeyManager()).toThrow('not available')

    const { manager } = createHotkeyHarness()
    setHotkeyManager(manager)
    expect(getHotkeyManager()).toBe(manager)
    expect(findHotkeyManager()).toBe(manager)

    setHotkeyManager(undefined)
    expect(findHotkeyManager()).toBeUndefined()
  })
})

describe('the fake clock of the tests', () => {
  it('runs timers in order as it moves, and a timer that is cleared does not run', () => {
    const clock = new FakeClock()
    const order: string[] = []
    clock.setTimeout(() => order.push('b'), 20)
    clock.setTimeout(() => order.push('a'), 10)
    const gone = clock.setTimeout(() => order.push('never'), 15)
    clock.clearTimeout(gone)

    clock.advance(25)

    expect(order).toEqual(['a', 'b'])
    expect(clock.now()).toBe(25)
    expect(clock.pending).toBe(0)
  })
})
