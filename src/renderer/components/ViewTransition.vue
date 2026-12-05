<!--
  ViewTransition (UI-02): the change from one view of the pop-up to the next. A 120ms cross-fade
  with a 4px shift (DESIGN_SPEC 2.8: --duration-fade, --shift-view); the window itself morphs its
  height in main. Reduced motion: no shift, the fade only.

  <ViewTransition><component :is="view" :key="state" /></ViewTransition>
-->
<script setup lang="ts">
// The view that leaves is out of the accessibility tree and takes no input while it fades.
function retire(element: Element): void {
  element.setAttribute('aria-hidden', 'true')
  if (element instanceof HTMLElement) element.inert = true
}
</script>

<template>
  <Transition name="kr-view" @before-leave="retire">
    <slot />
  </Transition>
</template>

<style>
.kr-view-enter-active,
.kr-view-leave-active {
  transition:
    opacity var(--duration-fade) var(--ease-out),
    transform var(--duration-fade) var(--ease-out);
}

/* Both views share the cell while they cross-fade. */
.kr-view-leave-active {
  position: absolute;
  inset: 0;
}

.kr-view-enter-from {
  opacity: 0;
  transform: translateY(var(--shift-view));
}

.kr-view-leave-to {
  opacity: 0;
  transform: translateY(calc(var(--shift-view) * -1));
}

@media (prefers-reduced-motion: reduce) {
  .kr-view-enter-from,
  .kr-view-leave-to {
    transform: none;
  }
}
</style>
