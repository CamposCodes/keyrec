import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { z } from 'zod'
import { getManifest, QUANTIZATIONS } from '../../main/models/manifest'
import { ERROR_CODES } from '../errors'
import { recordingIdSchema as libraryRecordingIdSchema } from '../ipc/library'
import {
  EXPORT_DESTINATIONS,
  EXPORT_FORMATS,
  JOB_STATES,
  LANGUAGE_AUTO,
  MODEL_QUANTIZATIONS,
  MODEL_STATUSES,
  SPEAKERS,
  TRANSCRIPT_VERSION,
  TRX_STAGES,
  WHISPER_LANGUAGES,
  exportDestinationSchema,
  exportFormatSchema,
  isWhisperLanguage,
  jobIdSchema,
  jobStateSchema,
  modelInfoSchema,
  modelNameSchema,
  modelProgressSchema,
  modelQuantizationSchema,
  modelStatusSchema,
  recordingIdSchema,
  segmentSchema,
  speakerSchema,
  toWhisperLanguage,
  transcriptSchema,
  transcriptionJobSchema,
  transcriptionLanguageSchema,
  transcriptionOptionsSchema,
  trxDoneSchema,
  trxExportRequestSchema,
  trxExportResultSchema,
  trxFailureSchema,
  trxProgressSchema,
  trxStageSchema,
  trxStartRequestSchema,
  whisperLanguageSchema,
  wordSchema,
  type ExportDestination,
  type ExportFormat,
  type JobState,
  type ModelInfo,
  type ModelProgress,
  type Segment,
  type Speaker,
  type Transcript,
  type TranscriptionJob,
  type TranscriptionLanguage,
  type TranscriptionOptions,
  type TrxDone,
  type TrxExportRequest,
  type TrxFailure,
  type TrxProgress,
  type TrxStage,
  type TrxStartRequest,
  type Word,
} from './types'

// The transcription types (TRX-03): what their schemas take and refuse, how they line up with the
// manifest of TRX-02 and the library of STO-02, and that a transcript can hold what the real
// whisper-cli v1.9.6 wrote (the captures of TEST-04). The channels are tested in
// src/shared/ipc/trx.test.ts.

function accepts(schema: z.ZodType, value: unknown): boolean {
  return schema.safeParse(value).success
}

/** Where a schema complains: the dotted path of every issue it found. */
function complaints(schema: z.ZodType, value: unknown): string[] {
  const result = schema.safeParse(value)
  return result.success ? [] : result.error.issues.map((issue) => issue.path.map(String).join('.'))
}

const recordingId = '0b7e4c52-5a58-4b0a-9a35-2d6f6f3c1a11'
const jobId = 'a3c1f0a0-6a43-4f4e-8f8e-1f6b8f3d2c55'

const word: Word = { text: 'fellow', startMs: 950, endMs: 1_590, p: 0.999065 }
const segment: Segment = {
  id: 0,
  startMs: 0,
  endMs: 10_560,
  text: 'And so, my fellow Americans, ask not what your country can do for you.',
  speaker: 'me',
  words: [word],
}
const transcript: Transcript = {
  version: 1,
  recordingId,
  model: 'base',
  language: 'en',
  detectedLanguageProb: 0.979171,
  translated: false,
  durationMs: 11_000,
  createdAt: '2026-11-28T13:30:00.000Z',
  segments: [segment],
}
const options: TranscriptionOptions = {
  model: 'base',
  language: 'auto',
  translate: false,
  vad: true,
  speakers: false,
}
const startRequest: TrxStartRequest = { recordingId, ...options }
const progress: TrxProgress = { jobId, recordingId, stage: 'transcribing', pct: 42 }
const done: TrxDone = {
  jobId,
  recordingId,
  transcriptPath: '/home/someone/Videos/KEYREC/2026-11/meeting/transcript.json',
  language: 'pt',
  detectedLanguageProb: 0.42,
  segmentCount: 4,
  wordCount: 31,
}
const failure: TrxFailure = {
  jobId,
  recordingId,
  code: 'TRX_E_WHISPER_FAILED',
  message: 'whisper-cli exited with code 139',
}
const job: TranscriptionJob = {
  jobId,
  recordingId,
  options,
  state: 'running',
  stage: 'transcribing',
  pct: 42,
  error: null,
  queuedAt: 1_764_331_200_000,
  startedAt: 1_764_331_201_000,
}
const exportRequest: TrxExportRequest = {
  recordingId,
  formats: ['srt', 'vtt'],
  destination: 'recording-folder',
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
const modelFailure: NonNullable<ModelInfo['error']> = {
  code: 'TRX_E_MODEL_CHECKSUM',
  message: 'The model failed its SHA-256 check',
}
const modelProgress: ModelProgress = {
  name: 'base',
  bytes: 1_048_576,
  total: 147_951_465,
  bps: 2_500_000.5,
}

describe('ids', () => {
  const good = ['0b7e4c52-5a58-4b0a-9a35-2d6f6f3c1a11', 'job-1', 'session_2026-11-28', 'A']
  const bad = ['', '-job', '_job', '../x', 'a/b', 'a\\b', 'a.b', 'a b', 'é', 'x'.repeat(65)]

  it.each([...good, 'x'.repeat(64)])('accepts the id %s', (id) => {
    expect(accepts(jobIdSchema, id)).toBe(true)
    expect(accepts(recordingIdSchema, id)).toBe(true)
  })

  it.each(bad)('refuses the id %j: it could name a path, or it is empty or too long', (id) => {
    expect(accepts(jobIdSchema, id)).toBe(false)
    expect(accepts(recordingIdSchema, id)).toBe(false)
  })

  it.each([undefined, null, 7, {}, ['a']])('refuses %j, which is not a string', (value) => {
    expect(accepts(jobIdSchema, value)).toBe(false)
  })

  it('takes the same recording ids as the library (STO-02), the key the two domains share', () => {
    for (const id of [...good, ...bad, 'x'.repeat(64)]) {
      expect(accepts(recordingIdSchema, id), id).toBe(accepts(libraryRecordingIdSchema, id))
    }
  })
})

describe('model names', () => {
  it('accepts every model of the bundled manifest (TRX-02), and its VAD file', () => {
    const manifest = getManifest()
    for (const entry of [...manifest.models, manifest.vad]) {
      expect(accepts(modelNameSchema, entry.name), entry.name).toBe(true)
    }
  })

  it.each([
    '',
    'Base',
    'base model',
    '../ggml-base',
    'base/small',
    '.hidden',
    '-base',
    '_base',
    'x'.repeat(65),
  ])('refuses %j', (name) => {
    expect(accepts(modelNameSchema, name)).toBe(false)
  })

  it('has the precisions of the manifest, in its order, and every model uses one of them', () => {
    expect([...MODEL_QUANTIZATIONS]).toEqual([...QUANTIZATIONS])
    for (const entry of getManifest().models) {
      expect(accepts(modelQuantizationSchema, entry.quant), entry.name).toBe(true)
    }
    expect(accepts(modelQuantizationSchema, 'q4_0')).toBe(false)
  })
})

describe('languages', () => {
  it('lists the 100 languages of whisper.cpp, in the order of their ids', () => {
    // `g_lang` of src/whisper.cpp at the commit pinned in resources/whisper/VERSION.json.
    expect(WHISPER_LANGUAGES).toHaveLength(100)
    expect(new Set(WHISPER_LANGUAGES).size).toBe(100)
    for (const code of WHISPER_LANGUAGES) expect(code).toMatch(/^[a-z]{2,3}$/)
    expect(WHISPER_LANGUAGES.indexOf('en')).toBe(0)
    expect(WHISPER_LANGUAGES.indexOf('pt')).toBe(8)
    expect(WHISPER_LANGUAGES.indexOf('haw')).toBe(93)
    expect(WHISPER_LANGUAGES.at(-1)).toBe('yue')
  })

  it('takes `auto` and every code for a job, and nothing else', () => {
    expect(LANGUAGE_AUTO).toBe('auto')
    for (const code of ['auto', ...WHISPER_LANGUAGES]) {
      expect(accepts(transcriptionLanguageSchema, code), code).toBe(true)
    }
    // whisper-cli takes `pt`: a locale or a name is an unknown language, which ends its run with
    // exit code 0 and no file.
    for (const bad of ['pt-BR', 'pt_BR', 'PT', 'Auto', 'portuguese', 'xx', '', ' pt', null, 8]) {
      expect(accepts(transcriptionLanguageSchema, bad), String(bad)).toBe(false)
    }
  })

  it('keeps `auto` out of the language of a transcript, which is always a real one', () => {
    expect(accepts(whisperLanguageSchema, 'auto')).toBe(false)
    expect(accepts(whisperLanguageSchema, 'pt')).toBe(true)
    expect(isWhisperLanguage('pt')).toBe(true)
    expect(isWhisperLanguage('auto')).toBe(false)
    expect(isWhisperLanguage('pt-BR')).toBe(false)
  })

  it.each([
    ['pt-BR', 'pt'],
    ['pt_BR', 'pt'],
    ['PT', 'pt'],
    [' pt-br ', 'pt'],
    ['pt_BR.UTF-8', 'pt'],
    ['zh-Hant-TW', 'zh'],
    ['ca@valencia', 'ca'],
    ['haw', 'haw'],
    ['yue-HK', 'yue'],
    ['en', 'en'],
  ])('maps the tag %j to the whisper language %s', (tag, code) => {
    expect(toWhisperLanguage(tag)).toBe(code)
  })

  it.each(['auto', '', 'C', 'POSIX', 'xx', 'xx-BR', 'portuguese', 'pt1', '-pt'])(
    'maps the tag %j to no language',
    (tag) => {
      expect(toWhisperLanguage(tag)).toBeUndefined()
    },
  )

  it('turns every tag it maps into something the job schema takes', () => {
    for (const tag of ['pt-BR', 'en-GB', 'zh-Hans', 'es_AR.UTF-8']) {
      expect(accepts(transcriptionLanguageSchema, toWhisperLanguage(tag)), tag).toBe(true)
    }
  })
})

describe('words, segments and transcripts', () => {
  it('accepts a transcript with words and speakers, and one with neither', () => {
    expect(transcriptSchema.parse(transcript)).toEqual(transcript)
    const bare: Segment = { id: 1, startMs: 10_560, endMs: 11_000, text: 'Thank you.' }
    expect(accepts(transcriptSchema, { ...transcript, segments: [bare] })).toBe(true)
    // A language that was chosen, not detected, has no probability.
    const chosen = structuredClone(transcript)
    delete chosen.detectedLanguageProb
    expect('detectedLanguageProb' in chosen).toBe(false)
    expect(accepts(transcriptSchema, chosen)).toBe(true)
  })

  it('accepts a transcript with no segments: audio under 100 ms, or silence, says nothing', () => {
    expect(accepts(transcriptSchema, { ...transcript, segments: [], durationMs: 50 })).toBe(true)
  })

  it('accepts a segment or a word that has no length, and one that starts at 0', () => {
    expect(accepts(segmentSchema, { ...segment, startMs: 500, endMs: 500 })).toBe(true)
    expect(accepts(wordSchema, { ...word, startMs: 320, endMs: 320 })).toBe(true)
    expect(accepts(wordSchema, { ...word, startMs: 0, p: 0 })).toBe(true)
    expect(accepts(wordSchema, { ...word, p: 1 })).toBe(true)
  })

  it('refuses a segment or a word that ends before it starts, and says which field', () => {
    expect(complaints(segmentSchema, { ...segment, startMs: 600, endMs: 599 })).toEqual(['endMs'])
    expect(complaints(wordSchema, { ...word, startMs: 600, endMs: 599 })).toEqual(['endMs'])
    expect(
      complaints(transcriptSchema, { ...transcript, segments: [{ ...segment, endMs: -1 }] }),
    ).toContain('segments.0.endMs')
  })

  it('refuses times that are negative, fractional or not numbers', () => {
    for (const bad of [-1, 1.5, '10', null, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(accepts(segmentSchema, { ...segment, startMs: bad }), String(bad)).toBe(false)
      expect(accepts(wordSchema, { ...word, endMs: bad }), String(bad)).toBe(false)
    }
    expect(accepts(transcriptSchema, { ...transcript, durationMs: -1 })).toBe(false)
    expect(accepts(transcriptSchema, { ...transcript, durationMs: 1.5 })).toBe(false)
  })

  it('refuses text that whisper-cli wrote and the normalizer has not cleaned', () => {
    // whisper writes " And so, ..." with a leading space.
    for (const bad of [' And so', 'And so ', '\tAnd so', 'And so\n', '', ' ']) {
      expect(accepts(segmentSchema, { ...segment, text: bad }), JSON.stringify(bad)).toBe(false)
      expect(accepts(wordSchema, { ...word, text: bad }), JSON.stringify(bad)).toBe(false)
    }
    expect(accepts(segmentSchema, { ...segment, text: 'Olá, esta é uma gravação.' })).toBe(true)
  })

  it('refuses a probability outside 0 to 1', () => {
    for (const bad of [-0.1, 1.1, Number.NaN, '0.5']) {
      expect(accepts(wordSchema, { ...word, p: bad }), String(bad)).toBe(false)
      expect(accepts(transcriptSchema, { ...transcript, detectedLanguageProb: bad })).toBe(false)
    }
  })

  it('knows the two speakers of a recording with two tracks', () => {
    expect([...SPEAKERS]).toEqual(['me', 'others'])
    for (const speaker of SPEAKERS) {
      expect(accepts(segmentSchema, { ...segment, speaker }), speaker).toBe(true)
    }
    expect(accepts(speakerSchema, 'Me')).toBe(false)
    expect(accepts(segmentSchema, { ...segment, speaker: 'Speaker 1' })).toBe(false)
    expect(accepts(segmentSchema, { ...segment, speaker: null })).toBe(false)
  })

  it('refuses a segment id that is not a whole number from 0, or that repeats', () => {
    for (const bad of [-1, 0.5, '0', null]) {
      expect(accepts(segmentSchema, { ...segment, id: bad }), String(bad)).toBe(false)
    }
    const second: Segment = { ...segment, id: 1, startMs: 11_000, endMs: 12_000 }
    expect(accepts(transcriptSchema, { ...transcript, segments: [segment, second] })).toBe(true)
    expect(
      complaints(transcriptSchema, { ...transcript, segments: [segment, { ...second, id: 0 }] }),
    ).toEqual(['segments.1.id'])
  })

  it('refuses a transcript that is not a version 1, is for no recording or is in `auto`', () => {
    expect(TRANSCRIPT_VERSION).toBe(1)
    expect(accepts(transcriptSchema, { ...transcript, version: 2 })).toBe(false)
    expect(accepts(transcriptSchema, { ...transcript, recordingId: '../x' })).toBe(false)
    expect(accepts(transcriptSchema, { ...transcript, model: 'Base' })).toBe(false)
    // The language of the audio is a language, never "detect it".
    expect(accepts(transcriptSchema, { ...transcript, language: 'auto' })).toBe(false)
    expect(accepts(transcriptSchema, { ...transcript, language: 'pt-BR' })).toBe(false)
    expect(accepts(transcriptSchema, { ...transcript, translated: undefined })).toBe(false)
    expect(accepts(transcriptSchema, { ...transcript, segments: undefined })).toBe(false)
  })

  it('wants the creation time in UTC, as Date.toISOString writes it', () => {
    expect(accepts(transcriptSchema, { ...transcript, createdAt: new Date().toISOString() })).toBe(
      true,
    )
    for (const bad of ['yesterday', '2026-11-28', '2026-11-28T13:30:00+01:00', 1_764_331_200_000]) {
      expect(accepts(transcriptSchema, { ...transcript, createdAt: bad }), String(bad)).toBe(false)
    }
  })

  it('refuses a key it does not know, in every object of a transcript', () => {
    const objects: [string, z.ZodType, object][] = [
      ['word', wordSchema, word],
      ['segment', segmentSchema, segment],
      ['transcript', transcriptSchema, transcript],
    ]
    for (const [name, schema, value] of objects) {
      expect(accepts(schema, value), `${name} as it is`).toBe(true)
      expect(accepts(schema, { ...value, avgLogProb: -0.3 }), `${name} with an extra key`).toBe(
        false,
      )
    }
  })
})

// The captures of tests/fixtures/whisper are what the pinned whisper-cli wrote (TEST-04 holds them
// to it). This is the check that the Transcript can hold them: a small normalizer, which is what
// TRX-09 will be, turns each into a Transcript, and the schema accepts it. If whisper-cli gave a
// segment with an end before its start, or text the schema cannot take after a trim, it shows here.
describe('a transcript made from the real output of whisper-cli v1.9.6', () => {
  interface Token {
    text: string
    offsets?: { from: number; to: number }
    p: number
  }
  interface Capture {
    result: { language: string }
    params: { translate: boolean }
    transcription: {
      offsets: { from: number; to: number }
      text: string
      tokens?: Token[]
    }[]
  }

  const CAPTURES = fileURLToPath(new URL('../../../tests/fixtures/whisper/', import.meta.url))
  const MARKER = /^\[_.*_\]$/

  function readCapture(name: string): Capture {
    return JSON.parse(readFileSync(join(CAPTURES, `${name}.json`), 'utf8')) as Capture
  }

  /** Drops the markers (`[_BEG_]`, `[_TT_n]`) and joins the tokens that make up one word. */
  function wordsOf(tokens: readonly Token[]): Word[] {
    const words: Word[] = []
    for (const token of tokens) {
      const { offsets } = token
      if (MARKER.test(token.text) || offsets === undefined || token.text.trim() === '') continue
      const last = words.at(-1)
      if (last === undefined || token.text.startsWith(' ')) {
        words.push({
          text: token.text.trim(),
          startMs: offsets.from,
          endMs: offsets.to,
          p: token.p,
        })
      } else {
        last.text += token.text
        last.endMs = Math.max(last.endMs, offsets.to)
        last.p = Math.min(last.p, token.p)
      }
    }
    return words
  }

  function transcriptOf(capture: Capture): Transcript {
    return {
      version: TRANSCRIPT_VERSION,
      recordingId,
      model: 'tiny',
      language: whisperLanguageSchema.parse(capture.result.language),
      translated: capture.params.translate,
      durationMs: capture.transcription.at(-1)?.offsets.to ?? 0,
      createdAt: new Date(0).toISOString(),
      segments: capture.transcription.map((entry, index) => ({
        id: index,
        startMs: entry.offsets.from,
        endMs: entry.offsets.to,
        text: entry.text.trim(),
        words: entry.tokens === undefined ? undefined : wordsOf(entry.tokens),
      })),
    }
  }

  it.each(['en', 'pt-BR', 'long', 'empty'])('holds the capture %s', (name) => {
    const built = transcriptOf(readCapture(name))
    expect(transcriptSchema.safeParse(built).error?.issues ?? []).toEqual([])
  })

  it('keeps the words and the accents of a capture that has tokens (-ojf)', () => {
    const built = transcriptSchema.parse(transcriptOf(readCapture('pt-BR')))
    expect(built.language).toBe('pt')
    expect(built.segments).toHaveLength(4)
    expect(built.segments[0]?.text).toBe('Olá, esta é uma gravação de teste do que elec.')
    expect(built.segments[0]?.words?.map((entry) => entry.text).slice(0, 4)).toEqual([
      'Olá,',
      'esta',
      'é',
      'uma',
    ])
  })

  it('holds a capture with no segments, which is what whisper-cli makes of audio under 100 ms', () => {
    const built = transcriptSchema.parse(transcriptOf(readCapture('empty')))
    expect(built.segments).toEqual([])
    expect(built.durationMs).toBe(0)
  })

  it('holds a capture of 300 segments with no words (-oj only)', () => {
    const built = transcriptSchema.parse(transcriptOf(readCapture('long')))
    expect(built.segments).toHaveLength(300)
    expect(built.segments.every((entry) => entry.words === undefined)).toBe(true)
  })

  it('does not hold the text as whisper-cli wrote it: the normalizer has to trim', () => {
    const raw = readCapture('en').transcription[0]?.text ?? ''
    expect(raw.startsWith(' ')).toBe(true)
    expect(accepts(segmentSchema, { ...segment, text: raw })).toBe(false)
    expect(accepts(segmentSchema, { ...segment, text: raw.trim() })).toBe(true)
  })
})

describe('jobs', () => {
  it('has the stages of docs/plan 03 section 5, in their order', () => {
    expect([...TRX_STAGES]).toEqual([
      'extracting',
      'loading-model',
      'transcribing',
      'writing',
      'done',
    ])
    for (const stage of TRX_STAGES) expect(accepts(trxStageSchema, stage), stage).toBe(true)
    expect(accepts(trxStageSchema, 'queued')).toBe(false)
  })

  it('has the states of a job, the queued and the cancelled ones included', () => {
    expect([...JOB_STATES]).toEqual(['queued', 'running', 'done', 'cancelled', 'error'])
    for (const state of JOB_STATES) expect(accepts(jobStateSchema, state), state).toBe(true)
    expect(accepts(jobStateSchema, 'paused')).toBe(false)
  })

  it('takes the options of a job, with or without the recording', () => {
    expect(transcriptionOptionsSchema.parse(options)).toEqual(options)
    expect(trxStartRequestSchema.parse(startRequest)).toEqual(startRequest)
    expect(
      accepts(trxStartRequestSchema, {
        recordingId,
        model: 'large-v3-turbo-q5_0',
        language: 'pt',
        translate: true,
        vad: false,
        speakers: true,
      }),
    ).toBe(true)
    // The options alone name no recording, and a request that does is a different object.
    expect(accepts(transcriptionOptionsSchema, startRequest)).toBe(false)
  })

  it('refuses a start request that is missing a field or has a bad one', () => {
    for (const key of Object.keys(startRequest)) {
      expect(accepts(trxStartRequestSchema, { ...startRequest, [key]: undefined }), key).toBe(false)
    }
    expect(accepts(trxStartRequestSchema, { ...startRequest, language: 'pt-BR' })).toBe(false)
    expect(accepts(trxStartRequestSchema, { ...startRequest, model: '../ggml-base' })).toBe(false)
    expect(accepts(trxStartRequestSchema, { ...startRequest, recordingId: 'a/b' })).toBe(false)
    for (const key of ['translate', 'vad', 'speakers']) {
      expect(accepts(trxStartRequestSchema, { ...startRequest, [key]: 'yes' }), key).toBe(false)
      expect(accepts(trxStartRequestSchema, { ...startRequest, [key]: 1 }), key).toBe(false)
    }
  })

  it('takes a progress with or without a percent, an estimate and the last text', () => {
    expect(trxProgressSchema.parse(progress)).toEqual(progress)
    expect(accepts(trxProgressSchema, { ...progress, stage: 'loading-model', pct: null })).toBe(
      true,
    )
    expect(accepts(trxProgressSchema, { ...progress, pct: 0 })).toBe(true)
    expect(accepts(trxProgressSchema, { ...progress, pct: 100, stage: 'done' })).toBe(true)
    expect(
      accepts(trxProgressSchema, {
        ...progress,
        etaMs: 38_000,
        lastText: '…e então decidimos mover o lançamento',
      }),
    ).toBe(true)
  })

  it('refuses a progress whose percent is not a whole number from 0 to 100', () => {
    for (const bad of [-1, 101, 42.5, '42', undefined, Number.NaN]) {
      expect(accepts(trxProgressSchema, { ...progress, pct: bad }), String(bad)).toBe(false)
    }
  })

  it('refuses a progress with an unknown stage, an unknown key or a bad estimate', () => {
    expect(accepts(trxProgressSchema, { ...progress, stage: 'uploading' })).toBe(false)
    expect(accepts(trxProgressSchema, { ...progress, backend: 'gpu' })).toBe(false)
    expect(accepts(trxProgressSchema, { ...progress, etaMs: -1 })).toBe(false)
    expect(accepts(trxProgressSchema, { ...progress, etaMs: 1.5 })).toBe(false)
    expect(accepts(trxProgressSchema, { ...progress, lastText: 5 })).toBe(false)
    expect(accepts(trxProgressSchema, { ...progress, recordingId: undefined })).toBe(false)
  })

  it('takes a done event, an empty transcript included, and refuses a malformed one', () => {
    expect(trxDoneSchema.parse(done)).toEqual(done)
    const chosen = structuredClone(done)
    delete chosen.detectedLanguageProb
    expect(accepts(trxDoneSchema, { ...chosen, segmentCount: 0, wordCount: 0 })).toBe(true)
    expect(accepts(trxDoneSchema, { ...done, language: 'auto' })).toBe(false)
    expect(accepts(trxDoneSchema, { ...done, detectedLanguageProb: 1.5 })).toBe(false)
    expect(accepts(trxDoneSchema, { ...done, transcriptPath: '' })).toBe(false)
    expect(accepts(trxDoneSchema, { ...done, wordCount: -1 })).toBe(false)
    expect(accepts(trxDoneSchema, { ...done, segmentCount: 1.5 })).toBe(false)
  })

  it('takes any registered error code in a failure, and nothing else', () => {
    expect(trxFailureSchema.parse(failure)).toEqual(failure)
    const transcriptionCodes = ERROR_CODES.filter((code) => code.startsWith('TRX_E_'))
    expect(transcriptionCodes.length).toBeGreaterThan(0)
    for (const code of [...transcriptionCodes, 'CAP_E_FFMPEG_FAILED', 'CAP_E_FFMPEG_MISSING']) {
      expect(accepts(trxFailureSchema, { ...failure, code }), code).toBe(true)
    }
    for (const bad of ['TRX_E_NOT_A_CODE', 'whisper failed', '', undefined]) {
      expect(accepts(trxFailureSchema, { ...failure, code: bad }), String(bad)).toBe(false)
    }
    expect(accepts(trxFailureSchema, { ...failure, message: '' })).toBe(false)
  })

  describe('as the list of jobs shows them', () => {
    it('takes a job in each state', () => {
      expect(transcriptionJobSchema.parse(job)).toEqual(job)
      const queued = { ...job, state: 'queued', stage: null, pct: null, startedAt: null }
      expect(accepts(transcriptionJobSchema, queued)).toBe(true)
      const finished = { ...job, state: 'done', stage: 'done', pct: 100 }
      expect(accepts(transcriptionJobSchema, finished)).toBe(true)
      expect(accepts(transcriptionJobSchema, { ...job, state: 'cancelled' })).toBe(true)
      const failed = {
        ...job,
        state: 'error',
        error: { code: failure.code, message: failure.message },
      }
      expect(accepts(transcriptionJobSchema, failed)).toBe(true)
    })

    it('wants an error when the state is `error`, and only then', () => {
      const error = { code: failure.code, message: failure.message }
      expect(complaints(transcriptionJobSchema, { ...job, state: 'error' })).toEqual(['error'])
      expect(complaints(transcriptionJobSchema, { ...job, error })).toEqual(['error'])
      expect(accepts(transcriptionJobSchema, { ...job, state: 'error', error })).toBe(true)
    })

    it('refuses a job that has lost what a retry needs, or has a bad value', () => {
      expect(accepts(transcriptionJobSchema, { ...job, options: undefined })).toBe(false)
      expect(accepts(transcriptionJobSchema, { ...job, options: { ...options, vad: 1 } })).toBe(
        false,
      )
      expect(accepts(transcriptionJobSchema, { ...job, stage: 'uploading' })).toBe(false)
      expect(accepts(transcriptionJobSchema, { ...job, pct: 101 })).toBe(false)
      expect(accepts(transcriptionJobSchema, { ...job, state: 'paused' })).toBe(false)
      expect(accepts(transcriptionJobSchema, { ...job, queuedAt: -1 })).toBe(false)
      expect(accepts(transcriptionJobSchema, { ...job, startedAt: undefined })).toBe(false)
      expect(
        accepts(transcriptionJobSchema, { ...job, error: { code: 'TRX_E_NOPE', message: 'x' } }),
      ).toBe(false)
    })
  })
})

describe('exports', () => {
  it('has the formats of docs/plan 03 section 5, and the two places an export can go', () => {
    expect([...EXPORT_FORMATS]).toEqual(['srt', 'vtt', 'txt', 'md'])
    for (const format of EXPORT_FORMATS)
      expect(accepts(exportFormatSchema, format), format).toBe(true)
    expect(accepts(exportFormatSchema, 'pdf')).toBe(false)
    expect([...EXPORT_DESTINATIONS]).toEqual(['recording-folder', 'ask'])
    expect(accepts(exportDestinationSchema, 'ask')).toBe(true)
    expect(accepts(exportDestinationSchema, 'C:\\Users\\someone')).toBe(false)
  })

  it('takes one format, all four, and either destination', () => {
    expect(trxExportRequestSchema.parse(exportRequest)).toEqual(exportRequest)
    expect(accepts(trxExportRequestSchema, { ...exportRequest, formats: ['md'] })).toBe(true)
    const everything = { ...exportRequest, formats: [...EXPORT_FORMATS], destination: 'ask' }
    expect(accepts(trxExportRequestSchema, everything)).toBe(true)
  })

  it('refuses no format, a repeated one, an unknown one, and a folder from the renderer', () => {
    expect(accepts(trxExportRequestSchema, { ...exportRequest, formats: [] })).toBe(false)
    expect(
      complaints(trxExportRequestSchema, { ...exportRequest, formats: ['srt', 'srt'] }),
    ).toEqual(['formats'])
    expect(accepts(trxExportRequestSchema, { ...exportRequest, formats: ['pdf'] })).toBe(false)
    expect(accepts(trxExportRequestSchema, { ...exportRequest, formats: 'srt' })).toBe(false)
    // 03 section 5 had `dir?`; the renderer names no folder, main asks the user.
    expect(accepts(trxExportRequestSchema, { ...exportRequest, dir: 'C:\\Users\\someone' })).toBe(
      false,
    )
    expect(accepts(trxExportRequestSchema, { ...exportRequest, destination: 'C:\\Users' })).toBe(
      false,
    )
    expect(accepts(trxExportRequestSchema, { ...exportRequest, destination: undefined })).toBe(
      false,
    )
  })

  it('answers with the paths written, none when the folder dialog was closed', () => {
    expect(accepts(trxExportResultSchema, { paths: ['/home/someone/meeting.srt'] })).toBe(true)
    expect(accepts(trxExportResultSchema, { paths: [] })).toBe(true)
    expect(accepts(trxExportResultSchema, { paths: [''] })).toBe(false)
    expect(accepts(trxExportResultSchema, { paths: 'meeting.srt' })).toBe(false)
    expect(accepts(trxExportResultSchema, {})).toBe(false)
  })
})

describe('models', () => {
  const partial = 70_000_000

  it('takes a row in every status the manager draws', () => {
    expect(modelInfoSchema.parse(model)).toEqual(model)
    expect([...MODEL_STATUSES]).toEqual([
      'not-downloaded',
      'downloading',
      'resumable',
      'installed',
      'failed',
    ])
    for (const status of MODEL_STATUSES)
      expect(accepts(modelStatusSchema, status), status).toBe(true)

    const rows: ModelInfo[] = [
      { ...model, status: 'downloading', downloadedBytes: 1_048_576 },
      { ...model, status: 'downloading', downloadedBytes: 0 },
      { ...model, status: 'resumable', downloadedBytes: partial },
      { ...model, status: 'installed', downloadedBytes: model.bytes },
      { ...model, status: 'failed', downloadedBytes: 0, error: modelFailure },
      { ...model, status: 'failed', downloadedBytes: partial, error: modelFailure },
    ]
    for (const row of rows) {
      expect(accepts(modelInfoSchema, row), `${row.status} ${row.downloadedBytes}`).toBe(true)
    }
  })

  it('refuses a row that says more is on disk than the model has', () => {
    const over = { ...model, status: 'downloading', downloadedBytes: model.bytes + 1 }
    expect(complaints(modelInfoSchema, over)).toEqual(['downloadedBytes'])
    // All of it on disk is fine while the download is still being checked.
    expect(accepts(modelInfoSchema, { ...over, downloadedBytes: model.bytes })).toBe(true)
  })

  it('refuses an installed row that is not complete, and a missing one that is not empty', () => {
    expect(
      complaints(modelInfoSchema, { ...model, status: 'installed', downloadedBytes: partial }),
    ).toEqual(['downloadedBytes'])
    expect(
      complaints(modelInfoSchema, { ...model, status: 'not-downloaded', downloadedBytes: 1 }),
    ).toEqual(['downloadedBytes'])
  })

  it('wants an error when the status is `failed`, and only then', () => {
    expect(complaints(modelInfoSchema, { ...model, status: 'failed' })).toEqual(['error'])
    for (const status of ['downloading', 'resumable', 'not-downloaded']) {
      expect(
        complaints(modelInfoSchema, { ...model, status, error: modelFailure }),
        status,
      ).toEqual(['error'])
    }
    expect(
      complaints(modelInfoSchema, {
        ...model,
        status: 'installed',
        downloadedBytes: model.bytes,
        error: modelFailure,
      }),
    ).toEqual(['error'])
  })

  it('refuses what the manifest does not describe, and what the manager must not be told', () => {
    expect(accepts(modelInfoSchema, { ...model, status: 'ready' })).toBe(false)
    expect(accepts(modelInfoSchema, { ...model, quant: 'q4_0' })).toBe(false)
    expect(accepts(modelInfoSchema, { ...model, name: '../ggml-base' })).toBe(false)
    expect(accepts(modelInfoSchema, { ...model, bytes: 0 })).toBe(false)
    expect(accepts(modelInfoSchema, { ...model, multilingual: 'yes' })).toBe(false)
    expect(accepts(modelInfoSchema, { ...model, downloadedBytes: -1 })).toBe(false)
    // The URL and the digest stay in main.
    expect(accepts(modelInfoSchema, { ...model, url: 'https://huggingface.co/x' })).toBe(false)
    expect(accepts(modelInfoSchema, { ...model, sha256: 'a'.repeat(64) })).toBe(false)
  })

  it('takes the rows of the bundled manifest, as they would look before a download', () => {
    for (const entry of getManifest().models) {
      const row = {
        name: entry.name,
        bytes: entry.bytes,
        multilingual: entry.multilingual,
        quant: entry.quant,
        status: 'not-downloaded',
        downloadedBytes: 0,
        error: null,
      }
      expect(accepts(modelInfoSchema, row), entry.name).toBe(true)
    }
  })

  it('takes a progress, one that starts above zero after a resume included', () => {
    expect(modelProgressSchema.parse(modelProgress)).toEqual(modelProgress)
    expect(accepts(modelProgressSchema, { ...modelProgress, bytes: 0, bps: 0 })).toBe(true)
    expect(accepts(modelProgressSchema, { ...modelProgress, bytes: partial })).toBe(true)
    expect(accepts(modelProgressSchema, { ...modelProgress, bytes: modelProgress.total })).toBe(
      true,
    )
  })

  it('refuses a progress with more bytes than the total, or a bad number', () => {
    expect(
      complaints(modelProgressSchema, { ...modelProgress, bytes: modelProgress.total + 1 }),
    ).toEqual(['bytes'])
    expect(accepts(modelProgressSchema, { ...modelProgress, bps: -1 })).toBe(false)
    expect(accepts(modelProgressSchema, { ...modelProgress, bps: Number.POSITIVE_INFINITY })).toBe(
      false,
    )
    expect(accepts(modelProgressSchema, { ...modelProgress, total: 0 })).toBe(false)
    expect(accepts(modelProgressSchema, { ...modelProgress, bytes: 0.5 })).toBe(false)
    expect(accepts(modelProgressSchema, { ...modelProgress, eta: 5 })).toBe(false)
  })
})

describe('the types', () => {
  // Checked by `npm run typecheck`; at run time these assertions do nothing.
  it('are the words of the plan', () => {
    expectTypeOf<TrxStage>().toEqualTypeOf<
      'extracting' | 'loading-model' | 'transcribing' | 'writing' | 'done'
    >()
    expectTypeOf<JobState>().toEqualTypeOf<'queued' | 'running' | 'done' | 'cancelled' | 'error'>()
    expectTypeOf<Speaker>().toEqualTypeOf<'me' | 'others'>()
    expectTypeOf<ExportFormat>().toEqualTypeOf<'srt' | 'vtt' | 'txt' | 'md'>()
    expectTypeOf<ExportDestination>().toEqualTypeOf<'recording-folder' | 'ask'>()
  })

  it('tell a language from a locale', () => {
    expectTypeOf<'auto'>().toExtend<TranscriptionLanguage>()
    expectTypeOf<'pt'>().toExtend<TranscriptionLanguage>()
    expectTypeOf<'pt-BR'>().not.toExtend<TranscriptionLanguage>()
    expectTypeOf<Transcript['language']>().not.toExtend<'auto'>()
    expectTypeOf(toWhisperLanguage).returns.toEqualTypeOf<Transcript['language'] | undefined>()
  })

  it('nest the way the data does', () => {
    expectTypeOf<Transcript['segments'][number]>().toEqualTypeOf<Segment>()
    expectTypeOf<NonNullable<Segment['words']>[number]>().toEqualTypeOf<Word>()
    expectTypeOf<TrxStartRequest>().toExtend<TranscriptionOptions>()
    expectTypeOf<TrxStartRequest>().toHaveProperty('recordingId').toEqualTypeOf<string>()
    expectTypeOf<TranscriptionJob['options']>().toEqualTypeOf<TranscriptionOptions>()
    expectTypeOf<TrxProgress['pct']>().toEqualTypeOf<number | null>()
    expectTypeOf<ModelInfo['error']>().toEqualTypeOf<{
      code: TrxFailure['code']
      message: string
    } | null>()
  })
})
