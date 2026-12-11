# Keycap

The physical keycap is the brand: every primary action is one.

Anatomy: each cap is a path-traced render (source: `docs/design/keycaps/render.py`) of a moulded PBT cap seen from above: lit skirt walls, dished top, fine grain. The blue-glass and green-glass variants are translucent and show the switch mount through them. The sprites are nine-sliced, so wide caps keep their corners.

| Prop | Values |
|---|---|
| variant | neutral · red-rec · blue-glass · orange · amber (status only) · green (retired from the UI in v1.6) · green-glass (OK, a state, 2026-12-08) |
| size | sm 32 · act 36 · md 40 · lg 56 · wide (height 40, min 64, padding 14) |
| state | rest · hover (−1px, `shadow-cap-hover`) · pressed (+2px, `shadow-cap-pressed`) · active (latched, LED) · disabled |

Rules
- At most 4 caps per screen and 1 colored cap besides REC.
- Press: 80ms `ease-press`. Release: `duration-release` with `ease-spring`. Hover lifts 1px; nothing scales.
- Scale (v1.6, 4 pt grid): **sm 32** shortcut caps and row actions (ALLOW, GET, RETRY, KEEP, DISCARD), legend 10px · **act 36** footer actions with a long label (Relaunch KEYREC, RESTART TO UPDATE, CONTINUE, DONE, CANCEL, SAVE, COPY, NEW REC, CHECK NOW), legend 11px, padding-x 12, min width 88 (class `kc act`) · **md 40** mode caps · **lg 56** REC. All clear the 28px touch target. One primary cap per footer, at the right edge, 8px between caps.
- Advance actions (CONTINUE, Relaunch, RESTART TO UPDATE) use the **blue** cap; only the c is red. Blue disabled is the same blue cap at 45 % opacity, with no glow and no lift (2026-12-06: every CONTINUE stays the blue key). Hover lifts with a blue glow, pressed sinks 2px.
- LED of the Wordmark c: only while recording (blinks 1600ms; steady with reduced motion). red-rec has no LED. While recording the whole cap lights up (`.lit`): brighter, strong red halo, breathing over 1600ms; the legend changes from `rec` to ■.
- Dark theme: colored caps add a soft glow of their own skirt color (halved when pressed).
- Legends: Sora Light (300; 400 on the 32px cap), lowercase, tracked 0.1em (`esc`, `rec`, `⌘⇧r`). Icons: Lucide 16px, stroke 1.75.
- **OK (green-glass, class `kc sm greenglass`, 2026-12-08):** the glass of blue tinted with the meter and LED green (render tint `#80D400`, sprite `keycaps/greenglass.webp`). Same size as GET (`sm` 32; `sm wide` in the app). It marks a state, a downloaded model in Settings, so it is never a button: a `<span role="img">` named by the state ("tiny downloaded"), no hover, no press, out of the tab order. Legend `ok` in dark ink `#0B2205`: 6.5:1 on the mean of the dish (`#73B12F`), 5.5:1 on the raw sprite pixels, both themes; a soft halo of the dish colour clears the switch mount under the letters. Dark theme glow `rgba(155,225,93,.4)`.
- Each cap is a `<button>` with an `aria-label`; Space/Enter shows the pressed state; latched caps use `aria-pressed`.
