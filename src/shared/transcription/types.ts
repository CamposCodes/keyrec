import { z } from 'zod'
import { errorCodeSchema } from '../errors'

// Transcription types (TRX-03): the vocabulary that main, the preload and the renderer share for
// transcripts, jobs and models. The channels that carry them are in src/shared/ipc/trx.ts. This
// file imports zod and src/shared/errors.ts only, so every process can load it, and it uses
// erasable TypeScript only (no enums, no parameter properties), like errors.ts.
//
// Sources: docs/plan/03-transcription.md sections 3.1 (data model), 3.2 (language), 3.3 (cancel), 4
// (models) and 5 (IPC), and what whisper-cli v1.9.6 really does. That is the build pinned in
// resources/whisper/VERSION.json, read in examples/cli/cli.cpp and src/whisper.cpp at that commit
// and in the captures of tests/fixtures/whisper. Where the plan and the binary disagree, the
// binary wins:
//
//   - Its JSON (`-oj`, `-ojf`) has, per segment, `offsets` in milliseconds and a `text` that
//     starts with a space. With `-ojf` it also has the tokens: `text`, `id`, `p`, `t_dtw`, and
//     `offsets` and `timestamps` only when whisper has a time for the token. It has no
//     avg_logprob and no no_speech_prob, so a Segment has neither (the plan's data model listed
//     both).
//   - The tokens include the markers `[_BEG_]` and `[_TT_<n>]`, and one word can be several
//     tokens. A silent stretch comes out as the text " [BLANK_AUDIO]", and audio shorter than
//     100 ms comes out as no segments at all. The normalizer (TRX-09) drops the markers and the
//     blank segments, merges tokens into words and trims, so a Transcript holds only clean text,
//     and an empty `segments` list is a valid transcript ("no speech detected").
//   - `-l` takes a whisper language code (`pt`), never a locale (`pt-BR`). An unknown language
//     ends the run with usage text, exit code 0 and no file, which looks like success. Hence
//     `WHISPER_LANGUAGES` and `toWhisperLanguage`.
//   - An English-only model (a `.en` name) ignores the language and the translation option and
//     decodes English, with a warning on stderr, even for `-l auto`.
//   - Progress goes to stderr only with `--print-progress`, once per 30 s window of audio, and a
//     line is printed only when the value has grown by 5 points. A recording shorter than a
//     window reports nothing until 100 %, and a long one moves in coarse steps. See
//     `trxProgressSchema`.
//   - A run that detects the language prints `auto-detected language: pt (p = 0.99405)`.

// ---------------------------------------------------------------------------------------------
// Ids and names
// ---------------------------------------------------------------------------------------------

// A UUID fits, and so does a short token. Nothing that could name a path gets through: no dot, no
// separator, no leading dash.
const idSchema = z
  .string()
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/,
    'must be an id: letters, digits, "_" or "-", up to 64 characters',
  )

/** Names one transcription job. The service makes it, so the renderer only ever hands it back. */
export const jobIdSchema = idSchema

/** Names one recording of the library (`recordings.id`, docs/plan/04 section 4.2). */
export const recordingIdSchema = idSchema

/**
 * A model of resources/models/models.json (`tiny`, `base.en-q5_1`, `large-v3-turbo-q5_0`): the
 * same pattern as the manifest, so a name that passes cannot carry a path. Whether the manifest
 * lists the model is for the handler to say. The VAD file of the manifest is not a model the user
 * manages and is not named over IPC.
 */
export const modelNameSchema = z
  .string()
  .max(64)
  .regex(
    /^[a-z0-9][a-z0-9._-]*$/,
    'must be lowercase letters, digits, ".", "_" or "-", starting with a letter or digit',
  )

/** The precisions of the pinned models. `f16` is the unquantized ggml model. */
export const MODEL_QUANTIZATIONS = ['f16', 'q5_0', 'q5_1', 'q8_0'] as const
export type ModelQuantization = (typeof MODEL_QUANTIZATIONS)[number]
export const modelQuantizationSchema = z.enum(MODEL_QUANTIZATIONS)

// ---------------------------------------------------------------------------------------------
// Languages
// ---------------------------------------------------------------------------------------------

/**
 * The languages whisper.cpp knows (`g_lang` in src/whisper.cpp at the pinned tag: 100, the plan
 * said 99), in the order of their ids, so the position of a code is its language id. The names
 * are not here: the picker shows them with `Intl.DisplayNames`.
 */
// prettier-ignore
export const WHISPER_LANGUAGES = [
  'en', 'zh', 'de', 'es', 'ru', 'ko', 'fr', 'ja', 'pt', 'tr',
  'pl', 'ca', 'nl', 'ar', 'sv', 'it', 'id', 'hi', 'fi', 'vi',
  'he', 'uk', 'el', 'ms', 'cs', 'ro', 'da', 'hu', 'ta', 'no',
  'th', 'ur', 'hr', 'bg', 'lt', 'la', 'mi', 'ml', 'cy', 'sk',
  'te', 'fa', 'lv', 'bn', 'sr', 'az', 'sl', 'kn', 'et', 'mk',
  'br', 'eu', 'is', 'hy', 'ne', 'mn', 'bs', 'kk', 'sq', 'sw',
  'gl', 'mr', 'pa', 'si', 'km', 'sn', 'yo', 'so', 'af', 'oc',
  'ka', 'be', 'tg', 'sd', 'gu', 'am', 'yi', 'lo', 'uz', 'fo',
  'ht', 'ps', 'tk', 'nn', 'mt', 'sa', 'lb', 'my', 'bo', 'tl',
  'mg', 'as', 'tt', 'haw', 'ln', 'ha', 'ba', 'jw', 'su', 'yue',
] as const

/** A language whisper can decode: the code of one entry of `WHISPER_LANGUAGES`. */
export type WhisperLanguage = (typeof WHISPER_LANGUAGES)[number]
export const whisperLanguageSchema = z.enum(WHISPER_LANGUAGES)

/**
 * Let whisper detect the language from the first 30 s (`-l auto`). Pass it always: the binary's own
 * default is English.
 */
export const LANGUAGE_AUTO = 'auto'

/**
 * What a job is asked to decode: a language code, or `auto`. A locale such as `pt-BR` is refused,
 * and `toWhisperLanguage` is what turns it into a code.
 */
export const transcriptionLanguageSchema = z.enum([LANGUAGE_AUTO, ...WHISPER_LANGUAGES])
export type TranscriptionLanguage = z.infer<typeof transcriptionLanguageSchema>

const LANGUAGE_CODES: ReadonlySet<string> = new Set(WHISPER_LANGUAGES)

export function isWhisperLanguage(value: string): value is WhisperLanguage {
  return LANGUAGE_CODES.has(value)
}

// The language subtag of a BCP 47 tag or a POSIX locale name: two or three letters, then the end or
// a separator (`pt-BR`, `pt_BR.UTF-8`, `ca@valencia`, `haw`).
const LANGUAGE_SUBTAG = /^([a-z]{2,3})(?:[-_.@]|$)/

/**
 * The whisper language of a language tag (`pt-BR`, `pt_BR`, `PT`, `zh-Hant`), which is its first
 * subtag, or `undefined` when whisper has no such language. `auto` is not a language and gives
 * `undefined` too. Run a locale through this before it reaches the schema or the command line.
 */
export function toWhisperLanguage(tag: string): WhisperLanguage | undefined {
  const primary = LANGUAGE_SUBTAG.exec(tag.trim().toLowerCase())?.[1]
  return primary !== undefined && isWhisperLanguage(primary) ? primary : undefined
}

// ---------------------------------------------------------------------------------------------
// Transcript (03 section 3.1)
// ---------------------------------------------------------------------------------------------

const durationMsSchema = z.int().nonnegative()
const probabilitySchema = z.number().min(0).max(1)

// What the normalizer leaves of whisper's text: no space around it, and never empty.
const textSchema = z
  .string()
  .min(1)
  .refine((text) => text === text.trim(), 'must not start or end with whitespace')

/**
 * Who spoke, when `speakers` was asked for: the microphone track is `me`, the system audio track
 * is `others`. It is an id, not a label, so a transcript does not depend on the UI language: the
 * views and the exporters write the label ("Me", "Eu").
 */
export const SPEAKERS = ['me', 'others'] as const
export type Speaker = (typeof SPEAKERS)[number]
export const speakerSchema = z.enum(SPEAKERS)

/** One word, merged from whisper's tokens (`-ojf`). `p` is the probability whisper gave it. */
export const wordSchema = z
  .strictObject({
    text: textSchema,
    startMs: durationMsSchema,
    endMs: durationMsSchema,
    p: probabilitySchema,
  })
  .refine((word) => word.endMs >= word.startMs, {
    error: 'endMs must not be before startMs',
    path: ['endMs'],
  })
export type Word = z.infer<typeof wordSchema>

/**
 * One stretch of speech. `id` is unique in its transcript. `words` is there when whisper gave
 * token times (`-ojf`), and it is what the SRT and VTT exporters split cues on.
 */
export const segmentSchema = z
  .strictObject({
    id: z.int().nonnegative(),
    startMs: durationMsSchema,
    endMs: durationMsSchema,
    text: textSchema,
    speaker: speakerSchema.optional(),
    words: z.array(wordSchema).optional(),
  })
  .refine((segment) => segment.endMs >= segment.startMs, {
    error: 'endMs must not be before startMs',
    path: ['endMs'],
  })
export type Segment = z.infer<typeof segmentSchema>

/** The version of the persisted `<recording>.transcript.json`. */
export const TRANSCRIPT_VERSION = 1

/**
 * A finished transcription, as the service writes it to `<recording>.transcript.json`, as the
 * exporters read it and as `trx.get` answers a page. The library (STO-02) keeps only its text, for
 * search. The segments follow the audio in time (the producer sorts them, which matters when the
 * two tracks of `speakers` are merged); the schema checks that each segment ends after it starts
 * and that ids do not repeat, not the order.
 *
 * `language` is the language of the audio, the one asked for or the one whisper detected (never
 * `auto`). `detectedLanguageProb` is only there for a detected language. With `translated` the
 * text is English and `language` is still the spoken language.
 */
export const transcriptSchema = z
  .strictObject({
    version: z.literal(TRANSCRIPT_VERSION),
    recordingId: recordingIdSchema,
    model: modelNameSchema,
    language: whisperLanguageSchema,
    detectedLanguageProb: probabilitySchema.optional(),
    translated: z.boolean(),
    durationMs: durationMsSchema,
    /** UTC, as `Date.toISOString()` writes it. */
    createdAt: z.iso.datetime(),
    segments: z.array(segmentSchema),
  })
  .superRefine((transcript, ctx) => {
    const seen = new Set<number>()
    for (const [index, segment] of transcript.segments.entries()) {
      if (seen.has(segment.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['segments', index, 'id'],
          message: `duplicate segment id ${segment.id}`,
        })
      }
      seen.add(segment.id)
    }
  })
export type Transcript = z.infer<typeof transcriptSchema>

// ---------------------------------------------------------------------------------------------
// Jobs (03 sections 3.3 and 5)
// ---------------------------------------------------------------------------------------------

/**
 * What a job asks for (`trx:start` of 03 section 5, less the recording). `vad` skips silence with
 * the Silero model (the plan makes it the default, 03 section 7) and `speakers` labels who spoke
 * (see `SPEAKERS`; the plan calls it optional, so off unless asked). For an English-only model
 * whisper ignores `language` and `translate`, and the service decides whether to refuse that
 * combination.
 */
const optionsShape = {
  model: modelNameSchema,
  language: transcriptionLanguageSchema,
  /**
   * Translate to English (`-tr`). The turbo models cannot (03 section 3.2), which the UI and the
   * service enforce.
   */
  translate: z.boolean(),
  vad: z.boolean(),
  speakers: z.boolean(),
}
export const transcriptionOptionsSchema = z.strictObject(optionsShape)
export type TranscriptionOptions = z.infer<typeof transcriptionOptionsSchema>

export const trxStartRequestSchema = z.strictObject({
  recordingId: recordingIdSchema,
  ...optionsShape,
})
export type TrxStartRequest = z.infer<typeof trxStartRequestSchema>

/**
 * Where a running job is (03 section 5). `extracting` is ffmpeg making the 16 kHz mono WAV, which
 * a job skips when the recorder left one; `loading-model` is whisper-cli starting; `transcribing`
 * is the decoding; `writing` is turning whisper's JSON into a Transcript and saving it. `done` is
 * the last, and `trx.done` follows it.
 */
export const TRX_STAGES = [
  'extracting',
  'loading-model',
  'transcribing',
  'writing',
  'done',
] as const
export type TrxStage = (typeof TRX_STAGES)[number]
export const trxStageSchema = z.enum(TRX_STAGES)

/** `cancelled` is the user's cancel (03 section 3.3). The jobs that were waiting are `queued`. */
export const JOB_STATES = ['queued', 'running', 'done', 'cancelled', 'error'] as const
export type JobState = (typeof JOB_STATES)[number]
export const jobStateSchema = z.enum(JOB_STATES)

// A whole percent, as whisper prints it and as the service rounds ffmpeg's.
const percentSchema = z.int().min(0).max(100)

// What the user can be told about a failure: a registered code and a developer-facing sentence.
const failureShape = {
  code: errorCodeSchema,
  message: z.string().min(1),
}

/**
 * `trx.progress`: where a job is, at most four times a second.
 *
 * `pct` is a whole percent, or `null` when the stage cannot say: the bar is then indeterminate.
 * It is `null` at `loading-model` and `writing`, and at `transcribing` until whisper-cli prints
 * its first line, which it does once per 30 s window of audio. A recording shorter than a window
 * therefore jumps from `null` to 100, and a long one moves in steps of a window, so the bar must
 * not promise smoothness. `pct` can also go back down: when a run on the GPU dies and the
 * service starts it again on the CPU (TRX-07), the job returns to `loading-model`.
 *
 * `etaMs` is the service's estimate of the time left. Whisper's own progress is too coarse for the
 * "~0:38 left" of the Processing view (DESIGN_SPEC 4.6), and the service can also use the
 * benchmark of TRX-12 before the first line. `lastText` is the text of the segment whisper
 * decoded last, the italic line of that view (whisper-cli prints each segment on stdout as soon as
 * it has it).
 */
export const trxProgressSchema = z.strictObject({
  jobId: jobIdSchema,
  recordingId: recordingIdSchema,
  stage: trxStageSchema,
  pct: percentSchema.nullable(),
  etaMs: durationMsSchema.optional(),
  lastText: z.string().optional(),
})
export type TrxProgress = z.infer<typeof trxProgressSchema>

/**
 * `trx.done`: the transcript is on disk. The counts are for the header of the Done view
 * ("1,842 words") and for telling an empty transcript from the others without loading it;
 * `language` and `detectedLanguageProb` are for the "Detected PT (42%). Re-run as…" banner of
 * 03 section 3.2. `transcriptPath` is for display, as in the plan: a page reads the transcript
 * with `trx.get`, never from the path.
 */
export const trxDoneSchema = z.strictObject({
  jobId: jobIdSchema,
  recordingId: recordingIdSchema,
  transcriptPath: z.string().min(1),
  language: whisperLanguageSchema,
  detectedLanguageProb: probabilitySchema.optional(),
  segmentCount: z.int().nonnegative(),
  wordCount: z.int().nonnegative(),
})
export type TrxDone = z.infer<typeof trxDoneSchema>

/**
 * `trx.error`: the job failed. `code` is a `TRX_E_*` code, or a `CAP_E_FFMPEG_*` one when the
 * extraction of the audio failed.
 */
export const trxFailureSchema = z.strictObject({
  jobId: jobIdSchema,
  recordingId: recordingIdSchema,
  ...failureShape,
})
export type TrxFailure = z.infer<typeof trxFailureSchema>

/**
 * One entry of `trx.list`: what the Processing view needs to draw itself again after a reload
 * (SM-34), and what a retry needs (`options`). `stage` and `pct` are `null` while queued and mean
 * what they do in `trxProgressSchema` otherwise. `error` is set when the state is `error`, and
 * only then. The times are milliseconds since the epoch.
 */
export const transcriptionJobSchema = z
  .strictObject({
    jobId: jobIdSchema,
    recordingId: recordingIdSchema,
    options: transcriptionOptionsSchema,
    state: jobStateSchema,
    stage: trxStageSchema.nullable(),
    pct: percentSchema.nullable(),
    error: z.strictObject(failureShape).nullable(),
    queuedAt: durationMsSchema,
    startedAt: durationMsSchema.nullable(),
  })
  .superRefine((job, ctx) => {
    if ((job.state === 'error') !== (job.error !== null)) {
      ctx.addIssue({
        code: 'custom',
        path: ['error'],
        message: 'is set when the state is "error", and only then',
      })
    }
  })
export type TranscriptionJob = z.infer<typeof transcriptionJobSchema>

// ---------------------------------------------------------------------------------------------
// Export (03 section 3.4)
// ---------------------------------------------------------------------------------------------

export const EXPORT_FORMATS = ['srt', 'vtt', 'txt', 'md'] as const
export type ExportFormat = (typeof EXPORT_FORMATS)[number]
export const exportFormatSchema = z.enum(EXPORT_FORMATS)

/**
 * Where an export goes: `recording-folder` writes next to the recording, and `ask` lets main show
 * the folder dialog (the renderer never names a folder, docs/plan 03 section 5 had `dir?`).
 */
export const EXPORT_DESTINATIONS = ['recording-folder', 'ask'] as const
export type ExportDestination = (typeof EXPORT_DESTINATIONS)[number]
export const exportDestinationSchema = z.enum(EXPORT_DESTINATIONS)

export const trxExportRequestSchema = z.strictObject({
  recordingId: recordingIdSchema,
  formats: z
    .array(exportFormatSchema)
    .min(1)
    .refine((formats) => new Set(formats).size === formats.length, 'must not repeat a format'),
  destination: exportDestinationSchema,
})
export type TrxExportRequest = z.infer<typeof trxExportRequestSchema>

/**
 * The files written, `paths[i]` being the file of `formats[i]` (03 section 5: `-> paths[]`). It is
 * empty when the user closed the folder dialog of `ask`: nothing was written then, and that is not
 * an error. The paths are for the toast; the renderer never sends one back to main to be opened.
 */
export const trxExportResultSchema = z.strictObject({
  paths: z.array(z.string().min(1)),
})
export type TrxExportResult = z.infer<typeof trxExportResultSchema>

// ---------------------------------------------------------------------------------------------
// Models (03 section 4)
// ---------------------------------------------------------------------------------------------

/**
 * What the model manager shows for one model (04 section 4.8, 05 section 4.3):
 *
 * - `not-downloaded`: no file, no partial file.
 * - `downloading`: in progress, or waiting its turn (one download runs at a time).
 * - `resumable`: a partial file is on disk and nothing is downloading it, because the app closed
 *   or the user cancelled. The next `models.download` resumes it.
 * - `installed`: the file is there and its SHA-256 matched the manifest.
 * - `failed`: the last attempt ended with an error (`error` says which, for example
 *   `TRX_E_MODEL_CHECKSUM`, which also deleted the file). A partial file may remain.
 */
export const MODEL_STATUSES = [
  'not-downloaded',
  'downloading',
  'resumable',
  'installed',
  'failed',
] as const
export type ModelStatus = (typeof MODEL_STATUSES)[number]
export const modelStatusSchema = z.enum(MODEL_STATUSES)

/**
 * One row of the model manager: the facts of the manifest that a row shows, and where the file
 * stands. The URL, the file name and the digest stay in main. `downloadedBytes` is what is on
 * disk, `bytes` the full size.
 */
export const modelInfoSchema = z
  .strictObject({
    name: modelNameSchema,
    bytes: z.int().positive(),
    multilingual: z.boolean(),
    quant: modelQuantizationSchema,
    status: modelStatusSchema,
    downloadedBytes: z.int().nonnegative(),
    error: z.strictObject(failureShape).nullable(),
  })
  .superRefine((model, ctx) => {
    const reject = (path: string, message: string): void => {
      ctx.addIssue({ code: 'custom', path: [path], message })
    }
    if (model.downloadedBytes > model.bytes) {
      reject('downloadedBytes', 'must not exceed bytes')
    }
    if (model.status === 'installed' && model.downloadedBytes !== model.bytes) {
      reject('downloadedBytes', 'must equal bytes for an installed model')
    }
    if (model.status === 'not-downloaded' && model.downloadedBytes !== 0) {
      reject('downloadedBytes', 'must be 0 for a model that is not downloaded')
    }
    if ((model.status === 'failed') !== (model.error !== null)) {
      reject('error', 'is set when the status is "failed", and only then')
    }
  })
export type ModelInfo = z.infer<typeof modelInfoSchema>

/**
 * `models.progress`: a download moving, at most four times a second. `bytes` counts what is on
 * disk, so a resumed download starts above zero, and `bps` is the current speed. The state of the
 * row (installed, failed) arrives as `models.changed`, not here.
 */
export const modelProgressSchema = z
  .strictObject({
    name: modelNameSchema,
    bytes: z.int().nonnegative(),
    total: z.int().positive(),
    bps: z.number().min(0),
  })
  .refine((progress) => progress.bytes <= progress.total, {
    error: 'bytes must not exceed total',
    path: ['bytes'],
  })
export type ModelProgress = z.infer<typeof modelProgressSchema>
