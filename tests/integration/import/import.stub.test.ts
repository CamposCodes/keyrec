import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => process.cwd() } }))

import { isKeyrecError, type ErrorCode } from '../../../src/shared/errors'
import { createFfmpegLocator } from '../../../src/main/ffmpeg/locate'
import { createFfmpegService } from '../../../src/main/ffmpeg/service'
import { readManifest } from '../../../src/main/import/manifest'
import { cleanUpInterruptedImports } from '../../../src/main/import/recovery'
import {
  isImportCancelled,
  VideoImportService,
  type ImportProgress,
} from '../../../src/main/import/service'
import { createMemoryLogger, type MemoryLogger } from '../../../src/main/log'
import { openLibrary, type LibraryService } from '../../../src/main/services/library'
import { createPathsService } from '../../../src/main/services/paths'
import { MEDIA, readCalls, stubLaunch, type StubCall } from '../../unit/stubs/helpers'
import { makeTmpDir, type TmpDir } from '../helpers/tmpdir'

// The import of an outside video (src/main/import) against the ffmpeg stub, a real library database
// and a temporary output folder: what lands in the folder and in the library, what the stub was asked
// to run, and what a refusal, a cancel or a failure leaves behind (nothing).

// Every job is a new Node process: slow on a busy Windows machine.
vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 })

const GIB = 1024 ** 3

const libraries: LibraryService[] = []
afterEach(() => {
  for (const library of libraries.splice(0)) library.close()
})

interface Harness {
  readonly dir: TmpDir
  readonly output: string
  readonly library: LibraryService
  readonly service: VideoImportService
  readonly progress: ImportProgress[]
  readonly memory: MemoryLogger
  calls(): Promise<StubCall[]>
  /** A copy of a media fixture in a folder of the person's, outside the output folder. */
  pick(fixture: string, name?: string): Promise<string>
  /** The folders of imports in the output folder: `<yyyy-MM>/<folder>`. */
  folders(): Promise<string[]>
}

interface HarnessOptions {
  readonly mode?: string
  readonly env?: Record<string, string>
  readonly freeBytes?: number
  readonly diskPollMs?: number
}

async function harness(options: HarnessOptions = {}): Promise<Harness> {
  const dir = await makeTmpDir('keyrec-import-')
  const output = dir.join('Vídeos', 'KEYREC')
  await mkdir(output, { recursive: true })
  const callsFile = dir.join('calls.jsonl')
  const memory = createMemoryLogger('import-it')
  const library = openLibrary({ path: dir.join('library.db'), logger: memory.logger })
  libraries.push(library)
  const ffmpeg = createFfmpegService({
    locator: createFfmpegLocator({
      override: {
        ffmpeg: stubLaunch('ffmpeg', {
          mode: options.mode ?? 'ok',
          callsFile,
          ...(options.env === undefined ? {} : { env: options.env }),
        }),
        ffprobe: stubLaunch('ffprobe'),
      },
    }),
  })
  const paths = createPathsService({
    outputDirSetting: () => output,
    userDataDir: () => dir.path,
    videosDir: () => dir.join('Vídeos'),
    homeDir: () => dir.join('home'),
  })
  const progress: ImportProgress[] = []
  const service = new VideoImportService({
    ffmpeg,
    library: () => library,
    paths,
    onProgress: (item) => progress.push(item),
    cores: () => 4,
    log: memory.logger,
    ...(options.freeBytes === undefined
      ? {}
      : { freeBytes: () => Promise.resolve(options.freeBytes ?? 0) }),
    ...(options.diskPollMs === undefined ? {} : { diskPollMs: options.diskPollMs }),
  })
  return {
    dir,
    output,
    library,
    service,
    progress,
    memory,
    calls: () => readCalls(callsFile),
    async pick(fixture, name = fixture) {
      return dir.write(join('Área de trabalho', name), await readFile(join(MEDIA, fixture)))
    },
    async folders() {
      const found: string[] = []
      for (const month of await readdir(output).catch(() => [])) {
        for (const folder of await readdir(join(output, month))) found.push(join(month, folder))
      }
      return found
    },
  }
}

async function refusalOf(work: Promise<unknown>): Promise<ErrorCode | undefined> {
  try {
    await work
  } catch (error) {
    return isKeyrecError(error) ? error.code : undefined
  }
  throw new Error('expected a refusal')
}

describe('prepare and run: a video is copied, its audio extracted and it is registered', () => {
  it('ok: the copy, the WAV and import.json in a new folder, and a library row of kind import', async () => {
    const h = await harness()
    const source = await h.pick('import-speech.mp4', 'Reunião de equipe.mp4')
    const original = await readFile(source)

    const prepared = await h.service.prepare(source)
    const imported = await h.service.run(prepared)

    const [folder] = await h.folders()
    expect(folder).toMatch(/^\d{4}-\d{2}[\\/]KEYREC_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/)
    const where = join(h.output, folder ?? '')
    expect((await readdir(where)).sort()).toEqual(
      ['Reunião de equipe.mp4', 'audio-16k.wav', 'import.json'].sort(),
    )
    expect(await readFile(join(where, 'Reunião de equipe.mp4'))).toEqual(original)
    expect(await readFile(source)).toEqual(original)
    expect(imported).toEqual({
      recordingId: expect.any(String) as unknown,
      wavPath: join(where, 'audio-16k.wav'),
      compress: false,
      durationMs: 11_000,
    })
    expect(h.library.getRecording(imported.recordingId)).toMatchObject({
      title: 'Reunião de equipe',
      filePath: join(where, 'Reunião de equipe.mp4'),
      fileSize: original.length,
      durationMs: 11_000,
      container: 'mp4',
      videoCodec: 'h264',
      audioTracks: [],
      sourceKind: 'import',
      sourceLabel: 'Reunião de equipe.mp4',
      audioPath: join(where, 'audio-16k.wav'),
      compactPath: null,
      status: 'finalized',
    })
    expect(await readManifest(where)).toMatchObject({
      state: 'done',
      original: 'Reunião de equipe.mp4',
      compactResult: 'not-needed',
      recordingId: imported.recordingId,
    })
    expect(h.progress.map((item) => item.stage)).toEqual(
      expect.arrayContaining(['copying', 'extracting']),
    )
    expect(h.progress.every((item) => item.fileName === 'Reunião de equipe.mp4')).toBe(true)
  })

  it('decodes only the copy after the first probe, with the whitelists, and never exports an MP4', async () => {
    const h = await harness()
    const source = await h.pick('import-speech.mov', 'aula.mov')

    const imported = await h.service.run(await h.service.prepare(source))

    const calls = await h.calls()
    expect(calls.map((call) => call.job)).toEqual(['probe', 'probe', 'wav16k'])
    const inputOf = (call: StubCall | undefined): string | undefined => {
      const argv = call?.argv ?? []
      return argv[argv.indexOf('-i') + 1]
    }
    const copy = h.library.getRecording(imported.recordingId)?.filePath
    expect(inputOf(calls[0])).toBe(source)
    expect(inputOf(calls[1])).toBe(copy)
    expect(inputOf(calls[2])).toBe(copy)
    for (const call of calls) {
      expect(call.argv).toContain('-codec_whitelist')
      expect(call.argv).toContain('-format_whitelist')
    }
    expect(calls.some((call) => call.job === 'exportMp4')).toBe(false)
  })

  it('logs sizes and codes, never the name or a folder of the person', async () => {
    const h = await harness()
    const source = await h.pick('import-speech.mp4', 'Consulta médica sigilosa.mp4')

    await h.service.run(await h.service.prepare(source))

    const text = JSON.stringify(h.memory.records)
    expect(text).not.toContain('Consulta')
    expect(text).not.toContain('sigilosa')
    expect(text).not.toContain(h.dir.path)
    expect(text).not.toContain(h.dir.path.replaceAll('\\', '\\\\'))
  })
})

describe('the refusals of prepare: nothing is written', () => {
  it('IMP_E_FORMAT for a text file named .mp4, a playlist, a concat list and another name', async () => {
    const h = await harness()

    expect(await refusalOf(h.service.prepare(await h.pick('not-a-video.mp4')))).toBe('IMP_E_FORMAT')
    expect(await refusalOf(h.service.prepare(await h.pick('playlist-trap.mp4')))).toBe(
      'IMP_E_FORMAT',
    )
    expect(await refusalOf(h.service.prepare(await h.pick('concat-trap.mkv')))).toBe('IMP_E_FORMAT')
    expect(await refusalOf(h.service.prepare(await h.pick('import-speech.mp4', 'aula.avi')))).toBe(
      'IMP_E_FORMAT',
    )
    expect(await refusalOf(h.service.prepare(h.dir.path))).toBe('IMP_E_FORMAT')
    // None of them reached ffmpeg.
    expect(await h.calls()).toEqual([])
    expect(await h.folders()).toEqual([])
  })

  it('IMP_E_FORMAT when ffmpeg cannot read what the first bytes promised', async () => {
    const h = await harness({ mode: 'fail:probe' })

    expect(await refusalOf(h.service.prepare(await h.pick('import-speech.mp4')))).toBe(
      'IMP_E_FORMAT',
    )
  })

  it('IMP_E_NO_AUDIO for a video with no sound', async () => {
    const h = await harness({ env: { STUB_PROBE_LISTING: 'video-only' } })

    expect(await refusalOf(h.service.prepare(await h.pick('import-video-only.mp4')))).toBe(
      'IMP_E_NO_AUDIO',
    )
  })

  it('IMP_E_CODEC for a codec that is not on the lists (the listing of a real refusal)', async () => {
    const h = await harness({ env: { STUB_PROBE_LISTING: 'mpeg4-not-allowed' } })

    expect(await refusalOf(h.service.prepare(await h.pick('import-speech.mp4')))).toBe(
      'IMP_E_CODEC',
    )
  })

  it('IMP_E_TOO_LONG past 6 h', async () => {
    const h = await harness({ env: { STUB_PROBE_DURATION_US: String(6 * 3600 * 1e6 + 1e6) } })

    expect(await refusalOf(h.service.prepare(await h.pick('import-speech.mp4')))).toBe(
      'IMP_E_TOO_LONG',
    )
  })

  it('IMP_E_DISK_LOW with what it needs and what is free, before anything is made', async () => {
    const h = await harness({ freeBytes: 100 * 1024 * 1024 })

    const error = await h.service
      .prepare(await h.pick('import-speech.mp4'))
      .catch((caught: unknown) => caught)

    expect(isKeyrecError(error) && error.code).toBe('IMP_E_DISK_LOW')
    expect(isKeyrecError(error) && error.details).toMatchObject({
      neededBytes: expect.any(Number) as unknown,
      freeBytes: 100 * 1024 * 1024,
    })
    expect(await h.folders()).toEqual([])
  })

  it('IMP_E_ALREADY for a file that is a recording of the library', async () => {
    const h = await harness()
    const source = await h.pick('import-speech.mp4')
    h.library.createRecording({ filePath: source })

    expect(await refusalOf(h.service.prepare(source))).toBe('IMP_E_ALREADY')
  })

  it('STO_E_DB_OPEN without a library, and STO_E_FILE_MISSING for a file that is gone', async () => {
    const h = await harness()
    const service = new VideoImportService({
      ffmpeg: createFfmpegService(),
      library: () => undefined,
      paths: createPathsService({ outputDirSetting: () => h.output }),
    })

    expect(await refusalOf(service.prepare(await h.pick('import-speech.mp4')))).toBe(
      'STO_E_DB_OPEN',
    )
    expect(await refusalOf(h.service.prepare(h.dir.join('none.mp4')))).toBe('STO_E_FILE_MISSING')
  })
})

describe('a run that is cancelled or fails leaves nothing', () => {
  it('a cancel while the audio is extracted removes the folder, and adds nothing to the library', async () => {
    const h = await harness({ mode: 'slow', env: { STUB_SLOW_MS: '20000' } })
    const source = await h.pick('import-speech.mp4')
    const prepared = await h.service.prepare(source)
    const controller = new AbortController()

    const work = h.service.run(prepared, { signal: controller.signal })
    await vi.waitUntil(() => h.progress.some((item) => item.stage === 'extracting'), {
      timeout: 30_000,
    })
    controller.abort()
    const error = await work.catch((caught: unknown) => caught)

    expect(isImportCancelled(error)).toBe(true)
    expect(await h.folders()).toEqual([])
    expect(h.library.listRecordings().total).toBe(0)
    expect(await stat(source)).toBeTruthy()
  })

  it('a cancel before the copy starts removes the folder it made', async () => {
    const h = await harness()
    const prepared = await h.service.prepare(await h.pick('import-speech.mp4'))
    const controller = new AbortController()
    controller.abort()

    expect(
      isImportCancelled(
        await h.service.run(prepared, { signal: controller.signal }).catch((e: unknown) => e),
      ),
    ).toBe(true)
    expect(await h.folders()).toEqual([])
  })

  it('a failure of the audio extraction is its error, and the folder goes', async () => {
    const h = await harness({ mode: 'fail:wav16k' })
    const prepared = await h.service.prepare(await h.pick('import-speech.mp4'))

    expect(await refusalOf(h.service.run(prepared))).toBe('CAP_E_FFMPEG_FAILED')
    expect(await h.folders()).toEqual([])
    expect(h.library.listRecordings().total).toBe(0)
  })

  it('IMP_E_COPY when the copy cannot be given its name, and the folder goes', async () => {
    const h = await harness()
    const prepared = await h.service.prepare(await h.pick('import-speech.mp4'))
    const failing = new VideoImportService({
      ffmpeg: createFfmpegService(),
      library: () => h.library,
      paths: {
        ensureOutputDir: () => Promise.resolve(h.output),
        createRecordingFolder: (at) =>
          createPathsService({ outputDirSetting: () => h.output }).createRecordingFolder(at),
        writeFileAtomic: (target, data) =>
          createPathsService({ outputDirSetting: () => h.output }).writeFileAtomic(target, data),
        finalizePartial: () => Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' })),
      },
    })

    expect(await refusalOf(failing.run(prepared))).toBe('IMP_E_COPY')
    expect(await h.folders()).toEqual([])
  })

  it('IMP_E_DISK_LOW when the disk fills up during the copy', async () => {
    let free = 50 * GIB
    const h = await harness({ diskPollMs: 1 })
    const prepared = await h.service.prepare(await h.pick('import-speech.mp4'))
    const service = new VideoImportService({
      ffmpeg: createFfmpegService(),
      library: () => h.library,
      paths: createPathsService({ outputDirSetting: () => h.output }),
      freeBytes: () => Promise.resolve(free),
      diskPollMs: 1,
      onProgress: (item) => {
        if (item.stage === 'copying') free = 10
      },
    })
    // A bigger file, so that the copy takes a few chunks.
    const big = await h.dir.write(
      'Área de trabalho/big.mp4',
      Buffer.concat([
        await readFile(join(MEDIA, 'import-speech.mp4')),
        Buffer.alloc(64 * 1024 * 1024),
      ]),
    )

    const error = await service.run({ ...prepared, source: big }).catch((caught: unknown) => caught)

    expect(isKeyrecError(error) && error.code).toBe('IMP_E_DISK_LOW')
    expect(await h.folders()).toEqual([])
  })
})

describe('compress: the compact copy of a long video, after the transcription', () => {
  const LONG = { STUB_PROBE_DURATION_US: String(3 * 3600 * 1e6), STUB_PROBE_BITRATE_KBPS: '4000' }

  async function imported(h: Harness): Promise<{ id: string; folder: string; bytes: number }> {
    const source = await h.pick('import-speech.mp4', 'palestra.mp4')
    const result = await h.service.run(await h.service.prepare(source))
    const recording = h.library.getRecording(result.recordingId)
    if (recording === undefined) throw new Error('not registered')
    expect(result.compress).toBe(true)
    return { id: recording.id, folder: join(recording.filePath, '..'), bytes: recording.fileSize }
  }

  it('saved: the copy next to the original, counted in the library, never read for the audio', async () => {
    const h = await harness({ env: LONG })
    const { id, folder, bytes } = await imported(h)

    const result = await h.service.compress(id)

    expect(result).toEqual({ outcome: 'saved', bytes: Math.round(bytes / 4) })
    const compact = join(folder, 'palestra-compact.webm')
    expect((await stat(compact)).size).toBe(Math.round(bytes / 4))
    expect(h.library.getRecording(id)).toMatchObject({
      compactPath: compact,
      compactSize: Math.round(bytes / 4),
    })
    expect(h.library.info().totalFileBytes).toBe(bytes + Math.round(bytes / 4))
    expect(await readManifest(folder)).toMatchObject({
      state: 'done',
      compact: 'palestra-compact.webm',
      compactResult: 'saved',
    })
    const compress = (await h.calls()).find((call) => call.job === 'compressVp9')
    const argv = compress?.argv ?? []
    expect(argv[argv.indexOf('-i') + 1]).toBe(h.library.getRecording(id)?.filePath)
    expect(h.progress.some((item) => item.stage === 'compressing' && item.recordingId === id)).toBe(
      true,
    )
  })

  it('already-compact: a copy that would be more than 90% of the original is dropped', async () => {
    const h = await harness({ env: { ...LONG, STUB_COMPRESS_RATIO: '0.95' } })
    const { id, folder } = await imported(h)

    expect(await h.service.compress(id)).toEqual({ outcome: 'already-compact', bytes: null })
    expect((await readdir(folder)).some((name) => name.includes('compact'))).toBe(false)
    expect(h.library.getRecording(id)?.compactPath).toBeNull()
    expect(await readManifest(folder)).toMatchObject({ compactResult: 'already-compact' })
  })

  it('failed: the original and the WAV stay, and the code says why', async () => {
    const h = await harness({ mode: 'fail:compressVp9', env: LONG })
    const { id, folder } = await imported(h)

    expect(await h.service.compress(id)).toEqual({
      outcome: 'failed',
      bytes: null,
      code: 'CAP_E_FFMPEG_FAILED',
    })
    expect((await readdir(folder)).sort()).toEqual(
      ['audio-16k.wav', 'import.json', 'palestra.mp4'].sort(),
    )
    expect(await readManifest(folder)).toMatchObject({
      compactResult: 'failed',
      code: 'CAP_E_FFMPEG_FAILED',
    })
  })

  it('cancelled: nothing of the copy is left', async () => {
    const h = await harness({ mode: 'slow', env: { ...LONG, STUB_SLOW_MS: '8000' } })
    const controller = new AbortController()
    // The import itself runs in mode slow too: let it finish first.
    const { id, folder } = await imported(h)

    const work = h.service.compress(id, { signal: controller.signal })
    await vi.waitUntil(
      () => h.progress.filter((item) => item.stage === 'compressing').length >= 2,
      { timeout: 60_000 },
    )
    controller.abort()

    expect(await work).toEqual({ outcome: 'cancelled', bytes: null })
    expect((await readdir(folder)).some((name) => name.includes('compact'))).toBe(false)
  }, 180_000)

  it('not-needed for a recording that is not an import, or a short video', async () => {
    const h = await harness()
    const other = h.library.createRecording({ filePath: h.dir.join('x', 'video.webm') })
    const { recordingId } = await h.service.run(
      await h.service.prepare(await h.pick('import-speech.mp4')),
    )

    expect(await h.service.compress(other.id)).toEqual({ outcome: 'not-needed', bytes: null })
    expect(await h.service.compress(recordingId)).toEqual({ outcome: 'not-needed', bytes: null })
  })
})

describe('cleanUpInterruptedImports', () => {
  async function leftover(
    h: Harness,
    state: string,
    files: Record<string, string>,
  ): Promise<string> {
    const folder = join(
      h.output,
      '2026-12',
      `KEYREC_2026-12-14_10-00-${state.length.toString().padStart(2, '0')}`,
    )
    await mkdir(folder, { recursive: true })
    for (const [name, text] of Object.entries(files)) await writeFile(join(folder, name), text)
    await writeFile(
      join(folder, 'import.json'),
      JSON.stringify({
        version: 1,
        state,
        original: 'aula.mp4',
        ...(state === 'compressing' ? { compact: 'aula-compact.webm', recordingId: 'r1' } : {}),
        startedAt: 1,
        updatedAt: 1,
      }),
    )
    return folder
  }

  it('removes an import that stopped while copying or extracting, and only its files', async () => {
    const h = await harness()
    const paths = createPathsService({ outputDirSetting: () => h.output })
    const copying = await leftover(h, 'copying', { 'aula.mp4.partial': 'x' })
    const extracting = await leftover(h, 'extracting', {
      'aula.mp4': 'x',
      'audio-16k.wav.tmp': 'x',
    })

    const done = await cleanUpInterruptedImports([h.output], {
      writeFileAtomic: (target, data) => paths.writeFileAtomic(target, data),
    })

    expect(done.map((item) => item.action)).toEqual(['removed', 'removed'])
    await expect(stat(copying)).rejects.toThrow()
    await expect(stat(extracting)).rejects.toThrow()
  })

  it('keeps a folder that holds a file the import did not make', async () => {
    const h = await harness()
    const paths = createPathsService({ outputDirSetting: () => h.output })
    const folder = await leftover(h, 'copying', { 'aula.mp4.partial': 'x', 'notes.txt': 'mine' })

    const done = await cleanUpInterruptedImports([h.output], {
      writeFileAtomic: (target, data) => paths.writeFileAtomic(target, data),
    })

    expect(done.map((item) => item.action)).toEqual(['kept-unknown-files'])
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('mine')
  })

  it('drops the half-made compact copy of an import that stopped while compacting', async () => {
    const h = await harness()
    const paths = createPathsService({ outputDirSetting: () => h.output })
    const folder = await leftover(h, 'compressing', {
      'aula.mp4': 'x',
      'audio-16k.wav': 'x',
      'aula-compact.webm.tmp': 'x',
    })

    const done = await cleanUpInterruptedImports([h.output], {
      writeFileAtomic: (target, data) => paths.writeFileAtomic(target, data),
    })

    expect(done.map((item) => item.action)).toEqual(['compact-interrupted'])
    expect((await readdir(folder)).sort()).toEqual(['audio-16k.wav', 'aula.mp4', 'import.json'])
    expect(await readManifest(folder)).toMatchObject({
      state: 'done',
      compactResult: 'interrupted',
      recordingId: 'r1',
    })
  })

  it('leaves a finished import and a capture folder alone', async () => {
    const h = await harness()
    const paths = createPathsService({ outputDirSetting: () => h.output })
    await leftover(h, 'done', { 'aula.mp4': 'x' })
    const capture = join(h.output, '2026-12', 'KEYREC_2026-12-14_11-00-00')
    await mkdir(capture, { recursive: true })
    await writeFile(join(capture, 'video.part.webm'), 'x')

    expect(
      await cleanUpInterruptedImports([h.output, h.dir.join('gone')], {
        writeFileAtomic: (target, data) => paths.writeFileAtomic(target, data),
      }),
    ).toEqual([])
    expect(await readdir(capture)).toEqual(['video.part.webm'])
  })
})
