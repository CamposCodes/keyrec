import type { Logger } from '../log'

// One KEYREC at a time (UI-09). `app.requestSingleInstanceLock()` is scoped to the user-data folder:
// a second copy that shares it learns that it is the second, hands its command line to the first, and
// has to leave. The first hears `second-instance` and shows its pop-up, because a person who starts
// KEYREC again wants to see it (docs/plan/04 section 3.3: "a second launch shows the pop-up").
//
// What Electron 45.5.0 does, from its documentation and from two real processes on Windows 11:
//
//   - The lock is for the `userData` folder, so it has to be asked for after the folder is set. In a
//     test run that is the `init` hook of the testing module (`order` -2000, which sets it from
//     `--user-data-dir`), and it is why the hotkeys module keeps the default order: its `init` comes
//     after that one, and every test app has a lock of its own, away from the developer's app.
//   - `second-instance` is only ever emitted after `ready`, and a listener that is there before then
//     misses nothing.
//   - The second process must leave at once. `app.quit()` is not enough: before `ready` it still emits
//     `ready`, and every module's `ready` and `start` hook would run in a process that is going away
//     (a second pop-up, a second database, a second set of hotkeys). `app.exit(0)` before `ready`
//     ends the process on the spot, with no event and no line of code after it, which is what a
//     process that holds nothing wants.
//
// `electron-vite dev` restarts the app by killing it and starting the next one without waiting for the
// first to end, so the next would find the lock of the one on its way out and leave, and a developer
// would see no window after every edit. The module passes `skip` in development (`import.meta.env.DEV`,
// fixed when the bundle is built) so that this cannot happen. A built app, a test build included, has
// the lock.

/** The part of Electron's `app` that the lock uses. */
export interface InstanceApp {
  requestSingleInstanceLock(): boolean
  on(event: 'second-instance', listener: () => void): unknown
  off(event: 'second-instance', listener: () => void): unknown
  exit(exitCode?: number): void
}

export interface SingleInstanceOptions {
  readonly app: InstanceApp
  /** Asks for no lock: this copy is the only one by definition. See the note on development above. */
  readonly skip?: boolean
  /** A second copy was started: show the pop-up. It runs in the first copy, after `ready`. */
  readonly onSecondInstance: () => void
  readonly log: Logger
}

export interface SingleInstance {
  /**
   * This process holds the lock, or took none. `false` is a process that has asked to exit: nothing
   * must be started in it.
   */
  readonly primary: boolean
  /** Stops listening for a second copy. The lock is the OS's, and goes with the process. */
  dispose(): void
}

/**
 * Takes the lock, or makes this process leave when it is the second one. Call it in the `init` hook:
 * the lock is Electron's to give before `ready`.
 */
export function claimSingleInstance(options: SingleInstanceOptions): SingleInstance {
  const { app, log } = options
  if (options.skip === true) return { primary: true, dispose: () => undefined }

  if (!app.requestSingleInstanceLock()) {
    // Before `ready` this ends the process here, and nothing below runs. The log has no file yet, and
    // the process has nothing to say: the first copy is the one that answers.
    app.exit(0)
    return { primary: false, dispose: () => undefined }
  }

  const onSecond = (): void => {
    log.info('A second copy was started, so the pop-up is shown')
    try {
      options.onSecondInstance()
    } catch (error) {
      // An error out of an event listener of `app` would be an uncaught exception in main.
      log.error('The pop-up could not be shown for a second copy', { err: error })
    }
  }
  app.on('second-instance', onSecond)
  return {
    primary: true,
    dispose() {
      app.off('second-instance', onSecond)
    },
  }
}
