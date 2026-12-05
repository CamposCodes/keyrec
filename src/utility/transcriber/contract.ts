import { z } from 'zod'
import { segmentSchema } from '../../shared/transcription/types'
import { defineUtilityContract } from '../../shared/utility/contract'

// The messages between the main process and the transcriber utility process (ARCH-13, TRX-09).
//
// `transcribe` runs whisper-cli once (src/main/transcription/whisper-run.ts) with the command line
// that main built from the verified binary (TRX-07), and answers with the normalized segments.
// Aborting the request kills the whisper-cli process tree. `progress` carries the stage and the
// percent; its shape is the `trx.progress` payload minus the recording id, which main adds.
// `ping` is the health check. `work` is the ARCH-13 stand-in job, kept because the utility-process
// integration harness (tests/integration/utility) exercises the channel with it.

/**
 * The stages of a job, in order. The same list as `TRX_STAGES` in src/shared/transcription/types.ts
 * (a test keeps them in step), so that main can forward a progress event to the renderer as it is.
 */
export const TRANSCRIBER_STAGES = [
  'extracting',
  'loading-model',
  'transcribing',
  'writing',
  'done',
] as const

export const progressSchema = z.strictObject({
  jobId: z.string().min(1).max(100),
  stage: z.enum(TRANSCRIBER_STAGES),
  /** A whole percent, or `null` while the stage cannot say (the bar is then indeterminate). */
  pct: z.number().int().min(0).max(100).nullable(),
  /** The text of the segment decoded last. Content: never logged. */
  lastText: z.string().max(2_000).optional(),
})

export type TranscriberProgress = z.infer<typeof progressSchema>

export const transcriberContract = defineUtilityContract({
  requests: {
    /** Round trip: answers with its own process id and whatever it was sent. */
    ping: {
      request: z.strictObject({ echo: z.string().max(200).optional() }).optional(),
      response: z.strictObject({
        pong: z.literal(true),
        pid: z.number().int().min(0),
        echo: z.string().optional(),
      }),
    },
    /**
     * The stub's stand-in for a transcription: `steps` steps of `intervalMs` each, with a `progress`
     * event after every step. Aborting it stops after the step that is running.
     */
    work: {
      request: z.strictObject({
        jobId: z.string().min(1).max(100),
        steps: z.number().int().min(1).max(1_000),
        intervalMs: z.number().int().min(0).max(10_000),
      }),
      response: z.strictObject({
        jobId: z.string(),
        completedSteps: z.number().int().min(0),
        cancelled: z.boolean(),
      }),
    },
    /** One whisper-cli run. `whisper` is what `buildWhisperSpawn` made; the JSON goes to `<outputBase>.json`. */
    transcribe: {
      request: z.strictObject({
        jobId: z.string().min(1).max(100),
        whisper: z.strictObject({
          command: z.string().min(1),
          args: z.array(z.string()).max(200),
          cwd: z.string().min(1),
          env: z.record(z.string(), z.string()),
        }),
        outputBase: z.string().min(1),
      }),
      response: z.strictObject({
        /** `result.language` of the JSON file: the language whisper used. */
        language: z.string().nullable(),
        detectedLanguage: z.string().optional(),
        detectedLanguageProb: z.number().min(0).max(1).optional(),
        segments: z.array(segmentSchema),
        elapsedMs: z.number().int().min(0),
      }),
    },
  },
  events: {
    progress: { payload: progressSchema },
  },
})
