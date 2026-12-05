import { readFile } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { expect, test } from '../fixtures/app'
import { installModel, onlyRecording, recordClip, windowsConfig } from './helpers'

// TEST-09: the exporters in the real app, EX-01 to EX-05 of docs/plan/05 section 4.4. The unit tests
// of the exporters (TRX-08) hold every format to the golden files of tests/fixtures/transcription,
// including pt-BR diacritics and long lines (the goldens are of another transcript than the one of
// the stub); here the en transcript of the whisper stub goes through `trx.export` and lands as files
// of the right shape.

const SHAPE = {
  srt: /^1\n00:00:00,000 --> \d\d:\d\d:\d\d,\d{3}\n/,
  vtt: /^WEBVTT\n\n[\s\S]*00:00:00\.000 --> \d\d:\d\d:\d\d\.\d{3}/,
  txt: /^(?!\d+\n)(?!WEBVTT)\S/,
  md: /^---\ntitle: /,
} as const

test.use({ testConfig: windowsConfig('ok') })

const FORMATS = [
  ['EX-01', 'srt'],
  ['EX-02', 'vtt'],
  ['EX-03', 'txt'],
  ['EX-04', 'md'],
] as const

test('EX-01 EX-02 EX-03 EX-04: SRT, VTT, TXT and MD exports next to the recording', async ({
  app,
  popup,
  machine,
  workDir,
  userDataDir,
}) => {
  await installModel(userDataDir)
  await recordClip(app, popup, machine, workDir)
  await machine.waitFor('done', { timeout: 30_000 })
  const { id } = await onlyRecording(popup)
  const { paths } = await popup.evaluate(
    (recordingId) =>
      window.keyrec.trx.export({
        recordingId,
        formats: ['srt', 'vtt', 'txt', 'md'],
        destination: 'recording-folder',
      }),
    id,
  )
  expect(paths).toHaveLength(4)
  for (const [index, [scenario, format]] of FORMATS.entries()) {
    const path = paths[index] ?? ''
    expect(path, scenario).toMatch(new RegExp(`\\.${format}$`))
    const written = (await readFile(path, 'utf8')).replaceAll('\r\n', '\n')
    expect(written, scenario).toContain('my fellow Americans')
    expect(written, scenario).toMatch(SHAPE[format])
  }
})

test('EX-05: the export dialog writes the file to the folder chosen', async ({
  app,
  popup,
  machine,
  workDir,
  userDataDir,
  seams,
}) => {
  await installModel(userDataDir)
  await recordClip(app, popup, machine, workDir)
  await machine.waitFor('done', { timeout: 30_000 })
  const { id } = await onlyRecording(popup)
  const { paths } = await popup.evaluate(
    (recordingId) =>
      window.keyrec.trx.export({ recordingId, formats: ['srt'], destination: 'ask' }),
    id,
  )
  expect(paths).toHaveLength(1)
  const [path = ''] = paths
  // The dialogs seam answers a folder picker with its test folder (`<userData>/test-dialogs`).
  expect(basename(dirname(path))).toBe('test-dialogs')
  expect(await readFile(path, 'utf8')).toContain('my fellow Americans')
  expect((await seams.events({ seam: 'dialogs' })).length).toBeGreaterThan(0)
})
