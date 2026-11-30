import type { Command } from '../../shared/ipc/recorder'
import { emitTo } from '../ipc/router'
import { createLogger, type Logger } from '../log'
import { rendererUrl } from '../security/protocol'
import { createWindow } from '../windows/factory'
import type { CaptureHost, CaptureHostWindow } from './capture-window'

// The Electron half of the capture window (CAP-06): it makes the hidden BrowserWindow and nothing
// else. What the window is asked to do, and what its answers mean, is src/main/capture/capture-window.ts;
// the page it loads is src/capture-renderer, through src/renderer/capture.html.
//
// The window comes from the hardened factory (ARCH-07) as the `capture` kind: the same locked
// preferences as every window, with background throttling off (a recorder that is hidden must not be
// slowed down) and autoplay allowed without a gesture (the AudioContext is created when main starts a
// recording, not inside a click on this page). It is never shown: `createWindow` starts hidden and
// nothing here calls `show`. It cannot take the focus either, which is why it is not `focusable`.
//
// The page is the app's own (`app://keyrec/capture.html`, or the dev server in development) and loads
// with the Content-Security-Policy like every page. It talks to main through `window.keyrec.recorder`
// and nothing else, and main answers it with `emitTo`: the commands go to this window only, never to
// the pop-up (src/main/ipc/router.ts).

/** The page of the capture window, next to the pop-up's `index.html`. */
export const CAPTURE_PAGE = 'capture.html'

/**
 * What Chromium has to be told, before the app is ready, for a hidden recorder to work: renderer
 * processes are not to be "backgrounded".
 *
 * Chromium lowers the priority of the renderer process of a window that is hidden (its switch is
 * described as "prevent renderer process backgrounding"). A recorder that lives in a window nobody
 * sees, and is used while the computer is busy with the thing that is being recorded, cannot have
 * that: it would be given no time, and its slices, its meters and its frames would come late. It was
 * seen on Electron 45.5.0 on Windows 11 with the processor fully used by other programs: a window
 * made with `show: false` took 10 s or more to load `about:blank` (which is the "show:false windows
 * failed to load under machine starvation" of docs/plan/CHANGE-REQUESTS.md, "From ARCH-07"), a visible
 * window took 0.8 s, and the hidden window with this switch took 0.4 s. Switches that did not change
 * it: `disable-backgrounding-occluded-windows`, `disable-background-timer-throttling`, `disable-features=
 * CalculateNativeWinOcclusion` and `disable-gpu-compositing`; `webPreferences.backgroundThrottling`
 * (which the factory sets to false for this kind of window) is about timers and animation frames and
 * not about the priority of the process.
 *
 * It is a setting of the whole app, as every Chromium switch is: the pop-up keeps its priority when
 * it is hidden too, which costs nothing for a page that does nothing while it is hidden.
 */
export const CAPTURE_SWITCHES: readonly string[] = ['disable-renderer-backgrounding']

/** The part of `app.commandLine` that is used. */
export interface CommandLineLike {
  appendSwitch(name: string, value?: string): void
}

/** Puts `CAPTURE_SWITCHES` on Chromium's command line. Only `init` can: after `ready` it is too late. */
export function applyCaptureSwitches(commandLine: CommandLineLike): void {
  for (const name of CAPTURE_SWITCHES) commandLine.appendSwitch(name)
}

/** `did-fail-load` reports ERR_ABORTED (-3) for a navigation that was replaced: not a failure. */
const ERR_ABORTED = -3

export interface ElectronCaptureHostOptions {
  /** Default: `createLogger('capture.window')`. */
  readonly log?: Logger
}

export function createElectronCaptureHost(options: ElectronCaptureHostOptions = {}): CaptureHost {
  const log = options.log ?? createLogger('capture.window')
  return {
    open(): CaptureHostWindow {
      const window = createWindow('capture', {
        // Small, and never shown. Chromium needs some size to lay the page out.
        width: 320,
        height: 180,
        focusable: false,
        title: 'KEYREC capture',
      })
      const contents = window.webContents
      // Read now: `id` is gone with the window.
      const id = contents.id

      const loaded = new Promise<void>((resolve, reject) => {
        contents.once('did-finish-load', () => {
          resolve()
        })
        contents.on(
          'did-fail-load',
          (_event, errorCode, errorDescription, _validatedUrl, isMainFrame) => {
            if (!isMainFrame || errorCode === ERR_ABORTED) return
            reject(new Error(`The capture page failed to load: ${errorDescription} (${errorCode})`))
          },
        )
        window.loadURL(rendererUrl(CAPTURE_PAGE)).catch((error: unknown) => {
          reject(error instanceof Error ? error : new Error(String(error)))
        })
      })
      // Whoever opened the window may not look at `loaded` until later.
      loaded.catch((error: unknown) => {
        log.error('The capture page could not be loaded', { err: error })
      })

      return {
        id,
        loaded,
        send(command: Command): boolean {
          // `emitTo` checks the command against its schema and the page against the app's origin,
          // and says how many windows it reached.
          return emitTo(contents, 'recorder.command', command) > 0
        },
        onGone(listener: (reason: string) => void): void {
          let told = false
          const tell = (reason: string): void => {
            if (told) return
            told = true
            listener(reason)
          }
          contents.on('render-process-gone', (_event, details) => {
            tell(details.reason)
          })
          window.once('closed', () => {
            tell('closed')
          })
        },
        close(): void {
          if (!window.isDestroyed()) window.destroy()
        },
      }
    },
  }
}
