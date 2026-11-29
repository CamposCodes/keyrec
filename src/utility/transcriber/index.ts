import { runUtilityProcess } from '../runtime'
import { transcriberContract } from './contract'
import { createTranscriberHandlers } from './handlers'

// Entry of the transcriber utility process: a STUB (ARCH-13) that answers `ping` and plays a job
// with `work`, so that the channel, the progress events, crash reporting and restarting can be
// built and tested before whisper-cli is in the picture.
//
// TRX-09 replaces this file (and reworks ./contract.ts and ./handlers.ts) with the worker that runs
// whisper-cli. What stays: the entry is `runUtilityProcess(contract, { handlers, onShutdown })`, and
// main reaches it with `createUtilityProcess` from src/main/utility/spawn.ts:
//
//   import transcriberPath from '../../utility/transcriber/index?modulePath'
//
// electron-vite bundles this file as a chunk of its own. Nothing in main imports it yet, so it is
// not in the build until TRX-09 or TRX-10 does.

runUtilityProcess(transcriberContract, { handlers: createTranscriberHandlers() })
