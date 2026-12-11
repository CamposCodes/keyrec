<!--
  ToastHost (UI-12): where the alerts of useToasts() appear (DESIGN_SPEC 3.7). Put one in the view
  host, inside the pop-up's Surface; it fills nothing and takes no clicks except on the alerts.

  <Surface> ... <ToastHost /> </Surface>

  It sits at the top of the closest positioned ancestor (the Surface is one), centred, 8px from the
  edge, as wide as the alerts (--kr-toast-width, 328 by default: the panel's content edges), and
  stacks them with an 8px gap, the newest at the bottom. Set --kr-toast-top on the host to move it,
  and --kr-toast-width to give the alerts the width of another host (the pill's, App.vue).

  Leaving (DESIGN_SPEC 3.7): the light goes out in 80ms, then the plate fades and rises 4px in
  140ms; with reduced motion it only fades, over 120ms. Entering is the toast's own animation
  (Toast.vue). The key, the text action and the ✕ run their function and remove the alert.

  Esc does what the ✕ does (DESIGN_SPEC 3.7): while the focus is not on an alert, Esc closes the
  newest alert that Esc may close (one with the ✕, or a timed one with no control), before a view's
  own Esc. A control that uses Esc itself (an open menu) prevents the default and keeps it. The
  listener is on the document, so it runs after the element's own handlers and before the window's.
-->
<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import Toast from './Toast.vue'
import { useToasts, type ToastItem } from './useToasts.ts'

const { toasts, dismiss } = useToasts()

function act(item: ToastItem): void {
  item.onAction?.()
  dismiss(item.id)
}
function actText(item: ToastItem): void {
  item.onText?.()
  dismiss(item.id)
}
function close(item: ToastItem): void {
  item.onClose?.()
  dismiss(item.id)
}

const escapable = (item: ToastItem): boolean =>
  item.close ||
  (item.duration > 0 && (item.actionLabel ?? '') === '' && (item.textLabel ?? '') === '')

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.repeat || event.defaultPrevented) return
  const newest = [...toasts.value].reverse().find(escapable)
  if (newest === undefined) return
  event.preventDefault()
  event.stopPropagation()
  if (newest.close) close(newest)
  else dismiss(newest.id)
}

onMounted(() => {
  document.addEventListener('keydown', onKeydown)
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
})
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
      :action-deletes="item.actionDeletes"
      :text-label="item.textLabel"
      :close="item.close"
      :close-label="item.closeLabel"
      :duration="item.duration"
      :hold="item.hold"
      :hint="item.hint"
      :dialog="item.dialog"
      :welcome="item.welcome"
      @dismiss="dismiss(item.id)"
      @action="act(item)"
      @text="actText(item)"
      @close="close(item)"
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
  inline-size: var(--kr-toast-width, 328px);
  margin-inline: auto;
  /* Only the toasts take the pointer: the rest of the pop-up stays under it. */
  pointer-events: none;
}

.kr-toast-host > * {
  pointer-events: auto;
}

/* The way out (DESIGN_SPEC 2.8 and 3.7: an exit uses easing.in): the light goes out first, in
   80ms, then the plate fades and rises 4px (half the way it came) in 140ms. */
.kr-toast-leave-active {
  transition:
    opacity var(--duration-fast) var(--ease-in) var(--duration-instant),
    transform var(--duration-fast) var(--ease-in) var(--duration-instant);
}

.kr-toast-leave-to {
  opacity: 0;
  transform: translateY(calc(var(--shift-toast) / 2));
}

.kr-toast.kr-toast-leave-active .kr-toast__light {
  animation: none;
  transition:
    background-color var(--duration-instant) var(--ease-in),
    border-color var(--duration-instant) var(--ease-in),
    box-shadow var(--duration-instant) var(--ease-in);
}

.kr-toast.kr-toast-leave-to .kr-toast__light {
  border-color: var(--kr-toast-light-off-rim);
  background-color: var(--kr-toast-light-off-fill);
  box-shadow: none;
}

@media (prefers-reduced-motion: reduce) {
  .kr-toast-leave-active {
    transition-duration: var(--duration-fade);
    transition-delay: 0ms;
    transition-timing-function: linear;
  }

  .kr-toast.kr-toast-leave-active .kr-toast__light {
    transition: none;
  }
}
</style>
