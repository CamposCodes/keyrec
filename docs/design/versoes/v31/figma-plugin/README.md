# KEYREC Sync — Figma plugin (local)

Brings the Figma file *KEYREC — Design System & Pop-up* (key `IF2U6Xn7sTJqloqnKUrUGP`) in line with the artifact (design system v17, https://claude.ai/artifact/SDPRBkfdYomHnxsKMaM8iD) and **DESIGN_SPEC v1.4**, without the MCP, so there is no call limit.

Status: v1.4 steps were written without access to the Figma file and **have not been executed in Figma yet**. Run on a duplicate of the file first and check the log. `node --check code.js` passes and a mock-API smoke run (no Figma) goes through all steps, twice, without errors.

## How to run (Figma desktop)
1. Open the file (a duplicate the first time) in the Figma **desktop app**.
2. Menu → Plugins → Development → **Import plugin from manifest…** → pick `manifest.json` in this folder.
3. Plugins → Development → **KEYREC Sync** → tick the steps → **Rodar**. The log shows what changed (Portuguese).

Every step can be re-run safely. Ctrl+Z undoes it. Old layers are hidden, never deleted.

## Steps
- a) Fonts: text styles and all text → Sora (UI, legends) / DM Mono (numbers). Timer -3%.
- Keycaps: each Keycap variant gets the rendered sprite as a 3-part 9-slice (`kr-cap` layer); old layers hidden. Legends lowercase, +10%.
- b) Toast and Menu rebuilt with auto layout per bundle.css.
- f) **Controls (v1.4)**: the old `Toggle` set is hidden and replaced by two component sets, created on the Toggle's page at its position (updated in place on re-runs, so instances stay linked):
  - `PinSwitch`: `On` true/false × `Size` sm/md × `Theme` light/dark × `Disabled` (16 variants). Sprites `keycaps/hw/pin-{w,d}-{0,4}.webp` (off = frame 0, on = frame 4). Layout box 24×28 (sm, sprite 44) and 40×52 (md, sprite 64), shadow `0 3 3 .3`. The in-between frames 1–3 are only for the click animation and are not embedded.
  - `Knob` (crista): `Values` 3/4 × `Value` × `Size` 52/56 × `Theme` (28 variants). Box 160×108 (52) or 170×112 (56) = size + 56 tall; 3px detent dots at 55% and Sora 11 labels (current one SemiBold, primary). Embedded frames: 5, 8, 12, 15, 18, 22, 25 of the 31 (`nk-crista-0..30`, angle = −150 + 10·i, so −150…+150 in 10° steps). 3 values sweep 140° (−70, 0, 70 → frames 8, 15, 22); 4 values sweep 200° (−100, −33, 33, 100 → frames 5, 12, 18, 25, the middle two are the nearest 10° frame). Dark theme: thin rim light `0 0 .6 rgba(255,255,255,.42)` plus `0 4 5 .55`; light: `0 4 4 .32`. Labels are layers `lab-0…`, overridden per use (Countdown, Theme, Export format).
- c) Legacy screens: hug height, radius 18, fixed text boxes unlocked (only visible frames, never the v1.4 ones).
- g) **Screens v1.4**: builds Idle (360×236, compact rows with sm pins), Sources (screen/window/region caps, thumbnails, Mic and System columns with md pins), Done (format Knob TXT/SRT/VTT/MD, then SAVE, orange COPY, red NEW REC) and Settings (360×520, scrolls; pins at the right; Countdown and Theme as Knobs side by side at the end), light and dark. Names `Screen/Light/01 Idle`, `/02 Sources`, `/07 Done`, `/08 Settings` (and `Dark`), each a 600×700 canvas frame with one `Popup`. They go on the page(s) named Screens/Telas (a Light/Dark page by name if there are two), at the position of the old frame of the same number, which is hidden. Countdown, Recording, Paused, Processing and Permissions are left as they are. Re-running removes and rebuilds only the frames marked `kr = v14`. Keycaps here are drawn from the same sprite as the Keycap component (not instances); pins and knobs are instances.
- d) Prototype: click advances 01→09 per theme (visible frames only, ordered by number, old and v1.4 names), smart animate 200ms, two flows.
- e) Cover (v1.4) and Tokens frames on the cover page, now with a Hardware section (pin and knob sprites, `size.pin*`, `size.knob*`, `size.idleHeight`, sweep, spring, shadows).

Run order inside the plugin: a, keycaps, b, f, c, g, d, e. To only refresh the new hardware, tick f and g (plus d).

## Rebuild after token/sprite changes
`python build.py` (embeds `../tokens.json`, `../keycaps/*.webp` and `../keycaps/hw/pin-*`, `nk-crista-*` frames into `code.js`; edit `src.js`, never `code.js`). Needs Pillow. On this machine bare `python` hangs; use the venv interpreter.

Knowing limits: Figma's `createImage` takes PNG, so the sprites are converted at build time. Names of the old pages and frames could not be read (the MCP hit its Starter plan limit), so lookups are by pattern: pages `screens|telas`, frames starting with two digits, sets named `Toggle`, `Keycap`, `Wordmark`.
