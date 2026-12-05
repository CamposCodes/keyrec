import { shallowRef, watch, type Ref, type ShallowRef } from 'vue'
import type { LibraryRecording } from '../../shared/ipc/library'

/** The library row of a recording (title, file name, duration, transcript summary), or null. */
export function useRecordingInfo(
  id: Readonly<Ref<string | null>>,
): Readonly<ShallowRef<LibraryRecording | null>> {
  const info = shallowRef<LibraryRecording | null>(null)
  watch(
    id,
    (value) => {
      info.value = null
      if (value === null) return
      window.keyrec.library
        .get({ id: value })
        .then((row) => {
          if (id.value === value) info.value = row
        })
        .catch(() => undefined)
    },
    { immediate: true },
  )
  return info
}
