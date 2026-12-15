import type { ElectronApplication, Page } from '@playwright/test'
import { copyFile, mkdir, readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type {} from '../../../src/renderer/types/keyrec'
import { expect, test, type Machine, type TestConfig } from '../fixtures/app'
import { repoRoot } from '../fixtures/build'
import { fault } from '../fixtures/faults'
import { installModel, windowsConfig } from '../transcription/helpers'

// The import of an outside video (spec v1.6.14), IMP-01 to IMP-10 of the plan: the file dialog is the
// `dialogs` seam, ffmpeg and whisper-cli are the stubs (`binaries`), the disk and the failures of a
// job come from the `faults` seam, and what would reach the OS (open, reveal, trash) is recorded by
// the `shell` seam. The video is a copy of tests/fixtures/media/import-speech.mp4 in the test folder.

const MEDIA = join(repoRoot, 'tests', 'fixtures', 'media')
/** A probe that says 3 h at 4 Mbit/s: a video that gets a compact copy. */
const LONG_VIDEO = { STUB_PROBE_DURATION_US: '10800000000', STUB_PROBE_BITRATE_KBPS: '4000' }

function config(ffmpeg: { mode?: string; env?: Record<string, string> }, faults?: string[]) {
  const base = windowsConfig('ok')
  return {
    ...base,
    binaries: { ...(base.binaries as object), ffmpeg: { mode: 'ok', ...ffmpeg } },
    ...(faults === undefined ? {} : { faults }),
  } as TestConfig
}

/** A copy of a fixture video in a folder of the test, where a person would keep it. */
async function videoOf(workDir: string, fixture: string, name = fixture): Promise<string> {
  const path = join(workDir, 'Desktop', name)
  await mkdir(dirname(path), { recursive: true })
  await copyFile(join(MEDIA, fixture), path)
  return path
}

/** Videos go to `<workDir>/videos/KEYREC`, the model is installed, and Idle is up. */
async function ready(
  app: ElectronApplication,
  popup: Page,
  machine: Machine,
  workDir: string,
  userDataDir: string,
): Promise<string> {
  await installModel(userDataDir)
  const videos = join(workDir, 'videos')
  await mkdir(videos, { recursive: true })
  await app.evaluate(({ app }, dir) => {
    app.setPath('videos', dir)
  }, videos)
  await machine.waitFor('idle')
  await popup.evaluate(() =>
    window.keyrec.settings.set({ transcription: { enabled: false, model: 'tiny-q5_1' } }),
  )
  return join(videos, 'KEYREC')
}

/** Opens Settings › Library and clicks "Import video…". */
async function importFromLibrary(popup: Page): Promise<void> {
  await popup.getByRole('button', { name: 'Settings' }).click()
  await popup.getByTestId('open-library').click()
  await popup.getByRole('button', { name: 'Import video…' }).click()
}

/** The folders of the output folder: `<yyyy-MM>/<folder>`, and the files of each. */
async function foldersOf(output: string): Promise<Record<string, string[]>> {
  const found: Record<string, string[]> = {}
  for (const month of await readdir(output).catch(() => [])) {
    for (const folder of await readdir(join(output, month))) {
      found[`${month}/${folder}`] = (await readdir(join(output, month, folder))).sort()
    }
  }
  return found
}

async function onlyImport(popup: Page) {
  const { items } = await popup.evaluate(() => window.keyrec.library.list({}))
  expect(items).toHaveLength(1)
  const [item] = items
  expect(item?.sourceKind).toBe('import')
  return item
}

test.describe('a short video', () => {
  test.use({ testConfig: config({}) })

  test('IMP-01: imported from the Library, transcribed, and a row of kind import', async ({
    app,
    popup,
    machine,
    workDir,
    userDataDir,
    seams,
    stubs,
  }) => {
    const output = await ready(app, popup, machine, workDir, userDataDir)
    const video = await videoOf(workDir, 'import-speech.mp4', 'Aula 3.mp4')
    await seams.dialogs.next('showOpenDialog', { canceled: false, filePaths: [video] })

    await importFromLibrary(popup)
    await machine.waitFor('done', { timeout: 60_000 })

    // The dialog: one video, from the Videos folder, with the filter of the spec.
    const [dialog] = await seams.dialogs.calls('showOpenDialog')
    expect(dialog?.options).toMatchObject({
      title: 'Import a video to transcribe',
      buttonLabel: 'Import',
      properties: ['openFile', 'dontAddToRecent'],
      filters: [
        { name: 'Videos (MP4, MOV, MKV, WebM)', extensions: ['mp4', 'm4v', 'mov', 'mkv', 'webm'] },
      ],
    })
    const item = await onlyImport(popup)
    expect(item).toMatchObject({ fileName: 'Aula 3.mp4', title: 'Aula 3' })
    expect(item?.transcript).not.toBeNull()
    // Always transcribed, also with the transcription off in Settings; never an MP4 export.
    expect(await stubs.calls('whisper-cli')).toHaveLength(1)
    const jobs = (await stubs.calls('ffmpeg')).map((call) => call.job)
    expect(jobs).toEqual(['probe', 'probe', 'wav16k'])
    const folders = Object.values(await foldersOf(output))
    expect(folders).toHaveLength(1)
    expect(folders[0]).toEqual(
      expect.arrayContaining(['Aula 3.mp4', 'audio-16k.wav', 'import.json', 'transcript.json']),
    )
  })

  test('IMP-01: the answer of chooseFile carries no path', async ({
    app,
    popup,
    machine,
    workDir,
    userDataDir,
    seams,
  }) => {
    await ready(app, popup, machine, workDir, userDataDir)
    const video = await videoOf(workDir, 'import-speech.mp4')
    await seams.dialogs.next('showOpenDialog', { canceled: false, filePaths: [video] })
    const answer = await popup.evaluate(() => window.keyrec.videoImport.chooseFile())
    expect(answer).toEqual({ result: 'started' })
    await machine.waitFor('done', { timeout: 60_000 })
  })

  test('IMP-02: a dialog that is closed changes nothing', async ({
    app,
    popup,
    machine,
    workDir,
    userDataDir,
    seams,
  }) => {
    const output = await ready(app, popup, machine, workDir, userDataDir)
    await seams.dialogs.next('showOpenDialog', { canceled: true, filePaths: [] })
    await importFromLibrary(popup)
    await expect.poll(async () => (await seams.dialogs.calls('showOpenDialog')).length).toBe(1)
    expect(await machine.state()).toBe('settings')
    expect(await foldersOf(output)).toEqual({})
    await expect(popup.locator('.kr-toast')).toHaveCount(0)
  })

  test('IMP-03: a text file named .mp4, and a folder, are refused with a toast', async ({
    app,
    popup,
    machine,
    workDir,
    userDataDir,
    seams,
  }) => {
    const output = await ready(app, popup, machine, workDir, userDataDir)
    const text = await videoOf(workDir, 'not-a-video.mp4')
    await seams.dialogs.next('showOpenDialog', { canceled: false, filePaths: [text] })
    await importFromLibrary(popup)
    const toast = popup.locator('.kr-toast')
    await expect(toast).toContainText("Can't import this file")
    await expect(toast).toContainText('KEYREC imports MP4, MOV, MKV and WebM videos.')
    expect(await machine.state()).toBe('settings')

    // The default answer of the seam is a folder: refused too.
    const answer = await popup.evaluate(() => window.keyrec.videoImport.chooseFile())
    expect(answer).toEqual({ result: 'refused' })
    expect(await foldersOf(output)).toEqual({})
  })

  test('IMP-07: the tray item imports the same way', async ({
    app,
    popup,
    machine,
    workDir,
    userDataDir,
    seams,
  }) => {
    await ready(app, popup, machine, workDir, userDataDir)
    const video = await videoOf(workDir, 'import-speech.mp4')
    await seams.dialogs.next('showOpenDialog', { canceled: false, filePaths: [video] })
    const [tray] = await seams.tray.snapshot()
    const item = tray?.menu?.find((entry) => entry.id === 'import-video')
    expect(item).toMatchObject({ label: 'Import video…', enabled: true })

    await seams.tray.click('import-video')
    await machine.waitFor('done', { timeout: 60_000 })
    await onlyImport(popup)
    expect(await popup.evaluate(() => document.visibilityState)).toBe('visible')
  })

  test('IMP-09: open, reveal and trash the imported row through the shell', async ({
    app,
    popup,
    machine,
    workDir,
    userDataDir,
    seams,
  }) => {
    await ready(app, popup, machine, workDir, userDataDir)
    const video = await videoOf(workDir, 'import-speech.mp4')
    await seams.dialogs.next('showOpenDialog', { canceled: false, filePaths: [video] })
    await popup.evaluate(() => window.keyrec.videoImport.chooseFile())
    await machine.waitFor('done', { timeout: 60_000 })
    const item = await onlyImport(popup)
    const id = item?.id ?? ''
    await popup.evaluate((recordingId) => window.keyrec.library.open({ id: recordingId }), id)
    await popup.evaluate((recordingId) => window.keyrec.library.reveal({ id: recordingId }), id)
    await popup.evaluate((recordingId) => window.keyrec.library.trash({ id: recordingId }), id)
    expect(await seams.shell.calls('openPath')).toHaveLength(1)
    expect(await seams.shell.calls('showItemInFolder')).toHaveLength(1)
    const trashed = (await seams.shell.calls('trashItem')).map((call) => JSON.stringify(call))
    expect(trashed.join('\n')).toContain('audio-16k.wav')
    // The person's own file is never touched.
    expect(trashed.join('\n')).not.toContain('Desktop')
  })

  test('IMP-10: a file that is already a recording of the library is refused', async ({
    app,
    popup,
    machine,
    workDir,
    userDataDir,
    seams,
  }) => {
    await ready(app, popup, machine, workDir, userDataDir)
    const video = await videoOf(workDir, 'import-speech.mp4')
    await seams.library.insertRecording({ filePath: video, title: 'already' })
    await seams.dialogs.next('showOpenDialog', { canceled: false, filePaths: [video] })
    await importFromLibrary(popup)
    await expect(popup.locator('.kr-toast')).toContainText('This video is already in the library.')
  })
})

test.describe('a long video', () => {
  test.use({ testConfig: config({ env: LONG_VIDEO }) })

  test('IMP-04: compacted after its transcription, next to the original', async ({
    app,
    popup,
    machine,
    workDir,
    userDataDir,
    seams,
    stubs,
  }) => {
    const output = await ready(app, popup, machine, workDir, userDataDir)
    const video = await videoOf(workDir, 'import-speech.mp4', 'palestra.mp4')
    await seams.dialogs.next('showOpenDialog', { canceled: false, filePaths: [video] })
    await popup.evaluate(() => window.keyrec.videoImport.chooseFile())
    await machine.waitFor('done', { timeout: 90_000 })

    const [folder] = Object.values(await foldersOf(output))
    expect(folder).toEqual(expect.arrayContaining(['palestra.mp4', 'palestra-compact.webm']))
    expect(folder?.some((name) => name.endsWith('.tmp') || name.endsWith('.partial'))).toBe(false)
    await expect(popup.locator('.kr-toast')).toContainText('Compact copy saved')

    // The audio comes from the copy of the original, never from the compact copy; whisper reads it.
    const calls = await stubs.calls('ffmpeg')
    expect(calls.map((call) => call.job)).toEqual([
      'probe',
      'probe',
      'wav16k',
      'probe',
      'compressVp9',
    ])
    const inputOf = (argv: readonly string[] = []) => argv[argv.indexOf('-i') + 1] ?? ''
    expect(inputOf(calls[2]?.argv)).toMatch(/palestra\.mp4$/)
    expect(inputOf(calls[4]?.argv)).toMatch(/palestra\.mp4$/)
    const [whisper] = await stubs.calls('whisper-cli')
    expect(whisper?.argv.some((arg) => arg.endsWith('audio-16k.wav'))).toBe(true)
    const item = await onlyImport(popup)
    expect(item?.fileSize).toBeGreaterThan(0)
  })

  test('IMP-08: a disk with too little room is refused, and says what it needs', async ({
    app,
    popup,
    machine,
    workDir,
    userDataDir,
    seams,
    faults,
  }) => {
    await ready(app, popup, machine, workDir, userDataDir)
    await faults.add(fault.lowDisk('100MB'))
    const video = await videoOf(workDir, 'import-speech.mp4')
    await seams.dialogs.next('showOpenDialog', { canceled: false, filePaths: [video] })
    await importFromLibrary(popup)
    const toast = popup.locator('.kr-toast')
    await expect(toast).toContainText("Can't import this file")
    await expect(toast).toContainText(/Needs .+\. 100 MB free\./)
  })
})

test.describe('a long video, compacted slowly', () => {
  test.use({ testConfig: config({ mode: 'slow', env: { ...LONG_VIDEO, STUB_SLOW_MS: '30000' } }) })

  test('IMP-05: CANCEL while compacting keeps the original and the transcript', async ({
    app,
    popup,
    machine,
    workDir,
    userDataDir,
    seams,
  }) => {
    test.setTimeout(180_000)
    const output = await ready(app, popup, machine, workDir, userDataDir)
    const video = await videoOf(workDir, 'import-speech.mp4', 'palestra.mp4')
    await seams.dialogs.next('showOpenDialog', { canceled: false, filePaths: [video] })
    await popup.evaluate(() => window.keyrec.videoImport.chooseFile())
    await machine.waitFor('compressing', { timeout: 150_000 })
    await expect(popup.getByText('Compacting video')).toBeVisible()
    await popup
      .getByRole('button', { name: 'Cancel compacting. The original and the transcript are kept.' })
      .click()
    await machine.waitFor('done', { timeout: 15_000 })
    await expect(popup.locator('.kr-toast')).toContainText('Compacting cancelled.')
    const [folder] = Object.values(await foldersOf(output))
    expect(folder).toEqual(
      expect.arrayContaining(['palestra.mp4', 'audio-16k.wav', 'transcript.json']),
    )
    expect(folder?.some((name) => name.includes('compact'))).toBe(false)
  })
})

test.describe('a compact copy that fails', () => {
  test.use({ testConfig: config({ env: LONG_VIDEO }, [fault.ffmpegFails('compressVp9')]) })

  test('IMP-06: a warning, and the original stays', async ({
    app,
    popup,
    machine,
    workDir,
    userDataDir,
    seams,
  }) => {
    const output = await ready(app, popup, machine, workDir, userDataDir)
    const video = await videoOf(workDir, 'import-speech.mp4', 'palestra.mp4')
    await seams.dialogs.next('showOpenDialog', { canceled: false, filePaths: [video] })
    await popup.evaluate(() => window.keyrec.videoImport.chooseFile())
    await machine.waitFor('done', { timeout: 90_000 })
    await expect(popup.locator('.kr-toast')).toContainText('Compact copy not made')
    const [folder] = Object.values(await foldersOf(output))
    expect(folder).toEqual(expect.arrayContaining(['palestra.mp4', 'audio-16k.wav']))
    expect(folder?.some((name) => name.includes('compact'))).toBe(false)
  })
})
