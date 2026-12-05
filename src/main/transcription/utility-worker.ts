import transcriberPath from '../../utility/transcriber/index?modulePath'
import { transcriberContract } from '../../utility/transcriber/contract'
import { createUtilityProcess, type UtilityProcessHandle } from '../utility/spawn'
import type { TranscribeProgress } from './transcribe-once'
import { cancelledError } from './whisper-run'
import type { TranscriberWorker } from './worker'

// The TranscriberWorker of the app (TRX-09): whisper-cli runs from the transcriber utility process
// (src/utility/transcriber). Kept apart from ./worker.ts because importing the entry with
// `?modulePath` runs it under Vitest.

/** How long a cancelled request may take before the whole process is stopped. */
export const UNRESPONSIVE_KILL_MS = 5_000

export function createUtilityTranscriber(): TranscriberWorker {
  let handle: UtilityProcessHandle<typeof transcriberContract> | undefined
  const listeners = new Map<string, (progress: TranscribeProgress) => void>()

  const ensure = (): UtilityProcessHandle<typeof transcriberContract> => {
    if (handle) return handle
    const created = createUtilityProcess({
      name: 'transcriber',
      modulePath: transcriberPath,
      contract: transcriberContract,
      errorCode: 'TRX_E_WHISPER_FAILED',
      requestTimeoutMs: Number.POSITIVE_INFINITY,
    })
    created.onEvent('progress', (progress) => {
      if (progress.stage !== 'loading-model' && progress.stage !== 'transcribing') return
      listeners.get(progress.jobId)?.({
        jobId: progress.jobId,
        stage: progress.stage,
        pct: progress.pct,
        ...(progress.lastText === undefined ? {} : { lastText: progress.lastText }),
      })
    })
    handle = created
    return created
  }

  return {
    async transcribe(request, options = {}) {
      const process = ensure()
      if (options.signal?.aborted) throw cancelledError(options.signal.reason)
      await process.start()
      if (options.onProgress) listeners.set(request.jobId, options.onProgress)
      let watchdog: ReturnType<typeof setTimeout> | undefined
      const onAbort = (): void => {
        watchdog = setTimeout(() => {
          void process.stop()
        }, UNRESPONSIVE_KILL_MS)
      }
      options.signal?.addEventListener('abort', onAbort, { once: true })
      try {
        return await process.request(
          'transcribe',
          {
            jobId: request.jobId,
            whisper: { ...request.whisper, args: [...request.whisper.args] },
            outputBase: request.outputBase,
          },
          options.signal === undefined ? {} : { signal: options.signal },
        )
      } catch (error) {
        if (options.signal?.aborted) throw cancelledError(options.signal.reason)
        throw error
      } finally {
        if (watchdog !== undefined) clearTimeout(watchdog)
        options.signal?.removeEventListener('abort', onAbort)
        listeners.delete(request.jobId)
      }
    },
    async dispose() {
      const current = handle
      handle = undefined
      await current?.dispose()
    },
  }
}
