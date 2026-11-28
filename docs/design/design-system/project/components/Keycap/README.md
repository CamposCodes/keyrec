# Keycap

The physical keycap is the brand: every primary action is one.

Anatomy: each cap is a path-traced render (source: `docs/design/keycaps/render.py`) of a moulded PBT cap seen from above: lit skirt walls, dished top, fine grain. The blue-glass variant is translucent and shows the switch mount through it. The sprites are nine-sliced, so wide caps keep their corners.

| Prop | Values |
|---|---|
| variant | neutral · red-rec · blue-glass · orange · green · amber (status only) |
| size | sm 32 · md 40 · lg 56 · wide (height 40, min 64, padding 14) |
| state | rest · hover (−1px, `shadow-cap-hover`) · pressed (+2px, `shadow-cap-pressed`) · active (latched, LED) · disabled |

Rules
- At most 4 caps per screen and 1 colored cap besides REC.
- Press: 80ms `ease-press`. Release: `duration-release` with `ease-spring`. Hover lifts 1px; nothing scales.
- red-rec has no LED. While recording the whole cap lights up (`.lit`): brighter, strong red halo, breathing over 1600ms; the legend changes from `rec` to ■.
- Dark theme: colored caps add a soft glow of their own skirt color (halved when pressed).
- Legends: Sora Light (300; 400 on the 32px cap), lowercase, tracked 0.1em (`esc`, `rec`, `⌘⇧r`). Icons: Lucide 16px, stroke 1.75.
- Each cap is a `<button>` with an `aria-label`; Space/Enter shows the pressed state; latched caps use `aria-pressed`.
