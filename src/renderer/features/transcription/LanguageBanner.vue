<!--
  LanguageBanner (TRX-11): the auto-detect banner of the Done view (journey screen 15, `lang_banner`):
  "Detected PT · 42% sure" with a "Re-run as…" link, shown when whisper detected the language with
  little confidence. 24px high, the info tint of a segment, a caption. The link opens a menu of the
  languages whisper decodes (typing jumps to one); picking one emits `rerun` with it, and the view
  transcribes again in that language (journey screen 15, G: "escolhe o idioma e transcreve de novo").

  <LanguageBanner language="pt" :probability="0.42" @rerun="(language) => transcribe(language)" />
-->
<script setup lang="ts">
import { computed } from 'vue'
import { useFormat, useLocale, useT } from '../../i18n'
import Icon from '../../components/composite/Icon.vue'
import Menu from '../../components/composite/Menu.vue'
import type { MenuEntry } from '../../components/composite/types'
import { WHISPER_LANGUAGES, type WhisperLanguage } from '../../../shared/transcription/languages'
import './messages'

const props = defineProps<{ language: string; probability: number }>()
const emit = defineEmits<{ rerun: [language: WhisperLanguage] }>()

const t = useT()
const format = useFormat()
const { locale } = useLocale()
const text = computed(() =>
  t('transcription.language.detected', {
    language: props.language.toUpperCase(),
    percent: format.percent(props.probability),
  }),
)

const items = computed<MenuEntry[]>(() =>
  WHISPER_LANGUAGES.map((code) => {
    const name = format.languageName(code)
    return {
      type: 'radio' as const,
      id: code,
      label: name.charAt(0).toLocaleUpperCase(locale.value) + name.slice(1),
      checked: code === props.language,
    }
  }).sort((a, b) => a.label.localeCompare(b.label, locale.value)),
)

function pick(id: string): void {
  const language = WHISPER_LANGUAGES.find((code) => code === id)
  if (language) emit('rerun', language)
}
</script>

<template>
  <div class="kr-lang-banner" role="status">
    <Icon name="info" :size="12" class="kr-lang-banner__icon" />
    <span class="kr-lang-banner__text">{{ text }}</span>
    <Menu :items="items" :label="t('transcription.language.rerun')" align="end" @select="pick">
      <template #trigger="{ attrs }">
        <button type="button" class="kr-lang-banner__rerun" v-bind="attrs">
          {{ t('transcription.language.rerun') }}
          <Icon name="chevron-down" :size="12" />
        </button>
      </template>
    </Menu>
  </div>
</template>

<style>
.kr-lang-banner {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-block-size: 24px;
  padding: 0 var(--space-4);
  border-radius: var(--radius-xs);
  background: var(--surface-segment-active);
  color: var(--text-secondary);
  font: var(--type-caption);
}
.kr-lang-banner__icon {
  flex: none;
  color: var(--info);
}
.kr-lang-banner__text {
  flex: 1;
}
.kr-lang-banner__rerun {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--focus);
  font: var(--type-caption);
  font-weight: 500;
  cursor: pointer;
}
</style>
