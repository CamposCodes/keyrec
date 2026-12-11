# PinSwitch

The on/off control, since 2026-12-06 the **side lever (V3)**: today's knurled aluminium pin seen from the side, turning about a pivot over a PBT pill base, with a thin slit of light in the base. It is every on/off of the app (Idle, Sources, Settings). DESIGN_SPEC §3.5.

Anatomy: three path-traced layers, 192 px squares from `docs/design/keycaps/hw7.py` (geometry in `docs/design/keycaps/hw/alav-meta.json`):
- `arm` (inside `swing`, which clips it to its square): `alav-pino.webp`, the same pin in both themes; it turns about the pivot at 69.49 % of the square, −26° off (leaning left), +26° on (leaning right);
- `base`: `alav-base-w.webp` on light, `alav-base-d.webp` on dark, with the slit unlit (a groove of the same plastic inside a hairline dark frame);
- `glow`: `alav-base-w-on.webp` / `alav-base-d-on.webp`, the same base with the slit lit in the LED green, faded in over the base.

The light belongs to the component and is on by default in every use; `.pin.no-led` (the `led` prop, default true) leaves it out. Disabled keeps it out even when the value is on. The side of the lever is the other sign of the state, and `aria-checked` carries it.

| Prop | Values |
|---|---|
| size | sm, rows of Idle and Settings: a 36×30 box from a 40 px sprite square, 32 px tall to the pointer · md, Sources channel columns: 58×48 from a 64 px square. The square overhangs the box a little; no negative margins |
| state | off · on · disabled (opacity .4, light out) · no led |

Behaviour
- A click or a tap springs the arm across (260 ms, `easing.spring`); a press gives 4° toward the other side first.
- Dragged sideways past 3 px, the lever follows the pointer 1:1, with a rubber band past the throw; on release the velocity picks the side, like the knob.
- The slit comes on as the lever seats (140 ms after 150 ms) and goes out at once (80 ms).
- Keyboard (Space / Enter) toggles at once, no motion; so does reduced motion (`.pin.still` drops the transitions for one change).
- `<button role="switch" aria-checked aria-label>`; the stylesheet reads `aria-checked`, so the cards need no script (`data-static`, out of the tab order). The preview wires the same behaviour as `PinSwitch.vue`.
- Focus: 2px `focus` ring, 2 px outside the box.
- Markup: `toggle()` in `design-system/gerador-fluxos/screens.py`; CSS: the "pino: alavanca de lado V3" section of `bundle.css`. App: `src/renderer/components/hardware/PinSwitch.vue`.
