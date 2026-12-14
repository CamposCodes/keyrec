import { spawn } from 'node:child_process'
import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { PILL_OPEN_WIDTH } from '../../../src/main/windows/sizes'
import { appDir, launchEnv } from '../fixtures/build'
import { expect, test } from '../fixtures/app'
import { fault } from '../fixtures/faults'
import {
  MAC_ONLY,
  WIN,
  collectWarnings,
  manifests,
  partBytes,
  popupSize,
  snapshot,
  startRecording,
  useVideos,
  windows,
} from './helpers'

// TEST-10: the failure rows of docs/plan/05 section 4.2 (FR-01..13) for the recording flow, Windows
// behaviour. Transcription failures (FR-09, FR-10) are in transcription.spec.ts.

test.describe('FR-01 permission denied', () => {
  test.use({
    testConfig: { ...WIN, permissions: { platform: 'darwin', screen: 'granted', mic: 'denied' } },
  })

  test('FR-01 a denied microphone keeps the app in Permissions', async ({ popup, machine }) => {
    await machine.waitFor('permissions')
    await expect(popup.getByRole('button', { name: /Allow: /u }).first()).toBeVisible()
  })

  test('FR-01 a denied screen recording permission (macOS)', () => {
    test.skip(true, MAC_ONLY)
  })
})

test.describe('recording faults', () => {
  test.use({ testConfig: WIN })

  test.beforeEach(async ({ app, workDir, popup }) => {
    await useVideos(app, workDir)
    await popup.evaluate(() => window.keyrec.settings.set({ transcription: { enabled: false } }))
  })

  test('FR-02 a permission revoked mid-recording ends the recording cleanly', async ({
    popup,
    workDir,
    machine,
    faults,
  }) => {
    // Revoking the screen permission (or stopping the share) ends the screen track: `trackEnded`.
    await faults.add(fault.trackEnded(3000))
    await startRecording(popup, machine)
    await machine.waitFor('done', { timeout: 30_000 })
    const snap = await snapshot(popup)
    expect(snap.error).toBeNull()
    expect(snap.recordingId).not.toBeNull()
    expect((await manifests(workDir))[0]?.data.state).toBe('finalized')
  })

  test('FR-13 a microphone unplugged mid-recording warns under the pill and the recording goes on (02 section 4)', async ({
    app,
    popup,
    workDir,
    machine,
    faults,
  }) => {
    await faults.add(fault.micEnded(2000))
    await startRecording(popup, machine)
    const warnings = await collectWarnings(popup)
    await expect
      .poll(warnings, { timeout: 15_000 })
      .toContainEqual(expect.objectContaining({ kind: 'micDisconnected' }))
    // The warning shows right under the pill (Jornada 12), with the struck microphone, as wide as the
    // pill (DESIGN_SPEC 3.7; 392, the pill's controls are kept open by default since point 18): the
    // pill's window grows down while it is there. A warning stays until its ✕ is used, and then the
    // window goes back to 392x48.
    const toast = popup.locator('.kr-toast-host--pill .kr-toast', {
      hasText: 'Microphone disconnected',
    })
    await expect(toast).toBeVisible()
    await expect(toast.locator('svg.kr-toast__icon')).toHaveAttribute('data-icon', 'mic-off')
    await expect.poll(async () => (await popupSize(app))?.height ?? 0).toBeGreaterThan(48 + 12)
    expect((await popupSize(app))?.width).toBe(PILL_OPEN_WIDTH)
    await toast.getByRole('button', { name: 'Dismiss' }).click()
    await expect
      .poll(() => popupSize(app), { timeout: 10_000 })
      .toEqual({ width: PILL_OPEN_WIDTH, height: 48 })
    // Still recording, and still writing, after the microphone went away.
    const bytes = async () => (await manifests(workDir))[0]?.data.bytes ?? 0
    const before = await bytes()
    await expect.poll(bytes, { timeout: 15_000 }).toBeGreaterThan(before)
    expect((await snapshot(popup)).state).toBe('recording')
    await popup.getByRole('button', { name: 'Stop', exact: true }).click()
    await machine.waitFor('done', { timeout: 30_000 })
    expect((await snapshot(popup)).error).toBeNull()
    expect((await manifests(workDir))[0]?.data.state).toBe('finalized')
    // A warning about the recording that ran is gone once it is over.
    await expect(popup.getByText('Microphone disconnected')).toHaveCount(0)
  })

  test('FR-03 disk full at chunk N keeps the partial and shows the disk error', async ({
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

  test('FR-04 low disk preflight refuses to start', async ({ popup, workDir, faults }) => {
    await faults.add(fault.lowDisk('50MB'))
    await popup.getByRole('button', { name: 'rec, Start recording', exact: true }).click()
    // Back to a blocked Idle with the alert of Jornada 06 under the panel (DESIGN_SPEC 3.7).
    await expect.poll(async () => (await snapshot(popup)).error).toBe('CAP_E_DISK_LOW')
    expect((await snapshot(popup)).state).toBe('idle')
    const alert = popup.locator('.kr-toast-host--panel .kr-toast', {
      hasText: "Can't start recording",
    })
    await expect(alert).toBeVisible()
    await expect(alert.locator('button')).toHaveCount(0)
    expect(await manifests(workDir)).toHaveLength(0)
    await faults.remove('statfs')
    await expect.poll(async () => (await snapshot(popup)).error, { timeout: 10_000 }).toBeNull()
    await expect(alert).toHaveCount(0)
  })

  test('FR-05 a crash mid-recording is recovered on the next start', async ({
    app,
    popup,
    workDir,
    machine,
    relaunch,
  }) => {
    await startRecording(popup, machine)
    // Something to recover: the writer rewrites the manifest with the bytes on disk every 5 s. A kill
    // before the first chunk leaves an empty session, which recovery rightly skips.
    await expect
      .poll(async () => (await manifests(workDir))[0]?.data.bytes ?? 0, { timeout: 20_000 })
      .toBeGreaterThan(0)
    const child = app.process()
    child.kill('SIGKILL')
    await expect.poll(() => child.exitCode !== null || child.signalCode !== null).toBe(true)
    const next = await relaunch()
    await useVideos(next.app, workDir)
    await expect(next.popup.getByText('Recording recovered')).toBeVisible({ timeout: 30_000 })
    await expect
      .poll(async () => (await manifests(workDir))[0]?.data.state, { timeout: 30_000 })
      .not.toBe('recording')
  })

  test('FR-06 declining the recovery moves the partial to the trash', async ({
    app,
    popup,
    workDir,
    machine,
    relaunch,
    seams,
  }) => {
    await startRecording(popup, machine)
    await expect
      .poll(async () => (await manifests(workDir))[0]?.data.bytes ?? 0, { timeout: 20_000 })
      .toBeGreaterThan(0)
    const child = app.process()
    child.kill('SIGKILL')
    await expect.poll(() => child.exitCode !== null || child.signalCode !== null).toBe(true)
    const next = await relaunch()
    await useVideos(next.app, workDir)
    await expect(next.popup.getByText('Recording recovered')).toBeVisible({ timeout: 30_000 })
    // The notice draws Discard and Recover (Jornada 06); Discard sends the partial to the trash.
    await next.popup.locator('.kr-toast__text').click()
    // The shell seam records the trash instead of emptying the folder: the partial was asked for.
    // The toast sends the discard and goes away at once, so the trash is waited for.
    const [only] = await manifests(workDir)
    const session = basename(dirname(only?.path ?? ''))
    const trashedInSession = async () =>
      (await seams.shell.calls('trashItem'))
        .map((call) => String(call.args[0]))
        .filter((path) => basename(dirname(path)) === session)
        .map((path) => basename(path))
    await expect
      .poll(trashedInSession, { timeout: 15_000 })
      .toEqual(expect.arrayContaining(['video.part.webm', 'manifest.json']))
    await expect
      .poll(async () => (await next.popup.evaluate(() => window.keyrec.library.list({}))).items, {
        timeout: 15_000,
      })
      .toEqual([])
  })

  test('FR-07 a corrupt settings file is backed up and defaults load', async ({
    app,
    userDataDir,
    relaunch,
  }) => {
    await app.close()
    await writeFile(join(userDataDir, 'config.json'), '{ not json', 'utf8')
    const again = await relaunch()
    const settings = await again.popup.evaluate(() => window.keyrec.settings.get())
    expect(settings).toBeTruthy()
    expect(
      (await readdir(userDataDir)).some((name) => /^config\.corrupt-.*\.json$/u.test(name)),
    ).toBe(true)
  })

  test('FR-08 a recording whose files vanished is marked missing', async ({
    app,
    popup,
    workDir,
    machine,
    relaunch,
  }) => {
    await startRecording(popup, machine)
    await popup.getByRole('button', { name: 'Stop', exact: true }).click()
    await machine.waitFor('done', { timeout: 30_000 })
    const [only] = await manifests(workDir)
    if (!only) throw new Error('no recording')
    const folder = join(only.path, '..')
    await app.close()
    await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    const next = await relaunch()
    await useVideos(next.app, workDir)
    await expect
      .poll(
        async () => JSON.stringify(await next.popup.evaluate(() => window.keyrec.library.list())),
        { timeout: 20_000 },
      )
      .toContain('missing')
  })

  test('FR-11 a second instance focuses the first and opens no window', async ({
    app,
    userDataDir,
  }) => {
    // On the Linux runner the second instance ends on a signal (exit code null) under xvfb. Linux is
    // phase 2 (docs/plan/00-decisions.md): looked at again with the Linux build.
    test.skip(
      process.platform === 'linux',
      'Linux is phase 2: the second instance ends on a signal',
    )
    await expect.poll(async () => (await windows(app)).length).toBeGreaterThan(0)
    const before = (await windows(app)).length
    const executable = await app.evaluate(() => process.execPath)
    const second = spawn(executable, [appDir, `--user-data-dir=${userDataDir}`], {
      env: launchEnv(),
      stdio: 'ignore',
      windowsHide: true,
    })
    const code = await new Promise<number | null>((resolve, reject) => {
      second.once('error', reject)
      second.once('exit', resolve)
    })
    expect(code).toBe(0)
    expect((await windows(app)).length).toBe(before)
  })

  test('FR-12 a renderer error reaches the main log', async ({ app, popup }) => {
    const marker = `fr12-${String(Date.now())}`
    await popup.evaluate((text) => {
      setTimeout(() => {
        throw new Error(text)
      })
    }, marker)
    const logs = await app.evaluate(({ app }) => app.getPath('logs'))
    await expect
      .poll(async () => {
        let all = ''
        for (const name of await readdir(logs).catch(() => []))
          all += await readFile(join(logs, name), 'utf8').catch(() => '')
        return all.includes(marker)
      })
      .toBe(true)
  })
})
