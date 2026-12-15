<!--
  Keycap (UI-03): the brand. Every primary action is a physical key (DESIGN_SPEC 1, 2.7, 3.1).

  <Keycap variant="red-rec" size="lg" aria-label="Start recording" @click="start">rec</Keycap>

  Props
    variant     neutral | red-rec | blue-glass | orange | green | amber (status only) | green-glass
                (the OK cap, 2026-12-08: a state, never an action; use it with `decorative` inside an
                element that names the state, like the downloaded model of Settings)
    size        sm 32 | act 36 | md 40 | lg 56 | wide (40 tall, width follows the legend, min 64,
                padding 14). `act` (v1.6) is the footer action cap with a long legend (CONTINUE, RETRY,
                SAVE, COPY, NEW REC) and the mode caps of Sources: min width 88, padding 12, legend
                11px / 400 / .08em
    wide        gives sm or lg the same width rule: the [GET] cap of a model row is "sm wide"
    compact     the 30px sm cap of the recording pill (DESIGN_SPEC 4.4)
    active      latched, like a selected source: down 2px with a green LED. Setting it (true or
                false) makes the cap a toggle, so it also says aria-pressed; on role="radio" it says
                aria-checked and on role="tab" aria-selected. Leave it unset for a plain button
    pressed     draws the momentary press without touching the pointer: a hotkey flash, the
                countdown digit. Visual only
    lit         red-rec only: the recording light. The whole cap glows and breathes
    led         true or false forces the LED. Unset, a latched cap shows its green LED and a red-rec
                cap shows none (the Wordmark's C sets it)
    decorative  a <span aria-hidden> that cannot be focused or clicked: the Wordmark's caps
    disabled    native disabled: 45% opacity, desaturated, out of the tab order. blue-glass stays the
                same blue at 45%, with no glow and no lift (DESIGN_SPEC 3.1, every CONTINUE)

  The legend is the default slot: lowercase Sora, or an icon (16px). A legend that is only a glyph
  (■, ii, an icon) needs an aria-label. Everything else (aria-label, data-*, class, role, tabindex,
  listeners) falls through to the <button>.

  Hooks for a view (custom properties, set on the cap or on any ancestor)
    --keycap-legend-size       font size of the legend, for the 28px countdown digit
    --keycap-legend-tracking   letter spacing of the legend

  How it moves (DESIGN_SPEC 2.7 and 2.8, emil-design-eng)
    The <button> is a stable hit box and carries the focus ring; the cap inside it moves. Moving the
    button itself would pull the hit box out from under a pointer resting on its top edge (press) or
    its bottom edge (hover): the cap would flicker, or the click would be lost.
    Press: translateY(2px) over 90ms --ease-out-strong, the contact shadow tightens. Release: 200ms
    --ease-spring, a barely visible overshoot. Hover: 1px lift on a fine pointer only. All of it is
    a CSS transition, so a press that is let go half way turns around from where it is. The
    tokens turn the travel off and the timings into 120ms linear under prefers-reduced-motion.
    Every filter list starts with --kc-edge-filter (the keycap-edge contour of a neutral cap in the
    light theme, two drop-shadows; empty in dark) and then has the same four functions in the same
    order, so rest, hover, pressed, lit and disabled interpolate into one another.

  Hooks for a parent (custom properties on the cap)
    --kc-edge-filter           var(--keycap-edge-filter-none) leaves the contour out (the Wordmark)
    --kc-halo, --kc-halo-glow  the two colours of the lit halo (the Wordmark's C halves it in light)
-->
<script setup lang="ts">
import { computed, ref, useAttrs } from 'vue'
import type { KeycapSize, KeycapVariant } from './types.ts'

const props = withDefaults(
  defineProps<{
    variant?: KeycapVariant
    size?: KeycapSize
    wide?: boolean
    compact?: boolean
    active?: boolean
    pressed?: boolean
    lit?: boolean
    led?: boolean
    disabled?: boolean
    decorative?: boolean
    type?: 'button' | 'submit' | 'reset'
  }>(),
  {
    variant: 'neutral',
    size: 'md',
    wide: false,
    compact: false,
    // `undefined` on purpose: Vue would cast an absent Boolean prop to false, and "not a toggle"
    // has to stay different from "a toggle that is off".
    active: undefined,
    pressed: false,
    lit: false,
    led: undefined,
    disabled: false,
    decorative: false,
    type: 'button',
  },
)

const attrs = useAttrs()

// What a latched cap says about itself depends on what it is: a toggle button is "pressed", a
// radio is "checked", a tab is "selected" (aria-pressed is not allowed on a radio or a tab).
function latchAttribute(role: unknown): 'aria-pressed' | 'aria-checked' | 'aria-selected' {
  if (role === 'radio') return 'aria-checked'
  if (role === 'tab') return 'aria-selected'
  return 'aria-pressed'
}

function latchAttributes(): Record<string, string> {
  if (props.active === undefined || props.decorative) return {}
  return { [latchAttribute(attrs.role)]: String(props.active) }
}

// A pointer press is the :active state of the button. A key press is drawn the same way (Space
// and Enter, DESIGN_SPEC 6), and the flag also covers Enter, which Chromium does not turn into
// :active.
const keyHeld = ref(false)
const PRESS_KEYS: ReadonlySet<string> = new Set([' ', 'Enter'])

function onKeydown(event: KeyboardEvent): void {
  if (PRESS_KEYS.has(event.key)) keyHeld.value = true
}

function onKeyup(event: KeyboardEvent): void {
  if (PRESS_KEYS.has(event.key)) keyHeld.value = false
}

function onBlur(): void {
  keyHeld.value = false
}

const isLit = computed(() => props.lit && props.variant === 'red-rec')

// A latched cap shows its green LED; the red cap has none, because its light is the whole cap.
const showLed = computed(() => props.led ?? (props.active === true && props.variant !== 'red-rec'))

const classes = computed(() => [
  'keycap',
  `keycap--${props.size === 'wide' ? 'md' : props.size}`,
  `keycap--${props.variant}`,
  {
    'keycap--wide': props.wide || props.size === 'wide',
    'keycap--compact': props.compact && props.size === 'sm',
    'keycap--active': props.active === true,
    'keycap--pressed': props.pressed || keyHeld.value,
    'keycap--lit': isLit.value,
    'keycap--static': props.decorative,
  },
])
</script>

<template>
  <component
    :is="decorative ? 'span' : 'button'"
    :type="decorative ? undefined : type"
    :disabled="decorative ? undefined : disabled"
    :aria-hidden="decorative ? 'true' : undefined"
    :class="classes"
    v-bind="latchAttributes()"
    @keydown="onKeydown"
    @keyup="onKeyup"
    @blur="onBlur"
  >
    <span class="keycap__cap">
      <span class="keycap__legend"><slot /></span>
      <span v-if="showLed" class="keycap__led" aria-hidden="true" />
    </span>
  </component>
</template>

<style scoped>
.keycap {
  /* The whole cap, wall included: every other length derives from it. */
  --kc-h: var(--size-keycap-md);
  --kc-pad-x: calc(var(--kc-h) * var(--keycap-pad-x-ratio));
  --kc-sprite: var(--keycap-sprite-neutral);
  --kc-ink: var(--keycap-neutral-legend);
  --kc-glow: var(--keycap-neutral-glow);
  /* The 1px contour of a neutral cap in light (keycap-edge, 3.6:1 on the panel, DESIGN_SPEC 3.1). */
  --kc-edge-filter: var(--keycap-edge-filter);
  --kc-halo: var(--rec-dot);
  --kc-halo-glow: var(--rec-dot-glow);

  position: relative;
  display: inline-flex;
  flex: none;
  box-sizing: border-box;
  height: var(--kc-h);
  min-width: var(--kc-h);
  margin: 0;
  padding: 0;
  border: 0;
  /* The focus ring follows this radius; the corners of the sprite are about a quarter of the height. */
  border-radius: calc(var(--kc-h) * 0.24);
  background: none;
  color: var(--kc-ink);
  font: var(--type-keycap);
  letter-spacing: var(--type-keycap-tracking);
  text-transform: var(--type-keycap-transform);
  cursor: pointer;
  user-select: none;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}

/* The pill and the header are drag regions; a cap inside them still has to be clickable. A
   decorative cap (the Wordmark's) declares nothing: it is a picture, and a press on it grabs the
   window. It cannot say `none` instead: Chromium computes an explicit `none` as `no-drag`. */
.keycap:not(.keycap--static) {
  -webkit-app-region: no-drag;
}

/* ===== sizes (DESIGN_SPEC 3.1) ===== */
.keycap--sm {
  --kc-h: var(--size-keycap-sm);

  font-weight: var(--type-keycap-sm-weight);
}

.keycap--compact {
  --kc-h: 30px;
}

/* `act` (DESIGN_SPEC 3.1, v1.6): 36px (9 steps of 4pt), min width 88, padding 12, legend 11px/400,
   tracking .08em. tokens.json has no size token for it yet, so the numbers are the spec's. */
.keycap--act {
  --kc-h: 36px;
  --kc-pad-x: 12px;

  min-width: 88px;
  font-weight: 400;
  letter-spacing: 0.08em;
}

.keycap--lg {
  --kc-h: var(--size-keycap-lg);

  font: var(--type-keycap-lg);
  letter-spacing: var(--type-keycap-lg-tracking);
  text-transform: var(--type-keycap-lg-transform);
}

.keycap--wide {
  --kc-pad-x: 14px;

  min-width: 64px;
}

.keycap--wide.keycap--sm {
  min-width: 48px;
}

/* ===== variants (DESIGN_SPEC 2.3): the sprite, the legend ink and the glow of the dark theme ===== */
.keycap--red-rec {
  --kc-edge-filter: var(--keycap-edge-filter-none);
  --kc-sprite: var(--keycap-sprite-red-rec);
  --kc-ink: var(--keycap-red-rec-legend);
  --kc-glow: var(--keycap-red-rec-glow);
}

.keycap--blue-glass {
  --kc-edge-filter: var(--keycap-edge-filter-none);
  --kc-sprite: var(--keycap-sprite-blue-glass);
  --kc-ink: var(--keycap-blue-glass-legend);
  --kc-glow: var(--keycap-blue-glass-glow);
}

.keycap--orange {
  --kc-edge-filter: var(--keycap-edge-filter-none);
  --kc-sprite: var(--keycap-sprite-orange);
  --kc-ink: var(--keycap-orange-legend);
  --kc-glow: var(--keycap-orange-glow);
}

.keycap--green {
  --kc-edge-filter: var(--keycap-edge-filter-none);
  --kc-sprite: var(--keycap-sprite-green);
  --kc-ink: var(--keycap-green-legend);
  --kc-glow: var(--keycap-green-glow);
}

.keycap--amber {
  --kc-edge-filter: var(--keycap-edge-filter-none);
  --kc-sprite: var(--keycap-sprite-amber);
  --kc-ink: var(--keycap-amber-legend);
  --kc-glow: var(--keycap-amber-glow);
}

/* The OK cap (2026-12-08): the glass of blue-glass, tinted with the green of the meter and the LED. */
.keycap--green-glass {
  --kc-edge-filter: var(--keycap-edge-filter-none);
  --kc-sprite: var(--keycap-sprite-green-glass);
  --kc-ink: var(--keycap-green-glass-legend);
  --kc-glow: var(--keycap-green-glass-glow);
}

/* ===== the cap: a nine-sliced sprite, so a wide cap keeps its corners (DESIGN_SPEC 2.7) ===== */
.keycap__cap {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  box-sizing: border-box;
  align-items: center;
  justify-content: center;

  /* The legend is centred on the dish: the wall takes the bottom fifth of the sprite. */
  padding: 0 var(--kc-pad-x) calc(var(--kc-h) * var(--keycap-pad-bottom-ratio));

  /* The style has to be set for Chromium to paint the image, the width stays 0. */
  border: 0 solid transparent;
  border-image-source: var(--kc-sprite);
  border-image-slice: var(--keycap-slice) fill;
  border-image-width: calc(var(--kc-h) * var(--keycap-border-ratio));
  border-image-repeat: stretch;
  transform: translateY(0);

  /* saturate, brightness, drop-shadow, drop-shadow in every state: see the header. */
  filter: var(--kc-edge-filter) saturate(1) brightness(1) var(--keycap-drop-rest)
    drop-shadow(0 0 var(--keycap-glow-blur) var(--kc-glow));
  transition:
    transform var(--duration-release) var(--ease-spring),
    filter var(--duration-fast) var(--ease-out),
    opacity var(--duration-fast) var(--ease-out);
}

.keycap__legend {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  white-space: nowrap;

  /* Unset, both are invalid at computed-value time, which for these inherited properties means
     "inherit": the size and tracking of the cap itself. */
  font-size: var(--keycap-legend-size);
  letter-spacing: var(--keycap-legend-tracking);
  line-height: 1;
}

/* The face is a sprite drawn by border-image, which a contrast check cannot read: it would measure
   the white legend against the page behind the cap. The legend gets the solid bottom colour of the
   face, the background DESIGN_SPEC 6 measures it on (white on #D42B21 = 5.0:1). The sprite's dish is
   that red already, so the cap looks the same. */
.keycap--red-rec .keycap__legend {
  background-color: var(--keycap-red-rec-bottom);
}

/* Same for blue-glass, whose face tokens are translucent: an opaque deep blue close to the dish of
   blue.webp (UI-11). White on it is at least 4.7:1, the "dark tint" of DESIGN_SPEC 6. */
.keycap--blue-glass .keycap__legend {
  background-color: color-mix(in srgb, var(--focus), var(--text-on-light) 28%);
}

/* And orange (dark ink), whose sprite a check cannot read either: its opaque skirt colour. */
.keycap--orange .keycap__legend {
  background-color: var(--keycap-orange-skirt);
}

/* green-glass: the switch mount shows through the glass right under the legend, and its dark cross
   would strike the letters through. The backing is the opaque mean of the dish
   (--keycap-green-glass-dish) with a feathered edge, so it clears the cross under the letters
   without drawing a box. Dark ink on it: 6.5:1. */
.keycap--green-glass .keycap__legend {
  background-color: var(--keycap-green-glass-dish);
  box-shadow: 0 0 3px 2px var(--keycap-green-glass-dish);
}

.keycap__legend :slotted(svg) {
  flex: none;
  width: 16px;
  height: 16px;
}

/* ===== LED: the 4px green dot of a latched cap, the 5px light of the Wordmark's C ===== */
.keycap__led {
  position: absolute;
  z-index: 2;
  top: calc(var(--kc-h) * 0.14);
  right: calc(var(--kc-h) * 0.2);
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--keycap-led);
  /* The 1px rim reads the dot on the white face in light (keycap-led-rim; transparent in dark). */
  box-shadow:
    0 0 0 1px var(--keycap-led-rim),
    0 0 4px var(--keycap-led);
  pointer-events: none;
}

.keycap--red-rec .keycap__led {
  width: 5px;
  height: 5px;
  background: radial-gradient(
    circle at 45% 40%,
    var(--text-on-color) 0 30%,
    color-mix(in srgb, var(--text-on-color) 60%, var(--keycap-red-rec-dish)) 65%,
    var(--keycap-red-rec-dish)
  );
  box-shadow:
    0 0 5px var(--text-on-color),
    0 0 9px var(--rec-dot);
}

.keycap--red-rec.keycap--sm .keycap__led {
  width: 4px;
  height: 4px;
}

/* ===== states ===== */

/* Hover lifts the cap 1px and deepens its shadow. Fine pointers only: a tap shows the press, never
   the hover (DESIGN_SPEC 2.8). The :where() keeps the specificity of every state equal, so the
   order of the rules below decides. */
@media (hover: hover) and (pointer: fine) {
  .keycap:where(:hover:not(:disabled)) .keycap__cap {
    transform: translateY(var(--keycap-hover-lift));
    filter: var(--kc-edge-filter) saturate(1) brightness(1) var(--keycap-drop-hover)
      drop-shadow(0 0 var(--keycap-glow-blur) var(--kc-glow));
  }
}

/* Pressed and latched: 2px down, the contact shadow tightens, the glow halves. Down is quick and
   firm (90ms), the way back (above) is the spring. */
.keycap:where(:active:not(:disabled)) .keycap__cap,
.keycap--pressed .keycap__cap,
.keycap--active .keycap__cap {
  transform: translateY(var(--keycap-press-travel));
  filter: var(--kc-edge-filter) saturate(1) var(--keycap-drop-pressed)
    drop-shadow(0 0 var(--keycap-glow-blur-pressed) var(--kc-glow));
  transition-duration: var(--duration-press);
  transition-timing-function: var(--ease-out-strong);
}

/* The recording light: the whole cap glows and breathes (DESIGN_SPEC 3.1). The halo is the REC red
   of tokens.css (--kc-halo, --kc-halo-glow). It stays on while the cap is pressed, which is when the
   user stops recording. */
.keycap--lit .keycap__cap {
  filter: var(--kc-edge-filter) saturate(1.4) brightness(1.35)
    drop-shadow(0 0 calc(var(--kc-h) * 0.24) var(--kc-halo))
    drop-shadow(0 0 calc(var(--kc-h) * 0.55) var(--kc-halo-glow));
  animation: keycap-breathe var(--duration-pulse) ease-in-out infinite;
}

@keyframes keycap-breathe {
  50% {
    filter: var(--kc-edge-filter) saturate(1.1) brightness(1) drop-shadow(0 0 3px var(--kc-halo))
      drop-shadow(0 0 7px var(--kc-halo-glow));
  }
}

.keycap:where(:disabled) {
  cursor: default;
}

.keycap:where(:disabled) .keycap__cap {
  opacity: var(--keycap-disabled-opacity);
  filter: var(--kc-edge-filter) var(--keycap-disabled-filter);
}

/* The blue (advance) cap waits as itself (DESIGN_SPEC 3.1, 2026-12-06): the same blue at 45%, not
   desaturated, with no glow and no lift. `none` interpolates into the rest list when CONTINUE turns
   on. */
.keycap--blue-glass:where(:disabled) .keycap__cap {
  filter: none;
}

/* A decorative cap is a picture: nothing to click. */
.keycap--static {
  cursor: default;
  pointer-events: none;
}

/* The ring wraps the face and the wall, so it sits on the stable button (DESIGN_SPEC 2.7, 6). */
.keycap:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 3px;
}

/* ===== accessibility ===== */

/* DESIGN_SPEC 6: no pulse. The light stays on, steady and at full strength. */
@media (prefers-reduced-motion: reduce) {
  .keycap--lit .keycap__cap {
    animation: none;
  }

  /* The fades too become the 120ms linear of DESIGN_SPEC 6 (duration.fast is 140ms). */
  .keycap__cap {
    transition-duration: var(--duration-release), var(--duration-fade), var(--duration-fade);
    transition-timing-function: linear;
  }
}

/* Windows High Contrast. The sprites are pictures and ignore the user's palette, so the cap becomes
   a plain bordered key in system colors (DESIGN_SPEC 6, "From UI-01" in CHANGE-REQUESTS). A latched
   cap gets a thick border in the selection color. The REC red carries meaning and stays. */
@media (forced-colors: active) {
  /* No shadow in any state: the list repeats the state rules above so that it wins over each. */
  .keycap__cap,
  .keycap:where(:hover:not(:disabled)) .keycap__cap,
  .keycap:where(:active:not(:disabled)) .keycap__cap,
  .keycap--pressed .keycap__cap,
  .keycap--active .keycap__cap,
  .keycap--lit .keycap__cap,
  .keycap:where(:disabled) .keycap__cap {
    filter: none;
  }

  .keycap__cap {
    border: 1px solid ButtonText;
    border-image: none;
    border-radius: calc(var(--kc-h) * 0.24);
    background: ButtonFace;
    color: ButtonText;
  }

  /* A latched cap keeps the colors of the others and gets a thick border in the selection color. A
     Highlight background is not an option: Chromium then paints a Canvas-colored backplate behind
     the legend, and the legend is lost on it (checked: "keeps every legend readable" in
     tests/visual/keycap/keycap.spec.ts). */
  .keycap--active .keycap__cap {
    border-width: 3px;
    border-color: Highlight;
  }

  .keycap--lit .keycap__cap {
    forced-color-adjust: none;
    background: var(--rec);
    color: var(--text-on-color);
    animation: none;
  }

  .keycap:where(:disabled) .keycap__cap {
    border-color: GrayText;
    color: GrayText;
    opacity: 1;
  }

  .keycap__led {
    forced-color-adjust: none;
    background: CanvasText;
    box-shadow: none;
  }
}
</style>
