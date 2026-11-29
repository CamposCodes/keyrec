<!--
  The 28x28 icon button (DESIGN_SPEC 3.9): flat, radius-sm, the icon in the secondary text colour.
  Hover fills the sunken surface, on a fine pointer only (a touch tap shows the pressed state, never
  hover). Pressing scales it to 94%, except with reduced motion.

  The glyph goes in the slot, normally an inline <svg viewBox="0 0 24 24" aria-hidden="true"> with
  Lucide paths: any svg inside is drawn 16px, stroke 1.75, round caps and joins, in currentColor.
  The button has no text, so `label` is required: it is the accessible name. Other attributes fall
  through to the <button> (disabled, aria-haspopup, aria-expanded, aria-pressed, onClick).

  Width: 28px, or what --kr-icon-button-inline-size says. The recording pill sets it to 24px for
  its ⋯ button (Surface form="pill"). The focus ring is the global :focus-visible ring.
-->
<script setup lang="ts">
defineProps<{
  /** The accessible name of the button. */
  label: string
}>()
</script>

<template>
  <button type="button" class="kr-icon-button" :aria-label="label">
    <slot />
  </button>
</template>

<style>
.kr-icon-button {
  display: grid;
  flex: none;
  place-items: center;
  box-sizing: border-box;
  inline-size: var(--kr-icon-button-inline-size, 28px);
  block-size: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition:
    background-color var(--duration-fast) var(--ease-out),
    color var(--duration-fast) var(--ease-out),
    transform 120ms var(--ease-out-strong);
}

.kr-icon-button svg {
  flex: none;
  inline-size: 16px;
  block-size: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}

@media (hover: hover) and (pointer: fine) {
  .kr-icon-button:hover:not(:disabled) {
    background: var(--surface-sunken);
    color: var(--text-primary);
  }
}

.kr-icon-button:active:not(:disabled) {
  background: var(--surface-sunken);
  transform: scale(0.94);
}

.kr-icon-button:disabled {
  color: var(--text-tertiary);
  cursor: default;
}

@media (prefers-reduced-motion: reduce) {
  .kr-icon-button {
    transition: none;
  }

  .kr-icon-button:active:not(:disabled) {
    transform: none;
  }
}

/*
 * Windows High Contrast drops backgrounds, so the button gets the border of a native one: always
 * visible (a transparent border would be forced to a system colour anyway), in the highlight colour
 * on hover and press.
 */
@media (forced-colors: active) {
  .kr-icon-button {
    border: 1px solid ButtonBorder;
  }

  .kr-icon-button:hover:not(:disabled),
  .kr-icon-button:active:not(:disabled) {
    border-color: Highlight;
  }
}
</style>
