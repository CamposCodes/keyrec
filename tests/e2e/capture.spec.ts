import { expect, test } from './fixtures/app'
import { WIN, manifests, snapshot, startRecording, useVideos } from './recording/helpers'

// CAP-14: the automatable cells of the capture matrix (docs/qa/capture-matrix.md), v1 Windows. Each
// test names its cell (C-W..). The other Windows cells are covered where they already live (the
// matrix points at them), and the ones nothing can fake (real loopback audio, two monitors, DPI) are
// manual. macOS and Linux are the second phase (docs/plan/00-decisions.md): their cells are listed
// and skipped here.

const PHASE_2 = 'macOS and Linux are the second phase (decisions of 2026-12-04): not in v1'

/** Records about three seconds and stops; answers the only manifest. */
async function recordBriefly(
  popup: Parameters<typeof startRecording>[0],
  machine: Parameters<typeof startRecording>[1],
  workDir: string,
) {
  await startRecording(popup, machine)
  await expect
    .poll(async () => (await manifests(workDir))[0]?.data.bytes ?? 0, { timeout: 20_000 })
    .toBeGreaterThan(0)
  await popup.getByRole('button', { name: 'Stop', exact: true }).click()
  await machine.waitFor('done', { timeout: 30_000 })
  expect((await snapshot(popup)).error).toBeNull()
  const [only] = await manifests(workDir)
  if (!only) throw new Error('no recording')
  expect(only.data.state).toBe('finalized')
  return only
}

test.describe('Windows 10/11', () => {
  test.use({ testConfig: { ...WIN, sources: { screens: 1, windows: 1 } } })

  test.beforeEach(async ({ app, workDir, popup }) => {
    await useVideos(app, workDir)
    await popup.evaluate(() => window.keyrec.settings.set({ transcription: { enabled: false } }))
  })

  test('C-W1 full screen with the microphone records video and the audio track', async ({
    popup,
    workDir,
    machine,
  }) => {
    const only = await recordBriefly(popup, machine, workDir)
    expect(only.data.sources?.video?.kind).toBe('screen')
    expect(only.data.sources?.mic).toBe(true)
  })

  test('C-W2 a window chosen in Sources is what records', async ({ popup, workDir, machine }) => {
    const { sources } = await popup.evaluate(() =>
      window.keyrec.sources.list({ kind: 'window', thumbnails: false }),
    )
    const [first] = sources
    if (!first) throw new Error('the sources seam has no window')
    await popup.evaluate(
      (id) => window.keyrec.recording.chooseSource({ kind: 'window', id }),
      first.id,
    )
    const only = await recordBriefly(popup, machine, workDir)
    expect(only.data.sources?.video?.kind).toBe('window')
  })

  test('C-W3 with the microphone off the recording has no microphone', async ({
    popup,
    workDir,
    machine,
  }) => {
    await popup.evaluate(() => window.keyrec.settings.set({ capture: { micEnabled: false } }))
    const only = await recordBriefly(popup, machine, workDir)
    expect(only.data.sources?.mic).toBe(false)
  })

  test('C-W4 the capture probe offers system audio on Windows', async ({ popup }) => {
    // The loopback itself is not fakeable (docs/plan/05 section 5.3): the recording of real system
    // sound is the manual cell C-W4m.
    const caps = await popup.evaluate(() => window.keyrec.capture.getCapabilities())
    expect(caps.systemAudio.available).toBe(true)
  })
})

test.describe('second phase', () => {
  for (const cell of [
    'C-M1 macOS 13 screen and microphone',
    'C-M2 macOS 14/15 system audio (ScreenCaptureKit)',
    'C-L1 Ubuntu X11 screen and microphone',
    'C-L2 Ubuntu / Fedora Wayland portal picker',
    'C-L3 Linux system audio (not in v1 by decision)',
  ]) {
    test(cell, () => {
      test.skip(true, PHASE_2)
    })
  }
})
