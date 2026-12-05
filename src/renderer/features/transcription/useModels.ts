import { onScopeDispose, ref, shallowRef, type Ref } from 'vue'
import type { KeyrecApi } from '../../../shared/ipc/core'
import type { ModelInfo } from '../../../shared/transcription/types'

// The model list for the model manager: `models.list` once, then `models.changed` replaces a model
// and `models.progress` moves its bar. The download actions go to main; the list follows from the
// events main sends back, never from a guess here.

export type ModelsApi = Pick<KeyrecApi['models'], 'list' | 'download' | 'cancel' | 'delete'> &
  Pick<KeyrecApi['models'], 'onChanged' | 'onProgress'>

export interface ModelProgress {
  readonly bytes: number
  readonly total: number
}

export interface UseModels {
  readonly models: Readonly<Ref<readonly ModelInfo[]>>
  readonly progress: Readonly<Ref<Readonly<Record<string, ModelProgress>>>>
  readonly loadFailed: Readonly<Ref<boolean>>
  /** The latest action that failed, by model name. Cleared when that model changes. */
  readonly actionFailed: Readonly<Ref<Readonly<Record<string, true>>>>
  reload(): Promise<void>
  download(name: string): Promise<void>
  cancel(name: string): Promise<void>
  remove(name: string): Promise<void>
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key))
}

export function useModels(api: ModelsApi = window.keyrec.models): UseModels {
  const models = shallowRef<readonly ModelInfo[]>([])
  const progress = ref<Record<string, ModelProgress>>({})
  const loadFailed = ref(false)
  const actionFailed = ref<Record<string, true>>({})

  const replace = (model: ModelInfo): void => {
    const list = models.value
    const index = list.findIndex((item) => item.name === model.name)
    models.value =
      index === -1 ? [...list, model] : list.map((item, i) => (i === index ? model : item))
    if (model.status !== 'downloading') {
      progress.value = without(progress.value, model.name)
    }
    actionFailed.value = without(actionFailed.value, model.name)
  }

  const stops = [
    api.onChanged(replace),
    api.onProgress((event) => {
      progress.value = {
        ...progress.value,
        [event.name]: { bytes: event.bytes, total: event.total },
      }
    }),
  ]
  onScopeDispose(() => {
    for (const stop of stops) stop()
  })

  async function reload(): Promise<void> {
    try {
      models.value = await api.list()
      loadFailed.value = false
    } catch {
      loadFailed.value = true
    }
  }

  const act =
    (call: (request: { name: string }) => Promise<void>) =>
    async (name: string): Promise<void> => {
      try {
        await call({ name })
      } catch {
        actionFailed.value = { ...actionFailed.value, [name]: true }
      }
    }

  void reload()
  return {
    models,
    progress,
    loadFailed,
    actionFailed,
    reload,
    download: act((request) => api.download(request)),
    cancel: act((request) => api.cancel(request)),
    remove: act((request) => api.delete(request)),
  }
}
