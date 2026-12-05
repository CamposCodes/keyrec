import type { ActorRefFrom } from 'xstate'
import { errorCodeOf, type ErrorCode } from '../../shared/errors'
import type { recordingMachine } from '../../shared/machine/recordingMachine'
import type { TranscriptionOptions } from '../../shared/transcription/types'
import { createLogger } from '../log'
import type { TranscriptionService } from './service'

// The link between the recording session (src/shared/machine/recordingMachine.ts) and the
// TranscriptionService (TRX-10). When the machine enters `transcribing`, a job starts for the
// `recordingId` that `finalized` carried, with the WAV the recorder made and the model, language and
// translate option of the settings. Its end goes back to the machine: `transcribed` when the
// transcript is saved, `cancelled` when the user cancelled it, `notTranscribed` with its code when it
// failed or could not start (TRX_E_MODEL_MISSING when no model is installed, TRX_E_BINARY_* without
// whisper-cli, TRX_E_WHISPER_FAILED...). A failed transcription is not a failed recording: the video
// is saved, so the session ends at Done marked "not transcribed" with the reason and its way out
// (download the model, settings, retry), as Jornada 16 of the design shows, and not at the error
// view. Without a recording id (no library) there is nothing to attach a transcript to, and the
// session ends at `done` through `cancelled`.

const log = createLogger('transcription.bridge')

/** Starts and ends transcription jobs as the recording machine asks. Returns the unsubscribe. */
export function bridgeRecordingMachine(
  actor: ActorRefFrom<typeof recordingMachine>,
  transcription: Pick<TranscriptionService, 'start' | 'onJobEnd'>,
  options: () => Pick<TranscriptionOptions, 'model' | 'language' | 'translate'>,
): () => void {
  let active: { jobId?: string; recordingId: string } | undefined
  let wasTranscribing = false

  const notTranscribed = (code: ErrorCode): void => {
    active = undefined
    if (actor.getSnapshot().matches('transcribing')) actor.send({ type: 'notTranscribed', code })
  }

  const subscription = actor.subscribe((snapshot) => {
    const transcribing = snapshot.matches('transcribing')
    if (transcribing && !wasTranscribing) {
      const { recordingId, wavPath } = snapshot.context
      if (recordingId === null) {
        // No library (it could not be opened): the recording is safe on disk, there is just
        // nothing to attach a transcript to. The session ends at `done` without one.
        log.warn('The recording is not in the library: it is not transcribed', {
          code: 'STO_E_DB_OPEN',
        })
        queueMicrotask(() => {
          if (actor.getSnapshot().matches('transcribing')) actor.send({ type: 'cancelled' })
        })
      } else {
        const current = { recordingId } as { jobId?: string; recordingId: string }
        active = current
        const settings = options()
        transcription
          .start(
            {
              recordingId,
              model: settings.model,
              language: settings.language,
              translate: settings.translate,
              vad: true,
              speakers: false,
            },
            { wavPath },
          )
          .then(
            ({ jobId }) => {
              current.jobId = jobId
            },
            (error: unknown) => {
              log.warn('The transcription of a recording could not start', { err: error })
              if (active === current) notTranscribed(errorCodeOf(error) ?? 'TRX_E_WHISPER_FAILED')
            },
          )
      }
    }
    if (!transcribing) active = undefined
    wasTranscribing = transcribing
  })

  const stopListening = transcription.onJobEnd((job, outcome) => {
    if (active?.recordingId !== job.recordingId) return
    if (active.jobId !== undefined && active.jobId !== job.jobId) return
    active = undefined
    if (!actor.getSnapshot().matches('transcribing')) return
    if (outcome.type === 'done') actor.send({ type: 'transcribed' })
    else if (outcome.type === 'cancelled') actor.send({ type: 'cancelled' })
    else actor.send({ type: 'notTranscribed', code: outcome.code })
  })

  return () => {
    subscription.unsubscribe()
    stopListening()
  }
}
