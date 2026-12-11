# LevelMeter

12 bars, 3px wide, 2px gap, height 16 (pill) or 24 (expanded), `radius-xs`. Bars 1–8 `meter-low`, 9–11 `meter-mid`, 12 `meter-high`; unlit bars sit on the track. Attack is instant, release decays over 300ms, peak hold 800ms. One meter per source labelled MIC / SYS; the pill merges them into one 8-bar meter. `role="meter"`.

Muted (spec 3.3): bars on the track. The merged pill meter (2026-12-06) shows only the inputs going into the file; with every input muted it shows the muted state, bars at 50 % opacity (`.pill .meter.muted`), with no stroke. Unavailable input: `.meter.cut`, empty bars with a diagonal stroke.
