# Knob

The crista knob: a fin (chicken-head) knob in dark PBT with a light line on top, used for any choice of 3 or 4 fixed values (Countdown, Theme, Export format).

Anatomy: a path-traced body (`docs/design/keycaps/hw/nk-crista-0..30.webp`, rendered by `keycaps/hw4.py`) shot every 10° from −150° to +150°; the body itself turns, by cross-fading the two nearest frames of one sprite sheet (`--knob-crista` in bundle.css). Around it, a 3px dot per detent and the value labels (Sora 11px; the current one 600 in `text-primary`).

| Prop | Values |
|---|---|
| values | 3 values over a 140° sweep · 4 values over 200° |
| size | 52 (Settings, two side by side) · 56 (Export) · height = size + 56 for the labels |
| state | rest · dragging (`scale(.97)`, cursor grabbing) · focus (2px `focus` ring, offset 8) · static (in flow cards, `data-static`) |

Behaviour
- Drag 1:1 with pointer capture (36px of travel per detent, horizontal right or vertical up turns clockwise). On release the velocity is projected to the nearest detent; past the ends it rubber-bands.
- Settles with a critically damped spring (period 0.3s) that can be grabbed mid-flight. A click without drag steps to the next value; clicking a label goes to it.
- Arrow keys, Home and End move instantly, with no animation. Reduced motion: every change is instant.
- `role="slider"` with `aria-valuemin/max/now` and `aria-valuetext` (the label). Fires `knobchange` with `{index, value}`.
- Dark theme: a thin rim light (`drop-shadow(0 0 .6px rgba(255,255,255,.42))`) separates the dark body from the dark panel. Light theme: one soft contact shadow (`0 4px 4px rgba(0,0,0,.32)`).
- Markup: `knob()` in `design-system/gerador-hardware/hwkit.py`; script `KRhw` (same file) wires every live knob.
