<!--
  ToastHost (UI-12): where the toasts of useToasts() appear. Put one in the view host, inside the
  pop-up's Surface; it fills nothing and takes no clicks except on the toasts themselves.

  <Surface> ... <ToastHost /> </Surface>

  It sits at the top of the closest positioned ancestor (the Surface is one), centered, 8px from the
  edge, and stacks the toasts under each other with an 8px gap, the newest at the bottom. Set
  --kr-toast-top on the host to move it (a view with a header to leave uncovered).

  A toast that goes away fades out over 220ms and slides 8px back up, the way it came; with reduced
  motion it only fades, over 120ms. Entering is the toast's own animation (Toast.vue). The action of
  a toast runs its `onAction` and removes it.
-->
<script setup lang="ts">
import Toast from './Toast.vue'
import { useToasts, type ToastItem } from './useToasts.ts'

const { toasts, dismiss } = useToasts()

function act(item: ToastItem): void {
  item.onAction?.()
  dismiss(item.id)
}
function actSecondary(item: ToastItem): void {
  item.onSecondary?.()
  dismiss(item.id)
}
</script>

<template>
  <TransitionGroup tag="div" name="kr-toast" class="kr-toast-host">
    <Toast
      v-for="item in toasts"
      :key="item.id"
      :tone="item.tone"
      :title="item.title"
      :message="item.message"
      :icon="item.icon"
      :action-label="item.actionLabel"
      :secondary-label="item.secondaryLabel"
      :duration="item.duration"
      @dismiss="dismiss(item.id)"
      @action="act(item)"
      @secondary="actSecondary(item)"
    />
  </TransitionGroup>
</template>

<style>
.kr-toast-host {
  position: absolute;
  z-index: 20;
  inset-block-start: var(--kr-toast-top, var(--space-4));
  inset-inline: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  inline-size: 280px;
  margin-inline: auto;
  /* Only the toasts take the pointer: the rest of the pop-up stays under it. */
  pointer-events: none;
}

.kr-toast-host > * {
  pointer-events: auto;
}

/* The way out (DESIGN_SPEC 2.8: an exit uses easing.in). */
.kr-toast-leave-active {
  transition:
    opacity var(--duration-base) var(--ease-in),
    transform var(--duration-base) var(--ease-in);
}

.kr-toast-leave-to {
  opacity: 0;
  transform: translateY(var(--shift-toast));
}

@media (prefers-reduced-motion: reduce) {
  .kr-toast-leave-active {
    transition-duration: var(--duration-fade);
    transition-timing-function: linear;
  }
}
</style>
