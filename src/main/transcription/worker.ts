import {
  transcribeOnce,
  type TranscribeProgress,
  type TranscribeRequest,
  type TranscribeResult,
} from './transcribe-once'

// Where a whisper-cli run happens (TRX-09). The service (./service.ts) talks to a
// `TranscriberWorker` and does not care which one:
//
//   createUtilityTranscriber()   (./utility-worker.ts) the app: an Electron utility process (src/utility/transcriber),
//                                started on the first job, so that parsing and file work stay off
//                                the main thread. Aborting a request kills the whisper-cli tree in
//                                the process; if the process does not answer within 5 s it is
//                                stopped (03 section 3.3).
//   createInProcessTranscriber() tests and Node: the same code, run here.

export interface TranscribeCallOptions {
  readonly signal?: AbortSignal
  readonly onProgress?: (progress: TranscribeProgress) => void
}

export interface TranscriberWorker {
  transcribe(request: TranscribeRequest, options?: TranscribeCallOptions): Promise<TranscribeResult>
  dispose(): Promise<void>
}

export function createInProcessTranscriber(): TranscriberWorker {
  return {
    transcribe: (request, options = {}) =>
      transcribeOnce(
        request,
        (progress) => {
          options.onProgress?.(progress)
        },
        options.signal,
      ),
    dispose: () => Promise.resolve(),
  }
}
