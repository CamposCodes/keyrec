# Pill

The recording form of the pop-up: 280×48, `radius-pill`, padding 0 16 at both ends (2026-12-08: the caps at the two ends sit in the curve of the end radius, 9 px from the edge, and their focus rings stay 4 px inside; the ■ goes to the end by an auto margin, not a spacer). Main controls at the two ends, with the focus on the right (v1.6.1): the sm neutral pause cap (two drawn bars, not the text "II") at the left end, then the ⋯ menu (224 px: Mute mic ⌘⇧U, Mute system, Add marker ⌘⇧M / Ctrl+Shift+M, Keep controls open, Discard…; it opens under the ⋯), then the readouts (`timer-sm`, one merged meter and, 4 px after it, the flat mic mute button) in the middle; the lit red cap (■, both the recording light and the stop button) at the right end.

Mic mute (2026-12-06): IconButton toggle form; live `mic`, muted `mic-off` sunk (`aria-pressed="true"`), unavailable `mic-off` at 40 % and disabled. The merged meter shows only what goes into the file.

Controls kept open (direction C): Keep controls open puts Mute system, Add marker, a hairline and Discard… in the same row (`.pill.open`, 392×48, same height) and the ⋯ becomes Collapse controls (`chevrons-right-left`). Widens in 220 ms `ease-out`, narrows in 160 ms; instant with reduced motion. Remembered as `pill.controls`; Esc does not collapse.

Paused: the light goes off (no glow in dark either), the timer blinks, the meter stays in place but empty, and the pause cap becomes a neutral ▶ (the ■ keeps its place). Mutes keep working; kept open, the pill stays 392 wide and Add marker is disabled. Screen readers hear "Paused". The whole pill drags except the caps; it is excluded from capture by default.
