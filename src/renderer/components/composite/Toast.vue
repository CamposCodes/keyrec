<!--
  Toast (UI-12): a short message that appears over the pop-up and goes away by itself
  (DESIGN_SPEC 3.7, the design system's Toast): "Copied 1,842 words", "Saved to ~/Movies/KEYREC", a
  hotkey that another app already holds.

  <Toast tone="success" title="Copied 1,842 words" message="The transcript is on the clipboard." />
  <Toast title="Saved" message="meeting.srt" action-label="Show" @action="reveal" @dismiss="drop" />

  tone          info (default), success, warning or danger: the color of the stripe and of the icon
  title         one short line, in body-strong
  message       what else there is to say, in caption. Optional
  icon          the icon, when it should not be the tone's own (TOAST_ICONS): `hard-drive` for a disk
                warning, `mic-off` for a microphone gone (Jornada 12). It keeps the tone's color
  action-label  the text of the action at the right ("Show"), a real button. Optional
  secondary-label  a second action, for a choice of two ("Discard" beside "Open"). With it the toast
                is a decision: both actions are keycaps under the text, the primary (action-label)
                blue and last (DESIGN_SPEC 4). Optional, and only with action-label
  duration      how long it stays, in ms: 4000 by default (DESIGN_SPEC 3.7); 0 keeps it until the
                owner removes it
  action        the action was pressed
  secondary     the second action was pressed
  dismiss       the time is up: the owner takes the toast away. Nothing is removed by the toast itself

  The timer stops while the pointer is over the toast or the focus is inside it, and the rest of the
  time runs when both have left, so a person who goes for the action is not beaten to it (WCAG 2.2.1).
  Most toasts are not made by hand: ToastHost.vue shows the ones that useToasts() raises.

  Semantics. info and success are role="status" (polite), warning and danger are role="alert". The
  icon is decoration: the tone is also in the stripe and in the words of the title.

  The look: 280px wide, radius.md, surface.raised, shadow.menu, a 4px stripe at the left, padding 12
  (16 at the left), a 10px gap. It enters by sliding 8px down while it fades in, over 220ms; with
  reduced motion it only fades, over 120ms. The action takes the `focus` color, mixed a fifth of the
  way to the text color, because the `focus` blue alone is 4.2:1 on the raised surface in the light
  theme (WCAG AA asks 4.5:1 of text this small).
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import Keycap from '../keycap/Keycap.vue'
import Icon from './Icon.vue'
import type { IconName } from './icons.ts'
import { TOAST_DURATION_MS, TOAST_ICONS, type ToastTone } from './types.ts'

const props = withDefaults(
  defineProps<{
    tone?: ToastTone
    title: string
    message?: string
    icon?: IconName
    actionLabel?: string
    secondaryLabel?: string
    duration?: number
  }>(),
  {
    tone: 'info',
    message: undefined,
    icon: undefined,
    actionLabel: undefined,
    secondaryLabel: undefined,
    duration: TOAST_DURATION_MS,
  },
)
const emit = defineEmits<{ dismiss: []; action: []; secondary: [] }>()

const hasAction = computed(() => props.actionLabel !== undefined && props.actionLabel !== '')
// A choice of two is a decision: DESIGN_SPEC 4 draws its actions as keycaps under the text.
const isDecision = computed(
  () => hasAction.value && props.secondaryLabel !== undefined && props.secondaryLabel !== '',
)

// The icon says which one it is (data-icon), so that a test can tell the disk from the alert.
const iconName = computed<IconName>(() => props.icon ?? TOAST_ICONS[props.tone])

const root = ref<HTMLElement | null>(null)

// ---------------------------------------------------------------------------------------------
// the 4 seconds: they run while nobody is on the toast, and what is left of them waits otherwise
// ---------------------------------------------------------------------------------------------

let timer: ReturnType<typeof setTimeout> | undefined
let remaining = props.duration
let startedAt = 0
let hovered = false
let focused = false

function stop(): void {
  if (timer === undefined) return
  clearTimeout(timer)
  timer = undefined
  remaining -= Date.now() - startedAt
}

function run(): void {
  if (timer !== undefined || hovered || focused) return
  if (!Number.isFinite(remaining) || remaining <= 0) {
    // 0 (or less) is "stay"; a toast whose time ran out while it was held goes at once.
    if (props.duration > 0 && remaining <= 0) emit('dismiss')
    return
  }
  startedAt = Date.now()
  timer = setTimeout(() => {
    timer = undefined
    emit('dismiss')
  }, remaining)
}

onMounted(run)
onBeforeUnmount(() => {
  if (timer !== undefined) clearTimeout(timer)
})

function hold(next: { hovered?: boolean; focused?: boolean }): void {
  hovered = next.hovered ?? hovered
  focused = next.focused ?? focused
  if (hovered || focused) stop()
  else run()
}

function onFocusOut(event: FocusEvent): void {
  const next = event.relatedTarget
  if (next instanceof Node && root.value?.contains(next) === true) return
  hold({ focused: false })
}

// ---------------------------------------------------------------------------------------------

const role = computed(() =>
  props.tone === 'warning' || props.tone === 'danger' ? 'alert' : 'status',
)
</script>

<template>
  <div
    ref="root"
    class="kr-toast"
    :class="`kr-toast--${tone}`"
    :role="role"
    @pointerenter="hold({ hovered: true })"
    @pointerleave="hold({ hovered: false })"
    @focusin="hold({ focused: true })"
    @focusout="onFocusOut"
  >
    <Icon class="kr-toast__icon" :name="iconName" :data-icon="iconName" />
    <div class="kr-toast__body">
      <div class="kr-toast__title">{{ title }}</div>
      <div v-if="message !== undefined && message !== ''" class="kr-toast__message">
        {{ message }}
      </div>
      <div v-if="isDecision" class="kr-toast__decision">
        <Keycap size="sm" wide class="kr-toast__secondary" @click="emit('secondary')">{{
          secondaryLabel
        }}</Keycap>
        <Keycap
          size="sm"
          wide
          variant="blue-glass"
          class="kr-toast__primary"
          @click="emit('action')"
          >{{ actionLabel }}</Keycap
        >
      </div>
    </div>
    <button
      v-if="hasAction && !isDecision"
      type="button"
      class="kr-toast__action"
      @click="emit('action')"
    >
      {{ actionLabel }}
    </button>
  </div>
</template>

<style>
.kr-toast {
  --kr-toast-tone: var(--info);

  position: relative;
  display: flex;
  flex: none;
  align-items: flex-start;
  gap: 10px;
  box-sizing: border-box;
  inline-size: 280px;
  padding: var(--space-5) var(--space-5) var(--space-5) var(--space-6);
  border-radius: var(--radius-md);
  overflow: hidden;
  background: var(--surface-raised);
  color: var(--text-primary);
  font: var(--type-body);
  letter-spacing: var(--type-body-tracking);
  box-shadow: var(--shadow-menu);
  outline: var(--outline-contrast);
  outline-offset: -1px;
  -webkit-app-region: no-drag;
  /* The system enters (DESIGN_SPEC 2.8, 3.7): it slides 8px down while it fades in. */
  animation: kr-toast-in var(--duration-base) var(--ease-out) both;
}

.kr-toast--success {
  --kr-toast-tone: var(--success);
}

.kr-toast--warning {
  --kr-toast-tone: var(--warning);
}

.kr-toast--danger {
  --kr-toast-tone: var(--danger);
}

/* The accent stripe: 4px, the full height, cut to the corners by overflow. */
.kr-toast::before {
  content: '';
  position: absolute;
  inset-block: 0;
  inset-inline-start: 0;
  inline-size: 4px;
  background: var(--kr-toast-tone);
}

.kr-toast__icon {
  margin-block-start: 1px;
  color: var(--kr-toast-tone);
}

.kr-toast__body {
  flex: 1 1 auto;
  min-inline-size: 0;
}

.kr-toast__title {
  font: var(--type-body-strong);
  letter-spacing: var(--type-body-strong-tracking);
  overflow-wrap: anywhere;
}

.kr-toast__message {
  margin-block-start: var(--space-1);
  color: var(--text-secondary);
  font: var(--type-caption);
  letter-spacing: var(--type-caption-tracking);
  overflow-wrap: anywhere;
}

/* The action: a button that reads as a link. 28px tall, which is the least that a target may be
   (DESIGN_SPEC 6), and the negative margin keeps the toast's rhythm. */
.kr-toast__action {
  flex: none;
  align-self: center;
  box-sizing: border-box;
  block-size: 28px;
  margin: calc(var(--space-2) * -1);
  padding: 0 var(--space-3);
  border: 0;
  border-radius: var(--radius-sm);
  background: none;
  color: color-mix(in srgb, var(--focus) 80%, var(--text-primary));
  font: var(--type-body-strong);
  letter-spacing: var(--type-body-strong-tracking);
  cursor: pointer;
}

/* A decision (DESIGN_SPEC 4, Jornada 06): sm keycaps under the text, at the right, the primary one
   (blue) last. */
.kr-toast__decision {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-4);
  margin-block-start: var(--space-4);
}

@media (hover: hover) and (pointer: fine) {
  .kr-toast__action:hover {
    background: var(--surface-sunken);
  }
}

@keyframes kr-toast-in {
  from {
    opacity: 0;
    transform: translateY(var(--shift-toast));
  }
}

/* DESIGN_SPEC 6: no slide, a 120ms fade. (--shift-toast is already 0 under reduced motion.) */
@media (prefers-reduced-motion: reduce) {
  .kr-toast {
    animation-duration: var(--duration-fade);
    animation-timing-function: linear;
  }
}

/* Windows High Contrast turns backgrounds into the canvas color: the stripe would vanish, so it is
   given a system color (which is kept), and the toast gets a border where its shadow was. */
@media (forced-colors: active) {
  .kr-toast {
    border: 1px solid ButtonBorder;
  }

  .kr-toast::before {
    background: ButtonText;
    forced-color-adjust: none;
  }

  .kr-toast__action {
    color: LinkText;
  }
}
</style>
