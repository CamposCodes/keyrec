import { fork } from 'node:child_process'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { onTestFinished } from 'vitest'
import type { ChildConfig, ChildMessage } from './child-protocol'

// The parent side of the crash test of the model downloader (TRX-05): runs the engine in a child
// process that the test can kill, as the OS kills a process that crashes.

const CHILD_SCRIPT = join(import.meta.dirname, 'downloader-child.ts')
const HOOK_URL = pathToFileURL(join(import.meta.dirname, 'register-ts.mjs')).href

export interface ChildExit {
  readonly code: number | null
  readonly signal: NodeJS.Signals | null
}

export interface DownloaderChild {
  readonly messages: readonly ChildMessage[]
  /** What the child printed to stderr, for the message of a failed test. */
  stderr(): string
  /** Resolves when `condition` holds for the messages so far. Rejects if the child exits first or time runs out. */
  waitFor(
    condition: (messages: readonly ChildMessage[]) => boolean,
    what: string,
    timeoutMs?: number,
  ): Promise<void>
  /** Sends SIGKILL and waits for the exit. */
  kill(): Promise<ChildExit>
  readonly exited: Promise<ChildExit>
}

/** Starts the downloader in a child process. The child is killed when the test ends, whatever happens. */
export function runDownloaderChild(config: ChildConfig): DownloaderChild {
  const child = fork(CHILD_SCRIPT, [], {
    // The hook lets Node follow the app's extensionless imports. See register-ts.mjs.
    execArgv: ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--import', HOOK_URL],
    env: { ...process.env, KEYREC_CHILD: JSON.stringify(config) },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  })
  const messages: ChildMessage[] = []
  let stderr = ''
  child.on('message', (message: ChildMessage) => {
    messages.push(message)
  })
  child.stderr?.setEncoding('utf8')
  child.stderr?.on('data', (text: string) => {
    stderr = (stderr + text).slice(-4_000)
  })

  let exit: ChildExit | undefined
  const exited = new Promise<ChildExit>((resolve) => {
    child.once('exit', (code, signal) => {
      exit = { code, signal }
      resolve(exit)
    })
  })
  onTestFinished(async () => {
    if (exit === undefined) child.kill('SIGKILL')
    await exited
  })

  return {
    messages,
    stderr: () => stderr,
    exited,
    async waitFor(condition, what, timeoutMs = 45_000) {
      const deadline = Date.now() + timeoutMs
      while (!condition(messages)) {
        if (exit !== undefined) {
          throw new Error(
            `The child exited (code ${String(exit.code)}, signal ${String(exit.signal)}) before ${what}.\n${stderr}`,
          )
        }
        if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}.\n${stderr}`)
        await new Promise<void>((resolve) => setTimeout(resolve, 5))
      }
    },
    async kill() {
      if (exit === undefined) child.kill('SIGKILL')
      return exited
    },
  }
}
