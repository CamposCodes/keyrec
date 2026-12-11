import type { ElectronApplication, Page } from '@playwright/test'
import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DEFAULT_HOTKEYS } from '../../src/shared/settingsSchema'
import { appDir, launchEnv } from './fixtures/build'
import { expect, test } from './fixtures/app'

// The global hotkeys and the single instance (UI-09) in the real app: HK-01 to HK-06 of
// docs/plan/05-test-strategy.md section 4.4, and FR-11 (a second copy). The unit tests of
// src/main/hotkeys and src/main/modules/hotkeys.ts cover every rule with a fake `globalShortcut`; this
// spec shows that the module is wired into a real app and that a page sees what became of the hotkeys.
//
// A key press cannot be made from Playwright, and a real global shortcut would also fire from whatever
// else runs on the machine (a conflict with another program is a state of the developer's desktop,
// not of the test). So the test build replaces `globalShortcut` with the `hotkeys` seam of TEST-02:
// `seams.hotkeys.trigger(id)` runs the callback that the manager registered, `registered()` lists what
// it registered, and `conflicts` in the test config are combinations that "another program" holds.
// What this spec does not cover is the operating system's side: a press that reaches Electron, and a
// real conflict. Those are the manual matrix of CAP-14, and the checks with real Electron processes on
// Windows 11 that src/main/hotkeys/manager.ts and src/main/hotkeys/instance.ts record.
//
// The seam names its hotkeys `start-stop`, `pause`, `marker` and `show-hide`.
//
// The pages that this suite reads from are the ones of today: no Settings view yet (UI-10), so a page
// asks `window.keyrec.hotkeys` and `window.keyrec.settings` directly, which is what that view will do.
// The recording machine (CAP-09) does not exist yet either, so a recording hotkey is seen in the log of
// the app, where the manager says that it was pressed.

/** What `window.keyrec.hotkeys` answers (src/shared/ipc/hotkeys.ts). */
interface Entry {
  readonly accelerator: string
  readonly state: string
}

interface Snapshot {
  readonly platform: string
  readonly hotkeys: Readonly<
    Record<'startStop' | 'pause' | 'marker' | 'micMute' | 'showHide', Entry>
  >
  readonly suspended: boolean
  readonly notes: readonly string[]
}

/** The part of `window.keyrec` that this spec uses. */
interface Keyrec {
  hotkeys: {
    status(): Promise<Snapshot>
    recheck(): Promise<Snapshot>
    suspend(): Promise<Snapshot>
    resume(): Promise<Snapshot>
    onChanged(listener: (snapshot: Snapshot) => void): () => void
  }
  settings: {
    get(): Promise<{ hotkeys: Readonly<Record<string, string>> }>
    set(patch: { hotkeys: Record<string, string> }): Promise<unknown>
  }
}

/** The handle of a test build: the window manager of src/main/windows/popup.ts. */
interface PopupHandle {
  hide(): void
  isVisible(): boolean
}

const { startStop, pause, marker, micMute, showHide } = DEFAULT_HOTKEYS
// The order of registration, Mute mic (DESIGN_SPEC 4.4, Ctrl+Shift+U) included.
const DEFAULTS = [startStop, pause, marker, micMute, showHide]
const REBOUND = 'CommandOrControl+Alt+P'

function status(page: Page): Promise<Snapshot> {
  return page.evaluate(() => (Reflect.get(window, 'keyrec') as Keyrec).hotkeys.status())
}

function recheck(page: Page): Promise<Snapshot> {
  return page.evaluate(() => (Reflect.get(window, 'keyrec') as Keyrec).hotkeys.recheck())
}

function suspend(page: Page): Promise<Snapshot> {
  return page.evaluate(() => (Reflect.get(window, 'keyrec') as Keyrec).hotkeys.suspend())
}

function resume(page: Page): Promise<Snapshot> {
  return page.evaluate(() => (Reflect.get(window, 'keyrec') as Keyrec).hotkeys.resume())
}

function savedHotkeys(page: Page): Promise<Readonly<Record<string, string>>> {
  return page.evaluate(
    async () => (await (Reflect.get(window, 'keyrec') as Keyrec).settings.get()).hotkeys,
  )
}

/** Saves a hotkey the way the Settings view will. Answers `null`, or the message of the refusal. */
function rebind(page: Page, hotkeys: Record<string, string>): Promise<string | null> {
  return page.evaluate(async (change) => {
    try {
      await (Reflect.get(window, 'keyrec') as Keyrec).settings.set({ hotkeys: change })
      return null
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }, hotkeys)
}

/** Starts to collect what `hotkeys.onChanged` delivers to the page. */
function listenForChanges(page: Page): Promise<void> {
  return page.evaluate(() => {
    const heard: Snapshot[] = []
    Reflect.set(window, '__hotkeyChanges', heard)
    ;(Reflect.get(window, 'keyrec') as Keyrec).hotkeys.onChanged((snapshot) => {
      heard.push(snapshot)
    })
  })
}

function changesHeard(page: Page): Promise<Snapshot[]> {
  return page.evaluate(() => Reflect.get(window, '__hotkeyChanges') as Snapshot[])
}

function hidePopup(app: ElectronApplication): Promise<void> {
  return app.evaluate(() => {
    ;(Reflect.get(globalThis, '__keyrecTestPopup') as PopupHandle).hide()
  })
}

/** Every window of the app, shown or not: `app.windows()` does not list the pop-up while it is hidden. */
function windowCount(app: ElectronApplication): Promise<number> {
  return app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
}

function isVisible(app: ElectronApplication): Promise<boolean> {
  return app.evaluate(() =>
    (Reflect.get(globalThis, '__keyrecTestPopup') as PopupHandle).isVisible(),
  )
}

/** The actions that the manager has logged as pressed, in order. The log is a line of JSON per record. */
async function pressedActions(userDataDir: string): Promise<string[]> {
  const text = await readFile(join(userDataDir, 'logs', 'keyrec.log'), 'utf8').catch(() => '')
  return text.split('\n').flatMap((line) => {
    try {
      const record = JSON.parse(line) as { msg?: string; data?: { action?: string } }
      const action = record.data?.action
      return record.msg === 'A global hotkey was pressed' && action !== undefined ? [action] : []
    } catch {
      return []
    }
  })
}

test.describe('HK-01: the default hotkeys', () => {
  test('are registered when the app starts, and the page is told that they work', async ({
    seams,
    popup,
  }) => {
    await expect.poll(() => seams.hotkeys.registered()).toEqual(DEFAULTS)

    const snapshot = await status(popup)
    expect(snapshot.hotkeys).toEqual({
      startStop: { accelerator: startStop, state: 'registered' },
      pause: { accelerator: pause, state: 'registered' },
      marker: { accelerator: marker, state: 'registered' },
      micMute: { accelerator: micMute, state: 'registered' },
      showHide: { accelerator: showHide, state: 'registered' },
    })
    expect(snapshot).toMatchObject({ suspended: false, notes: [] })
    expect(startStop).toBe('CommandOrControl+Shift+R')
  })
})

test.describe('HK-02: the hotkeys work while the pop-up is hidden', () => {
  test('Show/Hide brings a hidden pop-up back and sends a shown one away', async ({
    app,
    seams,
  }) => {
    await expect.poll(() => seams.hotkeys.registered()).toHaveLength(DEFAULTS.length)
    await hidePopup(app)
    await expect.poll(() => isVisible(app)).toBe(false)

    expect(await seams.hotkeys.trigger('show-hide')).toMatchObject({ delivered: true })
    await expect.poll(() => isVisible(app), { message: 'the pop-up is shown' }).toBe(true)

    expect(await seams.hotkeys.trigger('show-hide')).toMatchObject({ delivered: true })
    await expect.poll(() => isVisible(app), { message: 'the pop-up is hidden' }).toBe(false)
  })

  test('Start/Stop, Pause and Marker are pressed with no window at all, and each is logged as its action', async ({
    app,
    seams,
    userDataDir,
  }) => {
    await expect.poll(() => seams.hotkeys.registered()).toHaveLength(DEFAULTS.length)
    await hidePopup(app)
    await expect.poll(() => isVisible(app)).toBe(false)

    // Pause and Marker act on a recording, and with none they do nothing: the pop-up stays hidden.
    for (const id of ['pause', 'marker']) {
      expect(await seams.hotkeys.trigger(id)).toMatchObject({ delivered: true })
    }
    await expect
      .poll(() => pressedActions(userDataDir), { message: 'the manager logs each press' })
      .toEqual(['pause', 'marker'])
    expect(await isVisible(app)).toBe(false)

    // Start/Stop starts one, and the state it leads to (the countdown, or Error when the start fails)
    // shows the pop-up by itself (revealOnEnter), so its visibility is not checked here.
    expect(await seams.hotkeys.trigger('start-stop')).toMatchObject({ delivered: true })
    await expect
      .poll(() => pressedActions(userDataDir), { message: 'the manager logs each press' })
      .toEqual(['pause', 'marker', 'startStop'])
  })
})

test.describe('HK-03: a conflict is surfaced to the settings', () => {
  test.use({ testConfig: { hotkeys: { conflicts: [marker] } } })

  test('shows that another program holds a combination, and keeps the setting', async ({
    seams,
    popup,
  }) => {
    await expect.poll(() => seams.hotkeys.registered()).toHaveLength(DEFAULTS.length - 1)

    const snapshot = await status(popup)
    expect(snapshot.hotkeys.marker).toEqual({ accelerator: marker, state: 'conflict' })
    expect(snapshot.hotkeys.startStop.state).toBe('registered')
    expect(snapshot.hotkeys.pause.state).toBe('registered')
    expect(snapshot.hotkeys.showHide.state).toBe('registered')
    expect((await savedHotkeys(popup)).marker).toBe(marker)
    expect(await seams.hotkeys.registered()).toEqual([startStop, pause, micMute, showHide])
    // Nothing runs for a hotkey that the system did not give.
    expect(await seams.hotkeys.trigger('marker')).toMatchObject({
      delivered: false,
      reason: 'not-registered',
    })
  })
})

test.describe('HK-03: a conflict found while rebinding', () => {
  test('is told to the page as it happens, and is gone after the other program lets go', async ({
    seams,
    popup,
  }) => {
    await expect.poll(() => seams.hotkeys.registered()).toHaveLength(DEFAULTS.length)
    await listenForChanges(popup)
    await seams.hotkeys.setConflicts([REBOUND])

    // The settings take it, and the system does not.
    expect(await rebind(popup, { pause: REBOUND })).toBeNull()

    const taken = await status(popup)
    expect(taken.hotkeys.pause).toEqual({ accelerator: REBOUND, state: 'conflict' })
    expect((await savedHotkeys(popup)).pause).toBe(REBOUND)
    await expect
      .poll(async () => (await changesHeard(popup)).at(-1)?.hotkeys.pause.state, {
        message: 'the page hears hotkeys.changed',
      })
      .toBe('conflict')
    // The old combination was let go, so it does nothing any more.
    expect(await seams.hotkeys.trigger('pause')).toMatchObject({ delivered: false })

    await seams.hotkeys.setConflicts([])
    expect((await recheck(popup)).hotkeys.pause.state).toBe('registered')
    await expect.poll(() => seams.hotkeys.registered()).toContain(REBOUND)
    await expect
      .poll(async () => (await changesHeard(popup)).at(-1)?.hotkeys.pause.state)
      .toBe('registered')
  })
})

test.describe('HK-04: a rebinding', () => {
  test('is registered at once, with the old combination let go, and survives a relaunch', async ({
    seams,
    popup,
    relaunch,
  }) => {
    await expect.poll(() => seams.hotkeys.registered()).toHaveLength(DEFAULTS.length)

    expect(await rebind(popup, { pause: REBOUND })).toBeNull()

    await expect
      .poll(() => seams.hotkeys.registered())
      .toEqual([startStop, marker, micMute, showHide, REBOUND])
    expect((await status(popup)).hotkeys.pause).toEqual({
      accelerator: REBOUND,
      state: 'registered',
    })
    // By the new combination, the action is still Pause.
    expect(await seams.hotkeys.trigger(REBOUND)).toMatchObject({ delivered: true })
    expect(await seams.hotkeys.trigger(pause)).toMatchObject({ delivered: false })

    const again = await relaunch()

    await expect
      .poll(() => seams.hotkeys.registered())
      .toEqual([startStop, REBOUND, marker, micMute, showHide])
    expect((await savedHotkeys(again.popup)).pause).toBe(REBOUND)
    expect((await status(again.popup)).hotkeys.pause).toEqual({
      accelerator: REBOUND,
      state: 'registered',
    })
  })

  test('can swap two hotkeys in one change', async ({ seams, popup }) => {
    await expect.poll(() => seams.hotkeys.registered()).toHaveLength(DEFAULTS.length)

    expect(await rebind(popup, { startStop: pause, pause: startStop })).toBeNull()

    const { hotkeys } = await status(popup)
    expect(hotkeys.startStop).toEqual({ accelerator: pause, state: 'registered' })
    expect(hotkeys.pause).toEqual({ accelerator: startStop, state: 'registered' })
  })
})

test.describe('HK-05: all hotkeys are unregistered on quit', () => {
  test('before any other module is disposed, at will-quit', async ({ app, seams, workDir }) => {
    await expect.poll(() => seams.hotkeys.registered()).toEqual(DEFAULTS)
    const file = join(workDir, 'hotkeys-at-quit.json')
    // Two listeners around the one of the hotkeys module, which is added in the `start` phase: this one
    // is first on the list and sees what is registered, and the other is last and sees what is left.
    // The seam is still there at that moment (it is the last module to be disposed), so it can say.
    await app.evaluate(({ app: electronApp }, target) => {
      const fs = process.getBuiltinModule('node:fs')
      const seen: Record<string, unknown> = {}
      const note = (name: string): void => {
        seen[name] = globalThis.__keyrecTest?.hotkeys?.registered() ?? null
        fs.writeFileSync(target, JSON.stringify(seen))
      }
      electronApp.prependListener('will-quit', () => {
        note('before')
      })
      electronApp.on('will-quit', () => {
        note('after')
      })
    }, file)

    await app.close()

    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ before: DEFAULTS, after: [] })
  })
})

test.describe('HK-06: a combination that cannot be had is refused', () => {
  test('one that is not an accelerator is turned away before it reaches the manager', async ({
    seams,
    popup,
  }) => {
    await expect.poll(() => seams.hotkeys.registered()).toHaveLength(DEFAULTS.length)

    expect(await rebind(popup, { pause: 'Nope' })).toContain('IPC_E_PAYLOAD')
    expect(await rebind(popup, { pause: 'R' })).toContain('IPC_E_PAYLOAD')
    expect(await rebind(popup, { cancel: 'CommandOrControl+Shift+Backspace' })).toContain(
      'IPC_E_PAYLOAD',
    )

    expect(await seams.hotkeys.registered()).toEqual(DEFAULTS)
    expect((await savedHotkeys(popup)).pause).toBe(pause)
  })

  test('one that another action already has, however it is written, is refused by the settings', async ({
    seams,
    popup,
  }) => {
    await expect.poll(() => seams.hotkeys.registered()).toHaveLength(DEFAULTS.length)

    // `CmdOrCtrl` is `CommandOrControl`: one combination, two spellings.
    const refusal = await rebind(popup, { pause: 'cmdorctrl+shift+r' })

    expect(refusal).toContain('STO_E_SETTINGS_INVALID')
    expect(refusal).toContain('hotkeys.pause')
    expect(await seams.hotkeys.registered()).toEqual(DEFAULTS)
    expect((await status(popup)).hotkeys.pause.state).toBe('registered')
  })

  test('one that is the same key press as another by a rule that only the system knows is saved, and shown as a duplicate', async ({
    seams,
    popup,
  }) => {
    await expect.poll(() => seams.hotkeys.registered()).toHaveLength(DEFAULTS.length)

    // The settings keep `Control` and `CommandOrControl` apart, because on a Mac they are two keys. On
    // Windows and Linux they are one, and only registering it can tell.
    expect(await rebind(popup, { pause: 'Control+Shift+R' })).toBeNull()

    const { hotkeys } = await status(popup)
    expect(hotkeys.pause).toEqual({
      accelerator: 'Control+Shift+R',
      state: process.platform === 'darwin' ? 'registered' : 'duplicate',
    })
    expect(hotkeys.startStop.state).toBe('registered')
  })
})

test.describe('typing a new combination', () => {
  test('turns the hotkeys off for the field and on again, and registers what was saved in between', async ({
    seams,
    popup,
  }) => {
    await expect.poll(() => seams.hotkeys.registered()).toHaveLength(DEFAULTS.length)

    expect(await suspend(popup)).toMatchObject({ suspended: true })
    expect(await seams.hotkeys.suspended()).toBe(true)
    // A combination that is registered reaches nothing while the field listens for it.
    expect(await seams.hotkeys.trigger('start-stop')).toMatchObject({
      delivered: false,
      reason: 'suspended',
    })

    expect(await rebind(popup, { marker: 'CommandOrControl+Alt+M' })).toBeNull()
    expect((await status(popup)).hotkeys.marker).toEqual({
      accelerator: 'CommandOrControl+Alt+M',
      state: 'inactive',
    })

    expect(await resume(popup)).toMatchObject({
      suspended: false,
      hotkeys: { marker: { accelerator: 'CommandOrControl+Alt+M', state: 'registered' } },
    })
    expect(await seams.hotkeys.suspended()).toBe(false)
    expect(await seams.hotkeys.trigger('CommandOrControl+Alt+M')).toMatchObject({ delivered: true })
    expect(await seams.hotkeys.trigger('start-stop')).toMatchObject({ delivered: true })
  })
})

test.describe('FR-11: a second copy of the app', () => {
  test('leaves at once and makes the first copy show its pop-up', async ({
    app,
    seams,
    userDataDir,
  }) => {
    await expect.poll(() => seams.hotkeys.registered()).toHaveLength(DEFAULTS.length)
    await hidePopup(app)
    await expect.poll(() => isVisible(app)).toBe(false)
    const executable = await app.evaluate(() => process.execPath)
    const windowsBefore = await windowCount(app)

    // The same profile, which is what the lock is for, and no test seams: a copy as a person starts it.
    // On Linux Playwright starts the first one without the Chromium sandbox, which a CI runner cannot
    // give (playwright.config.ts), and the second needs the same.
    const sandbox = process.platform !== 'linux' || process.env.KEYREC_E2E_SANDBOX === '1'
    const second = spawn(
      executable,
      [appDir, `--user-data-dir=${userDataDir}`, ...(sandbox ? [] : ['--no-sandbox'])],
      { env: launchEnv(), stdio: 'ignore', windowsHide: true },
    )
    const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
      (resolve, reject) => {
        const timer = setTimeout(() => {
          second.kill('SIGKILL')
          reject(new Error('the second copy was still running after 30 seconds'))
        }, 30_000)
        second.once('error', reject)
        second.once('exit', (code, signal) => {
          clearTimeout(timer)
          resolve({ code, signal })
        })
      },
    )

    expect(exit).toEqual({ code: 0, signal: null })
    await expect
      .poll(() => isVisible(app), { message: 'the first copy shows its pop-up for the second' })
      .toBe(true)
    // No second window, and nothing was taken from the first copy.
    expect(await windowCount(app)).toBe(windowsBefore)
    expect(await seams.hotkeys.registered()).toEqual(DEFAULTS)
  })
})
