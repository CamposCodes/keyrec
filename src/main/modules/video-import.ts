import { emit } from '../ipc/router'
import { getFfmpegService } from '../ffmpeg/service'
import { VideoImportController } from '../import/controller'
import { VideoImportService } from '../import/service'
import { defineModule } from '../lifecycle'
import { createLogger } from '../log'
import { getLibrary } from '../services/library'
import { getPathsService } from '../services/paths'
import { getRecordingActor } from './recording'

// The import of an outside video (src/main/import). `start` makes the service and the controller that
// ties it to the recording session, once the machine runs and the transcription module has bridged
// it (order 110 > 100); the handlers of `videoImport.*` and the tray reach it through
// `getVideoImportController`. `dispose` (before the transcription, ffmpeg and library modules) cancels
// the import that runs and waits for it to remove its folder.

const log = createLogger('import')

let controller: VideoImportController | undefined

/** The controller of the video import, once the app has started. */
export function getVideoImportController(): VideoImportController | undefined {
  return controller
}

export default defineModule({
  name: 'video-import',
  order: 110,

  start() {
    // The service tells its progress to the controller, which is made with the service.
    const link: { controller?: VideoImportController } = {}
    const service = new VideoImportService({
      ffmpeg: getFfmpegService(),
      library: getLibrary,
      paths: getPathsService(),
      onProgress: (progress) => link.controller?.progress(progress),
      log: log.child('service'),
    })
    const current = new VideoImportController({
      actor: getRecordingActor(),
      service,
      emitProgress: (progress) => {
        emit('videoImport.progress', progress)
      },
      emitEnded: (ended) => {
        emit('videoImport.ended', ended)
      },
      log: log.child('controller'),
    })
    link.controller = current
    controller = current
  },

  async dispose() {
    const current = controller
    controller = undefined
    await current?.dispose()
  },
})
