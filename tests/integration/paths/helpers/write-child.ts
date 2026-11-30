import {
  AtomicFiles,
  nodeFileOps,
  type FileOps,
  type WritableFile,
} from '../../../../src/main/services/paths-fs'
import type { Logger } from '../../../../src/main/log'

// The child process of the STO-03 crash tests. It runs the real AtomicFiles on the real file system, and at
// a chosen point it ends itself the way a crash does: with SIGKILL, at once, with no handler run and
// nothing flushed or closed. The parent then looks at what the folder holds.
//
//   crash: 'mid-write'      half of the data is in the `.partial` (and flushed), the rest is never written
//   crash: 'before-rename'  the `.partial` is complete and flushed, and the rename never happens
//   crash: 'none'           it writes the file and exits with 0
//
// It runs under Node's type stripping with the hook of tests/integration/capture/helpers/register-ts.mjs
// (see atomic-write.kill.test.ts), so it uses erasable syntax only.

interface ChildConfig {
  readonly target: string
  readonly data: string
  readonly crash: 'mid-write' | 'before-rename' | 'none'
}

const config = JSON.parse(process.env.KEYREC_CHILD ?? 'null') as ChildConfig | null
if (config === null) throw new Error('KEYREC_CHILD is not set')

// Safeguards against a child that outlives its test: if the test runner dies, the channel to it closes,
// and no child lives longer than this, whatever happens.
process.on('disconnect', () => {
  process.exit()
})
setTimeout(() => {
  process.exit(3)
}, 120_000).unref()

/** Ends this process the way a crash does. */
function dieNow(): never {
  process.kill(process.pid, 'SIGKILL')
  // The signal is delivered at once. If it were not, wait here instead of going on writing.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60_000)
  throw new Error('This process should be dead')
}

const nothing = (): void => undefined
const silent: Logger = {
  scope: 'child',
  debug: nothing,
  info: nothing,
  warn: nothing,
  error: nothing,
  child: () => silent,
}

const files: FileOps = {
  ...nodeFileOps,
  async open(path, flags): Promise<WritableFile> {
    const file = await nodeFileOps.open(path, flags)
    if (config.crash !== 'mid-write' || flags !== 'wx') return file
    return {
      async writeFile(data) {
        const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data)
        await file.writeFile(bytes.subarray(0, Math.floor(bytes.length / 2)))
        await file.sync()
        dieNow()
      },
      sync: () => file.sync(),
      close: () => file.close(),
    }
  },
  async rename(from, to) {
    if (config.crash === 'before-rename') dieNow()
    await nodeFileOps.rename(from, to)
  },
}

const atomic = new AtomicFiles({
  files,
  platform: process.platform,
  sleep: (ms) =>
    new Promise<void>((resolve) => {
      setTimeout(resolve, ms)
    }),
  logger: silent,
})

atomic.write(config.target, config.data).then(
  () => {
    process.exit(0)
  },
  (error: unknown) => {
    console.error(error)
    process.exit(2)
  },
)
