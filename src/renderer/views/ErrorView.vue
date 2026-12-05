<!--
  Error (UI-07): 360×200, the processing layout (DESIGN_SPEC has no error panel; Jornada 06 tells
  errors as danger toasts). Compact Wordmark and ✕; a danger icon and title; the user-facing copy of
  the code (locales/<lang>/errors.json); BACK (neutral) and RETRY (blue, last), the decision-row rule.
-->
<script setup lang="ts">
import { computed } from 'vue'
import Icon from '../components/composite/Icon.vue'
import Keycap from '../components/keycap/Keycap.vue'
import Wordmark from '../components/keycap/Wordmark.vue'
import IconButton from '../components/primitives/IconButton.vue'
import { useRecording } from '../composables/useRecording'
import { useT } from '../i18n'

const t = useT()
const { snapshot, send } = useRecording()
const message = computed(() => {
  const code = snapshot.value.error
  return code === null ? t('common.errors.unknown') : t(`errors.${code}`)
})
</script>

<template>
  <section class="kr-view kr-error">
    <header class="kr-view__hdr">
      <Wordmark compact />
      <IconButton :label="t('views.error.close')" @click="send('hide')">
        <Icon name="x" />
      </IconButton>
    </header>
    <div class="kr-error__body" role="alert">
      <span class="kr-error__icon"><Icon name="circle-x" /></span>
      <span class="kr-error__text">
        <b>{{ t('views.error.title') }}</b>
        <span class="kr-view__caption">{{ message }}</span>
      </span>
    </div>
    <div class="kr-view__foot">
      <Keycap size="act" @click="send('back')">{{ t('views.error.back') }}</Keycap>
      <Keycap
        size="act"
        variant="blue-glass"
        :aria-label="t('common.actions.retry')"
        @click="send('toggleRecording')"
        >{{ t('views.error.retry') }}</Keycap
      >
    </div>
  </section>
</template>

<style>
.kr-error__body {
  display: flex;
  align-items: flex-start;
  gap: var(--space-4);
}

.kr-error__icon {
  display: flex;
  color: var(--danger);
}

.kr-error__text {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.kr-error__text b {
  font-weight: 500;
}
</style>
