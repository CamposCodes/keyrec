# PinSwitch

The on/off control: a knurled aluminium pin that tilts in a PBT base. It replaces the old pill Toggle everywhere (Idle, Sources, Settings).

Anatomy: five path-traced frames per theme (`docs/design/keycaps/hw/pin-w-0..4.webp` on the light base, `pin-d-0..4.webp` on the dark base). Frame 0 = off, the pin lying well down; frame 4 = on, standing and leaning up. No LED beside it: the pin angle is the state.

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
