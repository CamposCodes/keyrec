import { app, BrowserWindow, dialog, Menu, nativeImage, systemPreferences, Tray } from 'electron'
import { readFileSync } from 'node:fs'
import { i18n } from '../../shared/i18n/instance'
import { chooseAndImport } from '../import/dialog'
import { defineModule } from '../lifecycle'
import { createLogger } from '../log'
import { getLibrary } from '../services/library'
import { getSettingsService } from '../services/settings'
import { TRAY_FRAME_FILES } from '../tray/assets'
import { buildTrayImage } from '../tray/image'
import { TrayManager } from '../tray/manager'
import { getPopup } from '../windows/popup'
import { getRecordingActor, openRecording } from './recording'
import { getRecordingCommands } from './recording-commands'

// The tray icon (UI-08): wires TrayManager (src/main/tray/manager.ts) to Electron, the recording
// machine, the pop-up, the settings and the library. Starts after the recording commands (order
// 200), so every action of the menu has its target.

const log = createLogger('tray')
const RECENT_COUNT = 5

let manager: TrayManager | undefined
let rebuildOnDone: (() => void) | undefined

const images = new Map<string, Electron.NativeImage>()

function frameImage(frame: string): Electron.NativeImage {
  const cached = images.get(frame)
  if (cached) return cached
  const image = buildTrayImage(nativeImage, TRAY_FRAME_FILES[frame], process.platform, readFileSync)
  images.set(frame, image)
  return image
}

function prefersReducedMotion(): boolean {
  try {
    return systemPreferences.getAnimationSettings().prefersReducedMotion
  } catch {
    return false
  }
}

function finalizedRecordings(limit: number) {
  return getLibrary()?.listRecordings({ limit, status: ['finalized'] }).items ?? []
}

function lastTranscribed() {
  return finalizedRecordings(20).find((recording) => recording.transcript?.status === 'done')
}

function report(action: string) {
  return (err: unknown): void => {
    log.error(`Tray action failed: ${action}`, { err })
  }
}

export default defineModule({
  name: 'tray',
  order: 300,
  start() {
    const actor = getRecordingActor()
    const commands = getRecordingCommands()
    const popup = getPopup()
    const settings = getSettingsService()
    manager = new TrayManager({
      platform: process.platform,
      i18n,
      createTray: (image) => new Tray(image),
      frameImage,
      buildMenu: (template) => Menu.buildFromTemplate(template),
      machine: {
        get: () => {
          const snapshot = actor.getSnapshot()
          return {
            state: snapshot.value,
            startedAt: snapshot.context.startedAt,
            pauses: snapshot.context.pauses,
          }
        },
        subscribe: (listener) => {
          const subscription = actor.subscribe(listener)
          return () => {
            subscription.unsubscribe()
          }
        },
      },
      popup: {
        isVisible: () => popup.isVisible(),
        toggle: (trayBounds) => {
          popup.toggle(trayBounds ? { trayBounds } : {})
        },
        onVisibilityChange: (listener) => {
          const attach = (win: Pick<BrowserWindow, 'on'>): void => {
            win.on('show', listener)
            win.on('hide', listener)
          }
          for (const win of BrowserWindow.getAllWindows()) attach(win)
          const onCreated = (_event: Electron.Event, win: Pick<BrowserWindow, 'on'>): void => {
            attach(win)
          }
          app.on('browser-window-created', onCreated)
          return () => {
            app.off('browser-window-created', onCreated)
          }
        },
      },
      hotkeys: {
        get: () => {
          const { hotkeys } = settings.get()
          return { startStop: hotkeys.startStop, pause: hotkeys.pause }
        },
        onChange: (listener) =>
          settings.onDidChange((next, previous) => {
            if (
              next.hotkeys.startStop !== previous.hotkeys.startStop ||
              next.hotkeys.pause !== previous.hotkeys.pause
            )
              listener()
          }),
      },
      library: {
        recent: () =>
          finalizedRecordings(RECENT_COUNT).map((recording) => ({
            id: recording.id,
            title: recording.title,
          })),
        hasLastTranscript: () => lastTranscribed() !== undefined,
      },
      actions: {
        startStop: () => {
          void commands.toggle().catch(report('startStop'))
        },
        pause: () => {
          void commands.togglePause().catch(report('pause'))
        },
        // Both open the Done view of the recording (its transcript, export, video and folder), as a
        // row of the library does. The machine takes it from Idle, Done and Settings only; from any
        // other state (a recording runs) the pop-up just shows.
        openRecent: (id) => {
          openRecording(id)
          popup.show()
        },
        openLast: () => {
          const recording = lastTranscribed()
          if (recording && !actor.getSnapshot().matches('done')) openRecording(recording.id)
          popup.show()
        },
        settings: () => {
          popup.show()
          actor.send({ type: 'openSettings' })
        },
        // The file dialog of the video import, alone: over the pop-up of Idle it would hide it (it
        // hides on blur). The pop-up shows after, with the import or the toast of a refusal.
        importVideo: () => {
          void chooseAndImport((options) => dialog.showOpenDialog(options))
            .then((result) => {
              if (result !== 'cancelled') popup.show()
            })
            .catch(report('importVideo'))
        },
        // Forgets the places the pill was dragged to, on every display, and puts the pop-up back at
        // its default if it is on screen (src/main/windows/popup.ts, `resetPosition`).
        resetPosition: () => {
          popup.resetPosition()
        },
        quit: () => {
          app.quit()
        },
      },
      reducedMotion: prefersReducedMotion,
      now: () => Date.now(),
      setInterval: (callback, ms) => setInterval(callback, ms),
      clearInterval: (handle) => {
        clearInterval(handle as NodeJS.Timeout)
      },
    })
    manager.start()
    // A finished recording is new in the library: the Recent list and "Open last transcript" change.
    const subscription = actor.subscribe((snapshot) => {
      if (snapshot.matches('done') || snapshot.matches('idle')) manager?.rebuildMenu()
    })
    rebuildOnDone = () => {
      subscription.unsubscribe()
    }
  },
  dispose() {
    rebuildOnDone?.()
    rebuildOnDone = undefined
    manager?.dispose()
    manager = undefined
    images.clear()
  },
})
