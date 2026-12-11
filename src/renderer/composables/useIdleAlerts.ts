import { watch, type Ref } from 'vue'
import type { RecordingSnapshot } from '../../shared/ipc/recording'
import { useToasts } from '../components/composite/useToasts'
import { useT } from '../i18n'
import './useRecordingWarnings'

// The alerts of Idle that no command raises (DESIGN_SPEC 3.7 and 4.1, Jornada 06):
//
//   blocked   "Can't start recording", an error with no control: a start refused for want of disk
//             (`CAP_E_DISK_LOW`, under 500 MB) leaves Idle veiled, and the alert stays while it is
//             blocked and goes by itself when main says the disk has room again (`diskFreed`).

export function useIdleAlerts(snapshot: Readonly<Ref<RecordingSnapshot>>): void {
  const t = useT()
  const { show, dismiss } = useToasts()
  let blockedToast: number | undefined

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
