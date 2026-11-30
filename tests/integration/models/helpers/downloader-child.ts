import { createMemoryLogger } from '../../../../src/main/log'
import { downloadFile, type ModelFetch } from '../../../../src/main/models/downloader'
import { createModelStore } from '../../../../src/main/models/store'
import { errorCodeOf } from '../../../../src/shared/errors'
import type { ChildConfig, ChildMessage } from './child-protocol'

// The child process of the crash test of the model downloader (TRX-05, MD-03). It runs the real engine
// on a real folder and the real file system, with Node's `fetch` against the fixture server, and reports
// its progress, until the parent kills it (SIGKILL) in the middle of the download or it finishes.
//
// It runs under Node's type stripping with register-ts.mjs, so it uses erasable syntax only, and its
// import of child-protocol.ts is for types (it is removed).

const config = JSON.parse(process.env.KEYREC_CHILD ?? 'null') as ChildConfig | null
if (config === null) throw new Error('KEYREC_CHILD is not set')

// Safeguards against a child that outlives its test: if the test runner dies the channel closes and
// the child stops, and none lives longer than this.
process.on('disconnect', () => {
  process.exit()
})
setTimeout(() => {
  process.exit(3)
}, 120_000).unref()

function send(message: ChildMessage): void {
  process.send?.(message)
}

const fetchWithNode: ModelFetch = (url, init) => fetch(url, init)

async function main(settings: ChildConfig): Promise<void> {
  const outcome = await downloadFile(
    settings.file,
    {
      store: createModelStore({ dir: () => settings.dir, log: createMemoryLogger().logger }),
      fetch: fetchWithNode,
      log: createMemoryLogger().logger,
      now: () => performance.now(),
      progressIntervalMs: settings.progressIntervalMs,
      checkpointMs: settings.checkpointMs,
      checkpointBytes: settings.checkpointBytes,
    },
    {
      onProgress: (progress) => {
        send({ type: 'progress', bytes: progress.bytes })
      },
    },
  )
  send(
    outcome.kind === 'installed'
      ? { type: 'installed', resumedFrom: outcome.resumedFrom }
      : { type: 'cancelled', bytes: outcome.bytes },
  )
}

main(config).then(
  () => {
    // The IPC channel would keep the process alive.
    process.disconnect()
  },
  (error: unknown) => {
    send({
      type: 'failed',
      code: errorCodeOf(error) ?? null,
      message: error instanceof Error ? error.message : String(error),
    })
    process.exitCode = 2
    process.disconnect()
  },
)
