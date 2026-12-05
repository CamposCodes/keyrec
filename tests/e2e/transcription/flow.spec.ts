import { expect, test } from '../fixtures/app'
import { alive, installModel, onlyRecording, recordClip, windowsConfig } from './helpers'

// TEST-09: the stubbed transcription flow, SM-19 to SM-23 of docs/plan/05 section 4.1, and the
// transcription rows of section 4.2 (FR-09, FR-10). A clip is recorded through the views, the
// finalizing step runs on the ffmpeg stub and the transcription on the whisper-cli stub.

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme, testConfig: windowsConfig('ok') })

    test('SM-21: transcribing ends at done with the canned segments in the transcript', async ({
      app,
      popup,
      machine,
      workDir,
      userDataDir,
    }) => {
      await installModel(userDataDir)
      await recordClip(app, popup, machine, workDir)
      await machine.waitFor('done', { timeout: 30_000 })
      await expect(popup.getByRole('heading', { name: 'Ready' })).toBeVisible()
      await expect(popup.getByText('ask not what your country can do for you')).toBeVisible()
    })
  })
}

test.describe('stub modes', () => {
  test.describe('slow', () => {
    test.use({ testConfig: windowsConfig('slow', { STUB_SLOW_MS: '20000' }) })

    test('SM-19: finalizing hands the video and the 16 kHz WAV to the transcription', async ({
      app,
      popup,
      machine,
      workDir,
      userDataDir,
      stubs,
    }) => {
      await installModel(userDataDir)
      await recordClip(app, popup, machine, workDir)
      await machine.waitFor('transcribing', { timeout: 30_000 })
      await expect.poll(async () => (await stubs.calls('whisper-cli')).length).toBe(1)
      const [run] = await stubs.calls('whisper-cli')
      expect(run?.argv.some((arg) => /\.wav$/i.test(arg))).toBe(true)
      expect((await stubs.calls('ffmpeg')).length).toBeGreaterThan(0)
    })

    test('SM-22: cancelling the transcription keeps the recording and kills the process', async ({
      app,
      popup,
      machine,
      workDir,
      userDataDir,
      stubs,
    }) => {
      await installModel(userDataDir)
      await recordClip(app, popup, machine, workDir)
      await machine.waitFor('transcribing', { timeout: 30_000 })
      await expect.poll(async () => (await stubs.calls('whisper-cli')).length).toBe(1)
      const [run] = await stubs.calls('whisper-cli')
      expect(run?.pid).toBeGreaterThan(0)
      await popup.getByRole('button', { name: 'Cancel', exact: true }).click()
      await machine.waitFor('done', { timeout: 10_000 })
      // 03 section 3.3: the process tree is gone within 3 s.
      await expect.poll(() => alive(run?.pid ?? 0), { timeout: 3_000 }).toBe(false)
      await onlyRecording(popup)
    })

    test('FR-10: quitting during a transcription leaves no whisper process behind', async ({
      app,
      popup,
      machine,
      workDir,
      userDataDir,
      stubs,
    }) => {
      await installModel(userDataDir)
      await recordClip(app, popup, machine, workDir)
      await machine.waitFor('transcribing', { timeout: 30_000 })
      await expect.poll(async () => (await stubs.calls('whisper-cli')).length).toBe(1)
      const [run] = await stubs.calls('whisper-cli')
      expect(run?.pid).toBeGreaterThan(0)
      await app.close()
      await expect.poll(() => alive(run?.pid ?? 0), { timeout: 5_000 }).toBe(false)
    })
  })

  test.describe('disabled', () => {
    test.use({ testConfig: windowsConfig('ok') })

    test('SM-20: with transcription off, finalizing ends at done without a transcript', async ({
      app,
      popup,
      machine,
      workDir,
      stubs,
    }) => {
      await recordClip(app, popup, machine, workDir, { enabled: false })
      await machine.waitFor('done', { timeout: 30_000 })
      await expect(popup.getByRole('heading', { name: 'Not transcribed' })).toBeVisible()
      expect(await stubs.calls('whisper-cli')).toHaveLength(0)
    })

    test('SM-23: a missing model ends at done with the download offered', async ({
      app,
      popup,
      machine,
      workDir,
    }) => {
      await recordClip(app, popup, machine, workDir)
      await machine.waitFor('done', { timeout: 30_000 })
      await expect(popup.getByText('No transcription model')).toBeVisible()
      await expect(popup.getByRole('button', { name: 'Download' })).toBeVisible()
    })
  })

  for (const [mode, id] of [
    ['crash', 'FR-09'],
    ['badjson', 'SM-23'],
    ['noModel', 'SM-23'],
  ] as const) {
    test.describe(mode, () => {
      test.use({ testConfig: windowsConfig(mode) })

      test(`${id}: whisper-cli in mode ${mode} fails the transcription with a code and offers a retry`, async ({
        app,
        popup,
        machine,
        workDir,
        userDataDir,
      }) => {
        await installModel(userDataDir)
        await recordClip(app, popup, machine, workDir)
        await machine.waitFor('done', { timeout: 30_000 })
        await expect(popup.getByText('Transcription failed')).toBeVisible()
        await expect(popup.getByRole('button', { name: 'Retry' })).toBeVisible()
        const recording = (await onlyRecording(popup)) as {
          transcript: { status: string; error: string | null } | null
        }
        expect(recording.transcript?.error ?? '').toMatch(/^TRX_E_/)
      })
    })
  }
})
