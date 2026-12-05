import { onScopeDispose, shallowRef, type ShallowRef } from 'vue'
import type { KeyrecApi } from '../../../shared/ipc/core'
import { decodeIpcError } from '../../../shared/ipc-error'
import type { RendererSettingsPatch, Settings } from '../../../shared/settingsSchema'

// The settings as the Settings view reads and writes them: `settings.get` once, `settings.changed`
// after every change (from this view, the tray, or another window). There is no Save button: each
// control writes its own patch at once (journey screen 17) and the view shows what main answers.

export type SettingsApi = Pick<KeyrecApi['settings'], 'get' | 'set' | 'onChanged'>

export interface SaveResult {
  readonly ok: boolean
  /** The error code main gave (`STO_E_SETTINGS_INVALID` for two actions on one hotkey). */
  readonly code?: string
}

export interface UseSettings {
  readonly settings: Readonly<ShallowRef<Settings | undefined>>
  save(patch: RendererSettingsPatch): Promise<SaveResult>
}

export function useSettings(api: SettingsApi = window.keyrec.settings): UseSettings {
  const settings = shallowRef<Settings>()
  const stop = api.onChanged((next) => {
    settings.value = next
  })
  onScopeDispose(stop)
  void api
    .get()
    .then((value) => {
      settings.value ??= value
    })
    .catch(() => undefined)

  async function save(patch: RendererSettingsPatch): Promise<SaveResult> {
    try {
      settings.value = await api.set(patch)
      return { ok: true }
    } catch (error) {
      const code = decodeIpcError(error)?.code
      return code === undefined ? { ok: false } : { ok: false, code }
    }
  }

  return { settings, save }
}
