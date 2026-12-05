import { glob, readFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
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
test('region selection can be cancelled and then recorded from the popup', async ({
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
    // Esc goes back to where the overlay was opened from, here Sources (src/main/capture/commands.ts).
    await machine.waitFor(key === 'Escape' ? 'sourceSelect' : 'recording')
  }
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
  await machine.waitFor('error')
  for await (const file of glob('**/manifest.json', { cwd: join(workDir, 'KEYREC') }))
    throw new Error('Unexpected recording on a full volume: ' + file)
  await faults.add(fault.lowDisk('500MB'))
  await popup.getByRole('button', { name: 'Retry', exact: true }).click()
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
