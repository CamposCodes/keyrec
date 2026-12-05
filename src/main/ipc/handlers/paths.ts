import { BrowserWindow, dialog, webContents } from 'electron'
import { KeyrecError } from '../../../shared/errors'
import { defineHandlers } from '../../../shared/ipc/core'
import { contract, type OutputDirInfo } from '../../../shared/ipc/paths'
import { getPathsService } from '../../services/paths'
import { getSettingsService } from '../../services/settings'

// The `paths` domain (src/shared/ipc/paths.ts): the output folder. The dialog is shown by main, the
// folder is checked by PathsService and written to the settings here, so no path ever comes from a
// page. `dialog` is read from Electron at call time, so TEST-02's seams see the calls; the folder is
// opened by PathsService, the one place that calls `shell.openPath` (SEC-14).

function outputDir(): OutputDirInfo {
  return {
    path: getPathsService().outputDir(),
    isDefault: getSettingsService().get().storage.outputDir === null,
  }
}

export default defineHandlers(contract, {
  'paths.outputDir': () => outputDir(),

  'paths.chooseOutputDir': async (_payload, { senderId }) => {
    const sender = webContents.fromId(senderId)
    const owner = sender ? BrowserWindow.fromWebContents(sender) : null
    const options: Electron.OpenDialogOptions = {
      defaultPath: getPathsService().outputDir(),
      properties: ['openDirectory', 'createDirectory'],
    }
    const result = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options)
    const picked = result.filePaths[0]
    if (result.canceled || picked === undefined) return { changed: false, outputDir: outputDir() }
    const folder = await getPathsService().checkOutputFolder(picked)
    getSettingsService().set({ storage: { outputDir: folder } })
    return { changed: true, outputDir: outputDir() }
  },

  'paths.openOutputDir': async () => {
    if (!(await getPathsService().openOutputDir()))
      throw new KeyrecError('STO_E_FILE_MISSING', 'The folder could not be opened')
  },
})
