# PinSwitch

The on/off control: a knurled aluminium pin that tilts in a PBT base. It replaces the old pill Toggle everywhere (Idle, Sources, Settings).

Anatomy: five path-traced frames per theme (`docs/design/keycaps/hw/pin-w-0..4.webp` on the light base, `pin-d-0..4.webp` on the dark base). Frame 0 = off, the pin lying well down; frame 4 = on, standing and leaning up. State light (v1.6.4): a small LED at the top right of the base, lit green when on (it comes on as the pin seats, 140 ms), an unlit dim lens when off (80 ms out); on by default in every use, `led` prop (default true, `.pin.no-led` here) turns it off. The pin angle stays the second sign of the state, and `aria-checked` carries it.

| Prop | Values |
|---|---|
| size | sm 44 (rows: Idle, Settings) · md 64 (Sources channel columns). Negative margins trim the transparent padding, so the layout box is about 24×28 (sm) and 40×52 (md) |
| state | off · on · disabled (opacity .4) · static (flow cards) |

Behaviour
- Click toggles, animating through the frames 30ms each. A vertical flick (10px) sets the state directly: up = on, down = off.
- Keyboard (Space / Enter) toggles instantly, no animation. Reduced motion: instant.
- `<button role="switch" aria-checked aria-label>`; the frame lives in `data-f` so the theme swaps the sprite set with no script. Fires `pinchange` with `{on}`.
- Focus: 2px `focus` ring inset 6px, hugging the pin.
- Markup: `pin()` in `design-system/gerador-hardware/hwkit.py`.
