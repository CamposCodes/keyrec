<!--
  The view host of the pop-up (UI-02): the Surface in the form of the current state (panel or pill),
  with the window material that main chose (UI-05), and in it the view of the state, which changes
  with a ViewTransition. The state is the mirror of the machine in main (useRecording).

  Toasts (alerts, DESIGN_SPEC 3.7). They show under their host: 12px under a panel, 328 wide (its
  content edges) and centred, and 12px under the pill, as wide as the pill (Jornada 12). Main grows
  the window down to hold them (usePillSpace); the panel keeps its own height above that room.

  The ⋯ menu of the pill (DESIGN_SPEC 4.4, Jornada 10) opens under the ⋯: 224 wide, 8px under the
  pill and 44px from its left edge (`pill_menu` of jornada.py, PILL_MENU_* of
  src/main/windows/sizes.ts), with no drop shadow, which the window's shape would cut. The rules at
  the end put it there.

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
import { useVideoImportNotice } from './composables/useVideoImportNotice'
import { useRecordingWarnings } from './composables/useRecordingWarnings'
import { useIdleAlerts } from './composables/useIdleAlerts'
import { usePillSpace } from './composables/usePillSpace'
import { usePopupContext } from './composables/usePopupContext'
import { VIEW_FILES, formOf, viewFor } from './views'

/** DESIGN_SPEC 3.7: an alert 12px under its panel; the room is capped as main caps it (sizes.ts). */
const PANEL_TOAST_GAP = 12
const MAX_PILL_SPACE = 400

const material = readWindowMaterial(window.location.search)
const { state, snapshot, send } = useRecording()
// The "Recording recovered" toast of a start after a crash (Jornada 06).
useRecoveryNotice()
// The alerts of a video import, also of one started from the tray (3.7, 4.6, spec v1.6.14).
useVideoImportNotice()
// The warnings of a recording that runs: low disk, disk full, microphone gone (Jornada 12).
useRecordingWarnings(state)
// The welcome of the first run and the "Can't start recording" of a disk too full (3.7, 4.1).
useIdleAlerts(snapshot)
const form = computed(() => formOf(state.value))
const view = computed(() => viewFor(state.value))
// The key is the file: states that share a view (stopping → transcribing) do not cross-fade.
const key = computed(() => VIEW_FILES[state.value])
// The ⋯ menu and the toasts under the pill: main makes room for them in the window.
const pillToasts = useTemplateRef<{ $el: HTMLElement }>('pillToasts')
const surface = useTemplateRef<{ $el: HTMLElement }>('surface')
const panelToasts = useTemplateRef<{ $el: HTMLElement }>('panelToasts')
const { growth, room } = usePillSpace({
  toasts: computed(() => (form.value === 'pill' ? pillToasts.value : panelToasts.value)?.$el),
  menuScope: computed(() => (form.value === 'pill' ? surface.value?.$el : undefined)),
})
const up = computed(() => form.value === 'pill' && growth.value === 'up')
// The room main made under a panel for its alerts: the gap and their height, rounded as main rounds
// it (src/main/windows/sizes.ts). The panel keeps its height above it, the alerts show in it.
const panelRoom = computed(() => {
  const toasts = room.value.toasts
  if (form.value !== 'panel' || toasts <= 0) return 0
  return PANEL_TOAST_GAP + Math.ceil(Math.min(toasts, MAX_PILL_SPACE) / 4) * 4
})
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
    :style="panelRoom > 0 ? { blockSize: `calc(100% - ${panelRoom}px)` } : undefined"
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
  </Surface>
  <ToastHost
    v-if="form === 'panel'"
    ref="panelToasts"
    class="kr-toast-host--panel"
    :style="{ '--kr-panel-room': `${panelRoom}px` }"
  />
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
  /* The alerts wait below the window until main has grown it for them. */
  overflow: hidden;
}

/* DESIGN_SPEC 3.7: a panel's alerts 12px under it, 328 wide (its content edges), centred. Until main
   has made the room (0) they sit just below the window, measured but not seen. */
.kr-toast-host.kr-toast-host--panel {
  --kr-toast-top: calc(100% - var(--kr-panel-room, 0px) + var(--space-5));
  --kr-toast-width: calc(var(--size-popup-width) - 2 * var(--space-6));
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
 * the menu where the design draws it after. It comes out of the ⋯ itself (Menu.vue aims its scale at
 * the button, under the pill or over it).
 *
 * No drop shadow (DESIGN_SPEC 4.4, 2026-12-14): main shapes the window to the menu's own box
 * (PILL_MENU_* of src/main/windows/sizes.ts), so shadow.menu was cut at the window's edge. A hairline
 * inside the box takes its place and fits in the room the window makes.
 */
.kr-surface.kr-surface--pill .kr-menu {
  left: calc(50% - var(--size-pill-width) / 2 + 44px) !important;
  top: calc(var(--size-pill-height) + var(--space-4)) !important;
  inline-size: 224px;
  min-inline-size: 0;
  max-height: none !important;
  box-shadow: inset 0 0 0 1px var(--border-hairline);
}

/*
 * A pill in the lower half of its work area grows up (src/main/windows/popup.ts, "Room under the
 * pill"): the pill keeps its place on screen at the bottom centre of the taller window, and the menu
 * and the toasts open above it, mirrored: the toasts 12px above the pill, the menu 8px above it, still
 * 44px from the pill's left edge, and still coming out of the ⋯, now under it.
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
}
</style>
