# TrayIcon

16×16 tray icon (macOS menu bar, Windows notification area, Linux panel): a small **c keycap**, the same on every OS. Source of the rule: `docs/design/MARCA.md` §3.

| State | Icon |
|---|---|
| closed: app in the background, pop-up hidden | white cap, no LED, hairline edge so it reads on light and dark bars |
| open: pop-up visible, idle | red cap, no LED |
| recording | red cap, LED blinking (1600 ms); macOS also shows the elapsed time as the tray title |
| transcribing | red cap with a loading arc (3/4 ring, 1.6 px stroke) turning where the LED would be, at most 4 fps; reduced motion: the arc stays still |

Ship it as colored PNG/ICO at 16, 32 and 48 px (no macOS template image: the color carries the state). Reduced motion: the LED stays lit and steady while recording. Markup: `tray_svg(kind)` in `design-system/gerador-fluxos/screens.py`.
