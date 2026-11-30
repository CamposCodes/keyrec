<!--
  PinSwitch (UI-03b): the on/off control of the hardware set (DESIGN_SPEC 3.5). A knurled aluminium
  pin that tilts in a PBT base, drawn from five path-traced frames per theme. The angle of the pin
  is the state, so there is no LED beside it. It replaces the pill Toggle of the earlier specs.

  <PinSwitch v-model="micOn" label="Microphone" />
  <PinSwitch v-model="systemOn" size="md" label="System audio" />

  v-model     on or off
  label       the accessible name, which is also the text of the row it sits in: translate it where
              the view is. Required, so that a switch is never nameless. A view can pass
              aria-labelledby as well, and it wins
  size        sm 44 (the rows of Idle and Settings) or md 64 (the channel columns of Sources). The
              sprite has transparent padding, so negative margins trim the layout box to about
              24x28 (sm) and 40x52 (md), while the button keeps its 44 or 64px of hit area
  disabled    native disabled: opacity .4, out of the tab order

  Everything else (class, data-*, aria-describedby, listeners) falls through to the <button>.

  How it moves
    A click or a tap flips the state at once and walks the frames, one every --pin-frame-step
    (30ms): frame 0 is off (the pin lies well down), frame 4 is on (it stands and leans up). A
    vertical flick of --pin-flick-threshold (10px) while the pointer is down sets the state
    directly, up for on and down for off, and the release after it toggles nothing. Space and
    Enter (and assistive technology, which clicks without a pointer) flip it with no animation, and
    so does reduced motion. A click during a walk turns the pin around from the frame it shows.
    The state belongs to the owner: a change that comes from outside shows at once, with no walk.

  Which sprite set: --pin-sprite-0..4 are theme tokens (the light base, the dark base), so the base
  follows the theme and the OS with no script. All five frames are layers of one background, only
  the current one sized, so that every frame is loaded before the first walk needs it.
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useTheme } from '../../composables/useTheme.ts'
import { PIN_MOTION_DEFAULTS, readPinMotion, type PinMotion } from './tokens.ts'
import type { PinSize } from './types.ts'

const props = withDefaults(
  defineProps<{
    /** The accessible name: the text of the row the switch sits in. */
    label: string
    size?: PinSize
    disabled?: boolean
  }>(),
  { size: 'sm', disabled: false },
)
const model = defineModel<boolean>({ default: false })

const { reducedMotion } = useTheme()

const FRAME_OFF = 0
const FRAME_ON = 4

const button = ref<HTMLButtonElement | null>(null)
let motion: PinMotion = PIN_MOTION_DEFAULTS
onMounted(() => {
  if (button.value !== null) motion = readPinMotion(button.value)
})

// The pin rests on the frame of the model. A walk to the other one shows its frames meanwhile.
const resting = computed(() => (model.value ? FRAME_ON : FRAME_OFF))
const walking = ref<number | null>(null)
const frame = computed(() => walking.value ?? resting.value)

let timer: ReturnType<typeof setTimeout> | undefined
// The frame that the running walk goes to; null when none runs.
let destination: number | null = null

function stopWalk(): void {
  if (timer !== undefined) {
    clearTimeout(timer)
    timer = undefined
  }
  destination = null
  walking.value = null
}

// The state as the user last asked for it: where a running walk is going, else the model's. The
// model of a parent that has not re-rendered yet still holds the old value for a moment.
function isOn(): boolean {
  return destination === null ? model.value : destination === FRAME_ON
}

// The first frame shows at once, the next ones follow every --pin-frame-step. On arrival the walk
// hands over to the resting frame, which is the model's. An owner that kept the old value, because
// it refused the change, gets its pin back.
function walk(from: number, target: number): void {
  stopWalk()
  if (reducedMotion.value || from === target) return
  const direction = target > from ? 1 : -1
  let current = from
  destination = target
  const step = (): void => {
    current += direction
    if (current === target) {
      stopWalk()
      return
    }
    walking.value = current
    timer = setTimeout(step, motion.frameStepMs)
  }
  step()
}

function commit(next: boolean, animate: boolean): void {
  if (next === isOn()) return
  // Where the pin is now, before the model moves its resting frame.
  const from = frame.value
  model.value = next
  if (animate) walk(from, next ? FRAME_ON : FRAME_OFF)
  else stopWalk()
}

// The owner changed the value (a setting that was loaded, a machine event): no walk, unless it is
// the very change that a walk is already showing.
watch(model, () => {
  if (destination !== null && destination !== resting.value) stopWalk()
})

onBeforeUnmount(stopWalk)

// A press that starts on the pin and travels up or down by the flick threshold sets the state by
// itself (up is on, down is off). The click that ends such a gesture must not toggle it again.
let gesture: { readonly id: number; readonly startY: number } | null = null
let flicked = false

function onPointerDown(event: PointerEvent): void {
  if (props.disabled || event.button !== 0 || gesture !== null) return
  gesture = { id: event.pointerId, startY: event.clientY }
  flicked = false
  button.value?.setPointerCapture(event.pointerId)
}

function onPointerMove(event: PointerEvent): void {
  if (gesture === null || event.pointerId !== gesture.id) return
  const lift = gesture.startY - event.clientY
  if (Math.abs(lift) < motion.flickPx) return
  flicked = true
  commit(lift > 0, true)
}

function onPointerEnd(event: PointerEvent): void {
  if (gesture?.id === event.pointerId) gesture = null
}

function onClick(event: MouseEvent): void {
  if (props.disabled) return
  // A click without a pointer (detail 0) is Space, Enter, a screen reader or a script: no walk.
  if (event.detail === 0) {
    flicked = false
    commit(!isOn(), false)
    return
  }
  if (flicked) {
    flicked = false
    return
  }
  commit(!isOn(), true)
}
</script>

<template>
  <button
    ref="button"
    type="button"
    role="switch"
    class="pin-switch"
    :class="`pin-switch--${size}`"
    :aria-checked="model ? 'true' : 'false'"
    :aria-label="label"
    :disabled="disabled"
    :data-frame="frame"
    @click="onClick"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerEnd"
    @pointercancel="onPointerEnd"
  >
    <span class="pin-switch__pin" aria-hidden="true" />
  </button>
</template>

<style scoped>
.pin-switch {
  /* The sprite is a square with transparent padding. The margins trim the layout box to what is
     drawn: sm 44 -> 24x28, md 64 -> 40x52 (DESIGN_SPEC 3.5). The button keeps the whole square as
     its hit area. */
  --ps-size: var(--size-pin-sm);
  --ps-trim-x: 10px;
  --ps-trim-y: 8px;

  position: relative;
  display: inline-block;
  flex: none;
  box-sizing: border-box;
  inline-size: var(--ps-size);
  block-size: var(--ps-size);
  margin: calc(var(--ps-trim-y) * -1) calc(var(--ps-trim-x) * -1);
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: none;
  cursor: pointer;

  /* The flick is a vertical drag: the page must not scroll under it. */
  touch-action: none;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
}

.pin-switch--md {
  --ps-size: var(--size-pin-md);
  --ps-trim-x: 12px;
  --ps-trim-y: 6px;
}

/* The five frames are the layers of one background, and only the current one has a size. The
   others stay loaded, so a walk never waits for an image. The sprites are theme tokens: the light
   base, or the dark base inside data-theme="dark" and under an OS that prefers dark. */
.pin-switch__pin {
  position: absolute;
  inset: 0;
  background-image:
    var(--pin-sprite-0), var(--pin-sprite-1), var(--pin-sprite-2), var(--pin-sprite-3),
    var(--pin-sprite-4);
  background-repeat: no-repeat;
  background-position: center;
  background-size:
    0 0,
    0 0,
    0 0,
    0 0,
    0 0;
  filter: var(--shadow-pin);
  pointer-events: none;
}

.pin-switch[data-frame='0'] .pin-switch__pin {
  background-size:
    100% 100%,
    0 0,
    0 0,
    0 0,
    0 0;
}

.pin-switch[data-frame='1'] .pin-switch__pin {
  background-size:
    0 0,
    100% 100%,
    0 0,
    0 0,
    0 0;
}

.pin-switch[data-frame='2'] .pin-switch__pin {
  background-size:
    0 0,
    0 0,
    100% 100%,
    0 0,
    0 0;
}

.pin-switch[data-frame='3'] .pin-switch__pin {
  background-size:
    0 0,
    0 0,
    0 0,
    100% 100%,
    0 0;
}

.pin-switch[data-frame='4'] .pin-switch__pin {
  background-size:
    0 0,
    0 0,
    0 0,
    0 0,
    100% 100%;
}

/* The ring hugs the pin: 6px inside the square of the sprite (DESIGN_SPEC 3.5). */
.pin-switch:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: -6px;
}

.pin-switch:disabled {
  opacity: 0.4;
  cursor: default;
}

/* Windows High Contrast. The pin is a picture and the angle of the pin is the state, so the picture
   stays as it is (the UA would otherwise adjust it); the ring takes the system color through the
   --focus token. */
@media (forced-colors: active) {
  .pin-switch__pin {
    forced-color-adjust: none;
  }
}
</style>
