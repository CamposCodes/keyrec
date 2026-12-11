<!--
  The view host of the pop-up (UI-02): the Surface in the form of the current state (panel or pill),
  with the window material that main chose (UI-05), and in it the view of the state, which changes
  with a ViewTransition. The state is the mirror of the machine in main (useRecording).

  Toasts (alerts, DESIGN_SPEC 3.7). A panel draws them inside itself, at its top, 328 wide (its
  content edges). The pill is too small for one, so in the pill form they show right under it
  (Jornada 12): a ToastHost 12px below the pill, as wide as the pill.

  The ⋯ menu of the pill (DESIGN_SPEC 4.4, Jornada 10) opens under the ⋯: 224 wide, 8px under the
  pill and 44px from its left edge (`pill_menu` of jornada.py, PILL_MENU_* of
  src/main/windows/sizes.ts). The rules at the end put it there.

  Main grows the window to hold the menu and the toasts while they show, and shrinks it back
  (usePillSpace). The pill stays 280×48 (392×48 with the controls kept open) at the top centre of the window either way, unless main says
  the window grows up (a pill in the lower half of its work area, DESIGN_SPEC 5): then the pill sits
  at the bottom centre of the window and the menu and the toasts open above it, the same gaps away
  (the `--up` rules at the end).
-->
<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { readWindowMaterial } from '../shared/windowMaterial'
import Surface from './components/primitives/Surface.vue'
import ToastHost from './components/composite/ToastHost.vue'
import ViewTransition from './components/ViewTransition.vue'
import { useRecording } from './composables/useRecording'
import { useRecoveryNotice } from './composables/useRecoveryNotice'
import { useRecordingWarnings } from './composables/useRecordingWarnings'
import { usePillSpace } from './composables/usePillSpace'
import { usePopupContext } from './composables/usePopupContext'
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
// The ⋯ menu and the toasts under the pill: main makes room for them in the window.
const pillToasts = useTemplateRef<{ $el: HTMLElement }>('pillToasts')
const surface = useTemplateRef<{ $el: HTMLElement }>('surface')
const { growth } = usePillSpace({
  toasts: computed(() => pillToasts.value?.$el),
  menuScope: computed(() => (form.value === 'pill' ? surface.value?.$el : undefined)),
})
const up = computed(() => form.value === 'pill' && growth.value === 'up')
// The controls kept open (DESIGN_SPEC 4.4, `pill.controls`): the pill, and the alerts under it, are
// 392 wide. Main widens the window from the same setting.
const { settings } = usePopupContext()
const open = computed(() => form.value === 'pill' && settings.value?.pill.controls === 'expanded')
</script>

<template>
  <Surface
    ref="surface"
    :material="material"
    :form="form"
    :class="{ 'kr-surface--up': up, 'kr-surface--open': open }"
  >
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
  <ToastHost
    v-if="form === 'pill'"
    ref="pillToasts"
    class="kr-toast-host--pill"
    :class="{ 'kr-toast-host--up': up, 'kr-toast-host--open': open }"
  />
</template>

<style>
#app {
  position: relative;
  height: 100dvh;
}

.kr-surface > .kr-stage {
  position: relative;
  flex: 1 1 auto;
  min-block-size: 0;
  inline-size: 100%;
  block-size: 100%;
}

/* DESIGN_SPEC 4.4: the pill keeps its 280×48 at the top centre when the window grows to hold the
   toasts under it. Its padding (0 16 at both ends) is Surface's. With the controls kept open it is
   392×48, the same height: it widens from its centre over duration.base easing.out and narrows in
   160ms (2.8); with reduced motion at once. */
.kr-surface.kr-surface--pill {
  inline-size: var(--size-pill-width);
  block-size: var(--size-pill-height);
  margin-inline: auto;
  transition: inline-size 160ms var(--ease-out);
}

.kr-surface.kr-surface--pill.kr-surface--open,
.kr-toast-host.kr-toast-host--pill.kr-toast-host--open {
  --size-pill-width: var(--size-pill-open-width);
}

.kr-surface.kr-surface--pill.kr-surface--open {
  transition-duration: var(--duration-base);
}

@media (prefers-reduced-motion: reduce) {
  .kr-surface.kr-surface--pill {
    transition: none;
  }
}

/* Jornada 12 and DESIGN_SPEC 3.7: the alerts 12px under the pill, as wide as the pill and aligned
   with it (the alert takes the width of its host). */
.kr-toast-host.kr-toast-host--pill {
  --kr-toast-top: calc(var(--size-pill-height) + var(--space-5));
  --kr-toast-width: var(--size-pill-width);
}

/*
 * Jornada 10: the ⋯ menu 8px under the pill, 44px from the pill's left edge (the pill is centred at
 * the top of the window), 224 wide (DESIGN_SPEC 3.6: the Windows hint does not fit in 200), at its
 * natural height. usePopup.ts places a menu against its
 * button and inside the window, which is only 48px tall when the menu opens: these rules win over
 * that placement (the !important beats its inline style) until main has grown the window, and keep
 * the menu where the design draws it after.
 */
.kr-surface.kr-surface--pill .kr-menu {
  left: calc(50% - var(--size-pill-width) / 2 + 44px) !important;
  top: calc(var(--size-pill-height) + var(--space-4)) !important;
  inline-size: 224px;
  min-inline-size: 0;
  max-height: none !important;
  animation-name: kr-popup-in;
}

/*
 * A pill in the lower half of its work area grows up (src/main/windows/popup.ts, "Room under the
 * pill"): the pill keeps its place on screen at the bottom centre of the taller window, and the menu
 * and the toasts open above it, mirrored: the toasts 12px above the pill, the menu 8px above it, still
 * 44px from the pill's left edge, sliding in from below.
 */
.kr-surface.kr-surface--pill.kr-surface--up {
  position: absolute;
  inset-block-end: 0;
  inset-inline: 0;
}

.kr-toast-host.kr-toast-host--pill.kr-toast-host--up {
  inset-block-start: auto;
  inset-block-end: calc(var(--size-pill-height) + var(--space-5));
}

.kr-surface.kr-surface--pill.kr-surface--up .kr-menu {
  top: auto !important;
  bottom: calc(var(--size-pill-height) + var(--space-4)) !important;
  animation-name: kr-popup-in-up;
}
</style>
