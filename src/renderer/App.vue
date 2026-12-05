<!--
  The view host of the pop-up (UI-02): the Surface in the form of the current state (panel or pill),
  with the window material that main chose (UI-05), and in it the view of the state, which changes
  with a ViewTransition. The state is the mirror of the machine in main (useRecording).
-->
<script setup lang="ts">
import { computed } from 'vue'
import { readWindowMaterial } from '../shared/windowMaterial'
import Surface from './components/primitives/Surface.vue'
import ToastHost from './components/composite/ToastHost.vue'
import ViewTransition from './components/ViewTransition.vue'
import { useRecording } from './composables/useRecording'
import { useRecoveryNotice } from './composables/useRecoveryNotice'
import { useRecordingWarnings } from './composables/useRecordingWarnings'
import { VIEW_FILES, formOf, viewFor } from './views'

const material = readWindowMaterial(window.location.search)
const { state, send } = useRecording()
// The "Recording recovered" toast of a start after a crash (Jornada 06).
useRecoveryNotice()
// The warnings of a recording that runs: low disk, disk full, microphone gone (Jornada 12).
useRecordingWarnings(state)
const form = computed(() => formOf(state.value))
const view = computed(() => viewFor(state.value))
// The key is the file: states that share a view (stopping → transcribing) do not cross-fade.
const key = computed(() => VIEW_FILES[state.value])
</script>

<template>
  <Surface :material="material" :form="form">
    <main data-testid="app-root" class="kr-stage" :class="`kr-stage--${form}`">
      <ViewTransition>
        <component
          :is="view"
          v-if="view"
          :key="key"
          v-on="state === 'settings' ? { back: () => send('back') } : {}"
        />
      </ViewTransition>
    </main>
    <ToastHost v-if="form === 'panel'" />
  </Surface>
</template>

<style>
#app {
  height: 100dvh;
}

.kr-surface > .kr-stage {
  position: relative;
  flex: 1 1 auto;
  min-block-size: 0;
  inline-size: 100%;
  block-size: 100%;
}

/* DESIGN_SPEC 4.4: the pill's padding is 0 6 0 12. */
.kr-surface.kr-surface--pill {
  padding-inline-end: 6px;
}
</style>
