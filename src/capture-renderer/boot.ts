import type { ErrorEventTarget } from '../shared/errors'
import type { KeyrecApi } from '../shared/ipc/core'
import { CommandRunner } from './commands'
import { browserEnvironment, type CaptureEnvironment } from './environment'
import { installErrorForwarding } from './errors'
import { CaptureSession } from './session'

// Starts the capture page (CAP-06): the code that the hidden window runs when it loads
// (src/renderer/capture.html -> capture.ts -> main.ts -> here). In this order:
//
//   1. Errors of the page are forwarded to the main log, the way every page does it
//      (docs/plan/CHANGE-REQUESTS.md, "From ARCH-20" and "From ARCH-12": from the page itself, not the
//      preload, and with the page's own path). The hidden window has no Vue and no UI, so the two
//      window events are all there is: an uncaught error and an unhandled rejection.
//   2. The session is made, and the commands of main are listened to. The listener is in place
//      before the page says it is ready, so that no command can arrive early.
//   3. `ready` tells main that the page can take commands.
//
// `window.keyrec` is what the preload built from the IPC contracts. `window.keyrec.recorder` is this
// page's own conversation with main (src/shared/ipc/recorder.ts), and the page uses nothing else of
// it but the log.

export interface CapturePageOptions {
  /** The window of the page: where errors are caught, and what the page path is read from. */
  readonly window: ErrorEventTarget & { readonly location: { readonly pathname: string } }
  readonly keyrec: KeyrecApi
  /** Default: the real browser. A test passes fakes. */
  readonly env?: CaptureEnvironment
}

export interface CapturePage {
  readonly session: CaptureSession
  /** Stops listening. The page stays as it is. */
  dispose(): void
}

export function startCapturePage(options: CapturePageOptions): CapturePage {
  const { keyrec } = options
  const { recorder } = keyrec

  const forwarder = installErrorForwarding(
    options.window,
    (report) => keyrec.log.rendererError(report),
    { page: options.window.location.pathname },
  )

  const session = new CaptureSession({
    env: options.env ?? browserEnvironment(),
    bridge: recorder,
    // A meter that failed, say. It is not a failure of the recording, but it is worth a log line.
    report: (error) => {
      forwarder.report('error', error, { info: 'capture session' })
    },
  })
  const runner = new CommandRunner({
    session,
    reply: (reply) => recorder.reply(reply),
    onReplyFailure: (error) => {
      forwarder.report('error', error, { info: 'recorder reply' })
    },
  })
  const unsubscribe = recorder.onCommand((command) => {
    runner.handle(command)
  })

  recorder.notify({ type: 'ready' }).catch((error: unknown) => {
    forwarder.report('error', error, { info: 'recorder ready' })
  })

  return {
    session,
    dispose() {
      unsubscribe()
      forwarder.dispose()
    },
  }
}
