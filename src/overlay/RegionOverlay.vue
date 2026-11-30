<!--
  The root of the region overlay page (CAP-08). Main opens the window and the page asks it what to draw
  (`overlay.ready`, src/shared/ipc/overlay.ts); `setup.mode` says which of two things this window is:

    select / still   the selection, over the live screen of one display or over a still frame of it
    frame            the thin line around the region that is being recorded

  It also puts the title of the window in the language of the app, which is what a screen reader reads
  as the page opens.
-->
<script setup lang="ts">
import { watchEffect } from 'vue'
import { useT } from '../renderer/i18n/index.ts'
import type { OverlaySetup } from '../shared/ipc/overlay'
import FrameBorder from './FrameBorder.vue'
import SelectionLayer from './SelectionLayer.vue'
import './overlay.css'

const props = defineProps<{ setup: OverlaySetup }>()

const t = useT()

watchEffect(() => {
  document.title = t(props.setup.mode === 'frame' ? 'overlay.frameTitle' : 'overlay.title')
})
</script>

<template>
  <FrameBorder v-if="setup.mode === 'frame'" :outline="setup.outline" />
  <SelectionLayer v-else :setup="setup" />
</template>
