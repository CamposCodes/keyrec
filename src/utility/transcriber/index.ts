import { runUtilityProcess } from '../runtime'
import { transcriberContract } from './contract'
import { createTranscriberHandlers, settleRunning } from './handlers'

// Entry of the transcriber utility process (ARCH-13, TRX-09). Main reaches it with
// `createUtilityProcess` from src/main/utility/spawn.ts (see src/main/transcription/worker.ts):
//
//   import transcriberPath from '../../utility/transcriber/index?modulePath'
//
// On shutdown the runtime aborts the running requests, which kills the whisper-cli trees, and
// `onShutdown` waits for them to be gone before the process exits.

runUtilityProcess(transcriberContract, {
  handlers: createTranscriberHandlers(),
  onShutdown: settleRunning,
})
