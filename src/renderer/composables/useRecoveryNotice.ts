import { getCurrentInstance, onBeforeUnmount } from 'vue'
import type { LibraryRecovered } from '../../shared/ipc/library'
import { useToasts } from '../components/composite/useToasts'
import { useFormat, useT } from '../i18n'
import '../views/messages'

// The notice of the crash recovery (Jornada 06, "Gravação interrompida"): KEYREC closed while it was
// recording, and the startup upkeep in main remuxed what was on disk into the library (CAP-12). The
// pop-up says so with a toast drawn as in the v18 journey: Discard and Recover. Recover (the primary
// action) opens the Done view of the recording; Discard sends what was recovered to the trash
// (`library.discardRecovered`, FR-06).
//
// Main keeps the list until a page takes it (`library.takeRecovered`), so the pop-up asks when it
// starts (the recovery may have ended before it loaded) and again when `library.recovered` says it
// ended later. Taking empties the list: the toast shows once.

/** How long the notice stays: longer than a plain toast, it carries a decision. */
export const RECOVERY_TOAST_MS = 10_000

type RecoveryBridge = Pick<
  Window['keyrec']['library'],
  'takeRecovered' | 'onRecovered' | 'discardRecovered'
>

export function useRecoveryNotice(
  library: RecoveryBridge = window.keyrec.library,
  recording: Pick<Window['keyrec']['recording'], 'openRecording'> = window.keyrec.recording,
): void {
  const t = useT()
  const format = useFormat()
  const { show } = useToasts()

  const notify = ({ recordings }: LibraryRecovered): void => {
    const first = recordings[0]
    if (first === undefined) return
    const one = recordings.length === 1
    show({
      tone: 'info',
      title: one
        ? t('views.done.recovered')
        : t(
            'views.done.recoveredMany',
            { count: format.number(recordings.length) },
            recordings.length,
          ),
      ...(one
        ? { message: t('views.done.recoveredBody', { duration: format.clock(first.durationMs) }) }
        : {}),
      actionLabel: t('views.done.recoveredOpen'),
      onAction: () => {
        recording.openRecording({ recordingId: first.id }).catch(() => undefined)
      },
      secondaryLabel: t('views.done.recoveredDiscard'),
      onSecondary: () => {
        for (const { id } of recordings) library.discardRecovered({ id }).catch(() => undefined)
      },
      duration: RECOVERY_TOAST_MS,
    })
  }
  const take = (): void => {
    library
      .takeRecovered()
      .then(notify)
      .catch(() => undefined)
  }

  const stop = library.onRecovered(take)
  take()
  if (getCurrentInstance()) onBeforeUnmount(stop)
}
