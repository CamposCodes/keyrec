import { defineModule } from '../lifecycle'
import { createLogger } from '../log'
import { disposeFfmpegService, getFfmpegService } from '../ffmpeg/service'

// ffmpeg (CAP-07). The service itself is src/main/ffmpeg/service.ts and is made on first use; this
// module is its life cycle:
//
//   ready    looks for the bundled programs once, without waiting for the answer, so that a broken
//            installation is in the log when the app starts and not when a recording ends. A missing
//            program stops nothing: recording needs no ffmpeg until it finishes, the jobs report
//            CAP_E_FFMPEG_MISSING when they run, and a hook that throws would stop the whole app.
//   dispose  stops the jobs that are still running. A child process does not end with its parent,
//            and a Windows one would go on exporting with nobody to want the result.
//
// `order` 50, like the library: `dispose` runs in reverse order, so the recording module (the default
// order, 100) goes first and can cancel its own jobs, and this one picks up what is left.

const log = createLogger('ffmpeg')

export default defineModule({
  name: 'ffmpeg',
  order: 50,

  ready() {
    getFfmpegService()
      .locate()
      .then(
        (location) => {
          log.info('ffmpeg is ready', { target: location.target })
        },
        (error: unknown) => {
          log.error('ffmpeg cannot be used: recordings cannot be finished', { err: error })
        },
      )
  },

  async dispose() {
    await disposeFfmpegService()
  },
})
