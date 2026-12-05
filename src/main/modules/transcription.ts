import { emit } from '../ipc/router'
import { defineModule } from '../lifecycle'
import { createLogger } from '../log'
import { getFfmpegService } from '../ffmpeg/service'
import {
  createModelDownloader,
  setModelDownloader,
  type ModelDownloader,
} from '../models/downloader'
import { getManifest } from '../models/manifest'
import { getLibrary } from '../services/library'
import { getSettingsService } from '../services/settings'
import { createWhisperBinaryResolver } from '../transcription/binary'
import { setTranscriptionService, TranscriptionService } from '../transcription/service'
import { createUtilityTranscriber } from '../transcription/utility-worker'
import type { TranscriberWorker } from '../transcription/worker'
import { getRecordingActor } from './recording'
import { bridgeRecordingMachine } from '../transcription/bridge'

// Transcription (TRX-10). `ready` makes the model downloader, the whisper binary resolver and the
// TranscriptionService, and forwards their events to the renderer (`models.changed`,
// `models.progress`, `trx.*`). `start` ties the service to the recording session: when the machine
// enters `transcribing` a job starts with the model and language of the settings, and its end is
// sent back as `transcribed`, `cancelled` or `failed` with its code. `dispose` (order 100, so before
// the library, ffmpeg and utility modules) cancels every job and saves the partial downloads.
//
// The bundled manifest is read in `ready` without a catch: a broken build should fail at once
// (CHANGE-REQUESTS, TRX-10). The binary is resolved in the background: a missing whisper-cli is
// logged with its code now, and each job fails with TRX_E_BINARY_* instead of hanging.

const log = createLogger('transcription')

let downloader: ModelDownloader | undefined
let worker: TranscriberWorker | undefined
let service: TranscriptionService | undefined
const cleanups: (() => void)[] = []

function speakerLabels(): { me: string; others: string } {
  try {
    const language = getSettingsService().get().general.language
    if (language.startsWith('pt')) return { me: 'Eu', others: 'Outros' }
  } catch {
    // Settings not loaded: English.
  }
  return { me: 'Me', others: 'Others' }
}

export default defineModule({
  name: 'transcription',
  order: 100,

  ready() {
    const manifest = getManifest()
    const models = createModelDownloader({ manifest })
    downloader = models
    setModelDownloader(models)
    cleanups.push(
      models.onChanged((info) => emit('models.changed', info)),
      models.onProgress((progress) => emit('models.progress', progress)),
    )
    const preferCpu = (): boolean => {
      try {
        return getSettingsService().get().transcription.preferCpu
      } catch {
        return false
      }
    }
    const resolver = createWhisperBinaryResolver({ log: log.child('binary') })
    resolver.resolve({ preferCpu: preferCpu() }).then(
      (resolved) => {
        log.info('whisper-cli is ready', {
          source: resolved.source,
          backend: resolved.backend.kind,
        })
      },
      (error: unknown) => {
        log.error('whisper-cli cannot be used: recordings cannot be transcribed', { err: error })
      },
    )
    worker = createUtilityTranscriber()
    service = new TranscriptionService({
      worker,
      resolver,
      models,
      vadFile: () => manifest.vad,
      library: getLibrary,
      ffmpeg: getFfmpegService(),
      emit: (channel, payload) => {
        emit(channel, payload as never)
      },
      preferCpu,
      speakerLabels,
      log: log.child('service'),
    })
    setTranscriptionService(service)
  },

  start() {
    if (!service) return
    cleanups.push(
      bridgeRecordingMachine(getRecordingActor(), service, () => {
        const { transcription } = getSettingsService().get()
        return {
          model: transcription.model,
          language: transcription.language,
          translate: transcription.translate,
        }
      }),
    )
  },

  async dispose() {
    for (const cleanup of cleanups.splice(0)) cleanup()
    const current = service
    service = undefined
    setTranscriptionService(undefined)
    await current?.cancelAll().catch((error: unknown) => {
      log.error('Jobs could not be cancelled on quit', { err: error })
    })
    await worker?.dispose().catch(() => undefined)
    worker = undefined
    const models = downloader
    downloader = undefined
    setModelDownloader(undefined)
    await models?.dispose()
  },
})
