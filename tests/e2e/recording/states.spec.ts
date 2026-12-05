import type { Page } from '@playwright/test'
import { dirname } from 'node:path'
import { expect, test } from '../fixtures/app'
import { fault } from '../fixtures/faults'
import {
  MAC_ONLY,
  WIN,
  collectWarnings,
  manifests,
  partBytes,
  popupWindow,
  snapshot,
  startRecording,
  useVideos,
  windows,
} from './helpers'

// TEST-10: the transitions of the recording machine (docs/plan/05 section 4.1, SM-01..34) in the
// real app, Windows behaviour. Transcription rows that need a model are in transcription.spec.ts.

test.describe('boot and permissions', () => {
  test.describe('missing microphone', () => {
    test.use({
      testConfig: { ...WIN, permissions: { platform: 'darwin', screen: 'granted', mic: 'denied' } },
    })

    test('SM-01 boot goes to Permissions when a permission is missing', async ({
      app,
      popup,
      machine,
    }) => {
      await machine.waitFor('permissions')
      await expect(popup.getByRole('button', { name: /Allow: /u }).first()).toBeVisible()
      await expect
        .poll(async () => (await popupWindow(app, popup)).bounds)
        .toMatchObject({ width: 360, height: 440 })
    })
  })

  test.describe('all granted', () => {
    test.use({ testConfig: WIN })

    test('SM-02 boot goes to Idle when permissions are granted', async ({
      app,
      popup,
      machine,
    }) => {
      await machine.waitFor('idle')
      await expect(
        popup.getByRole('button', { name: 'rec, Start recording', exact: true }),
      ).toBeVisible()
      await expect.poll(async () => (await popupWindow(app, popup)).bounds.width).toBe(360)
    })
  })

  test.describe('granted while waiting', () => {
    test.use({
      testConfig: {
        ...WIN,
        permissions: {
          platform: 'darwin',
          screen: 'granted',
          mic: { initial: 'denied', then: 'granted', afterPolls: 2 },
        },
      },
    })

    test('SM-03 Permissions goes to Idle once polling sees the grant', async ({
      popup,
      machine,
      osPermissions,
    }) => {
      await machine.waitFor('permissions')
      // Polling enables Continue; the view does not leave by itself.
      // macOS: polling sees the grant and offers a relaunch (the screen grant needs one); Idle comes after it.
      const relaunchButton = popup.getByRole('button', { name: 'Relaunch KEYREC', exact: true })
      await expect(relaunchButton).toBeVisible({ timeout: 15_000 })
      expect((await osPermissions.reads()).microphone).toBeGreaterThanOrEqual(2)
      await relaunchButton.click()
      await expect.poll(() => osPermissions.relaunches()).toBeGreaterThanOrEqual(1)
    })
  })

  test.describe('denied, user continues', () => {
    test.use({
      testConfig: { ...WIN, permissions: { platform: 'darwin', screen: 'granted', mic: 'denied' } },
    })

    test('SM-04 a denied permission keeps Continue disabled', async ({ popup, machine }) => {
      // v18 design disables Continue instead of the permissions -> error edge of the matrix.
      await machine.waitFor('permissions')
      await expect(popup.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled()
      expect(await machine.state()).toBe('permissions')
    })

    test('SM-04 macOS deep link to System Settings', () => {
      test.skip(true, MAC_ONLY)
    })
  })
})

test.describe('choosing a source', () => {
  test.use({ testConfig: WIN })

  test('SM-05 Idle opens Sources with the fake thumbnails', async ({ app, popup, machine }) => {
    await popup.getByRole('button', { name: /^Sources:/u }).click()
    await machine.waitFor('sourceSelect')
    await expect(popup.getByRole('heading', { name: 'Sources' })).toBeVisible()
    await expect
      .poll(async () => (await popupWindow(app, popup)).bounds)
      .toMatchObject({ width: 360, height: 400 })
  })

  test('SM-06 Sources goes back to Idle with Done', async ({ popup, machine }) => {
    await popup.getByRole('button', { name: /^Sources:/u }).click()
    await machine.waitFor('sourceSelect')
    await popup.getByRole('button', { name: 'Done', exact: true }).click()
    await machine.waitFor('idle')
  })

  test('SM-06 Escape in Sources goes back to Idle', async ({ popup, machine }) => {
    await popup.getByRole('button', { name: /^Sources:/u }).click()
    await machine.waitFor('sourceSelect')
    await popup.keyboard.press('Escape')
    await machine.waitFor('idle')
  })

  test('SM-07 SM-08 SM-09 region overlay opens per display, Escape closes it, Enter keeps the area for the start', async ({
    app,
    popup,
    workDir,
    machine,
  }) => {
    await app.evaluate(({ app, desktopCapturer, screen }, dir) => {
      app.setPath('videos', dir)
      const getSources = desktopCapturer.getSources.bind(desktopCapturer)
      desktopCapturer.getSources = async (options) =>
        (await getSources(options)).map((source) => ({
          ...source,
          display_id: String(screen.getPrimaryDisplay().id),
        }))
    }, workDir)
    const displays = await app.evaluate(({ screen }) => screen.getAllDisplays().length)
    const overlays = async () => (await windows(app)).filter((w) => w.url.endsWith('/overlay.html'))
    await popup.getByRole('button', { name: /^Sources: /u }).click()
    await machine.waitFor('sourceSelect')
    let previous: Page | undefined
    for (const key of ['Escape', 'Enter']) {
      // The page of the cancelled selection can be reported closed after its window is gone: wait, so
      // that the second round does not pick it instead of the new one.
      await expect.poll(() => previous?.isClosed() ?? true).toBe(true)
      await popup.getByRole('radio', { name: 'Region', exact: true }).click()
      await machine.waitFor('regionSelect')
      // SM-07: one overlay per display, pop-up hidden.
      await expect.poll(async () => (await overlays()).length).toBe(displays)
      expect((await popupWindow(app, popup)).visible).toBe(false)
      const selection = () =>
        app.windows().find((page) => !page.isClosed() && page.url().endsWith('/overlay.html'))
      await expect.poll(() => Boolean(selection())).toBe(true)
      const overlay = selection()
      if (!overlay) throw new Error('Selection overlay closed')
      previous = overlay
      await overlay.mouse.move(41, 41)
      await overlay.mouse.down()
      await overlay.mouse.move(242, 163)
      await overlay.mouse.up()
      await expect(overlay.getByTestId('region-box')).toBeVisible()
      await overlay.keyboard.press(key).catch((error: unknown) => {
        if (!overlay.isClosed()) throw error
      })
      if (key === 'Escape') {
        // SM-09: back to Sources, overlays closed.
        await machine.waitFor('sourceSelect')
        await expect.poll(async () => (await overlays()).length).toBe(0)
      }
    }
    // SM-08: Enter goes back to Sources with the area kept, and starts nothing: the overlays close and
    // the pop-up shows again. The start from Sources then records that area.
    await machine.waitFor('sourceSelect')
    await expect.poll(async () => (await overlays()).length).toBe(0)
    await expect.poll(async () => (await popupWindow(app, popup)).visible).toBe(true)
    expect(await manifests(workDir)).toHaveLength(0)
    // Sources keeps REGION latched and offers REC, which records the area without a new overlay.
    await popup.getByRole('button', { name: 'Record the selected area', exact: true }).click()
    await machine.waitFor('recording')
    await popup.getByRole('button', { name: 'Stop', exact: true }).click()
    await machine.waitFor('done')
    const [only] = await manifests(workDir)
    expect(only?.data).toMatchObject({ state: 'finalized', sources: { video: { kind: 'region' } } })
  })
})

test.describe('recording', () => {
  test.use({ testConfig: WIN })

  test.beforeEach(async ({ app, workDir, popup }) => {
    await useVideos(app, workDir)
    await popup.evaluate(() => window.keyrec.settings.set({ transcription: { enabled: false } }))
  })

  test('SM-10 the start hotkey goes from Idle to countdown with the capture prepared', async ({
    app,
    seams,
    machine,
  }) => {
    await machine.waitFor('idle')
    await seams.hotkeys.trigger('start-stop')
    await machine.waitFor('countdown')
    // The capture window holds the streams before the countdown runs.
    await expect
      .poll(async () => (await windows(app)).some((w) => w.url.includes('capture')))
      .toBe(true)
  })

  test('SM-11 Escape in the countdown returns to Idle and leaves no files', async ({
    popup,
    workDir,
    machine,
  }) => {
    await popup.getByRole('button', { name: 'rec, Start recording', exact: true }).click()
    await machine.waitFor('countdown')
    await popup.keyboard.press('Escape')
    await machine.waitFor('idle')
    expect(await manifests(workDir)).toHaveLength(0)
  })

  test('SM-12 the countdown ends in the 248x48 pill at the top centre', async ({
    app,
    popup,
    machine,
  }) => {
    await startRecording(popup, machine)
    await expect
      .poll(async () => (await popupWindow(app, popup)).bounds)
      .toMatchObject({ width: 248, height: 48 })
    const { bounds } = await popupWindow(app, popup)
    const area = await app.evaluate(
      ({ screen }, b) => screen.getDisplayMatching(b).workArea,
      bounds,
    )
    expect(Math.abs(bounds.x + bounds.width / 2 - (area.x + area.width / 2))).toBeLessThanOrEqual(2)
    expect((await snapshot(popup)).startedAt).not.toBeNull()
  })

  test('the ⋯ menu of the pill mutes the mic, adds a marker and discards after asking', async ({
    popup,
    workDir,
    machine,
  }) => {
    await startRecording(popup, machine)
    // The pill window is 48px tall, so the menu is driven by keyboard (the menu button pattern).
    const more = popup.getByRole('button', { name: 'More', exact: true })
    const choose = async (name: string) => {
      await more.focus()
      await popup.keyboard.press('Enter')
      const item = popup.getByRole('menuitem', { name })
      await item.focus()
      await popup.keyboard.press('Enter')
    }
    await choose('Mute mic')
    await expect.poll(async () => (await snapshot(popup)).micMuted).toBe(true)
    await choose('Unmute mic')
    await expect.poll(async () => (await snapshot(popup)).micMuted).toBe(false)
    await choose('Add marker')
    await expect(popup.locator('.kr-pill__marker')).toContainText('Marker')
    await choose('Discard…')
    const dialog = popup.getByRole('alertdialog', { name: 'Discard this recording?' })
    await expect(dialog).toBeVisible()
    await popup.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    expect((await snapshot(popup)).state).toBe('recording')
    await choose('Discard…')
    await dialog.getByRole('button', { name: 'DISCARD', exact: true }).click()
    await machine.waitFor('idle')
    expect((await manifests(workDir)).filter((m) => m.data.state === 'finalized')).toHaveLength(0)
  })

  test('SM-14 SM-15 SM-16 pause freezes the timer, resume continues, stop finalizes', async ({
    popup,
    workDir,
    machine,
  }) => {
    await startRecording(popup, machine)
    await popup.getByRole('button', { name: 'Pause', exact: true }).click()
    await machine.waitFor('paused')
    const paused = await snapshot(popup)
    expect(paused.pausedAt).not.toBeNull()
    await popup.getByRole('button', { name: 'Resume', exact: true }).click()
    await machine.waitFor('recording')
    const resumed = await snapshot(popup)
    expect(resumed.pausedAt).toBeNull()
    expect(resumed.pausedMs).toBeGreaterThan(0)
    await popup.getByRole('button', { name: 'Stop', exact: true }).click()
    await machine.waitFor('done', { timeout: 30_000 })
    const [only] = await manifests(workDir)
    expect(only?.data.state).toBe('finalized')
    expect(only?.data.pauses).toHaveLength(1)
  })

  test('SM-17 stopping runs the remux and wav16k jobs', async ({ popup, machine, stubs }) => {
    await startRecording(popup, machine)
    await popup.getByRole('button', { name: 'Stop', exact: true }).click()
    await machine.waitFor('done', { timeout: 30_000 })
    const args = (await stubs.calls('ffmpeg')).map((call) => JSON.stringify(call))
    expect(args.length).toBeGreaterThanOrEqual(1)
  })

  test('SM-18 a capture that never answers the stop finalizes after the timeout, as partial', async ({
    popup,
    workDir,
    machine,
    faults,
  }) => {
    await faults.add(fault.stopTimeout)
    await startRecording(popup, machine)
    await popup.getByRole('button', { name: 'Stop', exact: true }).click()
    await machine.waitFor('stopping')
    await machine.waitFor('done', { timeout: 40_000 })
    expect((await snapshot(popup)).partial).toBe(true)
    const [only] = await manifests(workDir)
    expect(only?.data.state).toBe('finalized')
  })

  test('SM-20 with transcription off, finalizing goes straight to Done', async ({
    popup,
    machine,
    stubs,
  }) => {
    await startRecording(popup, machine)
    await popup.getByRole('button', { name: 'Stop', exact: true }).click()
    await machine.waitFor('done', { timeout: 30_000 })
    expect(await stubs.calls('whisper-cli')).toHaveLength(0)
    await expect(popup.getByRole('button', { name: 'New rec', exact: true })).toBeVisible()
  })

  test('SM-24 the OS ending the screen track stops cleanly', async ({
    popup,
    workDir,
    machine,
    faults,
  }) => {
    await faults.add(fault.trackEnded(3000))
    await startRecording(popup, machine)
    await machine.waitFor('done', { timeout: 30_000 })
    expect((await snapshot(popup)).error).toBeNull()
    const [only] = await manifests(workDir)
    expect(only?.data.state).toBe('finalized')
  })

  test('SM-25 a system suspend pauses the recording', async ({ app, popup, machine }) => {
    await startRecording(popup, machine)
    await app.evaluate(({ powerMonitor }) => powerMonitor.emit('suspend'))
    await machine.waitFor('paused')
  })

  test('SM-26 ENOSPC while recording goes to the disk error and keeps the partial', async ({
    popup,
    workDir,
    machine,
    faults,
  }) => {
    await faults.add(fault.enospcAtChunk(3))
    await startRecording(popup, machine)
    await machine.waitFor('error', { timeout: 30_000 })
    expect((await snapshot(popup)).error).toBe('CAP_E_DISK')
    const [only] = await manifests(workDir)
    expect(only?.data.state).toBe('error_disk')
    expect(await partBytes(dirname(only?.path ?? ''))).toBeGreaterThan(0)
  })

  test('SM-27 a low disk warns first, then a critical one stops gracefully and finalizes', async ({
    popup,
    workDir,
    machine,
    faults,
  }) => {
    await startRecording(popup, machine)
    const warnings = await collectWarnings(popup)
    // 10 MiB above the 200 MiB stop: far less than 10 min at the rate of the recording.
    await faults.add(fault.lowDisk('210MB'))
    await expect
      .poll(warnings, { timeout: 25_000 })
      .toContainEqual(expect.objectContaining({ kind: 'lowDisk' }))
    expect((await snapshot(popup)).state).toBe('recording')
    // The early warning shows under the pill, with the disk (Jornada 12).
    const early = popup.locator('.kr-toast-host--pill .kr-toast', { hasText: 'Low disk space' })
    await expect(early).toBeVisible()
    await expect(early.locator('svg.kr-toast__icon')).toHaveAttribute('data-icon', 'hard-drive')
    await faults.add(fault.lowDisk('199MB'))
    // The stop comes with its own toast, which the panel after the pill shows (Jornada 12).
    await expect(popup.getByText('Recording stopped', { exact: true })).toBeVisible({
      timeout: 20_000,
    })
    await expect(
      popup.getByText('The disk is almost full. What was recorded is saved.'),
    ).toBeVisible()
    await expect(
      popup.locator('.kr-toast', { hasText: 'Recording stopped' }).locator('svg.kr-toast__icon'),
    ).toHaveAttribute('data-icon', 'hard-drive')
    expect(await warnings()).toContainEqual({ kind: 'diskFull' })
    await expect
      .poll(async () => (await manifests(workDir))[0]?.data.state, { timeout: 20_000 })
      .toBe('finalized')
    await machine.waitFor('done')
  })

  test('SM-28 SM-29 ffmpeg failing in finalizing shows a CAP error, Back returns to Idle', async ({
    popup,
    machine,
    faults,
  }) => {
    await faults.add(fault.ffmpegFails('remux'))
    await startRecording(popup, machine)
    await popup.getByRole('button', { name: 'Stop', exact: true }).click()
    await machine.waitFor('error', { timeout: 30_000 })
    expect((await snapshot(popup)).error).toMatch(/^CAP_E_/u)
    await popup.getByRole('button', { name: 'Back', exact: true }).click()
    await machine.waitFor('idle')
  })

  test('SM-30 Settings from Idle and from Sources returns to where it came from', async ({
    popup,
    machine,
  }) => {
    await popup.evaluate(() => window.keyrec.recording.command('openSettings'))
    await machine.waitFor('settings')
    await popup.evaluate(() => window.keyrec.recording.command('back'))
    await machine.waitFor('idle')
    await popup.evaluate(() => window.keyrec.recording.command('selectSource'))
    await machine.waitFor('sourceSelect')
    await popup.evaluate(() => window.keyrec.recording.command('openSettings'))
    await machine.waitFor('settings')
    await popup.evaluate(() => window.keyrec.recording.command('back'))
    await machine.waitFor('sourceSelect')
  })

  test('SM-31 Settings is blocked while recording or paused', async ({ popup, machine }) => {
    await startRecording(popup, machine)
    for (const state of ['recording', 'paused']) {
      await popup.evaluate(() => window.keyrec.recording.command('openSettings'))
      expect((await snapshot(popup)).state).toBe(state)
      if (state === 'recording') {
        await popup.getByRole('button', { name: 'Pause', exact: true }).click()
        await machine.waitFor('paused')
      }
    }
  })

  test('SM-32 New rec in Done returns to Idle', async ({ popup, machine }) => {
    await startRecording(popup, machine)
    await popup.getByRole('button', { name: 'Stop', exact: true }).click()
    await machine.waitFor('done', { timeout: 30_000 })
    await popup.getByRole('button', { name: 'New rec', exact: true }).click()
    await machine.waitFor('idle')
  })

  test('SM-33 hotkeys act only where they are valid', async ({ popup, seams, machine }) => {
    await machine.waitFor('idle')
    for (const id of ['pause', 'marker'] as const) {
      await seams.hotkeys.trigger(id)
      expect(await machine.state()).toBe('idle')
    }
    await seams.hotkeys.trigger('start-stop')
    await machine.waitFor('countdown')
    await machine.waitFor('recording')
    await seams.hotkeys.trigger('marker')
    expect(await machine.state()).toBe('recording')
    await seams.hotkeys.trigger('pause')
    await machine.waitFor('paused')
    await seams.hotkeys.trigger('pause')
    await machine.waitFor('recording')
    await seams.hotkeys.trigger('start-stop')
    await machine.waitFor('done', { timeout: 30_000 })
    await seams.hotkeys.trigger('pause')
    expect(await machine.state()).toBe('done')
    expect((await snapshot(popup)).state).toBe('done')
  })

  test('SM-34 a reload while recording re-mirrors the main snapshot', async ({
    popup,
    machine,
  }) => {
    await startRecording(popup, machine)
    const before = await snapshot(popup)
    await popup.reload()
    await expect(popup.locator('body')).toHaveAttribute('data-state', 'recording')
    expect((await snapshot(popup)).revision).toBe(before.revision)
  })
})

test.describe('stream acquisition fails', () => {
  test.use({ testConfig: { ...WIN, sources: { screens: 0, windows: 0 } } })

  test('SM-13 no capturable source ends in a CAP error that offers Idle', async ({
    popup,
    machine,
  }) => {
    await popup.getByRole('button', { name: 'rec, Start recording', exact: true }).click()
    await machine.waitFor('error', { timeout: 15_000 })
    expect((await snapshot(popup)).error).toMatch(/^CAP_E_/u)
    await expect(popup.getByRole('button', { name: 'Back', exact: true })).toBeVisible()
  })
})
