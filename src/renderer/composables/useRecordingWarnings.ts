import { getCurrentInstance, onBeforeUnmount, watch, type Ref } from 'vue'
import type warnings from '../../../locales/en/warnings.json'
import type { RecordingSnapshot, RecordingWarning } from '../../shared/ipc/recording'
import { useToasts } from '../components/composite/useToasts'
import { useFormat, useT } from '../i18n'

// The warnings of a recording that runs (Jornada 12, "Gravando: avisos"): main says them with
// `recording.warning` (src/main/capture/recording-warnings.ts) and each one becomes a toast drawn as
// in the journey, with the icon of the thing it is about (the disk, the struck microphone).
//
//   lowDisk          warning  hard-drive  "Low disk space"           About N min of recording left.
//   diskFull         danger   hard-drive  "Recording stopped"        The disk is almost full. ...
//   micDisconnected  warning  mic-off     "Microphone disconnected"  Recording continues with ...
//
// While the pill is on screen the toasts show right under it (App.vue, usePillToastSpace).
// The two that speak of the recording that runs (low disk, microphone) mean nothing once it is over,
// so they are taken away when the state leaves recording and paused. The disk-full one comes with the
// stop and stays for the view that follows (Transcribing, Done).

declare module '../../shared/i18n/schema.ts' {
  interface MessageSchema {
    warnings: typeof warnings
  }
}

type WarningsBridge = Pick<Window['keyrec']['recording'], 'onWarning'>
type State = RecordingSnapshot['state']

const RUNNING: readonly State[] = ['recording', 'paused']

export function useRecordingWarnings(
  state: Readonly<Ref<State>>,
  bridge: WarningsBridge = window.keyrec.recording,
): void {
  const t = useT()
  const format = useFormat()
  const { show, dismiss } = useToasts()
  let whileRecording: number[] = []

  const notify = (warning: RecordingWarning): void => {
    switch (warning.kind) {
      case 'lowDisk':
        whileRecording.push(
          show({
            tone: 'warning',
            icon: 'hard-drive',
            title: t('warnings.recording.lowDisk'),
            message: t('warnings.recording.lowDiskBody', {
              minutes: format.number(warning.minutesLeft),
            }),
          }),
        )
        return
      case 'micDisconnected':
        whileRecording.push(
          show({
            tone: 'warning',
            icon: 'mic-off',
            title: t('warnings.recording.micDisconnected'),
            message: warning.systemAudio
              ? t('warnings.recording.micDisconnectedBody')
              : t('warnings.recording.micDisconnectedSilent'),
          }),
        )
        return
      case 'diskFull':
        show({
          tone: 'danger',
          icon: 'hard-drive',
          title: t('warnings.recording.diskFull'),
          message: t('warnings.recording.diskFullBody'),
        })
        return
    }
  }

  const stopListening = bridge.onWarning(notify)
  const stopWatching = watch(state, (next) => {
    if (RUNNING.includes(next)) return
    for (const id of whileRecording) dismiss(id)
    whileRecording = []
  })
  if (getCurrentInstance()) {
    onBeforeUnmount(() => {
      stopListening()
      stopWatching()
    })
  }
}
