import type { UtilityHandlers } from '../runtime'
import type { transcriberContract } from './contract'

// The handlers of the transcriber stub (ARCH-13). TRX-09 replaces them with the real worker.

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
