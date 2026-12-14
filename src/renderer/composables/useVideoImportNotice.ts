import { getCurrentInstance, onBeforeUnmount } from 'vue'
import { isErrorCode } from '../../shared/errors'
import type { ImportEnded } from '../../shared/ipc/video-import'
import { useToasts } from '../components/composite/useToasts'
import { useFormat, useT } from '../i18n'
import '../views/messages'

// The alerts of the video import (DESIGN_SPEC 3.7, 4.6, 4.8, spec v1.6.14), from
// `videoImport.ended`, so that an import started from the tray has them too:
//   refused     error, ✕: "Can't import this file" and the reason; for a disk too small, what it
//               needs and what is free
//   failed      error, ✕: "Couldn't import the video" and the reason
//   cancelled   info: "Import cancelled. Nothing was added to the library."
//   imported    what became of the compact copy: saved (success, with the text action Show, 6 s),
//               already compact (info), failed (warning, ✕), cancelled (info). A video that needed
//               no copy, or whose transcription was cancelled, ends with no alert.

type ImportBridge = Pick<Window['keyrec']['videoImport'], 'onEnded'>
type RevealBridge = Pick<Window['keyrec']['library'], 'reveal'>

export function useVideoImportNotice(
  videoImport: ImportBridge = window.keyrec.videoImport,
  library: RevealBridge = window.keyrec.library,
): void {
  const t = useT()
  const format = useFormat()
  const { show } = useToasts()

  const reason = (code: string): string | undefined =>
    isErrorCode(code) ? t(`errors.${code}`) : undefined

  const notify = (ended: ImportEnded): void => {
    switch (ended.outcome) {
      case 'refused': {
        const disk =
          ended.neededBytes !== undefined && ended.freeBytes !== undefined
            ? t('views.import.diskNeeds', {
                needed: format.bytes(ended.neededBytes),
                free: format.bytes(ended.freeBytes),
              })
            : undefined
        const message = disk ?? reason(ended.code)
        show({
          tone: 'danger',
          title: t('views.import.refusedTitle'),
          ...(message === undefined ? {} : { message }),
          close: true,
        })
        return
      }
      case 'failed': {
        const message = reason(ended.code)
        show({
          tone: 'danger',
          title: t('views.import.failedTitle'),
          ...(message === undefined ? {} : { message }),
          close: true,
        })
        return
      }
      case 'cancelled':
        show({ tone: 'info', title: t('views.import.cancelled') })
        return
      case 'imported':
        switch (ended.compact) {
          case 'saved':
            show({
              tone: 'success',
              title: t('views.import.compactSaved', {
                size: format.bytes(ended.compactBytes ?? 0),
              }),
              textLabel: t('views.import.compactShow'),
              onText: () => {
                library.reveal({ id: ended.recordingId }).catch(() => undefined)
              },
              duration: 6000,
            })
            return
          case 'already-compact':
            show({ tone: 'info', title: t('views.import.compactAlready') })
            return
          case 'failed':
            show({
              tone: 'warning',
              title: t('views.import.compactFailedTitle'),
              message: t('views.import.compactFailedBody'),
              close: true,
            })
            return
          case 'cancelled':
            show({ tone: 'info', title: t('views.import.compactCancelled') })
            return
          case 'not-needed':
            return
        }
    }
  }

  const stop = videoImport.onEnded(notify)
  if (getCurrentInstance()) onBeforeUnmount(stop)
}
