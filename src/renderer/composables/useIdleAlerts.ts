import { watch, type Ref } from 'vue'
import type { RecordingSnapshot } from '../../shared/ipc/recording'
import { useToasts } from '../components/composite/useToasts'
import { useT } from '../i18n'
import './useRecordingWarnings'

// The two alerts of Idle that no command raises (DESIGN_SPEC 3.7 and 4.1, Jornadas 03 and 06):
//
//   welcome   "You're all set", the Wordmark over a success light, no control, gone after 4 s. The
//             first run ends in Idle with it: the permissions of the first run (4.9, Jornada 03:
//             CONTINUE "goes to Idle, with the 'You're all set' notice"), and on Windows
//             and Linux the first-run model screen when its download ends (4.9, Jornada 04).
//   blocked   "Can't start recording", an error with no control: a start refused for want of disk
//             (`CAP_E_DISK_LOW`, under 500 MB) leaves Idle veiled, and the alert stays while it is
//             blocked and goes by itself when main says the disk has room again (`diskFreed`).

export function useIdleAlerts(snapshot: Readonly<Ref<RecordingSnapshot>>): void {
  const t = useT()
  const { show, dismiss } = useToasts()
  let blockedToast: number | undefined

  watch(
    () => snapshot.value.state,
    (next, previous) => {
      if ((previous === 'permissions' || previous === 'firstModel') && next === 'idle')
        show({
          tone: 'success',
          welcome: true,
          title: t('warnings.welcome.title'),
          message: t('warnings.welcome.body'),
        })
    },
  )

  watch(
    () => snapshot.value.state === 'idle' && snapshot.value.error === 'CAP_E_DISK_LOW',
    (blocked) => {
      if (blocked && blockedToast === undefined) {
        blockedToast = show({
          tone: 'danger',
          icon: 'hard-drive',
          title: t('warnings.start.blocked'),
          message: t('warnings.start.blockedBody'),
          close: false,
          duration: 0,
        })
      } else if (!blocked && blockedToast !== undefined) {
        dismiss(blockedToast)
        blockedToast = undefined
      }
    },
    { immediate: true },
  )
}
