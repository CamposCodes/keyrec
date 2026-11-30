import type { Command, Reply } from '../shared/ipc/recorder'
import { errorCodeOf, isRefusal } from './errors'
import type { CaptureSession } from './session'

// Runs the commands that main sends (src/shared/ipc/recorder.ts) and answers each one by its `id`.
//
// Commands run one at a time, in the order they arrive: a `start` must not begin while a `prepare` is
// still opening the streams. Two commands are the exception, because waiting for the queue would
// defeat them. `cancel` ends a `prepare` that waits behind a picker, which is the one command that
// can take as long as a person takes. `setGain` is a level slider: it acts at once and touches
// nothing that another command is changing.
//
// A command that fails is answered with an `error` reply, carrying the registered code when the
// failure has one (`CAP_E_PERMISSION_MIC`, ...) and a message for the log. The reply goes back by
// `window.keyrec.recorder.reply`; if that call fails there is nobody to tell, so `onReplyFailure`
// is called and the page goes on.

export interface CommandRunnerOptions {
  readonly session: CaptureSession
  /** `window.keyrec.recorder.reply`. */
  readonly reply: (reply: Reply) => Promise<void>
  readonly onReplyFailure?: (error: unknown) => void
}

const MAX_MESSAGE_LENGTH = 500

function failureReply(id: string, error: unknown): Reply {
  const text = error instanceof Error ? error.message : String(error)
  const message = text.length > MAX_MESSAGE_LENGTH ? text.slice(0, MAX_MESSAGE_LENGTH) : text
  const code = errorCodeOf(error)
  return {
    type: 'error',
    id,
    error: {
      ...(code === undefined ? {} : { code }),
      message,
      ...(isRefusal(error) ? { refused: true as const } : {}),
    },
  }
}

export class CommandRunner {
  private readonly session: CaptureSession
  private readonly sendReply: (reply: Reply) => Promise<void>
  private readonly onReplyFailure: (error: unknown) => void
  private queue: Promise<void> = Promise.resolve()

  constructor(options: CommandRunnerOptions) {
    this.session = options.session
    this.sendReply = options.reply
    this.onReplyFailure =
      options.onReplyFailure ??
      (() => {
        // Nothing to do: the page cannot report that it could not report.
      })
  }

  /** Takes a command. It never throws, and the answer goes back by itself. */
  handle(command: Command): void {
    if (command.type === 'cancel' || command.type === 'setGain') {
      void this.respond(command)
      return
    }
    this.queue = this.queue.then(() => this.respond(command))
  }

  private async respond(command: Command): Promise<void> {
    let reply: Reply
    try {
      reply = await this.execute(command)
    } catch (error) {
      reply = failureReply(command.id, error)
    }
    try {
      await this.sendReply(reply)
    } catch (error) {
      this.onReplyFailure(error)
    }
  }

  private async execute(command: Command): Promise<Reply> {
    switch (command.type) {
      case 'prepare':
        return {
          type: 'prepare',
          id: command.id,
          prepared: await this.session.prepare(command.request),
        }
      case 'start':
        return { type: 'start', id: command.id, at: (await this.session.start()).at }
      case 'pause':
        return { type: 'pause', id: command.id, at: this.session.pause().at }
      case 'resume':
        return { type: 'resume', id: command.id, at: this.session.resume().at }
      case 'stop': {
        const { at, complete } = await this.session.stop()
        return { type: 'stop', id: command.id, at, complete }
      }
      case 'cancel':
        await this.session.cancel()
        return { type: 'cancel', id: command.id }
      case 'setGain':
        this.session.setGain(command.source, command.gain)
        return { type: 'setGain', id: command.id }
    }
  }
}
