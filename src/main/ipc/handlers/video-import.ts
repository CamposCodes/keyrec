import { app, BrowserWindow, dialog, webContents } from 'electron'
import { i18n } from '../../../shared/i18n/instance'
import { defineHandlers } from '../../../shared/ipc/core'
import { contract } from '../../../shared/ipc/video-import'
import { IMPORT_EXTENSIONS } from '../../import/sniff'
import '../../import/messages'
import { getVideoImportController } from '../../modules/video-import'

// The `videoImport` domain (src/shared/ipc/video-import.ts). The file dialog is shown here, by main,
// as `paths.chooseOutputDir` does, so that no path ever comes from a page or goes back to one: the
// chosen file goes straight to the controller (src/main/import/controller.ts). `dialog` is read from
// Electron at call time, so TEST-02's `dialogs` seam sees the calls. One file, never several.

/** The options of the file dialog of the video import (the tray's entry shows the same one). */
export function importDialogOptions(): Electron.OpenDialogOptions {
  return {
    title: i18n.t('import.dialog.title'),
    buttonLabel: i18n.t('import.dialog.button'),
    defaultPath: app.getPath('videos'),
    properties: ['openFile', 'dontAddToRecent'],
    filters: [
      {
        name: i18n.t('import.dialog.filter'),
        extensions: IMPORT_EXTENSIONS.map((extension) => extension.replace(/^\./, '')),
      },
    ],
  }
}

/** Shows Electron's file dialog with these options, over a window or alone. */
export type ShowOpenDialog = (
  options: Electron.OpenDialogOptions,
) => Promise<Electron.OpenDialogReturnValue>

/**
 * Shows the file dialog and imports the file chosen. `cancelled` when the person closed it, and when
 * the import cannot run at all yet (the app is starting or quitting).
 */
export async function chooseAndImport(
  show: ShowOpenDialog,
): Promise<'cancelled' | 'refused' | 'started'> {
  const controller = getVideoImportController()
  if (controller === undefined) return 'cancelled'
  const result = await show(importDialogOptions())
  const picked = result.filePaths[0]
  if (result.canceled || picked === undefined) return 'cancelled'
  return controller.start(picked)
}

export default defineHandlers(contract, {
  'videoImport.chooseFile': async (_payload, { senderId }) => {
    const sender = webContents.fromId(senderId)
    const owner = sender ? BrowserWindow.fromWebContents(sender) : null
    const result = await chooseAndImport((options) =>
      owner ? dialog.showOpenDialog(owner, options) : dialog.showOpenDialog(options),
    )
    return { result }
  },

  'videoImport.cancel': () => {
    getVideoImportController()?.cancel()
  },

  'videoImport.current': () => getVideoImportController()?.current() ?? null,
})
