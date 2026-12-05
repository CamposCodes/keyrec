import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {} from '../../../src/renderer/types/keyrec'
import { DEFAULT_HOTKEYS } from '../../../src/shared/settingsSchema'
import { expect, test } from '../fixtures/app'
import { windowsConfig } from '../transcription/helpers'

// TEST-11: the global hotkeys, HK-01 to HK-06 of docs/plan/05 section 4.4, through the `hotkeys`
// seam (an OS-level key press cannot be made from Playwright). tests/e2e/hotkeys.spec.ts (UI-09) goes
// deeper into each rule; this suite holds the user-visible path of each row.

const DEFAULTS = Object.values(DEFAULT_HOTKEYS)

test.use({ testConfig: windowsConfig('ok') })

test('HK-01: the default hotkeys are registered at start', async ({ seams, machine }) => {
  await machine.waitFor('idle')
  await expect
    .poll(async () => [...(await seams.hotkeys.registered())].sort())
    .toEqual([...DEFAULTS].sort())
})

test('HK-02: Start/Stop works while the pop-up is hidden', async ({ popup, seams, machine }) => {
  await machine.waitFor('idle')
  await popup.evaluate(() => window.keyrec.recording.command('hide'))
  await seams.hotkeys.trigger('start-stop')
  await machine.waitFor('countdown')
})

test.describe('conflict', () => {
  test.use({
    testConfig: { ...windowsConfig('ok'), hotkeys: { conflicts: [DEFAULT_HOTKEYS.marker] } },
  })

  test('HK-03: a hotkey another program holds is shown as a conflict in the settings', async ({
    popup,
    machine,
  }) => {
    await machine.waitFor('idle')
    const snapshot = await popup.evaluate(() => window.keyrec.hotkeys.status())
    expect(snapshot.hotkeys.marker.state).toBe('conflict')
    expect(snapshot.hotkeys.startStop.state).toBe('registered')
  })
})

test('HK-04: a rebinding is registered and survives a relaunch', async ({
  popup,
  seams,
  machine,
  relaunch,
}) => {
  await machine.waitFor('idle')
  await popup.evaluate(() =>
    window.keyrec.settings.set({ hotkeys: { pause: 'CommandOrControl+Alt+P' } }),
  )
  await expect.poll(() => seams.hotkeys.registered()).toContain('CommandOrControl+Alt+P')
  const second = await relaunch()
  expect((await second.popup.evaluate(() => window.keyrec.settings.get())).hotkeys.pause).toBe(
    'CommandOrControl+Alt+P',
  )
  await expect.poll(() => seams.hotkeys.registered()).toContain('CommandOrControl+Alt+P')
  expect(await seams.hotkeys.registered()).not.toContain(DEFAULT_HOTKEYS.pause)
})

test('HK-05: every hotkey is unregistered on quit', async ({ app, seams, workDir, machine }) => {
  await machine.waitFor('idle')
  await expect.poll(async () => (await seams.hotkeys.registered()).length).toBe(DEFAULTS.length)
  const file = join(workDir, 'hotkeys-after-quit.json')
  await app.evaluate(({ app: electronApp }, target) => {
    electronApp.on('will-quit', () => {
      const fs = process.getBuiltinModule('node:fs')
      fs.writeFileSync(
        target,
        JSON.stringify(globalThis.__keyrecTest?.hotkeys?.registered() ?? null),
      )
    })
  }, file)
  await app.close()
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual([])
})

test('HK-06: an invalid combination is refused and the old one stays', async ({
  popup,
  machine,
}) => {
  await machine.waitFor('idle')
  const error = await popup.evaluate(() =>
    window.keyrec.settings
      .set({ hotkeys: { marker: 'Ctrl+Nope+' } })
      .then(() => '')
      .catch((err: unknown) => String(err)),
  )
  expect(error).not.toBe('')
  expect((await popup.evaluate(() => window.keyrec.settings.get())).hotkeys.marker).toBe(
    DEFAULT_HOTKEYS.marker,
  )
})
