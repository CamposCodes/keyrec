<!--
  Toast (UI-12): an alert, "lâmpada de painel" (DESIGN_SPEC 3.7, direction A, 2026-12-06/08). Every
  alert is the same plate with a state light at the left, like an indicator lamp on a rack panel,
  then the icon of its subject, the title and the body. No stripe, no coloured icon, no new colours.

  <Toast tone="success" title="Copied 1,842 words" message="The transcript is on the clipboard." />
  <Toast tone="success" title="Saved" message="meeting.srt" text-label="Show" @text="reveal" @dismiss="drop" />
  <Toast title="Recover the last recording?" action-label="Recover" text-label="Discard" @action="open" @text="drop" />

  tone          info (default, the light off), success (meter-low), warning (meter-mid) or danger
                (meter-high, it blinks 3 times as it lights). The words carry the level too
  title         one short line, in body-strong
  message       what else there is to say, in caption. Optional
  icon          the icon of the subject (`hard-drive`, `mic-off`), when the level's own one
                (TOAST_ICONS) says less. Always in text.secondary. A warning never draws the
                triangle (`alert`), its own or asked for: the amber light says it (point 20), and
                with no icon the text starts right after the light
  action-label  the legend of the one key: the primary action, the system's small key (sm, 32px) at
                the far right of the action row, blue. Optional
  action-deletes  the key deletes something: red instead of blue
  text-label    a quiet text action (Show, Discard, Record without mic), at the left of the row
  close         the ✕ alone in the top-right corner, for what only closes (OK, Dismiss, Not now).
                By rule when left out: a warning or an error with no key has one
  close-label   what the ✕ does, its accessible name: "Dismiss" by default ("Not now", "Keep
                recording")
  hold          the key has to be held (DESIGN_SPEC 3.7, Jornada 11, "Hold to discard"): its face
                fills from the bottom over 600ms linear and the action fires when it is full; letting
                go early snaps back in 200ms. Space and Enter must be held too; a click with no pointer
                (assistive technology, `detail` 0) confirms at once
  hint          the words after a mini [esc] cap at the left of the action row ("keeps"): what Esc
                does. Not focusable
  dialog        a destructive confirmation (Discard this recording?): role="alertdialog" named by
                the title, and the focus goes to the ✕ when it opens
  welcome       the welcome of the first run (DESIGN_SPEC 3.7 and 4.1, "You're all set"): the compact
                Wordmark on top, whose keys press 2px in sequence (60ms stagger, 180ms each, 0.72s,
                no LED; still with reduced motion), then the light before the title (the wordmark
                has no icon) and the body under the title. Its tone is success
  duration      how long it stays, in ms. By rule when left out: 4000 with no control, 6000 for an
                "all set" whose only control is text, 0 (until used) with any other control
  action        the key was pressed
  text          the text action was pressed
  close         the ✕ was pressed, or Esc with the focus on the alert
  dismiss       the time is up: the owner takes the toast away. Nothing is removed by the toast itself

  The timer stops while the pointer is over the toast or the focus is inside it, and the rest of the
  time runs when both have left (WCAG 2.2.1). Tab order: text → key → ✕. Esc does what the ✕ does,
  and closes a timed alert with no control; ToastHost also listens for Esc while the focus is
  elsewhere. Most toasts are not made by hand: ToastHost.vue shows the ones that useToasts() raises.

  Semantics. info and success are role="status" (polite); warning, danger and any decision (an
  alert with the key) are role="alert". The light and the icon are aria-hidden: the level is told by
  the role and the words, never by the colour alone (a warning has no icon at all, point 20).

  The look (DESIGN_SPEC 3.7): surface.raised, radius.md, shadow.menu, padding 12 (at the bottom 8
  under a key row, 6 under a text-only row, so the visible gap stays 12). Light 8px at left 12 top 17,
  icon 16px at left 28 top 13, text from 52 (from 28 on a warning, which has no icon); the ✕ (28×28, 14px glyph) at top 7 right 8, and 24px
  kept free at the right of the title and the body when it is there. The width is the host's
  (--kr-toast-width, 328 by default: the panel's content edges).

  Motion. It enters with a fade and 8px down over 220ms easing.out; the light comes on 220ms later,
  a 140ms colour change, and an error then blinks 3 times (1080ms, steps). Leaving (ToastHost): the
  light goes out in 80ms, then the plate fades and rises 4px in 140ms. Reduced motion: opacity only,
  120ms linear, the light on at once, no blink. Forced colours: a border, the light in system colours.
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useT } from '../../i18n'
import Keycap from '../keycap/Keycap.vue'
import Wordmark from '../keycap/Wordmark.vue'
import IconButton from '../primitives/IconButton.vue'
import Icon from './Icon.vue'
import type { IconName } from './icons.ts'
import {
  TOAST_HOLD_MS,
  toastClosesByDefault,
  toastDurationByDefault,
  toastIcon,
  type ToastTone,
} from './types.ts'

const props = withDefaults(
  defineProps<{
    tone?: ToastTone
    title: string
    message?: string
    icon?: IconName
    actionLabel?: string
    actionDeletes?: boolean
    textLabel?: string
    close?: boolean
    closeLabel?: string
    duration?: number
    hold?: boolean
    hint?: string
    dialog?: boolean
    welcome?: boolean
  }>(),
  {
    tone: 'info',
    message: undefined,
    icon: undefined,
    actionLabel: undefined,
    actionDeletes: false,
    textLabel: undefined,
    // `undefined` on purpose: "by rule" has to stay different from false.
    close: undefined,
    closeLabel: undefined,
    duration: undefined,
    hold: false,
    hint: undefined,
    dialog: false,
    welcome: false,
  },
)
const emit = defineEmits<{ dismiss: []; action: []; text: []; close: [] }>()
const t = useT()

const hasKey = computed(() => props.actionLabel !== undefined && props.actionLabel !== '')
const hasText = computed(() => props.textLabel !== undefined && props.textLabel !== '')
const controls = computed(() => ({
  tone: props.tone,
  hasKey: hasKey.value,
  hasText: hasText.value,
}))
const closes = computed(() => props.close ?? toastClosesByDefault(controls.value))
const duration = computed(
  () => props.duration ?? toastDurationByDefault({ ...controls.value, close: closes.value }),
)

// The icon says which one it is (data-icon), so that a test can tell the disk from the alert. A
// warning with no subject has none: its light is amber already (point 20).
const iconName = computed<IconName | null>(() => toastIcon(props.tone, props.icon))

const role = computed(() =>
  props.dialog
    ? 'alertdialog'
    : props.tone === 'warning' || props.tone === 'danger' || hasKey.value
      ? 'alert'
      : 'status',
)

const root = ref<HTMLElement | null>(null)
const closeButton = ref<{ $el: HTMLElement } | null>(null)

// A destructive confirmation opens with the focus on the ✕ ("Keep recording", DESIGN_SPEC 3.7).
onMounted(() => {
  if (props.dialog) closeButton.value?.$el.focus()
})

// ---------------------------------------------------------------------------------------------
// hold to confirm (Jornada 11): the key fires only once it has been held for TOAST_HOLD_MS
// ---------------------------------------------------------------------------------------------

const holding = ref(false)
let holdTimer: ReturnType<typeof setTimeout> | undefined
let keyHolding = false

function startHold(): void {
  if (holdTimer !== undefined) return
  holding.value = true
  holdTimer = setTimeout(() => {
    holdTimer = undefined
    holding.value = false
    keyHolding = false
    emit('action')
  }, TOAST_HOLD_MS)
}

function cancelHold(): void {
  if (holdTimer !== undefined) clearTimeout(holdTimer)
  holdTimer = undefined
  holding.value = false
}

onBeforeUnmount(cancelHold)

function onKeyPointerDown(event: PointerEvent): void {
  if (props.hold && event.button === 0) startHold()
}

function onKeyKeydown(event: KeyboardEvent): void {
  if (!props.hold || (event.key !== ' ' && event.key !== 'Enter')) return
  // No click from the key: only a hold confirms.
  event.preventDefault()
  if (event.repeat) return
  keyHolding = true
  startHold()
}

function onKeyKeyup(event: KeyboardEvent): void {
  if (!props.hold || (event.key !== ' ' && event.key !== 'Enter')) return
  event.preventDefault()
  keyHolding = false
  cancelHold()
}

function onKeyClick(event: MouseEvent): void {
  if (!props.hold) {
    emit('action')
    return
  }
  // A click that no pointer and no held key made is assistive technology: it confirms at once.
  if (event.detail === 0 && !keyHolding && holdTimer === undefined) emit('action')
}

// ---------------------------------------------------------------------------------------------
// the time: it runs while nobody is on the toast, and what is left of it waits otherwise
// ---------------------------------------------------------------------------------------------

let timer: ReturnType<typeof setTimeout> | undefined
let remaining = duration.value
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
    if (duration.value > 0 && remaining <= 0) emit('dismiss')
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

function pauseTime(next: { hovered?: boolean; focused?: boolean }): void {
  hovered = next.hovered ?? hovered
  focused = next.focused ?? focused
  if (hovered || focused) stop()
  else run()
}

function onFocusOut(event: FocusEvent): void {
  const next = event.relatedTarget
  if (next instanceof Node && root.value?.contains(next) === true) return
  pauseTime({ focused: false })
}

// Esc does what the ✕ does; an alert with no control at all and a time of its own goes too. A
// decision with no ✕ (Recover) and a blocking alert (no control, no time) do not.
function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.repeat || event.defaultPrevented) return
  if (closes.value) {
    event.preventDefault()
    event.stopPropagation()
    emit('close')
  } else if (!hasKey.value && !hasText.value && duration.value > 0) {
    event.preventDefault()
    event.stopPropagation()
    emit('dismiss')
  }
}
</script>

<template>
  <div
    ref="root"
    class="kr-toast"
    :class="[
      `kr-toast--${tone}`,
      {
        'kr-toast--closes': closes,
        'kr-toast--has-key': hasKey,
        'kr-toast--has-text': hasText && !hasKey,
        'kr-toast--welcome': welcome,
        'kr-toast--no-icon': !welcome && iconName === null,
      },
    ]"
    :role="role"
    :aria-label="dialog ? title : undefined"
    @pointerenter="pauseTime({ hovered: true })"
    @pointerleave="pauseTime({ hovered: false })"
    @focusin="pauseTime({ focused: true })"
    @focusout="onFocusOut"
    @keydown="onKeydown"
  >
    <Wordmark v-if="welcome" compact class="kr-toast__wordmark" />
    <span v-if="!welcome" class="kr-toast__light" aria-hidden="true" />
    <Icon
      v-if="!welcome && iconName !== null"
      class="kr-toast__icon"
      :name="iconName"
      :data-icon="iconName"
    />
    <div class="kr-toast__body">
      <div class="kr-toast__title">
        <span v-if="welcome" class="kr-toast__light" aria-hidden="true" />{{ title }}
      </div>
      <div v-if="message !== undefined && message !== ''" class="kr-toast__message">
        {{ message }}
      </div>
      <div v-if="hasKey || hasText" class="kr-toast__actions">
        <span v-if="hint" class="kr-toast__hint"
          ><span class="kr-toast__esc"><Keycap size="sm" decorative>esc</Keycap></span
          >{{ hint }}</span
        >
        <button v-if="hasText" type="button" class="kr-toast__text" @click="emit('text')">
          {{ textLabel }}
        </button>
        <Keycap
          v-if="hasKey"
          size="sm"
          wide
          :variant="actionDeletes ? 'red-rec' : 'blue-glass'"
          class="kr-toast__primary"
          :class="{ 'kr-toast__primary--hold': hold, 'is-holding': holding }"
          @click="onKeyClick"
          @pointerdown="onKeyPointerDown"
          @pointerup="cancelHold"
          @pointerleave="cancelHold"
          @pointercancel="cancelHold"
          @keydown="onKeyKeydown"
          @keyup="onKeyKeyup"
          @blur="cancelHold"
          >{{ actionLabel }}</Keycap
        >
      </div>
    </div>
    <IconButton
      v-if="closes"
      ref="closeButton"
      class="kr-toast__close"
      :label="closeLabel ?? t('common.actions.dismiss')"
      @click="emit('close')"
    >
      <Icon name="x" :size="14" />
    </IconButton>
  </div>
</template>

<style>
.kr-toast {
  /* The light of each level (DESIGN_SPEC 3.7): the pin-light recipe in the meter colours. Off is a
     lens of text.secondary at 18% with its rim at 80%, and no glow. */
  --kr-toast-light-off-fill: color-mix(in srgb, var(--text-secondary) 18%, transparent);
  --kr-toast-light-off-rim: color-mix(in srgb, var(--text-secondary) 80%, transparent);
  --kr-toast-light-fill: var(--kr-toast-light-off-fill);
  --kr-toast-light-rim: var(--kr-toast-light-off-rim);
  --kr-toast-light-glow: none;

  position: relative;
  display: grid;
  flex: none;
  grid-template-columns: 16px minmax(0, 1fr);
  column-gap: var(--space-4);
  align-items: start;
  box-sizing: border-box;
  inline-size: var(--kr-toast-width, 328px);
  /* 12 all round; at the left the light (8) and its gap (8) come first, so the icon sits at 28. */
  padding: var(--space-5);
  padding-inline-start: calc(var(--space-5) + 8px + var(--space-4));
  border-radius: var(--radius-md);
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

/* A warning with no subject has no icon (DESIGN_SPEC 3.7, point 20, 2026-12-14): its amber light says
   it. One column, so the title, the body and the action row (the [esc] hint of the discard
   confirmation too) start at 28, right after the light and its gap, where the icon of the others is. */
.kr-toast--no-icon {
  grid-template-columns: minmax(0, 1fr);
}

/* The optical bottom: the key's face ends above its wall and link text sits 6px inside its 28px
   target, so 8 and 6 keep the visible gap at 12. */
.kr-toast--has-key {
  padding-block-end: var(--space-4);
}

.kr-toast--has-text {
  padding-block-end: var(--space-3);
}

.kr-toast--success {
  --kr-toast-light-fill: var(--meter-low);
  --kr-toast-light-rim: color-mix(in srgb, var(--meter-low) 45%, var(--text-on-light));
  --kr-toast-light-glow: 0 0 6px 1px var(--meter-low);
}

.kr-toast--warning {
  --kr-toast-light-fill: var(--meter-mid);
  --kr-toast-light-rim: color-mix(in srgb, var(--meter-mid) 45%, var(--text-on-light));
  --kr-toast-light-glow: 0 0 6px 1px color-mix(in srgb, var(--meter-mid) 80%, transparent);
}

.kr-toast--danger {
  --kr-toast-light-fill: var(--meter-high);
  --kr-toast-light-rim: color-mix(in srgb, var(--meter-high) 60%, var(--text-on-light));
  --kr-toast-light-glow: 0 0 6px 1px color-mix(in srgb, var(--meter-high) 70%, transparent);
}

/* In dark the rim is the light's own colour: the darkened rim vanishes on the dark plate. The same
   two scopes as tokens.css: a forced data-theme="dark", or an OS that prefers dark. */
:where([data-theme='dark']) .kr-toast--success {
  --kr-toast-light-rim: var(--meter-low);
}

:where([data-theme='dark']) .kr-toast--warning {
  --kr-toast-light-rim: var(--meter-mid);
}

:where([data-theme='dark']) .kr-toast--danger {
  --kr-toast-light-rim: var(--meter-high);
}

@media (prefers-color-scheme: dark) {
  :where(:root:not([data-theme='light'])) .kr-toast--success {
    --kr-toast-light-rim: var(--meter-low);
  }

  :where(:root:not([data-theme='light'])) .kr-toast--warning {
    --kr-toast-light-rim: var(--meter-mid);
  }

  :where(:root:not([data-theme='light'])) .kr-toast--danger {
    --kr-toast-light-rim: var(--meter-high);
  }
}

/* The state light: 8px at left 12, top 17, centred on the 18px title line (centre 21). */
.kr-toast__light {
  position: absolute;
  inset-block-start: 17px;
  inset-inline-start: var(--space-5);
  box-sizing: border-box;
  inline-size: 8px;
  block-size: 8px;
  border: 1px solid var(--kr-toast-light-rim);
  border-radius: 50%;
  background: var(--kr-toast-light-fill);
  box-shadow: var(--kr-toast-light-glow);
  /* It comes on once the plate is in: a 140ms colour change, 220ms after the plate starts. */
  animation: kr-toast-light-on var(--duration-fast) var(--ease-out) var(--duration-base) both;
}

/* An error blinks 3 times as it lights (1080ms, steps), then stays on. */
.kr-toast--danger .kr-toast__light {
  animation:
    kr-toast-light-on var(--duration-fast) var(--ease-out) var(--duration-base) both,
    kr-toast-fault 1080ms steps(1, end) calc(var(--duration-base) + var(--duration-fast)) 1;
}

.kr-toast__icon {
  margin-block-start: 1px;
  color: var(--text-secondary);
}

.kr-toast__body {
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

/* The welcome (DESIGN_SPEC 3.7, 4.1; bundle.css .toast.welcome): a column, the Wordmark on top, 8px
   to the title; the light sits in the title row before it (8px, 8px gap) and the body lines up with
   the title. The plate's padding is 12 all round: no icon column. */
.kr-toast.kr-toast--welcome {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--space-4);
  padding-inline-start: var(--space-5);
}

.kr-toast--welcome .kr-toast__title {
  display: flex;
  align-items: center;
  gap: var(--space-4);
}

.kr-toast--welcome .kr-toast__title > .kr-toast__light {
  position: static;
  flex: none;
}

.kr-toast--welcome .kr-toast__message {
  padding-inline-start: calc(8px + var(--space-4));
}

/* The keys press 2px in sequence: 60ms stagger, 180ms each, after the plate's first 120ms. */
.kr-toast__wordmark > :first-child > * {
  animation: kr-welcome-press 180ms ease-out both;
}

.kr-toast__wordmark > :first-child > :nth-child(1) {
  animation-delay: 120ms;
}

.kr-toast__wordmark > :first-child > :nth-child(2) {
  animation-delay: 180ms;
}

.kr-toast__wordmark > :first-child > :nth-child(3) {
  animation-delay: 240ms;
}

.kr-toast__wordmark > :first-child > :nth-child(4) {
  animation-delay: 300ms;
}

.kr-toast__wordmark > :first-child > :nth-child(5) {
  animation-delay: 360ms;
}

.kr-toast__wordmark > :first-child > :nth-child(6) {
  animation-delay: 420ms;
}

@keyframes kr-welcome-press {
  0% {
    transform: translateY(0);
  }

  45% {
    transform: translateY(2px);
  }

  100% {
    transform: translateY(0);
  }
}

/* Only the ✕ pads the right: a second line never runs under it. */
.kr-toast--closes .kr-toast__title,
.kr-toast--closes .kr-toast__message {
  padding-inline-end: 24px;
}

/* The action row, aligned with the title: text at the left, the one key at the far right. */
.kr-toast__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2) var(--space-5);
  margin-block-start: var(--space-4);
}

.kr-toast--has-text .kr-toast__actions {
  justify-content: flex-start;
  margin-block-start: var(--space-1);
}

.kr-toast__text:not(:last-child) {
  margin-inline-end: auto;
}

/* Quiet text: 12/16 weight 500, text.secondary, underlined at 45%, a 28px target whose text lines up
   with the title (the 6px of padding are pulled back). */
.kr-toast__text {
  box-sizing: border-box;
  min-block-size: 28px;
  margin-inline-start: calc(var(--space-3) * -1);
  padding: 0 var(--space-3);
  border: 0;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--text-secondary);
  font: 500 12px/16px var(--font-ui);
  text-decoration: underline;
  text-decoration-color: color-mix(in srgb, var(--text-secondary) 45%, transparent);
  text-underline-offset: 3px;
  cursor: pointer;
  transition:
    color var(--duration-fast) var(--ease-out),
    transform 120ms var(--ease-out-strong);
}

.kr-toast__text:active {
  transform: scale(0.97);
}

/* The [esc] hint of a destructive confirmation (DESIGN_SPEC 3.7): a 24px mini cap, not focusable, at
   the left of the row, then what Esc does, in text.secondary. */
.kr-toast__hint {
  display: inline-flex;
  align-items: center;
  gap: var(--space-3);
  margin-inline-end: auto;
  color: var(--text-secondary);
  font: 400 11px/14px var(--font-ui);
}

/* The mini cap is the system's sm cap (32px) drawn at 24px: zoom scales its box and its legend, and
   the legend is set back to 10px (13.333 × 0.75), the sm cap's own. At 20px, with the legend scaled
   down to 6px, it was hard to see (point 19, 2026-12-13). */
.kr-toast__esc {
  --keycap-legend-size: 13.333px;

  display: inline-flex;
  zoom: 0.75;
  pointer-events: none;
}

/* Hold to discard (Jornada 11): the face fills from the bottom over 600ms linear; letting go early
   snaps back in 200ms. */
.kr-toast__primary--hold::after {
  content: '';
  position: absolute;
  inset: 5% 8% 22%;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--text-on-color) 34%, transparent);
  clip-path: inset(100% 0 0 0);
  pointer-events: none;
  transition: clip-path 200ms var(--ease-out-strong);
}

.kr-toast__primary--hold.is-holding::after {
  clip-path: inset(0 0 0 0);
  transition: clip-path 600ms linear;
}

/* The ✕, alone in the top-right corner: 28×28 at top 7, right 8, its glyph 14px. */
.kr-toast__close {
  position: absolute;
  inset-block-start: 7px;
  inset-inline-end: var(--space-4);
}

.kr-toast .kr-toast__close svg {
  inline-size: 14px;
  block-size: 14px;
}

@media (hover: hover) and (pointer: fine) {
  .kr-toast__text:hover {
    color: var(--text-primary);
  }
}

@keyframes kr-toast-in {
  from {
    opacity: 0;
    transform: translateY(var(--shift-toast));
  }
}

@keyframes kr-toast-light-on {
  from {
    border-color: var(--kr-toast-light-off-rim);
    background-color: var(--kr-toast-light-off-fill);
    box-shadow: none;
  }
}

@keyframes kr-toast-fault {
  0%,
  33%,
  66% {
    opacity: 1;
  }

  16%,
  50%,
  83% {
    opacity: 0.25;
  }
}

/* DESIGN_SPEC 6: no slide, a 120ms fade; the light on at once, no blink. (--shift-toast is 0 there.) */
@media (prefers-reduced-motion: reduce) {
  .kr-toast {
    animation-duration: var(--duration-fade);
    animation-timing-function: linear;
  }

  .kr-toast__light,
  .kr-toast--danger .kr-toast__light,
  .kr-toast__wordmark > :first-child > * {
    animation: none;
  }

  .kr-toast__text {
    transition: none;
  }
}

/* Windows High Contrast turns backgrounds into the canvas colour: the plate gets a border where its
   shadow was, and the light keeps a system colour (lit: Highlight; off: a ring on the canvas). */
@media (forced-colors: active) {
  .kr-toast {
    border: 1px solid CanvasText;
  }

  .kr-toast__light,
  .kr-toast--danger .kr-toast__light {
    border-color: CanvasText;
    background: Canvas;
    box-shadow: none;
    forced-color-adjust: none;
    animation: none;
  }

  .kr-toast--success .kr-toast__light,
  .kr-toast--warning .kr-toast__light,
  .kr-toast--danger .kr-toast__light {
    border-color: Highlight;
    background: Highlight;
  }

  .kr-toast__text {
    color: LinkText;
  }
}
</style>
