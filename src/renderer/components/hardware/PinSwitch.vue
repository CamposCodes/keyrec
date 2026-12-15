<!--
  PinSwitch (UI-03b): the on/off control of the hardware set (DESIGN_SPEC 3.5). Since 2026-12-06 it
  is the side lever (V3): the knurled aluminium pin of the earlier switch seen from the side, turning
  about a pivot over a PBT pill base, path-traced like the keycaps and the knob. Off leans left,
  on leans right.

  The state light: a thin slit along the base, inside a hairline frame. Off it is a groove of the same
  plastic; on it is a thread of the keycap LED green with a short halo. It is part of the component
  (rendered into the lit base sprite), so every use has it by default. The side the lever leans to is
  the second sign, so the state never rests on color alone, and aria-checked carries it to assistive
  technology. A disabled switch keeps its light out, even when its stored value is on.

  <PinSwitch v-model="micOn" label="Microphone" />
  <PinSwitch v-model="systemOn" size="md" label="System audio" />

  v-model     on or off
  label       the accessible name, which is also the text of the row it sits in: translate it where
              the view is. Required, so that a switch is never nameless. A view can pass
              aria-labelledby as well, and it wins
  size        sm (the rows of Idle and Settings): a 36x30 box, 32px tall to the pointer; md (the
              channel columns of Sources): a 58x48 box. The sprite square (--size-pin-sm 40,
              --size-pin-md 64) overhangs the box a little, so the box is what the layout sees
  disabled    native disabled: opacity .4, light out, out of the tab order
  led         the slit of light, true by default. Pass :led="false" only where a row must stay
              without it; the lever and aria-checked still carry the state

  Everything else (class, data-*, aria-describedby, listeners) falls through to the <button>.

  How it moves
    The arm rests at -/+ --pin-throw degrees and settles with the spring of the system
    (--pin-spring-duration, --ease-spring) when the state changes. A press gives --pin-preload
    degrees toward the other side at once (--duration-press). Past --pin-drag-slop of horizontal
    travel the lever follows the pointer 1:1 (the middle of the knurl stays under it), with a rubber
    band past the throw (--pin-rubber-band); on release the velocity picks the side, like the knob.
    A release without a drag toggles. The light comes on as the lever seats (--duration-fast after
    --pin-light-delay) and goes out as soon as it leaves (--duration-instant).
    Space and Enter (and assistive technology, which clicks without a pointer) flip it at once with
    no motion, and so does reduced motion. A change that comes from the owner shows at once too.
-->
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useTheme } from '../../composables/useTheme.ts'
import { VELOCITY_WINDOW_MS } from './knobMath.ts'
import { PIN_MOTION_DEFAULTS, readPinMotion, type PinMotion } from './tokens.ts'
import type { PinSize } from './types.ts'

const props = withDefaults(
  defineProps<{
    /** The accessible name: the text of the row the switch sits in. */
    label: string
    size?: PinSize
    disabled?: boolean
    /** The slit of light in the base (DESIGN_SPEC 3.5). On by default. */
    led?: boolean
  }>(),
  { size: 'sm', disabled: false, led: true },
)
const model = defineModel<boolean>({ default: false })

const { reducedMotion } = useTheme()

// From the pivot to the middle of the knurl, as a fraction of the sprite square
// (docs/design/keycaps/hw/alav-meta.json: pivot 0.6949, grip 0.2920). A drag turns the arm by the
// pointer's travel over this radius, so the knurl keeps up with the pointer.
const ROD = 0.4029
// The sprite square of each size (--size-pin-sm, --size-pin-md), for a page that has no layout.
const SPRITE_PX: Readonly<Record<PinSize, number>> = { sm: 40, md: 64 }
const DEGREES_PER_RADIAN = 180 / Math.PI
// Seconds of coast at the release velocity: a decay of .99 per millisecond, as the knob.
const COAST_S = 0.99 / (1 - 0.99) / 1000
// How far outside the box a release still counts as a tap.
const TAP_SLOP_PX = 10

const button = ref<HTMLButtonElement | null>(null)
const arm = ref<HTMLElement | null>(null)
let motion: PinMotion = PIN_MOTION_DEFAULTS
onMounted(() => {
  if (button.value !== null) motion = readPinMotion(button.value)
})

// --- Changes with no motion -------------------------------------------------------------------
// The keyboard, assistive technology and the owner change the state at once: the arm and the light
// jump. The class goes on in the same render as the new state, and comes off two frames later, once
// the browser has drawn the change without a transition.
const still = ref(false)
let stillFrame = 0

function settleAtOnce(): void {
  still.value = true
  cancelAnimationFrame(stillFrame)
  stillFrame = requestAnimationFrame(() => {
    stillFrame = requestAnimationFrame(() => {
      stillFrame = 0
      still.value = false
    })
  })
}

onBeforeUnmount(() => {
  cancelAnimationFrame(stillFrame)
})

// The value this switch itself just asked for. Any other change of the model is the owner's.
let asked: boolean | null = null

function commit(next: boolean, animate: boolean): void {
  if (next === model.value) return
  if (!animate || reducedMotion.value) settleAtOnce()
  asked = next
  model.value = next
}

watch(model, (value) => {
  if (value !== asked) settleAtOnce()
  asked = null
})

// --- The arm under the pointer ------------------------------------------------------------------
const grabbing = ref(false)

function restingAngle(): number {
  return model.value ? motion.throwDeg : -motion.throwDeg
}

// The angle the arm shows right now, mid-spring included, so that a press or a drag picks it up
// where it is. Without a layout (jsdom) it is the resting angle.
function shownAngle(): number {
  if (arm.value === null) return restingAngle()
  const transform = getComputedStyle(arm.value).transform as string | undefined
  const values =
    /^matrix\(([^)]*)\)$/
      .exec(transform ?? '')?.[1]
      ?.split(',')
      .map(Number) ?? []
  const [a, b] = values
  if (a === undefined || b === undefined || !Number.isFinite(a) || !Number.isFinite(b)) {
    return restingAngle()
  }
  return Math.atan2(b, a) * DEGREES_PER_RADIAN
}

// The script holds the arm while the pointer does: an inline transform set through the CSSOM (the
// CSP allows that; a static style attribute it would drop). `pressed` eases into the angle as a
// key does on press; otherwise the arm follows the pointer with no delay.
function holdArm(angle: number, pressed: boolean): void {
  const element = arm.value
  if (element === null) return
  element.style.transition = pressed
    ? 'transform var(--duration-press) var(--ease-out-strong)'
    : 'none'
  element.style.transform = `rotate(${angle.toFixed(2)}deg)`
}

// Hands the arm back to the stylesheet, which springs it to the resting angle of the state.
function letGo(): void {
  arm.value?.removeAttribute('style')
}

// Past the throw the lever resists, more the further it goes.
function band(angle: number): number {
  const limit = motion.throwDeg
  const over = Math.abs(angle) - limit
  if (over <= 0) return angle
  const k = motion.rubberBand
  return Math.sign(angle) * (limit + (over * k) / (1 + (k * over) / limit))
}

interface Gesture {
  readonly id: number
  startX: number
  from: number
  dragging: boolean
  readonly degreesPerPx: number
  /** The last few [time, angle] samples of a drag, for the velocity on release. */
  readonly trail: [number, number][]
}

let gesture: Gesture | null = null
// The pointer handlers settled the last press: the click that the browser sends after it is theirs.
let pointerSettled = false

function onPointerDown(event: PointerEvent): void {
  if (props.disabled || event.button !== 0 || gesture !== null) return
  button.value?.setPointerCapture(event.pointerId)
  pointerSettled = false
  const from = shownAngle()
  const spritePx = arm.value?.offsetHeight ?? 0
  gesture = {
    id: event.pointerId,
    startX: event.clientX,
    from,
    dragging: false,
    degreesPerPx: DEGREES_PER_RADIAN / (ROD * (spritePx > 0 ? spritePx : SPRITE_PX[props.size])),
    trail: [],
  }
  // The lever gives a little toward the other side, so the press is felt before the release.
  if (!reducedMotion.value) {
    holdArm(from + (model.value ? -motion.preloadDeg : motion.preloadDeg), true)
  }
}

function onPointerMove(event: PointerEvent): void {
  if (gesture === null || event.pointerId !== gesture.id) return
  let travel = event.clientX - gesture.startX
  if (!gesture.dragging) {
    if (Math.abs(travel) < motion.dragSlopPx) return
    // The drag starts from where the arm is, with no jump.
    gesture.dragging = true
    grabbing.value = true
    gesture.startX = event.clientX
    gesture.from = shownAngle()
    travel = 0
  }
  const angle = band(gesture.from + travel * gesture.degreesPerPx)
  holdArm(angle, false)
  gesture.trail.push([event.timeStamp, angle])
  if (gesture.trail.length > 5) gesture.trail.shift()
}

// Where a released lever would come to rest: its angle plus the coast of its velocity. A pointer
// that has stood still for VELOCITY_WINDOW_MS before the release has no velocity left, as the knob:
// a slow drag that stops short of the middle springs back.
function landing(trail: readonly [number, number][], releasedAt: number): number {
  const first = trail[0]
  const last = trail[trail.length - 1]
  if (first === undefined || last === undefined) return restingAngle()
  const seconds = (last[0] - first[0]) / 1000
  const still = releasedAt - last[0] >= VELOCITY_WINDOW_MS
  const velocity = seconds > 0 && !still ? (last[1] - first[1]) / seconds : 0
  return last[1] + velocity * COAST_S
}

function releasedOver(event: PointerEvent): boolean {
  const box = button.value?.getBoundingClientRect()
  if (box === undefined) return true
  return (
    event.clientX > box.left - TAP_SLOP_PX &&
    event.clientX < box.right + TAP_SLOP_PX &&
    event.clientY > box.top - TAP_SLOP_PX &&
    event.clientY < box.bottom + TAP_SLOP_PX
  )
}

function finish(event: PointerEvent, completed: boolean): void {
  if (gesture === null || event.pointerId !== gesture.id) return
  const done = gesture
  gesture = null
  grabbing.value = false
  letGo()
  if (!completed) return
  pointerSettled = true
  let next = model.value
  if (done.dragging) next = landing(done.trail, event.timeStamp) > 0
  else if (releasedOver(event)) next = !next
  commit(next, true)
}

function onPointerUp(event: PointerEvent): void {
  finish(event, true)
}

function onPointerCancel(event: PointerEvent): void {
  finish(event, false)
}

function onClick(event: MouseEvent): void {
  if (props.disabled) return
  // A click without a pointer (detail 0) is Space, Enter, a screen reader or a script: at once.
  if (event.detail === 0) {
    pointerSettled = false
    commit(!model.value, false)
    return
  }
  if (pointerSettled) {
    pointerSettled = false
    return
  }
  // A click that no press of ours came before (a synthetic one): it toggles with the spring.
  commit(!model.value, true)
}
</script>

<template>
  <button
    ref="button"
    type="button"
    role="switch"
    class="pin-switch"
    :class="[
      `pin-switch--${size}`,
      {
        'pin-switch--no-led': !led,
        'pin-switch--still': still || reducedMotion,
        'pin-switch--grabbing': grabbing,
      },
    ]"
    :aria-checked="model ? 'true' : 'false'"
    :aria-label="label"
    :disabled="disabled"
    @click="onClick"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerCancel"
  >
    <span class="pin-switch__art" aria-hidden="true">
      <span class="pin-switch__swing"><span ref="arm" class="pin-switch__arm" /></span>
      <span class="pin-switch__base" />
      <span class="pin-switch__light" />
    </span>
  </button>
</template>

<style scoped>
.pin-switch {
  /* The sprite square, and the box of the control inside it: sm 36x30 from a 40px square, md 58x48
     from a 64px one (DESIGN_SPEC 3.5). The square overhangs the box a little on every side. */
  --ps-sprite: var(--size-pin-sm);
  --ps-width: 36px;
  --ps-height: 30px;
  /* How far the hit box reaches past the box, top and bottom: sm is 32px tall to the pointer. */
  --ps-hit-y: 1px;

  position: relative;
  display: inline-block;
  flex: none;
  box-sizing: border-box;
  inline-size: var(--ps-width);
  block-size: var(--ps-height);
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: calc(var(--ps-sprite) * 0.12);
  background: none;
  vertical-align: middle;
  cursor: pointer;

  /* The lever is dragged sideways: the page must not pan under it. */
  touch-action: none;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
}

.pin-switch--md {
  --ps-sprite: var(--size-pin-md);
  --ps-width: 58px;
  --ps-height: 48px;
  --ps-hit-y: 0px;
}

/* The hit box: the box itself, and at sm 1px more above and below. */
.pin-switch::before {
  content: '';
  position: absolute;
  inset: calc(var(--ps-hit-y) * -1) 0;
}

/* The sprite square, centred across the box, its top 11.3% of the square above the box (the tip of
   the pin standing upright, alav-meta.json top). */
.pin-switch__art {
  position: absolute;
  inset-block-start: calc(var(--ps-sprite) * -0.113);
  inset-inline-start: calc((var(--ps-width) - var(--ps-sprite)) / 2);
  inline-size: var(--ps-sprite);
  block-size: var(--ps-sprite);
  pointer-events: none;
}

.pin-switch__swing,
.pin-switch__arm,
.pin-switch__base,
.pin-switch__light {
  position: absolute;
  inset: 0;
  background-position: center;
  background-repeat: no-repeat;
  background-size: 100% 100%;
}

/* The turning square of the arm is clipped to the sprite square: its empty corners would otherwise
   reach past a column of Sources and widen what a scroller sees. The pin itself, at either end of
   its throw, stays well inside the square. */
.pin-switch__swing {
  overflow: clip;
}

/* The arm turns about the pivot of the sprite, off to the left and on to the right, and settles
   with the spring of the system. */
.pin-switch__arm {
  background-image: var(--pin-sprite-grip);
  filter: var(--shadow-pin-arm);
  transform: rotate(calc(var(--pin-throw) * -1deg));
  transform-origin: 50% calc(var(--pin-pivot) * 100%);
  transition: transform var(--pin-spring-duration) var(--ease-spring);
}

.pin-switch[aria-checked='true'] .pin-switch__arm {
  transform: rotate(calc(var(--pin-throw) * 1deg));
}

.pin-switch__base {
  background-image: var(--pin-sprite-base);
  filter: var(--shadow-pin);
}

/* The lit base over the base: the slit comes on as the lever seats, and goes out at once. */
.pin-switch__light {
  background-image: var(--pin-sprite-lit);
  opacity: 0;
  transition: opacity var(--duration-instant) var(--ease-out-strong);
}

.pin-switch[aria-checked='true']:not(:disabled) .pin-switch__light {
  opacity: 1;
  transition: opacity var(--duration-fast) var(--ease-out-strong) var(--pin-light-delay);
}

.pin-switch--no-led .pin-switch__light {
  display: none;
}

.pin-switch--grabbing {
  cursor: grabbing;
}

/* The keyboard, the owner and reduced motion: the arm and the light jump. */
.pin-switch--still .pin-switch__arm,
.pin-switch--still .pin-switch__light,
.pin-switch--still[aria-checked='true']:not(:disabled) .pin-switch__light {
  transition: none;
}

@media (prefers-reduced-motion: reduce) {
  .pin-switch__arm,
  .pin-switch__light,
  .pin-switch[aria-checked='true']:not(:disabled) .pin-switch__light {
    transition: none;
  }
}

.pin-switch:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}

.pin-switch:disabled {
  opacity: 0.4;
  cursor: default;
}

/* Windows High Contrast. The lever is a picture and its side is the state, so the picture stays as
   it is (the UA would otherwise adjust it); the ring takes the system color through --focus. */
@media (forced-colors: active) {
  .pin-switch__art {
    forced-color-adjust: none;
  }
}
</style>
