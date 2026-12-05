import { onUnmounted, shallowRef, type ShallowRef } from 'vue'
import { parseAccelerator } from '../../shared/accelerator-core'
import type { CaptureCapabilities } from '../../shared/ipc/capture-caps'
import type { RendererSettingsPatch, Settings } from '../../shared/settingsSchema'

// What several views read besides the machine: the settings (followed live) and the capture
// capabilities (asked once per view). Failures leave the value null: the view draws its defaults.

export interface PopupContext {
  readonly settings: Readonly<ShallowRef<Settings | null>>
  readonly caps: Readonly<ShallowRef<CaptureCapabilities | null>>
  /** Saves a change; the view follows `settings.changed`. */
  readonly update: (patch: RendererSettingsPatch) => Promise<void>
}

export function usePopupContext(): PopupContext {
  const settings = shallowRef<Settings | null>(null)
  const caps = shallowRef<CaptureCapabilities | null>(null)
  const keyrec = window.keyrec
  const stop = keyrec.settings.onChanged((next) => {
    settings.value = next
  })
  onUnmounted(stop)
  keyrec.settings
    .get()
    .then((value) => {
      settings.value ??= value
    })
    .catch(() => undefined)
  keyrec.capture
    .getCapabilities()
    .then((value) => {
      caps.value = value
    })
    .catch(() => undefined)
  return {
    settings,
    caps,
    async update(patch) {
      try {
        settings.value = await keyrec.settings.set(patch)
      } catch {
        // The pin springs back on the next settings.changed; nothing else to do.
      }
    },
  }
}

const MAC_SYMBOLS: Readonly<Record<string, string>> = {
  commandorcontrol: '⌘',
  command: '⌘',
  control: '⌃',
  alt: '⌥',
  altgr: '⌥',
  shift: '⇧',
  super: '⌘',
}
const PC_NAMES: Readonly<Record<string, string>> = {
  commandorcontrol: 'Ctrl',
  command: 'Ctrl',
  control: 'Ctrl',
  alt: 'Alt',
  altgr: 'AltGr',
  shift: 'Shift',
  super: 'Super',
}

/** An accelerator as the OS writes it: `⌘⇧R` on macOS, `Ctrl+Shift+R` elsewhere (screens.py). */
export function formatShortcut(accelerator: string, platform: string | undefined): string {
  const parsed = parseAccelerator(accelerator)
  if (!parsed) return accelerator
  const key = parsed.key.length === 1 ? parsed.key.toUpperCase() : parsed.key
  if (platform === 'darwin') return parsed.modifiers.map((m) => MAC_SYMBOLS[m]).join('') + key
  return [...parsed.modifiers.map((m) => PC_NAMES[m]), key].join('+')
}
