import { transcribeOnce } from '../../main/transcription/transcribe-once'
import type { UtilityHandlers } from '../runtime'
import type { transcriberContract } from './contract'

// The handlers of the transcriber utility process: `transcribe` runs whisper-cli (TRX-09), `ping`
// answers the health check and `work` is the ARCH-13 stand-in job.
//
// `transcribe` never logs or prints the transcript: only the job id, the times and the exit code.

/** The runs that are going, so that a shutdown waits for their process trees to be gone. */
const running = new Set<Promise<unknown>>()

/** Resolves once every whisper-cli run has ended (its tree is killed when the request aborts). */
export async function settleRunning(): Promise<void> {
  await Promise.allSettled([...running])
}

/** Waits `ms`, or until `signal` aborts. Resolves `true` when the time passed, `false` when aborted. */
export function sleep(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    if (signal.aborted) {
      resolve(false)
      return
    }
    const onAbort = (): void => {
      clearTimeout(timer)
      resolve(false)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve(true)
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export function createTranscriberHandlers(): UtilityHandlers<typeof transcriberContract> {
  return {
    ping: (payload) => ({
      pong: true,
      pid: process.pid,
      ...(payload?.echo === undefined ? {} : { echo: payload.echo }),
    }),

    transcribe: async (payload, { signal, emit, log }) => {
      log.info('Transcription started', { jobId: payload.jobId })
      const run = transcribeOnce(
        payload,
        (progress) => {
          emit('progress', progress)
        },
        signal,
      )
      running.add(run)
      try {
        const result = await run
        log.info('Transcription finished', { jobId: payload.jobId, elapsedMs: result.elapsedMs })
        return result
      } finally {
        running.delete(run)
      }
    },

    work: async ({ jobId, steps, intervalMs }, { signal, emit, log }) => {
      log.info('Stub job started', { jobId, steps })
      emit('progress', { jobId, stage: 'loading-model', pct: null })
      let completed = 0
      while (completed < steps) {
        if (!(await sleep(intervalMs, signal))) {
          log.info('Stub job aborted', { jobId, completedSteps: completed })
          return { jobId, completedSteps: completed, cancelled: true }
        }
        completed += 1
        emit('progress', {
          jobId,
          stage: 'transcribing',
          pct: Math.floor((completed * 100) / steps),
        })
      }
      log.info('Stub job finished', { jobId, completedSteps: completed })
      return { jobId, completedSteps: completed, cancelled: false }
    },
  }
}
