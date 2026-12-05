# TrayIcon

Tray icon (Windows notification area, macOS menu bar, Linux panel): a small **c keycap**, the same realistic cap as the keycap sprites (lit left wall, shaded right wall, dark front, dished top, rounded lip), the same on every OS. Source of the rule: `docs/design/MARCA.md` §3.

| State | Icon |
|---|---|
| closed: app in the background, pop-up hidden | white cap, no LED, 1 px edge so it reads on light and dark bars |
| open: pop-up visible, idle | red cap, no LED |
| recording | red cap, LED blinking (1600 ms); macOS also shows the elapsed time as the tray title |
| transcribing | red cap with a loading arc (3/4 ring on a wine disc) turning where the LED would be, at most 4 fps; reduced motion: the arc stays still |

Drawn on the pixel grid at each Windows scale: 16 px (100%), 20 px (125%), 24 px (150%) and 32 px (200%); each scale is its own drawing, not the 16 px one enlarged, and the c is a pixel-aligned arc so it reads at 16 px. Shipped as colored PNG frames (`build/tray/`, `name.png`, `name@1.25x.png`, `name@1.5x.png`, `name@2x.png`); no macOS template image, the color carries the state. Reduced motion: the LED stays lit and steady while recording.

Source: `docs/design/icones/icones.py` writes `docs/design/icones/svg/tray-<state>-<size>.svg`; `build/tray/generate-tray-icons.cjs` renders the frames, and `tray_svg(kind, size)` in `design-system/gerador-fluxos/screens.py` embeds the same files here.
