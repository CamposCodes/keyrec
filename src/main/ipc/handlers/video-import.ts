import { BrowserWindow, dialog, webContents } from 'electron'
import { defineHandlers } from '../../../shared/ipc/core'
import { contract } from '../../../shared/ipc/video-import'
import { chooseAndImport } from '../../import/dialog'
import { getVideoImportController } from '../../modules/video-import'

// The `videoImport` domain (src/shared/ipc/video-import.ts). The file dialog is shown here, by main,
// over the window that asked, as `paths.chooseOutputDir` does, so that no path ever comes from a page
// or goes back to one (src/main/import/dialog.ts). `dialog` is read from Electron at call time, so
// TEST-02's `dialogs` seam sees the calls.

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
