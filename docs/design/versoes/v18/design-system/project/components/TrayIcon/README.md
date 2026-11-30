# TrayIcon

16×16 tray icon (macOS menu bar, Windows notification area, Linux panel): a small **c keycap**, the same on every OS. Source of the rule: `docs/design/MARCA.md` §3.

| State | Icon |
|---|---|
| closed: app in the background, pop-up hidden | white cap, LED off, hairline edge so it reads on light and dark bars |
| open: pop-up visible | red cap, LED on |
| recording | red cap, LED blinking (1600 ms); macOS also shows the elapsed time as the tray title |
| transcribing | white cap with a turning arc in the corner (at most 4 fps) |

Ship it as colored PNG/ICO at 16, 32 and 48 px (no macOS template image: the color carries the state). Reduced motion: the LED stays on while recording. Markup: `tray_svg(kind)` in `design-system/gerador-fluxos/screens.py`.
