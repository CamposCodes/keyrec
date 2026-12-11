import { glob, readFile, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { fault } from './fixtures/faults'
import { expect, test } from './fixtures/app'

test.use({
  testConfig: {
    sources: { screens: 1, windows: 0 },
    permissions: { platform: 'win32', screen: 'granted', mic: 'granted' },
    capabilities: { platform: 'win32' },
    binaries: { ffmpeg: 'ok', ffprobe: 'ok' },
  },
})

test('Escape releases the prepared capture without creating a recording', async ({
  app,
  popup,
  workDir,
  machine,
}) => {
  await app.evaluate(({ app }, dir) => {
    app.setPath('videos', dir)
  }, workDir)
  await popup.getByRole('button', { name: 'rec, Start recording', exact: true }).click()
  await machine.waitFor('countdown')
  await popup.keyboard.press('Escape')
  await machine.waitFor('idle')
  for await (const manifest of glob('**/manifest.json', { cwd: join(workDir, 'KEYREC') }))
    throw new Error('Unexpected session: ' + manifest)
})

test('records the synthetic source from the popup and finalizes both tracks', async ({
  app,
  popup,
  workDir,
  machine,
}) => {
  await app.evaluate(({ app }, dir) => {
    app.setPath('videos', dir)
  }, workDir)
  await popup.getByRole('button', { name: 'rec, Start recording', exact: true }).click()
  await machine.waitFor('countdown')
  await machine.waitFor('recording')
  await popup.getByRole('button', { name: 'Pause', exact: true }).click()
  await machine.waitFor('paused')
  await popup.getByRole('button', { name: 'Resume', exact: true }).click()
  await machine.waitFor('recording')
  await popup.getByRole('button', { name: 'Stop', exact: true }).click()
  await machine.waitFor('done')
  const manifests: string[] = []
  for await (const file of glob('**/manifest.json', { cwd: join(workDir, 'KEYREC') }))
    manifests.push(file)
  expect(manifests).toHaveLength(1)
  const path = join(workDir, 'KEYREC', manifests[0] ?? '')
  expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({
    state: 'finalized',
    pauses: [{ wallEnd: expect.any(Number) }],
  })
  for (const file of ['audio-16k.wav', 'video.webm'])
    expect((await stat(join(dirname(path), file))).size).toBeGreaterThan(0)
})
test('region selection can be cancelled, then confirmed, kept through DONE and recorded from Idle', async ({
  app,
  popup,
  workDir,
  machine,
}) => {
  await app.evaluate(({ app, desktopCapturer, screen }, dir) => {
    app.setPath('videos', dir)
    // Bind the synthetic screen to the physical display hosting the selection overlay.
    const getSources = desktopCapturer.getSources.bind(desktopCapturer)
    desktopCapturer.getSources = async (options) =>
      (await getSources(options)).map((source) => ({
        ...source,
        display_id: String(screen.getPrimaryDisplay().id),
      }))
  }, workDir)
  // Idle has no Region cap since the v18 views: REGION is a mode cap of Sources (DESIGN_SPEC 4.2).
  await popup.getByRole('button', { name: /^Sources: /u }).click()
  await machine.waitFor('sourceSelect')
  for (const key of ['Escape', 'Enter']) {
    await popup.getByRole('radio', { name: 'Region', exact: true }).click()
    await machine.waitFor('regionSelect')
    const selection = () => app.windows().find((page) => page.url().endsWith('/overlay.html'))
    await expect.poll(() => Boolean(selection())).toBe(true)
    const overlay = selection()
    if (!overlay) throw new Error('Selection overlay closed')
    await overlay.mouse.move(40, 40)
    await overlay.mouse.down()
    await overlay.mouse.move(240, 160)
    await overlay.mouse.up()
    await expect(overlay.getByTestId('region-box')).toBeVisible()
    await overlay.keyboard.press(key).catch((error: unknown) => {
      if (!overlay.isClosed()) throw error
    })
    // Esc goes back to where the overlay was opened from, here Sources, and so does Enter, with the
    // area kept and nothing started (src/main/capture/commands.ts).
    await machine.waitFor('sourceSelect')
    const snapshot = await popup.evaluate(() => window.keyrec.recording.getSnapshot())
    if (key === 'Escape') {
      // No area was kept: the source goes back to the one before REGION.
      expect(snapshot).toMatchObject({ source: { kind: 'screen' }, region: null })
    } else {
      expect(snapshot.source.kind).toBe('region')
      expect(snapshot.region?.width).toBeGreaterThan(0)
      expect(snapshot.region?.height).toBeGreaterThan(0)
    }
  }
  const { region } = await popup.evaluate(() => window.keyrec.recording.getSnapshot())
  // DONE goes back to Idle with the area kept, and the start from Idle records it.
  await popup.getByRole('button', { name: 'Done', exact: true }).click()
  await machine.waitFor('idle')
  expect((await popup.evaluate(() => window.keyrec.recording.getSnapshot())).region).toEqual(region)
  await popup.getByRole('button', { name: 'rec, Start recording', exact: true }).click()
  await machine.waitFor('recording')
  await popup.getByRole('button', { name: 'Stop', exact: true }).click()
  await machine.waitFor('done')
  const files = []
  for await (const file of glob('**/manifest.json', { cwd: join(workDir, 'KEYREC') }))
    files.push(file)
  expect(files).toHaveLength(1)
  expect(JSON.parse(await readFile(join(workDir, 'KEYREC', files[0] ?? ''), 'utf8'))).toMatchObject(
    {
      state: 'finalized',
      sources: { video: { kind: 'region' } },
    },
  )
})

test('low disk blocks a new session and a critical drop finalizes an active one', async ({
  app,
  popup,
  workDir,
  machine,
  faults,
}) => {
  await app.evaluate(({ app }, dir) => {
    app.setPath('videos', dir)
  }, workDir)
  await faults.add(fault.lowDisk('499MB'))
  await popup.getByRole('button', { name: 'rec, Start recording', exact: true }).click()
  // Idle is blocked (DESIGN_SPEC 3.7, 4.1): REC says why and the alert stays while the disk is short.
  await expect(popup.getByText("Can't start recording", { exact: true })).toBeVisible()
  await expect(popup.locator('.kr-idle__start')).toHaveText('Not enough space')
  await expect(
    popup.getByRole('button', { name: 'rec, Start recording', exact: true }),
  ).toBeDisabled()
  for await (const file of glob('**/manifest.json', { cwd: join(workDir, 'KEYREC') }))
    throw new Error('Unexpected recording on a full volume: ' + file)
  // Room again: Idle unlocks by itself and the alert goes.
  await faults.add(fault.lowDisk('500MB'))
  await expect(popup.getByText("Can't start recording", { exact: true })).toHaveCount(0, {
    timeout: 10_000,
  })
  await popup.getByRole('button', { name: 'rec, Start recording', exact: true }).click()
  await machine.waitFor('recording')
  await faults.add(fault.lowDisk('199MB'))
  await expect
    .poll(
      async () => {
        for await (const file of glob('**/manifest.json', { cwd: join(workDir, 'KEYREC') })) {
          const manifest = JSON.parse(await readFile(join(workDir, 'KEYREC', file), 'utf8')) as {
            state: string
          }
          return manifest.state
        }
        return undefined
      },
      { timeout: 20_000 },
    )
    .toBe('finalized')
  await machine.waitFor('done')
})

test('the ⋯ menu channels: mute the microphone, add a marker, and discard the recording', async ({
  app,
  popup,
  workDir,
  machine,
  seams,
}) => {
  await app.evaluate(({ app }, dir) => {
    app.setPath('videos', dir)
  }, workDir)
  await popup.evaluate(() => window.keyrec.settings.set({ transcription: { enabled: false } }))
  const snapshot = () => popup.evaluate(() => window.keyrec.recording.getSnapshot())
  const sessionManifests = async () => {
    const found: string[] = []
    for await (const file of glob('**/manifest.json', { cwd: join(workDir, 'KEYREC') }))
      found.push(join(workDir, 'KEYREC', file))
    return found
  }

  // Nothing records: the marker answers null, the mute and the discard do nothing.
  expect(await popup.evaluate(() => window.keyrec.recording.addMarker())).toBeNull()
  await popup.evaluate(() => window.keyrec.recording.setMicMuted({ muted: true }))
  expect((await snapshot()).micMuted).toBe(false)

  await popup.getByRole('button', { name: 'rec, Start recording', exact: true }).click()
  await machine.waitFor('recording')
  await popup.evaluate(() => window.keyrec.recording.setMicMuted({ muted: true }))
  expect((await snapshot()).micMuted).toBe(true)
  await popup.evaluate(() => window.keyrec.recording.setMicMuted({ muted: false }))
  expect((await snapshot()).micMuted).toBe(false)
  const marker = await popup.evaluate(() => window.keyrec.recording.addMarker())
  expect(marker?.atMs).toBeGreaterThanOrEqual(0)
  await popup.getByRole('button', { name: 'Stop', exact: true }).click()
  await machine.waitFor('done')
  const [kept] = await sessionManifests()
  expect(JSON.parse(await readFile(kept ?? '', 'utf8'))).toMatchObject({
    state: 'finalized',
    markers: [{ atMs: marker?.atMs }],
  })

  // Discard: back to Idle, the session files asked of the trash (the shell seam keeps them), and
  // nothing new in the library.
  await popup.evaluate(() => window.keyrec.recording.command('newRecording'))
  await machine.waitFor('idle')
  const before = (await popup.evaluate(() => window.keyrec.library.list({}))).totalCount
  await seams.shell.clear()
  await popup.getByRole('button', { name: 'rec, Start recording', exact: true }).click()
  await machine.waitFor('recording')
  await popup.evaluate(() => window.keyrec.recording.discard())
  await machine.waitFor('idle')
  const discarded = (await sessionManifests()).find((path) => path !== kept)
  expect(discarded).toBeDefined()
  // By the session folder and the file name: the work folder can be a short 8.3 path on Windows
  // (RUNNER~1 on the GitHub runner) where the app gives the long one (runneradmin).
  const session = basename(dirname(discarded ?? ''))
  const trashed = (await seams.shell.calls('trashItem')).map((call) => String(call.args[0]))
  expect(
    trashed.filter((path) => basename(dirname(path)) === session).map((path) => basename(path)),
  ).toContain('manifest.json')
  expect((await popup.evaluate(() => window.keyrec.library.list({}))).totalCount).toBe(before)
})
