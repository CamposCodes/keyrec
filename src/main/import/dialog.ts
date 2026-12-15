import { app } from 'electron'
import { i18n } from '../../shared/i18n/instance'
import { getVideoImportController } from '../modules/video-import'
import './messages'
import { IMPORT_EXTENSIONS } from './sniff'

// The file dialog of the video import, shown by main: from the Library (`videoImport.chooseFile`) and
// from the tray's "Import video…". The chosen file goes straight to the controller
// (./controller.ts), so no path ever reaches a page. One file, never several.

/** The options of the file dialog of the video import. */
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
