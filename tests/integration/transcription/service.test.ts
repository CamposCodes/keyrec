import { copyFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createActor } from 'xstate'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => process.cwd() } }))

import { recordingMachine } from '../../../src/shared/machine/recordingMachine'
import { transcriptSchema, type ModelInfo } from '../../../src/shared/transcription/types'
import { createMemoryLogger } from '../../../src/main/log'
import { createFfmpegLocator } from '../../../src/main/ffmpeg/locate'
import { createFfmpegService } from '../../../src/main/ffmpeg/service'
import { openLibrary, type LibraryService } from '../../../src/main/services/library'
import { createWhisperBinaryResolver } from '../../../src/main/transcription/binary'
import { bridgeRecordingMachine } from '../../../src/main/transcription/bridge'
import {
  TranscriptionService,
  type JobOutcome,
  type TranscriptionEvents,
} from '../../../src/main/transcription/service'
import { createInProcessTranscriber } from '../../../src/main/transcription/worker'
import { MEDIA, readCalls, stubLaunch, type StubCall } from '../../unit/stubs/helpers'
import { makeTmpDir, type TmpDir } from '../helpers/tmpdir'

// TRX-10: the TranscriptionService with real processes (the whisper-cli and ffmpeg stubs of
// TEST-04), a real library on a temporary database and the recording machine.

const libraries: LibraryService[] = []
afterEach(() => {
  for (const library of libraries.splice(0)) library.close()
})

const MODEL: ModelInfo = {
  name: 'base',
  bytes: 10,
  multilingual: true,
  quant: 'f16',
  status: 'installed',
  downloadedBytes: 10,
  error: null,
}

type Event = {
  [K in keyof TranscriptionEvents]: { channel: K; payload: TranscriptionEvents[K]; at: number }
}[keyof TranscriptionEvents]

interface Setup {
  dir: TmpDir
  library: LibraryService
  service: TranscriptionService
  events: Event[]
  outcomes: JobOutcome[]
  addRecording(name?: string, withWav?: boolean): Promise<string>
  /** The command lines that the ffmpeg stub ran. */
  ffmpegCalls(): Promise<StubCall[]>
}

async function setup(
  options: {
    mode?: string
    env?: Record<string, string>
    binaryRoot?: string
  } = {},
): Promise<Setup> {
  const dir = await makeTmpDir('keyrec-trx-')
  const library = openLibrary({ path: dir.join('library.db'), logger: createMemoryLogger().logger })
  libraries.push(library)
  const model = await dir.write('models/ggml-base.bin', 'model')
  const resolver =
    options.binaryRoot === undefined
      ? createWhisperBinaryResolver({
          override: stubLaunch('whisper-cli', { mode: options.mode ?? 'ok', env: options.env }),
        })
      : createWhisperBinaryResolver({ root: options.binaryRoot })
  const ffmpeg = createFfmpegService({
    locator: createFfmpegLocator({
      override: {
        ffmpeg: stubLaunch('ffmpeg', { mode: 'ok', callsFile: dir.join('ffmpeg-calls.jsonl') }),
        ffprobe: stubLaunch('ffprobe'),
      },
    }),
  })
  const events: Event[] = []
  const service = new TranscriptionService({
    worker: createInProcessTranscriber(),
    resolver,
    models: {
      get: (name) => Promise.resolve(name === 'base' ? MODEL : undefined),
      pathOf: (name) => Promise.resolve(name === 'base' ? model : undefined),
    },
    library: () => library,
    ffmpeg,
    emit: (channel, payload) => {
      events.push({ channel, payload, at: Date.now() } as Event)
    },
    threads: 2,
    tempDir: dir.join('tmp'),
  })
  const outcomes: JobOutcome[] = []
  service.onJobEnd((_job, outcome) => outcomes.push(outcome))
  let count = 0
  const addRecording = async (name = `rec${String(++count)}`, withWav = true): Promise<string> => {
    const video = await dir.write(`${name}/video.webm`, await readFile(join(MEDIA, 'sample.webm')))
    if (withWav) await copyFile(join(MEDIA, 'speech-16k-mono.wav'), dir.join(name, 'audio-16k.wav'))
    return library.createRecording({ filePath: video, title: name, durationMs: 11_000 }).id
  }
  const ffmpegCalls = () => readCalls(dir.join('ffmpeg-calls.jsonl'))
  return { dir, library, service, events, outcomes, addRecording, ffmpegCalls }
}

const start = (service: TranscriptionService, recordingId: string) =>
  service.start({
    recordingId,
    model: 'base',
    language: 'auto',
    translate: false,
    vad: false,
    speakers: false,
  })

async function until(check: () => boolean, timeoutMs = 10_000): Promise<void> {
  const end = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

describe('TranscriptionService', () => {
  it('persists transcript.json, indexes it and answers trx.get', async () => {
    const { service, library, events, outcomes, addRecording, dir } = await setup()
    const id = await addRecording('meeting')
    const { jobId } = await start(service, id)
    await until(() => outcomes.length === 1)
    expect(outcomes[0]?.type).toBe('done')
    const done = events.find((event) => event.channel === 'trx.done')
    expect(done?.payload).toMatchObject({ jobId, recordingId: id, language: 'en' })
    const path = dir.join('meeting', 'transcript.json')
    const transcript = transcriptSchema.parse(JSON.parse(await readFile(path, 'utf8')))
    expect(transcript.segments.length).toBeGreaterThan(0)
    expect(transcript.detectedLanguageProb).toBeCloseTo(0.977931)
    expect(library.getTranscriptInfo(id)).toMatchObject({ status: 'done', jsonPath: path })
    expect(library.search('fellow').hits.map((hit) => hit.recording.id)).toEqual([id])
    expect(await service.get(id)).toEqual(transcript)
    expect(service.list()[0]).toMatchObject({ jobId, state: 'done', stage: 'done', pct: 100 })
    const stages = events.filter((e) => e.channel === 'trx.progress').map((e) => e.payload.stage)
    expect(stages).toEqual(
      expect.arrayContaining(['loading-model', 'transcribing', 'writing', 'done']),
    )
    const exported = await service.export(id, ['srt', 'md'])
    expect(exported).toEqual([
      dir.join('meeting', 'transcript.srt'),
      dir.join('meeting', 'transcript.md'),
    ])
    expect(await readFile(exported[0] as string, 'utf8')).toContain('-->')
  })

  it('extracts the WAV with ffmpeg when the recorder left none', async () => {
    const { service, events, outcomes, addRecording } = await setup()
    const id = await addRecording('novav', false)
    await start(service, id)
    await until(() => outcomes.length === 1)
    expect(outcomes[0]?.type).toBe('done')
    expect(
      events.some((e) => e.channel === 'trx.progress' && e.payload.stage === 'extracting'),
    ).toBe(true)
  })

  it('reads the audio of an imported video from its original, with the demuxer of its container', async () => {
    const { service, library, outcomes, dir, ffmpegCalls } = await setup()
    const original = await dir.write(
      'aula/aula 3.mov',
      await readFile(join(MEDIA, 'import-speech.mov')),
    )
    const compact = await dir.write(
      'aula/aula 3-compact.webm',
      await readFile(join(MEDIA, 'sample.webm')),
    )
    const id = library.createRecording({
      filePath: original,
      title: 'aula 3',
      container: 'mov',
      sourceKind: 'import',
      durationMs: 11_000,
      compactPath: compact,
      compactSize: 1,
    }).id

    await start(service, id)
    await until(() => outcomes.length === 1)

    expect(outcomes[0]?.type).toBe('done')
    const wav = (await ffmpegCalls()).find((call) => call.job === 'wav16k')
    const argv = wav?.argv ?? []
    expect(argv[argv.indexOf('-i') + 1]).toBe(original)
    expect(argv.slice(argv.indexOf('-i') - 2, argv.indexOf('-i'))).toEqual([
      '-f',
      'mov,mp4,m4a,3gp,3g2,mj2',
    ])
    expect(argv).toContain('-codec_whitelist')
    expect(argv.join(' ')).not.toContain('compact')
  })

  it('reads the WAV that is registered with the recording, without ffmpeg', async () => {
    const { service, library, outcomes, dir, ffmpegCalls } = await setup()
    const original = await dir.write(
      'aula/aula.mp4',
      await readFile(join(MEDIA, 'import-speech.mp4')),
    )
    const audio = dir.join('aula', 'som.wav')
    await copyFile(join(MEDIA, 'speech-16k-mono.wav'), audio)
    const id = library.createRecording({
      filePath: original,
      container: 'mp4',
      sourceKind: 'import',
      audioPath: audio,
    }).id

    await start(service, id)
    await until(() => outcomes.length === 1)

    expect(outcomes[0]?.type).toBe('done')
    expect(await ffmpegCalls()).toEqual([])
  })

  it('runs one job at a time, in order', async () => {
    const { service, outcomes, addRecording } = await setup({
      mode: 'slow',
      env: { STUB_SLOW_MS: '600' },
    })
    const a = await start(service, await addRecording())
    const b = await start(service, await addRecording())
    expect(service.list().map((job) => job.state)).toEqual(['running', 'queued'])
    await until(() => outcomes.length === 2, 20_000)
    const jobs = service.list()
    expect(jobs.map((job) => job.jobId)).toEqual([a.jobId, b.jobId])
    expect(jobs.every((job) => job.state === 'done')).toBe(true)
    expect((jobs[1]?.startedAt ?? 0) >= (jobs[0]?.startedAt ?? 0)).toBe(true)
  })

  it('cancels a running job within 3 s and goes on with the queue', async () => {
    const { service, events, outcomes, addRecording } = await setup({
      mode: 'slow',
      env: { STUB_SLOW_MS: '20000' },
    })
    const a = await start(service, await addRecording())
    const b = await start(service, await addRecording())
    await until(() => events.some((e) => e.channel === 'trx.progress' && e.payload.pct !== null))
    const started = Date.now()
    await service.cancel(a.jobId)
    expect(Date.now() - started).toBeLessThan(3_000)
    expect(service.list()[0]).toMatchObject({ jobId: a.jobId, state: 'cancelled' })
    expect(outcomes[0]).toEqual({ type: 'cancelled' })
    await until(() => service.list()[1]?.state === 'running')
    await service.cancel(b.jobId)
    expect(events.some((e) => e.channel === 'trx.error')).toBe(false)
  })

  it('cancels everything on quit and accepts nothing after', async () => {
    const { service, outcomes, addRecording } = await setup({ mode: 'hang' })
    await start(service, await addRecording())
    await start(service, await addRecording())
    await until(() => service.list()[0]?.stage === 'transcribing')
    const started = Date.now()
    await service.cancelAll()
    expect(Date.now() - started).toBeLessThan(3_000)
    expect(service.list().map((job) => job.state)).toEqual(['cancelled', 'cancelled'])
    expect(outcomes).toEqual([{ type: 'cancelled' }, { type: 'cancelled' }])
    await expect(start(service, await addRecording())).rejects.toBeDefined()
  })

  it('sends progress with less than 1 s between updates', async () => {
    const { service, events, outcomes, addRecording } = await setup({
      mode: 'slow',
      env: { STUB_SLOW_MS: '3000' },
    })
    await start(service, await addRecording())
    await until(() => outcomes.length === 1, 15_000)
    const transcribing = events.filter(
      (e) =>
        e.channel === 'trx.progress' &&
        e.payload.stage === 'transcribing' &&
        e.payload.pct !== null,
    )
    expect(transcribing.length).toBeGreaterThan(3)
    const gaps = transcribing.slice(1).map((e, index) => e.at - (transcribing[index]?.at ?? e.at))
    expect(Math.max(...gaps)).toBeLessThan(1_000)
    // Throttled to 4 Hz.
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(200)
  })

  it.each([
    ['crash', 'TRX_E_WHISPER_FAILED'],
    ['badjson', 'TRX_E_BAD_OUTPUT'],
  ])('%s: sends trx.error %s and stores the failed run', async (mode, code) => {
    const { service, library, events, outcomes, addRecording } = await setup({ mode })
    const id = await addRecording()
    await start(service, id)
    await until(() => outcomes.length === 1)
    expect(outcomes[0]).toMatchObject({ type: 'error', code })
    expect(events.find((e) => e.channel === 'trx.error')?.payload).toMatchObject({
      code,
      recordingId: id,
    })
    expect(library.getTranscriptInfo(id)).toMatchObject({ status: 'error', error: code })
    expect(service.list()[0]).toMatchObject({ state: 'error', error: { code } })
  })

  it('fails with TRX_E_BINARY_MISSING, without hanging, when whisper-cli is not installed', async () => {
    const empty = await makeTmpDir('keyrec-nowhisper-')
    const { service, outcomes, addRecording } = await setup({ binaryRoot: empty.path })
    await start(service, await addRecording())
    await until(() => outcomes.length === 1)
    expect(outcomes[0]).toMatchObject({ type: 'error', code: 'TRX_E_BINARY_MISSING' })
  })

  it('refuses a model that is not installed and a recording that is not in the library', async () => {
    const { service, addRecording } = await setup()
    const id = await addRecording()
    await expect(
      service.start({
        recordingId: id,
        model: 'small',
        language: 'auto',
        translate: false,
        vad: false,
        speakers: false,
      }),
    ).rejects.toMatchObject({ code: 'TRX_E_MODEL_MISSING' })
    await expect(start(service, 'nope')).rejects.toMatchObject({ code: 'STO_E_FILE_MISSING' })
    expect(await service.get(id)).toBeNull()
  })
})

describe('the recording machine and the service', () => {
  const settings = () => ({ model: 'base', language: 'auto' as const, translate: false })

  it('transcribes when the machine enters transcribing, then sends transcribed', async () => {
    const { service, library, addRecording, dir } = await setup()
    const id = await addRecording('flow')
    const actor = createActor(recordingMachine).start()
    const stop = bridgeRecordingMachine(actor, service, settings)
    actor.send({ type: 'ready' })
    actor.send({ type: 'prepared' })
    actor.send({ type: 'started', at: 1 })
    actor.send({ type: 'stop', at: 2 })
    actor.send({ type: 'flushed', complete: true })
    actor.send({
      type: 'finalized',
      recordingId: id,
      videoPath: null,
      wavPath: dir.join('flow', 'audio-16k.wav'),
      transcribe: true,
    })
    expect(actor.getSnapshot().value).toBe('transcribing')
    await until(() => actor.getSnapshot().matches('done'))
    expect(actor.getSnapshot().context.recordingId).toBe(id)
    expect(library.getTranscriptInfo(id)?.status).toBe('done')
    stop()
    actor.stop()
  })

  it('ends at done marked not transcribed, with the code of the failed job', async () => {
    const { service, addRecording, dir } = await setup({ mode: 'crash' })
    const id = await addRecording('crashed')
    const actor = createActor(recordingMachine).start()
    const stop = bridgeRecordingMachine(actor, service, settings)
    actor.send({ type: 'ready' })
    actor.send({ type: 'prepared' })
    actor.send({ type: 'started', at: 1 })
    actor.send({ type: 'stop', at: 2 })
    actor.send({ type: 'flushed', complete: true })
    actor.send({
      type: 'finalized',
      recordingId: id,
      videoPath: null,
      wavPath: dir.join('crashed', 'audio-16k.wav'),
      transcribe: true,
    })
    await until(() => actor.getSnapshot().matches('done'))
    expect(actor.getSnapshot().context).toMatchObject({
      recordingId: id,
      transcriptError: 'TRX_E_WHISPER_FAILED',
      error: null,
    })
    stop()
    actor.stop()
  })

  it('ends at done marked TRX_E_MODEL_MISSING when the model of the settings is not installed', async () => {
    const { service, library, addRecording, dir } = await setup()
    const id = await addRecording('nomodel')
    const actor = createActor(recordingMachine).start()
    const stop = bridgeRecordingMachine(actor, service, () => ({ ...settings(), model: 'small' }))
    actor.send({ type: 'ready' })
    actor.send({ type: 'prepared' })
    actor.send({ type: 'started', at: 1 })
    actor.send({ type: 'stop', at: 2 })
    actor.send({ type: 'flushed', complete: true })
    actor.send({
      type: 'finalized',
      recordingId: id,
      videoPath: null,
      wavPath: dir.join('nomodel', 'audio-16k.wav'),
      transcribe: true,
    })
    await until(() => actor.getSnapshot().matches('done'))
    expect(actor.getSnapshot().context).toMatchObject({
      recordingId: id,
      transcriptError: 'TRX_E_MODEL_MISSING',
      error: null,
    })
    expect(library.getTranscriptInfo(id)?.status).not.toBe('done')
    stop()
    actor.stop()
  })

  it('sends cancelled when the user cancels the job', async () => {
    const { service, addRecording, dir } = await setup({ mode: 'hang' })
    const id = await addRecording('hung')
    const actor = createActor(recordingMachine).start()
    const stop = bridgeRecordingMachine(actor, service, settings)
    actor.send({ type: 'ready' })
    actor.send({ type: 'prepared' })
    actor.send({ type: 'started', at: 1 })
    actor.send({ type: 'stop', at: 2 })
    actor.send({ type: 'flushed', complete: true })
    actor.send({
      type: 'finalized',
      recordingId: id,
      videoPath: null,
      wavPath: dir.join('hung', 'audio-16k.wav'),
      transcribe: true,
    })
    await until(() => service.list()[0]?.state === 'running')
    await service.cancel(service.list()[0]?.jobId ?? '')
    await until(() => actor.getSnapshot().matches('done'))
    stop()
    actor.stop()
  })

  it('ends at done without a recording id', async () => {
    const { service } = await setup()
    const actor = createActor(recordingMachine).start()
    const stop = bridgeRecordingMachine(actor, service, settings)
    actor.send({ type: 'ready' })
    actor.send({ type: 'prepared' })
    actor.send({ type: 'started', at: 1 })
    actor.send({ type: 'stop', at: 2 })
    actor.send({ type: 'flushed', complete: true })
    actor.send({
      type: 'finalized',
      recordingId: null,
      videoPath: null,
      wavPath: '/x.wav',
      transcribe: true,
    })
    await until(() => actor.getSnapshot().matches('done'))
    expect(service.list()).toEqual([])
    stop()
    actor.stop()
  })
})
