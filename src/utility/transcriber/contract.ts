import { z } from 'zod'
import { defineUtilityContract } from '../../shared/utility/contract'

// The messages between the main process and the transcriber utility process (ARCH-13 stub).
//
// This is the contract of the STUB. TRX-09 replaces ./index.ts with the worker that runs
// whisper-cli and reworks this file to match: add the real request (a job with a model, an audio
// file and the options of docs/plan/03-transcription.md section 3), keep the `progress` event (its
// shape is the `trx.progress` payload of src/shared/transcription/types.ts minus the recording id,
// which main adds), and drop `work`. `ping` is worth keeping: main can use it as a health check.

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
  },
  events: {
    progress: { payload: progressSchema },
  },
})
