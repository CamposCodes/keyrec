import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  modelInfoSchema,
  modelProgressSchema,
  transcriptionJobSchema,
  trxDoneSchema,
  trxExportRequestSchema,
  trxFailureSchema,
  trxProgressSchema,
  trxStartRequestSchema,
  type ModelInfo,
  type ModelProgress,
  type Transcript,
  type TranscriptionJob,
  type TrxDone,
  type TrxExportRequest,
  type TrxExportResult,
  type TrxFailure,
  type TrxProgress,
  type TrxStartRequest,
} from '../transcription/types'
import {
  buildRegistry,
  checkSamples,
  expectedApiKeys,
  type AnySchema,
  type EventChannelName,
  type EventOutput,
  type InvokeChannelName,
  type InvokeInput,
  type InvokeOutput,
  type KeyrecApi,
} from './core'
import * as trxDomain from './trx'

// The `trx` IPC domain (TRX-03). The generic contract suite (TEST-05) will check every domain; this
// is the check for this one with the checker that ARCH-06 ships, plus what only this contract knows:
// that it has the channels of docs/plan/03 section 5, and what each one answers.

const registry = buildRegistry({ './trx.ts': trxDomain.contract })

const recordingId = '0b7e4c52-5a58-4b0a-9a35-2d6f6f3c1a11'
const jobId = 'a3c1f0a0-6a43-4f4e-8f8e-1f6b8f3d2c55'
const job: TranscriptionJob = {
  jobId,
  recordingId,
  options: { model: 'base', language: 'auto', translate: false, vad: true, speakers: false },
  state: 'queued',
  stage: null,
  pct: null,
  error: null,
  queuedAt: 1_764_331_200_000,
  startedAt: null,
}
const model: ModelInfo = {
  name: 'base',
  bytes: 147_951_465,
  multilingual: true,
  quant: 'f16',
  status: 'not-downloaded',
  downloadedBytes: 0,
  error: null,
}
const transcript: Transcript = {
  version: 1,
  recordingId,
  model: 'base',
  language: 'pt',
  detectedLanguageProb: 0.99405,
  translated: false,
  durationMs: 12_000,
  createdAt: '2026-11-28T13:30:00.000Z',
  segments: [
    {
      id: 0,
      startMs: 0,
      endMs: 4_620,
      text: 'Olá, esta é uma gravação de teste.',
      words: [{ text: 'Olá,', startMs: 110, endMs: 480, p: 0.58 }],
    },
  ],
}

function responseSchema(channel: string): AnySchema {
  const info = registry.invoke.get(channel)
  if (info === undefined) throw new Error(`no invoke channel ${channel}`)
  return info.response
}

function requestSchema(channel: string): AnySchema {
  const info = registry.invoke.get(channel)
  if (info === undefined) throw new Error(`no invoke channel ${channel}`)
  return info.request
}

describe('the trx IPC domain', () => {
  it('has samples that its schemas accept and reject as declared', () => {
    expect(checkSamples({ './trx.ts': trxDomain })).toEqual([])
  })

  it('declares the channels of docs/plan 03 section 5, in two namespaces', () => {
    expect([...registry.invoke.keys()]).toEqual([
      'trx.start',
      'trx.cancel',
      'trx.list',
      'trx.get',
      'trx.export',
      'models.list',
      'models.download',
      'models.cancel',
      'models.delete',
      'models.space',
    ])
    expect([...registry.events.keys()]).toEqual([
      'trx.progress',
      'trx.done',
      'trx.error',
      'models.progress',
      'models.changed',
    ])
    expect([...registry.domains.keys()]).toEqual(['trx'])
    const namespaces = new Set([...registry.invoke.values()].map((info) => info.namespace))
    expect([...namespaces].sort()).toEqual(['models', 'trx'])
  })

  it('gives window.keyrec a call per invoke channel and an on<Name> per event', () => {
    expect(expectedApiKeys(registry)).toEqual({
      models: ['cancel', 'delete', 'download', 'list', 'onChanged', 'onProgress', 'space'],
      trx: ['cancel', 'export', 'get', 'list', 'onDone', 'onError', 'onProgress', 'start'],
    })
  })

  it('wires every channel to the shared schema that describes it', () => {
    expect(registry.invoke.get('trx.start')?.request).toBe(trxStartRequestSchema)
    expect(registry.invoke.get('trx.export')?.request).toBe(trxExportRequestSchema)
    expect(registry.events.get('trx.progress')?.payload).toBe(trxProgressSchema)
    expect(registry.events.get('trx.done')?.payload).toBe(trxDoneSchema)
    expect(registry.events.get('trx.error')?.payload).toBe(trxFailureSchema)
    expect(registry.events.get('models.progress')?.payload).toBe(modelProgressSchema)
    expect(registry.events.get('models.changed')?.payload).toBe(modelInfoSchema)
    expect(registry.invoke.get('trx.list')?.response.safeParse([job]).success).toBe(true)
    expect(transcriptionJobSchema.safeParse(job).success).toBe(true)
  })

  describe('answers', () => {
    it('trx.start with the id of the job it queued, and nothing else', () => {
      const schema = responseSchema('trx.start')
      expect(schema.safeParse({ jobId }).success).toBe(true)
      expect(schema.safeParse({ jobId, state: 'queued' }).success).toBe(false)
      expect(schema.safeParse({ jobId: '../x' }).success).toBe(false)
      expect(schema.safeParse(jobId).success).toBe(false)
      expect(schema.safeParse(undefined).success).toBe(false)
    })

    it('trx.list with the jobs, none included, and refuses a job that is malformed', () => {
      const schema = responseSchema('trx.list')
      expect(schema.safeParse([]).success).toBe(true)
      expect(schema.safeParse([job, { ...job, jobId: 'job-2' }]).success).toBe(true)
      expect(schema.safeParse([{ ...job, state: 'error' }]).success).toBe(false)
      expect(schema.safeParse(job).success).toBe(false)
      expect(schema.safeParse(undefined).success).toBe(false)
    })

    it('trx.get with the whole transcript, words included, or null when there is none', () => {
      const schema = responseSchema('trx.get')
      expect(schema.safeParse(transcript).success).toBe(true)
      expect(schema.safeParse(null).success).toBe(true)
      expect(schema.safeParse({ ...transcript, segments: [] }).success).toBe(true)
      // `undefined` is not an answer: "no transcript" is `null`, said on purpose.
      expect(schema.safeParse(undefined).success).toBe(false)
      expect(schema.safeParse({ ...transcript, version: 2 }).success).toBe(false)
      expect(schema.safeParse({ ...transcript, language: 'auto' }).success).toBe(false)
      expect(
        schema.safeParse({ ...transcript, segments: [{ ...transcript.segments[0], id: -1 }] })
          .success,
      ).toBe(false)
      expect(schema.safeParse(transcript.segments).success).toBe(false)
    })

    it('trx.export with the paths it wrote, none when the folder dialog was closed', () => {
      const schema = responseSchema('trx.export')
      expect(schema.safeParse({ paths: ['/home/someone/meeting.srt'] }).success).toBe(true)
      expect(schema.safeParse({ paths: [] }).success).toBe(true)
      expect(schema.safeParse(['/home/someone/meeting.srt']).success).toBe(false)
      expect(schema.safeParse({ paths: [7] }).success).toBe(false)
    })

    it('models.list with the rows of the manager', () => {
      const schema = responseSchema('models.list')
      expect(schema.safeParse([model]).success).toBe(true)
      expect(schema.safeParse([]).success).toBe(true)
      expect(schema.safeParse([{ ...model, status: 'installed' }]).success).toBe(false)
      expect(schema.safeParse(model).success).toBe(false)
    })

    it.each(['trx.cancel', 'models.download', 'models.cancel', 'models.delete'])(
      '%s with nothing: the news comes as an event',
      (channel) => {
        const schema = responseSchema(channel)
        expect(schema.safeParse(undefined).success).toBe(true)
        expect(schema.safeParse({}).success).toBe(false)
        expect(schema.safeParse(null).success).toBe(false)
        expect(schema.safeParse(true).success).toBe(false)
      },
    )
  })

  it('models.space with the bytes needed, the bytes free (or null) and the drive (or null)', () => {
    const schema = responseSchema('models.space')
    expect(schema.safeParse({ requiredBytes: 10, freeBytes: 5, drive: 'C:' }).success).toBe(true)
    expect(schema.safeParse({ requiredBytes: 10, freeBytes: null, drive: null }).success).toBe(true)
    expect(schema.safeParse({ requiredBytes: 10, freeBytes: 5, drive: 'C:\\' }).success).toBe(false)
    expect(schema.safeParse({ requiredBytes: -1, freeBytes: 5, drive: null }).success).toBe(false)
    expect(schema.safeParse({ requiredBytes: 10, freeBytes: 5 }).success).toBe(false)
  })

  describe('takes', () => {
    it.each(['trx.list', 'models.list'])('%s with no argument', (channel) => {
      const schema = requestSchema(channel)
      expect(schema.safeParse(undefined).success).toBe(true)
      expect(schema.safeParse({}).success).toBe(false)
      expect(schema.safeParse(null).success).toBe(false)
    })

    it('trx.get with a recording id, and no path', () => {
      const schema = requestSchema('trx.get')
      expect(schema.safeParse({ recordingId }).success).toBe(true)
      expect(schema.safeParse({ recordingId: '/tmp/meeting/transcript.json' }).success).toBe(false)
      expect(schema.safeParse({ recordingId, path: '/tmp/transcript.json' }).success).toBe(false)
      expect(schema.safeParse(recordingId).success).toBe(false)
    })

    it('trx.cancel with a job id, and models.* with a model name, in an object', () => {
      expect(requestSchema('trx.cancel').safeParse({ jobId }).success).toBe(true)
      expect(requestSchema('trx.cancel').safeParse(jobId).success).toBe(false)
      for (const channel of ['models.download', 'models.cancel', 'models.delete', 'models.space']) {
        expect(requestSchema(channel).safeParse({ name: 'large-v3-turbo-q5_0' }).success).toBe(true)
        expect(requestSchema(channel).safeParse({ name: '../ggml-base' }).success).toBe(false)
        expect(requestSchema(channel).safeParse('base').success).toBe(false)
      }
    })

    it('no path from the renderer in any request: ids, names, enums and flags only', () => {
      // 03 section 5 had `dir?` on the export. The renderer names a recording or a model and main
      // does the rest (docs/plan: "the renderer never sends file paths for main to open").
      const request = {
        recordingId,
        formats: ['srt'],
        destination: 'recording-folder',
      }
      const schema = requestSchema('trx.export')
      expect(schema.safeParse(request).success).toBe(true)
      expect(schema.safeParse({ ...request, dir: '/tmp' }).success).toBe(false)
      expect(schema.safeParse({ ...request, destination: '/tmp' }).success).toBe(false)
      expect(schema.safeParse({ ...request, recordingId: '/tmp/meeting' }).success).toBe(false)
    })
  })
})

// Checked by `npm run typecheck`; at run time these assertions do nothing. They prove that the file
// joined `IpcContracts` by itself, so that `window.keyrec` and the typed `emit` know both namespaces.
type Nothing = ReturnType<() => void>

describe('the types derived from the contract', () => {
  it('give the renderer typed calls', () => {
    expectTypeOf<KeyrecApi>().toHaveProperty('trx')
    expectTypeOf<KeyrecApi>().toHaveProperty('models')

    expectTypeOf<KeyrecApi['trx']['start']>().parameter(0).toEqualTypeOf<TrxStartRequest>()
    expectTypeOf<KeyrecApi['trx']['start']>().returns.toEqualTypeOf<Promise<{ jobId: string }>>()
    expectTypeOf<KeyrecApi['trx']['cancel']>().parameter(0).toEqualTypeOf<{ jobId: string }>()
    expectTypeOf<KeyrecApi['trx']['cancel']>().returns.toEqualTypeOf<Promise<Nothing>>()
    expectTypeOf<KeyrecApi['trx']['list']>().returns.toEqualTypeOf<Promise<TranscriptionJob[]>>()
    expectTypeOf<KeyrecApi['trx']['get']>().parameter(0).toEqualTypeOf<{ recordingId: string }>()
    expectTypeOf<KeyrecApi['trx']['get']>().returns.toEqualTypeOf<Promise<Transcript | null>>()
    expectTypeOf<KeyrecApi['trx']['export']>().parameter(0).toEqualTypeOf<TrxExportRequest>()
    expectTypeOf<KeyrecApi['trx']['export']>().returns.toEqualTypeOf<Promise<TrxExportResult>>()

    expectTypeOf<KeyrecApi['models']['list']>().returns.toEqualTypeOf<Promise<ModelInfo[]>>()
    expectTypeOf<KeyrecApi['models']['download']>().parameter(0).toEqualTypeOf<{ name: string }>()
    expectTypeOf<KeyrecApi['models']['delete']>().returns.toEqualTypeOf<Promise<Nothing>>()
  })

  it('give the renderer typed listeners that return the function that unsubscribes', () => {
    expectTypeOf<KeyrecApi['trx']['onProgress']>()
      .parameter(0)
      .toEqualTypeOf<(payload: TrxProgress) => void>()
    expectTypeOf<KeyrecApi['trx']['onDone']>()
      .parameter(0)
      .toEqualTypeOf<(payload: TrxDone) => void>()
    expectTypeOf<KeyrecApi['trx']['onError']>()
      .parameter(0)
      .toEqualTypeOf<(payload: TrxFailure) => void>()
    expectTypeOf<KeyrecApi['models']['onProgress']>()
      .parameter(0)
      .toEqualTypeOf<(payload: ModelProgress) => void>()
    expectTypeOf<KeyrecApi['models']['onChanged']>()
      .parameter(0)
      .toEqualTypeOf<(payload: ModelInfo) => void>()
    expectTypeOf<KeyrecApi['trx']['onProgress']>().returns.toEqualTypeOf<() => void>()
  })

  it('give main a typed emit', () => {
    expectTypeOf<'trx.start'>().toExtend<InvokeChannelName>()
    expectTypeOf<'models.download'>().toExtend<InvokeChannelName>()
    expectTypeOf<'trx.progress'>().not.toExtend<InvokeChannelName>()
    expectTypeOf<'trx.progress'>().toExtend<EventChannelName>()
    expectTypeOf<'models.changed'>().toExtend<EventChannelName>()
    expectTypeOf<'trx.start'>().not.toExtend<EventChannelName>()
    expectTypeOf<InvokeInput<'trx.start'>>().toEqualTypeOf<TrxStartRequest>()
    expectTypeOf<InvokeOutput<'models.list'>>().toEqualTypeOf<ModelInfo[]>()
    expectTypeOf<EventOutput<'trx.progress'>>().toEqualTypeOf<TrxProgress>()
    expectTypeOf<EventOutput<'models.progress'>>().toEqualTypeOf<ModelProgress>()
  })
})
