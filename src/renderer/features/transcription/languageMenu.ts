import { computed, type ComputedRef } from 'vue'
import { useFormat, useLocale } from '../../i18n'
import type { MenuEntry } from '../../components/composite/types'
import { WHISPER_LANGUAGES, type WhisperLanguage } from '../../../shared/transcription/languages'

/**
 * The menu entries of the languages whisper decodes, named in the interface locale and sorted by
 * name, with `current` checked (the "Re-run as…" menu of Done and "Re-transcribe" of the Library).
 */
export function useLanguageMenu(current: () => string | null | undefined): {
  items: ComputedRef<MenuEntry[]>
  toLanguage: (id: string) => WhisperLanguage | undefined
} {
  const format = useFormat()
  const { locale } = useLocale()
  const items = computed<MenuEntry[]>(() =>
    WHISPER_LANGUAGES.map((code) => {
      const name = format.languageName(code)
      return {
        type: 'radio' as const,
        id: code,
        label: name.charAt(0).toLocaleUpperCase(locale.value) + name.slice(1),
        checked: code === current(),
      }
    }).sort((a, b) => a.label.localeCompare(b.label, locale.value)),
  )
  const toLanguage = (id: string): WhisperLanguage | undefined =>
    WHISPER_LANGUAGES.find((code) => code === id)
  return { items, toLanguage }
}
