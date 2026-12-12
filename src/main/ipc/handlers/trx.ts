import { BrowserWindow, dialog, webContents } from 'electron'
import { KeyrecError } from '../../../shared/errors'
import { defineHandlers } from '../../../shared/ipc/core'
import { contract } from '../../../shared/ipc/trx'
import { getModelDownloader } from '../../models/downloader'
import { getTranscriptionService } from '../../transcription/service'

// Handlers of the `trx` domain (TRX-10): transcription jobs over the TranscriptionService
// (src/main/transcription/service.ts) and the model manager over the model downloader
// (src/main/models/downloader.ts). Both are made by the transcription module
// (src/main/modules/transcription.ts) in its `ready` hook. The work of a job and of a download is
// told by events (`trx.*`, `models.*`), which that module forwards.
//
// `trx.export` with `destination: 'ask'` shows the folder dialog here, in main: the renderer never
// names a folder. A closed dialog answers with no paths, which is not an error.

async function askForFolder(senderId: number): Promise<string | undefined> {
  const options = {
    properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[],
  }
  // The dialog belongs to the window that asked, as in the `paths` domain.
  const sender = webContents.fromId(senderId)
  const parent = sender ? BrowserWindow.fromWebContents(sender) : null
  const result = parent
    ? await dialog.showOpenDialog(parent, options)
    : await dialog.showOpenDialog(options)
  return result.canceled ? undefined : result.filePaths[0]
}

export default defineHandlers(contract, {
  'trx.start': (request) => getTranscriptionService().start(request),
  'trx.cancel': ({ jobId }) => getTranscriptionService().cancel(jobId),
  'trx.list': () => getTranscriptionService().list(),
  'trx.get': ({ recordingId }) => getTranscriptionService().get(recordingId),
  'trx.export': async ({ recordingId, formats, destination }, { senderId }) => {
    const service = getTranscriptionService()
    if (destination === 'recording-folder') {
      return { paths: await service.export(recordingId, formats) }
    }
    const folder = await askForFolder(senderId)
    if (folder === undefined) return { paths: [] }
    return { paths: await service.export(recordingId, formats, folder) }
  },

  'models.list': () => getModelDownloader().list(),
  'models.download': async ({ name }) => {
    const downloader = getModelDownloader()
    if ((await downloader.get(name)) === undefined) throw new KeyrecError('TRX_E_MODEL_MISSING')
    await downloader.download(name)
  },
  'models.cancel': ({ name }) => getModelDownloader().cancel(name),
  'models.delete': ({ name }) => getModelDownloader().delete(name),
  'models.space': ({ name }) => getModelDownloader().space(name),
})
