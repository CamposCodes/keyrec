import type { App, RenderProcessGoneDetails, WebContents } from 'electron'
import type { RendererErrorIntake, RendererOrigin } from './renderer-errors'
import type { Logger } from './types'

// The hooks that put what goes wrong into the log without any call site having to ask: crashes of
// the main process and of Electron's child processes, and the problems of every web page.
//
// This file imports Electron for types only, so it runs under Vitest without mocking `electron`.
// `process` and `app` are passed in.

export type DiagnosticsProcess = Pick<NodeJS.Process, 'on' | 'off'>
export type DiagnosticsApp = Pick<App, 'on' | 'off'>

export interface DiagnosticsOptions {
  readonly logger: Logger
  readonly intake: RendererErrorIntake
  readonly app: DiagnosticsApp
  readonly process: DiagnosticsProcess
}

/** `did-fail-load` reports ERR_ABORTED (-3) for a navigation that was replaced: not a failure. */
const ERR_ABORTED = -3

/**
 * A listener that cannot throw. Electron calls listeners from its own event emitter: an exception
 * from a logging hook would become an uncaught exception, which the hooks themselves log.
 */
function safely<Args extends unknown[]>(
  listener: (...args: Args) => void,
): (...args: Args) => void {
  return (...args) => {
    try {
      listener(...args)
    } catch {
      // Nothing sensible is left to do with an error raised while logging an error.
    }
  }
}

function originOf(webContents: Pick<WebContents, 'id' | 'isDestroyed' | 'getURL'>): RendererOrigin {
  if (webContents.isDestroyed()) return { webContentsId: webContents.id }
  return { webContentsId: webContents.id, url: webContents.getURL() }
}

/** Installs the hooks. Returns a function that removes every one of them. */
export function installDiagnostics(options: DiagnosticsOptions): () => void {
  const { logger, intake, app } = options
  const proc = options.process
  const removers: (() => void)[] = []

  // `uncaughtExceptionMonitor` observes without taking over: Electron still shows its own error
  // box for an uncaught exception, which a second `uncaughtException` listener would suppress.
  const onUncaught = safely((error: Error, origin: NodeJS.UncaughtExceptionOrigin) => {
    logger.error('Uncaught exception in the main process', { err: error, origin })
  })
  proc.on('uncaughtExceptionMonitor', onUncaught)
  removers.push(() => proc.off('uncaughtExceptionMonitor', onUncaught))

  // Electron's main process does not turn an unhandled rejection into an exception (unlike plain
  // Node), so the monitor above never sees it. A listener here replaces Electron's console warning.
  const onRejection = safely((reason: unknown) => {
    logger.error('Unhandled promise rejection in the main process', { err: reason })
  })
  proc.on('unhandledRejection', onRejection)
  removers.push(() => proc.off('unhandledRejection', onRejection))

  const onRendererGone = safely(
    (_event: unknown, webContents: WebContents, details: RenderProcessGoneDetails) => {
      logger.error('A renderer process is gone', {
        reason: details.reason,
        exitCode: details.exitCode,
        ...originOf(webContents),
      })
    },
  )
  app.on('render-process-gone', onRendererGone)
  removers.push(() => app.off('render-process-gone', onRendererGone))

  const onChildGone = safely(
    (
      _event: unknown,
      details: {
        type: string
        reason: string
        exitCode: number
        serviceName?: string
        name?: string
      },
    ) => {
      const fields = {
        type: details.type,
        reason: details.reason,
        exitCode: details.exitCode,
        serviceName: details.serviceName,
        name: details.name,
      }
      if (details.reason === 'clean-exit') logger.info('A child process exited', fields)
      else logger.error('A child process is gone', fields)
    },
  )
  app.on('child-process-gone', onChildGone)
  removers.push(() => app.off('child-process-gone', onChildGone))

  // Per-window listeners are kept so that they can be removed again, and are dropped with the window.
  const attached = new Map<WebContents, () => void>()

  const attach = (webContents: WebContents): void => {
    if (attached.has(webContents)) return

    const onConsole = safely(
      (event: { level: string; message: string; sourceId: string; lineNumber: number }) => {
        // Warnings and info are left out: in development Electron prints one per window.
        if (event.level !== 'error') return
        intake.consoleError(event.message, event.sourceId, event.lineNumber, originOf(webContents))
      },
    )
    const onPreloadError = safely((_event: unknown, preloadPath: string, error: Error) => {
      logger.error('A preload script failed', { err: error, preloadPath, ...originOf(webContents) })
    })
    const onFailLoad = safely(
      (
        _event: unknown,
        errorCode: number,
        errorDescription: string,
        validatedURL: string,
        isMainFrame: boolean,
      ) => {
        if (errorCode === ERR_ABORTED) return
        logger.error('A page failed to load', {
          errorCode,
          errorDescription,
          url: validatedURL,
          isMainFrame,
          webContentsId: webContents.id,
        })
      },
    )
    const onUnresponsive = safely(() => {
      logger.warn('A renderer stopped responding', originOf(webContents))
    })
    const onResponsive = safely(() => {
      logger.info('A renderer responds again', originOf(webContents))
    })

    const onDestroyed = (): void => {
      attached.delete(webContents)
    }

    webContents.on('console-message', onConsole)
    webContents.on('preload-error', onPreloadError)
    webContents.on('did-fail-load', onFailLoad)
    webContents.on('unresponsive', onUnresponsive)
    webContents.on('responsive', onResponsive)
    webContents.once('destroyed', onDestroyed)

    attached.set(webContents, () => {
      webContents.off('console-message', onConsole)
      webContents.off('preload-error', onPreloadError)
      webContents.off('did-fail-load', onFailLoad)
      webContents.off('unresponsive', onUnresponsive)
      webContents.off('responsive', onResponsive)
      webContents.off('destroyed', onDestroyed)
    })
  }

  const onCreated = safely((_event: unknown, webContents: WebContents) => {
    attach(webContents)
  })
  app.on('web-contents-created', onCreated)
  removers.push(() => app.off('web-contents-created', onCreated))

  return () => {
    for (const remove of removers) remove()
    for (const [webContents, detach] of attached) {
      if (!webContents.isDestroyed()) safely(detach)()
    }
    attached.clear()
  }
}
