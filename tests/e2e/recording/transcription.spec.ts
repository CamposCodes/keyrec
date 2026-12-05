import type { Page } from '@playwright/test'
import { expect, test, type Machine } from '../fixtures/app'
import { WIN, installFakeModel, manifests, snapshot, startRecording, useVideos } from './helpers'

// TEST-10: the transcription end of the recording flow (SM-19, SM-21..23, FR-09, FR-10) with the
// whisper-cli stub and a model file of the right size (helpers.installFakeModel).

async function recordAndStop(popup: Page, machine: Machine): Promise<void> {
  await startRecording(popup, machine)
  await popup.getByRole('button', { name: 'Stop', exact: true }).click()
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test.beforeEach(async ({ app, workDir, userDataDir }) => {
  await installFakeModel(userDataDir)
  await useVideos(app, workDir)
})

test.describe('whisper ok', () => {
  test.use({ testConfig: { ...WIN, binaries: { ...WIN.binaries, whisper: 'ok' } } })

  test('SM-19 SM-21 finalizing hands the WAV to whisper and Done shows the transcript', async ({
    popup,
    machine,
    stubs,
  }) => {
    await recordAndStop(popup, machine)
    await machine.waitFor('done', { timeout: 60_000 })
    expect(await stubs.calls('whisper-cli')).not.toHaveLength(0)
    expect((await snapshot(popup)).transcriptError).toBeNull()
  })
})

test.describe('whisper slow', () => {
  test.use({ testConfig: { ...WIN, binaries: { ...WIN.binaries, whisper: 'slow' } } })

  test('SM-22 cancelling the transcription ends in Done and keeps the recording', async ({
    popup,
    workDir,
    machine,
  }) => {
    await recordAndStop(popup, machine)
    await machine.waitFor('transcribing', { timeout: 30_000 })
    await popup.getByRole('button', { name: /cancel/iu }).click()
    await machine.waitFor('done', { timeout: 3_000 })
    expect((await manifests(workDir))[0]?.data.state).toBe('finalized')
  })

  test('FR-10 quitting during transcription leaves no whisper process', async ({
    app,
    popup,
    machine,
    stubs,
  }) => {
    await recordAndStop(popup, machine)
    await machine.waitFor('transcribing', { timeout: 30_000 })
    await expect.poll(async () => (await stubs.calls('whisper-cli')).length).toBeGreaterThan(0)
    const pids = (await stubs.calls('whisper-cli')).map((call) => call.pid)
    await app.close()
    await expect.poll(() => pids.filter(alive), { timeout: 10_000 }).toEqual([])
  })
})

for (const mode of ['crash', 'badjson'] as const) {
  test.describe(`whisper ${mode}`, () => {
    test.use({ testConfig: { ...WIN, binaries: { ...WIN.binaries, whisper: mode } } })

    test(`SM-23 FR-09 whisper ${mode} ends with a TRX error and keeps the recording`, async ({
      popup,
      workDir,
      machine,
    }) => {
      await recordAndStop(popup, machine)
      await expect.poll(() => machine.state(), { timeout: 60_000 }).toMatch(/^(done|error)$/u)
      const snap = await snapshot(popup)
      expect(snap.transcriptError ?? snap.error).toMatch(/^TRX_E_/u)
      expect((await manifests(workDir))[0]?.data.state).toBe('finalized')
    })
  })
}
