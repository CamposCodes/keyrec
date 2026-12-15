<!--
  Knob (UI-03b): the crista knob, for a choice between 3 or 4 fixed values (DESIGN_SPEC 3.10). A fin
  knob in dark PBT with a light line on top, drawn from one sprite sheet of 31 frames. The body
  itself turns: the two frames nearest to its angle are cross-faded. Around it sit a dot and a label
  for every value.

  <Knob v-model="theme" :options="themes" label="Theme" />
  <Knob v-model="format" :options="formats" size="lg" label="Export format" />

  v-model     the value of the chosen option (a string or a number, whatever the options hold)
  options     the values, in order, each with the label that is printed beside its detent:
              [{ value: 'system', label: 'Auto' }, { value: 'light', label: 'Light' }, ...].
              Labels come from the caller, so translate them where the view is. 3 values sweep 140
              degrees and 4 values 200
  label       the accessible name of the slider ("Theme"). Required
  size        md 52 (Settings) or lg 56 (Done). The control box is size + 56 tall and as wide as its
              container: the labels sit outside the dial, so give it room (150px for two knobs side
              by side in the 328px of a panel)
  disabled    opacity .4, out of the tab order, and nothing turns it

  Semantics: the dial is role="slider" with aria-valuemin 0, aria-valuemax (the last index),
  aria-valuenow (the index) and aria-valuetext (the label of the value). The labels are real buttons
  for assistive technology and for the pointer (a click on one goes to its value; the current one
  says aria-current), kept out of the tab order: the dial is the one tab stop. A class or a data-*
  attribute falls through to the root box that holds the dial, the dots and the labels.

  How it moves (DESIGN_SPEC 3.10; the same as design-system/gerador-hardware/hwkit.py)
    Drag: 1:1 with pointer capture, --knob-drag-per-detent (36px) of travel per value, to the right
    or up for clockwise. Past the first and the last value it rubber-bands (o * k / (1 + k * |o|),
    k = --knob-rubber-band). On release the velocity is projected to a detent, and a critically
    damped spring of period --knob-spring-period (0.3s) settles there. A grab in mid-flight takes
    over from the current angle. A click without a drag steps to the next value (the last wraps to
    the first): the one after the value that the dial shows, which for a dial grabbed in mid-flight
    is the one it was heading for, so that two quick clicks are two steps. A click on a label goes
    to its value. Press: scale(.97) over 120ms.
    Arrow keys, Home and End change the value at once. Reduced motion makes every change instant.
    The value is committed as soon as it is chosen (the release, the click, the key), while the dial
    is still turning. While the pointer drags, the labels and aria-valuenow follow the nearest
    detent. The model belongs to the owner: a value that comes from outside shows at once, with no
    spring, and a dial whose owner kept the old value turns back to it.
-->
<script setup lang="ts" generic="T extends string | number">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useTheme } from '../../composables/useTheme.ts'
import {
  angleAt,
  blendAt,
  clamp,
  criticallyDamped,
  detentStyle,
  framePercent,
  hasSettled,
  nextDetent,
  projectDetent,
  releaseVelocity,
  resist,
  type VelocitySample,
} from './knobMath.ts'
import { KNOB_MOTION_DEFAULTS, readKnobMotion, type KnobMotion } from './tokens.ts'
import type { KnobOption, KnobSize } from './types.ts'

const props = withDefaults(
  defineProps<{
    options: readonly KnobOption<T>[]
    /** The accessible name of the slider. */
    label: string
    size?: KnobSize
    disabled?: boolean
  }>(),
  { size: 'md', disabled: false },
)
const model = defineModel<T>({ required: true })

const { reducedMotion } = useTheme()

const root = ref<HTMLElement | null>(null)
const dial = ref<HTMLElement | null>(null)

const motion = shallowRef<KnobMotion>(KNOB_MOTION_DEFAULTS)
onMounted(() => {
  if (root.value !== null) motion.value = readKnobMotion(root.value)
})

const count = computed(() => props.options.length)
const lastIndex = computed(() => Math.max(0, count.value - 1))
// The detent of the model. A value that is none of the options reads as the first.
const modelIndex = computed(() =>
  Math.max(
    0,
    props.options.findIndex((option) => option.value === model.value),
  ),
)

// Where the dial is, in detents: a fraction between two values, and out of range while it
// rubber-bands or swings past a detent on its spring.
const position = ref(modelIndex.value)
// The pointer is down on the dial, and whether it has travelled enough to be a drag.
const grabbing = ref(false)
const dragging = ref(false)

// What the labels and the accessible value say. Under a drag they follow the dial, so the user sees
// and hears the value that a release would choose. At any other time it is the model's, which the
// dial reaches a moment later when a spring is still turning it.
const shownIndex = computed(() =>
  dragging.value ? clamp(Math.round(position.value), 0, lastIndex.value) : modelIndex.value,
)
const shownLabel = computed(() => props.options[shownIndex.value]?.label ?? '')

// The two frames that draw the dial, and the opacity of the upper one.
const blend = computed(() =>
  blendAt(angleAt(position.value, count.value, motion.value), motion.value),
)
const percent = (frame: number): string =>
  `${String(Number(framePercent(frame, motion.value).toFixed(4)))}% 0`
const lowerStyle = computed(() => ({ backgroundPosition: percent(blend.value.lower) }))
const upperStyle = computed(() => ({
  backgroundPosition: percent(blend.value.upper),
  opacity: blend.value.mix.toFixed(3),
}))

// Where the dot and the label of each detent sit (custom properties; the distances are in the CSS).
const places = computed(() =>
  props.options.map((_, index) => detentStyle(index, count.value, motion.value)),
)

// ---------------------------------------------------------------------------------------------
// the spring
// ---------------------------------------------------------------------------------------------

let frameHandle: number | undefined
// The detent that the running spring goes to; null when none runs.
let springTarget: number | null = null

function stopSpring(): void {
  if (frameHandle !== undefined) {
    cancelAnimationFrame(frameHandle)
    frameHandle = undefined
  }
  springTarget = null
}

function snapTo(index: number): void {
  stopSpring()
  position.value = index
}

// Turns the dial from where it is to `target`, on a critically damped spring that starts with
// `velocity` (detents per second). Reduced motion puts it there at once. Once it has settled, an
// owner that did not take the value gets its dial back.
function spring(target: number, velocity: number): void {
  stopSpring()
  if (reducedMotion.value) {
    position.value = target
    return
  }
  springTarget = target
  const sample = criticallyDamped(position.value, velocity, target, motion.value.springPeriodMs)
  const started = performance.now()
  const frame = (timestamp: number): void => {
    const state = sample(timestamp - started)
    if (hasSettled(state, target)) {
      frameHandle = undefined
      springTarget = null
      position.value = target
      if (modelIndex.value !== target) spring(modelIndex.value, 0)
      return
    }
    position.value = state.position
    frameHandle = requestAnimationFrame(frame)
  }
  frameHandle = requestAnimationFrame(frame)
}

function commit(index: number): void {
  const option = props.options[index]
  if (option !== undefined && option.value !== model.value) model.value = option.value
}

/** Chooses a detent: the value is committed now and the dial turns to it. */
function settleOn(index: number, velocity = 0): void {
  const target = clamp(index, 0, lastIndex.value)
  commit(target)
  spring(target, velocity)
}

// The owner changed the value, or the options: show it at once, unless a spring is already going
// to it, or the user has the dial in hand (the release decides then).
watch([modelIndex, count], ([index]) => {
  if (grabbing.value || springTarget === index) return
  snapTo(index)
})

// ---------------------------------------------------------------------------------------------
// the pointer
// ---------------------------------------------------------------------------------------------

// Travel under this many px is a press, not a drag.
const DRAG_SLOP_PX = 4
// The last positions of a drag, for the speed of the release.
const SAMPLES_KEPT = 5

interface Gesture {
  readonly id: number
  readonly x: number
  readonly y: number
  /** The position of the dial when it was grabbed, which may be mid-flight. */
  readonly from: number
  /** The detent that a spring was heading for when the dial was grabbed, or null at rest. */
  readonly heading: number | null
  moved: boolean
  readonly samples: VelocitySample[]
}
let gesture: Gesture | null = null

onBeforeUnmount(() => {
  stopSpring()
  gesture = null
})

function onPointerDown(event: PointerEvent): void {
  if (props.disabled || event.button !== 0 || gesture !== null) return
  // A grab in mid-flight takes over from the current angle, and remembers where the dial was going.
  const heading = springTarget
  stopSpring()
  gesture = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    from: position.value,
    heading,
    moved: false,
    samples: [{ at: performance.now(), position: position.value }],
  }
  grabbing.value = true
  dial.value?.setPointerCapture(event.pointerId)
}

function onPointerMove(event: PointerEvent): void {
  if (gesture === null || event.pointerId !== gesture.id) return
  // To the right and up turn the dial clockwise.
  const travel = event.clientX - gesture.x - (event.clientY - gesture.y)
  if (!gesture.moved && Math.abs(travel) <= DRAG_SLOP_PX) return
  gesture.moved = true
  dragging.value = true
  position.value = resist(
    gesture.from + travel / motion.value.dragPerDetentPx,
    count.value,
    motion.value.rubberBand,
  )
  gesture.samples.push({ at: performance.now(), position: position.value })
  if (gesture.samples.length > SAMPLES_KEPT) gesture.samples.shift()
}

function release(event: PointerEvent, cancelled: boolean): void {
  const ended = gesture
  if (ended === null || event.pointerId !== ended.id) return
  gesture = null
  grabbing.value = false
  dragging.value = false
  if (ended.moved) {
    const velocity = releaseVelocity(ended.samples, performance.now())
    settleOn(projectDetent(position.value, velocity, count.value), velocity)
  } else if (cancelled) {
    // The system took the press away (a touch that turned into a scroll): finish where it was going.
    settleOn(ended.heading ?? Math.round(position.value))
  } else {
    // A click without a drag steps to the next value: the one after the value that the dial shows,
    // which for a dial grabbed in mid-flight is the one it was heading for, so that two quick clicks
    // are two steps, wherever the first one had got to.
    settleOn(nextDetent(ended.heading ?? position.value, count.value))
  }
}

const onPointerUp = (event: PointerEvent): void => {
  release(event, false)
}
const onPointerCancel = (event: PointerEvent): void => {
  release(event, true)
}

// ---------------------------------------------------------------------------------------------
// the keyboard and the labels
// ---------------------------------------------------------------------------------------------

const KEY_STEPS: Readonly<Record<string, number>> = {
  ArrowUp: 1,
  ArrowRight: 1,
  ArrowDown: -1,
  ArrowLeft: -1,
}

function onKeydown(event: KeyboardEvent): void {
  // Not while the pointer has the dial, and not a shortcut of the browser or the system.
  if (props.disabled || gesture !== null || event.ctrlKey || event.metaKey || event.altKey) return
  const current = springTarget ?? modelIndex.value
  const step = KEY_STEPS[event.key]
  let target: number
  if (event.key === 'Home') target = 0
  else if (event.key === 'End') target = lastIndex.value
  else if (step !== undefined) target = clamp(current + step, 0, lastIndex.value)
  else return
  event.preventDefault()
  // Instant, with no spring.
  snapTo(target)
  commit(target)
}

function onLabelClick(index: number): void {
  if (props.disabled) return
  settleOn(index)
  // The label is a shortcut to the slider: the arrow keys work from here on.
  dial.value?.focus({ preventScroll: true })
}
</script>

<template>
  <div
    ref="root"
    class="knob"
    :class="[`knob--${size}`, { 'knob--disabled': disabled, 'knob--grabbing': grabbing }]"
  >
    <div
      ref="dial"
      class="knob__dial"
      role="slider"
      :tabindex="disabled ? undefined : 0"
      :aria-label="label"
      aria-valuemin="0"
      :aria-valuemax="lastIndex"
      :aria-valuenow="shownIndex"
      :aria-valuetext="shownLabel"
      :aria-disabled="disabled ? 'true' : undefined"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerCancel"
      @keydown="onKeydown"
    >
      <span class="knob__frame" :style="lowerStyle" />
      <span class="knob__frame" :style="upperStyle" />
    </div>
    <template v-for="(option, index) in options" :key="index">
      <span class="knob__tick" :style="places[index]" aria-hidden="true" />
      <button
        type="button"
        class="knob__label"
        :class="{ 'is-current': index === shownIndex }"
        tabindex="-1"
        :disabled="disabled"
        :aria-current="index === shownIndex ? 'true' : undefined"
        :style="places[index]"
        @click="onLabelClick(index)"
      >
        {{ option.label }}
      </button>
    </template>
  </div>
</template>

<style scoped>
.knob {
  /* The dial, and the control box around it: size + 56px tall (DESIGN_SPEC 3.10). The center of the
     dial sits a little below the middle of the box, so that the label above it has room. */
  --kn-size: var(--size-knob);
  --kn-cy: 54%;

  /* Press: scale(.97) over 120ms (DESIGN_SPEC 3.10). tokens.css has no token for these two. */
  --kn-press-scale: 0.97;
  --kn-press-duration: 120ms;

  position: relative;
  display: block;
  box-sizing: border-box;
  inline-size: 100%;
  block-size: calc(var(--kn-size) + 56px);
  color: var(--text-secondary);
  user-select: none;
}

.knob--lg {
  --kn-size: var(--size-knob-lg);
}

/* ===== the dial: a circle that takes the pointer; the frames overflow it ===== */
.knob__dial {
  position: absolute;
  top: var(--kn-cy);
  left: 50%;
  inline-size: var(--kn-size);
  block-size: var(--kn-size);
  margin: calc(var(--kn-size) / -2) 0 0 calc(var(--kn-size) / -2);
  border-radius: 50%;
  cursor: grab;

  /* The drag is the gesture: the page must not scroll under it. */
  touch-action: none;
  -webkit-tap-highlight-color: transparent;
  filter: var(--shadow-knob);
  transition: transform var(--kn-press-duration) var(--ease-out-strong);
}

.knob--grabbing .knob__dial {
  cursor: grabbing;
  transform: scale(var(--kn-press-scale));
}

.knob__dial:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 8px;
}

/* One sheet of --knob-frames frames side by side. Each frame has padding around the body (the
   shadow lives there), hence the 14% that the layer reaches beyond the dial. The position that
   shows a frame is set from script, as a custom value of the style binding. */
.knob__frame {
  position: absolute;
  inset: -14%;
  background-image: var(--knob-sprite-crista);
  background-repeat: no-repeat;
  background-size: calc(var(--knob-frames) * 100%) 100%;
  pointer-events: none;
}

/* ===== the detents: a 3px dot (55%) and a label around the dial ===== */
.knob__tick {
  position: absolute;
  top: calc(var(--kn-cy) + var(--ky) * (var(--kn-size) / 2 + 7px));
  left: calc(50% + var(--kx) * (var(--kn-size) / 2 + 7px));
  inline-size: 3px;
  block-size: 3px;
  border-radius: 50%;
  background: currentcolor;
  opacity: 0.55;
  transform: translate(-50%, -50%);
  pointer-events: none;
}

.knob__label {
  position: absolute;
  top: calc(var(--kn-cy) + var(--ky) * (var(--kn-size) / 2 + 11px));
  left: calc(50% + var(--kx) * (var(--kn-size) / 2 + 11px));
  box-sizing: border-box;
  min-block-size: 24px;
  margin: 0;
  padding: 5px 3px;
  border: 0;
  background: none;
  color: var(--text-secondary);
  font: 400 11px/13px var(--font-ui);
  letter-spacing: 0;
  white-space: nowrap;
  cursor: pointer;
  transform: translate(var(--tx), var(--ty));
}

.knob__label.is-current {
  color: var(--text-primary);
  font-weight: 600;
}

.knob__label:focus-visible {
  outline: 2px solid var(--focus-ring);
  border-radius: 4px;
}

@media (hover: hover) and (pointer: fine) {
  .knob__label:where(:hover:not(:disabled)) {
    color: var(--text-primary);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
}

/* ===== disabled ===== */
.knob--disabled {
  opacity: 0.4;
}

.knob--disabled .knob__dial,
.knob--disabled .knob__label {
  cursor: default;
}

/* ===== accessibility ===== */

/* DESIGN_SPEC 6 and 3.10: every change is instant, the press included. */
@media (prefers-reduced-motion: reduce) {
  .knob__dial {
    transition: none;
  }
}

/* Windows High Contrast. The dial is a picture and its angle is the value, so it stays as it is.
   The labels take the system colors through the text tokens; the dots would lose their fill to the
   palette, so they name one. */
@media (forced-colors: active) {
  .knob__frame {
    forced-color-adjust: none;
  }

  .knob__tick {
    forced-color-adjust: none;
    background: CanvasText;
  }

  .knob--disabled .knob__label {
    color: GrayText;
  }
}
</style>
