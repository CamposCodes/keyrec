<!--
  LanguageBanner (TRX-11): the auto-detect banner of the Done view (journey screen 15, `lang_banner`):
  "Detected PT · 42% sure" with a "Re-run as…" link, shown when whisper detected the language with
  little confidence. 24px high, the info tint of a segment, a caption.

  <LanguageBanner language="pt" :probability="0.42" @rerun="openLanguagePicker" />
-->
<script setup lang="ts">
import { computed } from 'vue'
import { useFormat, useT } from '../../i18n'
import Icon from '../../components/composite/Icon.vue'
import './messages'

const props = defineProps<{ language: string; probability: number }>()
const emit = defineEmits<{ rerun: [] }>()

const t = useT()
const format = useFormat()
const text = computed(() =>
  t('transcription.language.detected', {
    language: props.language.toUpperCase(),
    percent: format.percent(props.probability),
  }),
)
</script>

<template>
  <div class="kr-lang-banner" role="status">
    <Icon name="info" :size="12" class="kr-lang-banner__icon" />
    <span class="kr-lang-banner__text">{{ text }}</span>
    <button type="button" class="kr-lang-banner__rerun" @click="emit('rerun')">
      {{ t('transcription.language.rerun') }}
      <Icon name="chevron-down" :size="12" />
    </button>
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
