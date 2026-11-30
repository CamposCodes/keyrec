<!--
  The frame around a recording (CAP-08): the page of the click-through window that main puts over the
  display of the region while it is recorded (`setup.mode` is "frame"). It draws one thing, a thin line
  (1px white, with a 0.5px black one on each side of it) around `outline`, and nothing else: the rest
  of the window is transparent.

  `outline` is where main wants the line, in DIP of the window, and it is OUTSIDE the recorded region
  with room to spare (frameOutline in src/shared/capture/region.ts), so that the cropped video has none
  of it, on a system that cannot keep a window out of a capture as well as on one that can. This page
  does not know the region, only where to draw.

  The window takes no mouse and no focus (main makes it click-through and not focusable), so this page
  has nothing to listen to.

  No static style attribute (the policy has none: docs/plan/05 and ARCH-08): the position is bound.
-->
<script setup lang="ts">
import { computed } from 'vue'
import { useT } from '../renderer/i18n/index.ts'
import type { Rect } from '../shared/capture/region'

const props = defineProps<{ outline: Rect }>()

const t = useT()

const frameStyle = computed(() => ({
  left: `${props.outline.x}px`,
  top: `${props.outline.y}px`,
  width: `${props.outline.width}px`,
  height: `${props.outline.height}px`,
}))
</script>

<template>
  <main
    data-testid="region-overlay"
    class="kr-region kr-region--frame"
    :aria-label="t('overlay.frameLabel')"
  >
    <div data-testid="region-frame" class="kr-region__frame" :style="frameStyle"></div>
  </main>
</template>
