import { basename } from 'node:path'
import { ChunkWriter } from '../../../../src/main/capture/chunk-writer'
import { makeChunk, payloadSize } from '../../../../src/main/capture/chunks.testkit'
import { FaultyFs } from '../../../../src/main/capture/faulty-fs.testkit'
import type { Sources } from '../../../../src/main/capture/manifest'
import type { ChildConfig, ChildMessage } from './session'

// The child process of the CAP-03 crash tests. It runs the real ChunkWriter on real files, writing
// chunks as fast as it is told to, until the parent kills it (SIGKILL) or it ends itself at a chosen
// point (`config.crash`). The parent then looks at what the folder holds (session.ts).
//
// It runs under Node's type stripping with register-ts.mjs, so it uses erasable syntax only, and
// its imports of session.ts are for types (they are removed, and that file, which needs Vitest, is
// never loaded here).

const config = JSON.parse(process.env.KEYREC_CHILD ?? 'null') as ChildConfig | null
if (config === null) throw new Error('KEYREC_CHILD is not set')

// Safeguards against a child that outlives its test. If the test runner dies, the channel to it
// closes, and the child stops instead of writing into a temporary folder for ever; and no child lives
// longer than this, whatever happens. (`process.exit()` keeps the exit code that is set.)
const MAX_LIFETIME_MS = 120_000
process.on('disconnect', () => {
  process.exit()
})
setTimeout(() => {
  process.exit(3)
}, MAX_LIFETIME_MS).unref()

function send(message: ChildMessage): void {
  process.send?.(message)
}

/** Ends this process the way a crash does: at once, with no handler run, nothing flushed or closed. */
function dieNow(): never {
  process.kill(process.pid, 'SIGKILL')
  // The signal is delivered at once. If it were not, wait here instead of going on writing.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60_000)
  throw new Error('This process should be dead')
}

/** Wraps the real file system so that the process dies at the chosen call. */
function armCrash(fs: FaultyFs, crash: NonNullable<ChildConfig['crash']>): void {
  switch (crash.at) {
    case 'torn-chunk': {
      // The write of the chunk takes half of it; the writer asks for the rest, and the process dies.
      const length =
        13 +
        payloadSize(
          config?.seed ?? 0,
          'video',
          crash.nth,
          config?.minBytes ?? 0,
          config?.maxBytes ?? 0,
        )
      fs.inject(
        { kind: 'write', file: 'video.part.webm', nth: crash.nth },
        { short: Math.floor(length / 2) },
      )
      fs.inject({ kind: 'write', file: 'video.part.webm', nth: crash.nth + 1 }, { run: dieNow })
      break
    }
    case 'torn-manifest':
      // 50 bytes are less than any manifest, so the temp file is cut in the middle of its JSON.
      fs.inject({ kind: 'write', file: 'manifest.json.tmp', nth: crash.nth }, { short: 50 })
      fs.inject({ kind: 'write', file: 'manifest.json.tmp', nth: crash.nth + 1 }, { run: dieNow })
      break
    case 'before-rename':
      fs.inject({ kind: 'rename', file: 'manifest.json', nth: crash.nth }, { run: dieNow })
      break
    case 'after-flush': {
      let flushes = 0
      fs.after = (op) => {
        if (op.kind !== 'datasync' || basename(op.path) !== 'video.part.webm') return
        flushes += 1
        if (flushes === crash.nth) dieNow()
      }
      break
    }
  }
}

async function main(settings: ChildConfig): Promise<void> {
  const sources: Sources = { video: { kind: 'screen' }, mic: true, systemAudio: false }
  const fs = new FaultyFs()
  if (settings.crash !== undefined) armCrash(fs, settings.crash)

  const writer = await ChunkWriter.open({
    dir: settings.dir,
    sources,
    tracks: { video: { mimeType: 'video/webm' }, audio: { mimeType: 'audio/webm' } },
    syncIntervalMs: settings.syncIntervalMs,
    fs,
  })
  if (settings.pauses > 0) {
    // A manifest of this size takes a while to write, which gives a kill a target.
    await writer.update({
      pauses: Array.from({ length: settings.pauses }, (_, index) => ({
        wallStart: 1_000 + index,
        wallEnd: 2_000 + index,
        mediaOffset: index,
      })),
    })
  }
  send({ type: 'open' })

  for (let index = 0; settings.chunks === 0 || index < settings.chunks; index += 1) {
    for (const track of ['video', 'audio'] as const) {
      const size = payloadSize(settings.seed, track, index, settings.minBytes, settings.maxBytes)
      // Not awaited: chunks are queued the way the IPC handler queues them.
      writer.write(track, makeChunk(track, index, size)).then(
        () => {
          send({ type: 'written', track, index })
        },
        () => {
          send({ type: 'failed', track, index })
        },
      )
    }
    await new Promise<void>((resolve) => setTimeout(resolve, settings.pauseMs))
  }
  await writer.close({ state: 'finalizing' })
  send({ type: 'closed' })
}

main(config).then(
  () => {
    // The IPC channel would keep the process alive.
    process.disconnect()
  },
  (error: unknown) => {
    send({ type: 'error', message: error instanceof Error ? error.message : String(error) })
    process.exitCode = 2
    process.disconnect()
  },
)
