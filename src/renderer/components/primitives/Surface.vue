<!--
  The pop-up surface (DESIGN_SPEC 2.9, 3 and 4): the one translucent layer of the app, in the two
  forms of the window.

    form="panel"  the 360px pop-up: 16px padding, a column with a 16px gap, radius 18.
    form="pill"   the recording pill (248x48): a row, padding 0 16 at both ends, gap 6, children
                  never shrink, radius 999. The whole pill is a window drag handle; its buttons stay
                  clickable. The 16 puts the 30px cap at each end in the curve of the 24px end
                  radius with 9px around it, and keeps its focus ring 4px inside (DESIGN_SPEC 4.4).

  The surface fills its parent. In the app the parent is the window (html, body and the app root are
  100% high), so it follows the window while main resizes it. Main decides how the window is blurred
  and tells the view, which passes it here as `material`:

    material="css"     The page blurs what is behind it: the tint plus the CSS fallback layer,
                       backdrop-filter blur(30px) saturate(180%). The default, and what a gallery or
                       a test page needs.
    material="native"  macOS vibrancy blurs behind the window. The page paints the tint only: a CSS
                       blur over a transparent window would blur nothing and cost GPU time.
    material="solid"   Windows and Linux have no native blur: the solid surface colour at 96%
                       opacity (DESIGN_SPEC 2.9). Pick it wherever the window has no native material,
                       or the tint alone would leave the desktop showing through the text.

  Every form draws the 1px ring of --border-window inside its edge: in the light theme it keeps the
  window apart from a light desktop (DESIGN_SPEC 2.9, v1.6.15); in dark it is transparent.

  Reduced transparency (tokens.css) makes the tint and the "solid" fill fully opaque and removes
  the blur. Increased contrast and Windows High Contrast draw the 1px outline of --outline-contrast.
-->
<script setup lang="ts">
// The pill is a drag region too: its rules (.kr-drag) are the stylesheet of DragRegion.vue.
import './DragRegion.vue'

withDefaults(
  defineProps<{
    form?: 'panel' | 'pill'
    material?: 'css' | 'native' | 'solid'
  }>(),
  { form: 'panel', material: 'css' },
)
</script>

<template>
  <div
    class="kr-surface"
    :class="[`kr-surface--${form}`, `kr-surface--${material}`, { 'kr-drag': form === 'pill' }]"
  >
    <slot />
  </div>
</template>

<style>
.kr-surface {
  position: relative;
  box-sizing: border-box;
  inline-size: 100%;
  block-size: 100%;
  overflow: hidden;
  color: var(--text-primary);
  background: var(--surface-popup);
  box-shadow:
    var(--shadow-popup),
    inset 0 0 0 1px var(--border-window),
    inset 0 0.5px 0 var(--border-popup);
  backdrop-filter: var(--backdrop-popup);
  outline: var(--outline-contrast);
  outline-offset: -1px;
}

.kr-surface--panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
  padding: var(--space-6);
  border-radius: var(--radius-popup);
}

.kr-surface--pill {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: 0 var(--space-6);
  border-radius: var(--radius-pill);
}

.kr-surface--pill > * {
  flex: none;
}

.kr-surface--native {
  backdrop-filter: none;
}

/* No outer shadow: the window ends at the surface, so all that would show of it is what falls in the
   corners outside the radius, as a grey remnant there (DESIGN_SPEC 2.9). */
.kr-surface--solid {
  background: color-mix(in srgb, var(--surface-popup-solid) 96%, transparent);
  box-shadow:
    inset 0 0 0 1px var(--border-window),
    inset 0 0.5px 0 var(--border-popup);
  backdrop-filter: none;
}

@media (prefers-reduced-transparency: reduce) {
  .kr-surface--solid {
    background: var(--surface-popup-solid);
  }
}
</style>
