import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type {} from '../../../src/renderer/types/keyrec'
import { expect, test } from '../fixtures/app'
import { installModel, onlyRecording, recordClip, windowsConfig } from '../transcription/helpers'

// TEST-11: the library, LIB-01 to LIB-03 of docs/plan/05 section 4.4. A clip is recorded and
// transcribed by the whisper stub (en transcript), then searched, opened, revealed and trashed. The
// `shell` seam records what would reach the OS (open, reveal, trash) without doing it.

test.use({ testConfig: windowsConfig('ok') })

test.beforeEach(async ({ app, popup, machine, workDir, userDataDir }) => {
  await installModel(userDataDir)
  await recordClip(app, popup, machine, workDir)
  await machine.waitFor('done', { timeout: 30_000 })
})

test('LIB-01: the full-text search finds the transcript', async ({ popup }) => {
  const { id } = await onlyRecording(popup)
  const hit = await popup.evaluate(() => window.keyrec.library.search({ query: 'Americ' }))
  expect(hit.hits.map((h) => h.recording.id)).toEqual([id])
  expect(hit.hits[0]?.snippet.some((part) => part.match)).toBe(true)
  const miss = await popup.evaluate(() => window.keyrec.library.search({ query: 'onboarding' }))
  expect(miss.hits).toEqual([])
})

test('LIB-02: open and reveal act only on recordings of the library', async ({ popup, seams }) => {
  const { id } = await onlyRecording(popup)
  await popup.evaluate((recordingId) => window.keyrec.library.open({ id: recordingId }), id)
  await popup.evaluate((recordingId) => window.keyrec.library.reveal({ id: recordingId }), id)
  expect(await seams.shell.calls('openPath')).toHaveLength(1)
  expect(await seams.shell.calls('showItemInFolder')).toHaveLength(1)
  const missing = await popup.evaluate(() =>
    window.keyrec.library
      .open({ id: '00000000-0000-4000-8000-000000000000' })
      .then(() => '')
      .catch((error: unknown) => String(error)),
  )
  expect(missing).toMatch(/STO_E_(FILE_MISSING|PATH_INVALID)/)
  expect(await seams.shell.calls('openPath')).toHaveLength(1)
})

test('LIB-02: a recording whose file is outside the library folders is refused', async ({
  popup,
  seams,
}) => {
  // Only main writes the library: the `library` seam adds the row that a foreign path would make.
  const outside = test.info().outputPath('elsewhere', 'video.webm')
  await mkdir(dirname(outside), { recursive: true })
  await writeFile(outside, 'not a recording of the library')
  const id = await seams.library.insertRecording({ filePath: outside, title: 'elsewhere' })
  const refusal = (action: 'open' | 'reveal') =>
    popup.evaluate(
      ([name, recordingId]) =>
        window.keyrec.library[name]({ id: recordingId })
          .then(() => '')
          .catch((error: unknown) => String(error)),
      [action, id] as const,
    )
  expect(await refusal('open')).toMatch(/STO_E_PATH_OUTSIDE_ROOT/u)
  expect(await refusal('reveal')).toMatch(/STO_E_PATH_OUTSIDE_ROOT/u)
  expect(await seams.shell.calls('openPath')).toHaveLength(0)
  expect(await seams.shell.calls('showItemInFolder')).toHaveLength(0)
})

test('LIB-03: trashing a recording moves its files to the trash and drops it from the library', async ({
  popup,
  seams,
}) => {
  const { id } = await onlyRecording(popup)
  await popup.evaluate((recordingId) => window.keyrec.library.trash({ id: recordingId }), id)
  expect((await seams.shell.calls('trashItem')).length).toBeGreaterThan(0)
  expect(
    await popup.evaluate((recordingId) => window.keyrec.library.get({ id: recordingId }), id),
  ).toBeNull()
  expect((await popup.evaluate(() => window.keyrec.library.list({}))).items).toHaveLength(0)
})
