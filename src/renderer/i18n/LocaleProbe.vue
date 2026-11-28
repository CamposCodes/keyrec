<!--
  Test fixture of PKG-03 (src/renderer/i18n/i18n.test.ts), and a small example of the i18n API in
  a component: checked keys with `useT`, formatting with `useFormat`, the language with
  `useLocale`. vue-tsc checks every key below against locales/en. Nothing in the app imports it.
-->
<script setup lang="ts">
import { useFormat, useLocale, useT } from './index.ts'

const t = useT()
const { locale } = useLocale()
const format = useFormat()
</script>

<template>
  <section data-testid="probe" :lang="locale">
    <h1>{{ t('common.app.tagline') }}</h1>
    <button type="button">{{ t('common.actions.cancel') }}</button>
    <p data-testid="words">{{ t('common.counts.words', { count: format.number(1842) }, 1842) }}</p>
    <p data-testid="size">{{ format.bytes(1536 * 1024 * 1024) }}</p>
  </section>
</template>
