# Logos

The KEYREC mark, generated from `docs/design/MARCA.md` by `design-system/gerador-fluxos/logos.py`. Only the c is colored, and its LED shows the app state.

- `wordmark-light.png`, `wordmark-dark.png`: the full wordmark with the tagline, LED off. Use it in materials and the opening.
- `wordmark-compact-light.png`, `wordmark-compact-dark.png`: the 20 px header form, no tagline, LED on (app open).
- `wordmark-caps-light.png`, `wordmark-caps-dark.png`: the six caps at 200 px, for covers and marketing.
- `tray-closed.svg`, `tray-open.svg`, `tray-recording.svg`, `tray-transcribing.svg`: the 16×16 tray icon, animated: a realistic c keycap that is white when closed, red with no LED when open, red with the LED blinking while recording, and red with a loading arc while transcribing. Drawn from `docs/design/icones/svg/tray-<state>-16.svg`; the 20, 24 and 32 px scales live there too.
- `app-icon-16.png` … `app-icon-1024.png`: the app icon, the realistic red c keycap with no LED on Night Board. Copies of the PNGs the build ships (`build/icons/`), made from `docs/design/icones/svg/`.

Never recolor the caps or set the mark as flat text.
