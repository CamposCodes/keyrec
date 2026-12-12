# AppIcon

The app icon for the Start menu, taskbar, installer, Dock and website: the red **c** keycap **without an LED** (the LED only exists while recording), centered on a Night Board square (`#151517`, corner radius 22.5%, 0.5 px white edge at 12%). The cap is the realistic red sprite of `docs/design/keycaps/` (`red.webp`, path-traced by `render.py`) redrawn as a vector: lit left wall, shaded right wall, dark front with light spilling from the left, dished top with its X folds, rounded lip and, at the large sizes, the PBT grain. Source of the rule: `docs/design/MARCA.md` §4.

| Sizes | Drawing |
|---|---|
| 96 px and up | master: cap at 66% of the square, Sora 400 c at 30% of the cap |
| 40 to 64 px | medium optical size: the same cap, c 1.6× larger in Sora 600 |
| 16, 20, 24 and 32 px | on the pixel grid: cap at 75%, pixel-aligned edges, the c as a thicker arc |

Files: ICO 16, 20, 24, 32, 40, 48, 64, 128, 256 (exe, installer, uninstaller); ICNS; Linux PNG 16 to 512. Source: `docs/design/icones/icones.py` writes the SVGs in `docs/design/icones/svg/`; `build/icons/generate-icons.cjs` renders them, and `app_icon(px)` embeds the same files here.
