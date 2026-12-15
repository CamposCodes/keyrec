# KEYREC Design Spec v1.6

> **v1.6.15 (2026-12-14, design v41): the light theme reads on a cheap monitor, point 13, asked by Gabriel:** "O contraste no branco ficou pouco claro, dificultando a visualização dos controles e textos em monitores de baixa qualidade, melhorar isso." Light only; every new token keeps today's value in dark, so the dark theme does not change. Measured with the WCAG 2 formula of `tests/e2e/a11y/contrast.spec.ts`, on the solid panel. The panel is neutral and lighter (`surface.popupSolid` `#F3F3F2`, `surface.popup` `rgba(243,243,242,0.80)`), menus and alerts are white (`surface.raised` `#FFFFFF`) with a 1 px ring of `border.window` in `shadow.menu`. Text: primary 15.3:1 (unchanged `#1C1C1E`), secondary `#4A4A4F` 7.9:1 (was 5.4), tertiary `#606065` 5.6:1 and 5.1:1 on `surface.sunken` (was 2.9), so placeholders and timestamps read. Focus has a ring token of its own, `focusRing` `#2058E0` (5.4:1, was 4.1); `focus` keeps the blue of fills. Controls get a 3:1 outline (WCAG 1.4.11): `border.control` `rgba(0,0,0,0.46)` (3.3:1) around the select, the search fields and the language field, and as the dividers of the pill and the region bar; the neutral keycaps and the lever base get a 1 px contour of `keycap.edge` `#7E8085` (3.6:1) drawn by two offset drop-shadows, with no change to the sprite or its face; the knob body is already above 9:1. `border.hairline` is 0.14 (was 0.08). The window, the pill and the region bar and hint have a 1 px ring of `border.window` `rgba(0,0,0,0.20)`. Meter: unlit bars keep their grey (`meter.track`, today's 0.08), lit bars are leaf green `#33821A`, dark amber `#A26600` and red `#D42B21` (`meter.bar.*`, 3.2–3.4:1 on an unlit bar; they were 1.0–1.1). `ink.warning` `#9A5C00` (4.8:1) colours warning icons, the invalid region size and the low-confidence underline; `success` `#248A3D` (4.0:1). The LED of a latched cap has a 1 px rim (`keycap.ledRim`). `keycap.neutral` top and bottom are the real face of `white.webp` (`#DCDEE0` to `#D2D4D6`; the legend measures 9.7:1 on it). The halo of the lit C of the Wordmark is half as strong (`wordmark.halo`, `wordmark.haloGlow`). Sections 2.1, 2.2, 2.3, 2.7, 2.9, 3.1, 3.3, 3.5, 3.6, 3.7, 6 and 7.2.

> **v1.6.14 (2026-12-14, design v40): import a video and transcribe it, decisions by Gabriel.** The Library footer has two text links: "Open recordings folder" (`folder`) at the left and "Import video…" (`file-video-camera`, Lucide) at the right, where a footer keeps its main action (4.8). The tray menu gets "Import video…" after "Open last transcript", enabled in Idle, Done, Settings and Error (5). The native file dialog opens in main and the page never sees a path; one file at a time, MP4, M4V, MOV, MKV and WebM, at most 6 h. Processing shows the steps of an import: `IMPORTING VIDEO` → `EXTRACTING AUDIO` → `TRANSCRIBING` → `COMPACTING VIDEO`; an import is always transcribed, also with transcription off in Settings, and only then compacted, when the video is 2 GiB or 2 h or more and above 1 Mbit/s: a WebM VP9 + Opus copy next to the original, at most 1920 on the long side and 30 fps, given up when it would reach 90 % of the original. CANCEL ends the steps that are left and keeps what is done (4.6). New alerts: Import cancelled, Can't import this file, Couldn't import the video, Compact copy saved · Show, The video is already compact, Compact copy not made, Compacting cancelled (3.7). The library shows the import as a recording dated when it was imported; the compact copy is not listed (Show in folder shows both files). Nothing records while a video is compacted.

> **v1.6.13 (2026-12-14, design v39): the Sources header, point 7.** The title follows Back, 12 px after it, as in Settings, Library and About and in the cards; it is no longer centred on the pop-up, laid over Back. The chevron of Back sits 2 px from the word in every view (4.2, 4.8). The prototype follows.

> **v1.6.12 (2026-12-14, design v38): search focus, the still C and the region bar, decisions by Gabriel (points 14, 15 and 10).** A search field draws no ring when focused; a focus from the keyboard darkens its fill a step (`surface.sunken`), and forced colors keep a system outline (6, 3.8). The opening beat ends with the C red, lit and still: no breathing in the Idle header (2.8, 3.9, 4.1; MARCA.md §2, §6). The region overlay's size and buttons are a pill of the app under the box (the size in DM Mono, esc and DONE caps), and the hint is a pill at the top (4.2). The motion source `docs/design/motion/abertura/abertura-idle.html` still shows the breathing as history.

> **v1.6.11 (2026-12-14, design v37): Sources, alerts and the pill, decisions by Gabriel (points 6, 8, 17, 18, 20 and the ⋯ menu).** Sources measures the MIC live while it is open, with no test button (the system audio is measured during a capture only) (4.2). A channel that is off is struck in grey (`text.tertiary`) over its meter; an unavailable one keeps the stroke and says "Unavailable" in place of the device, the reason going to the pin's description (3.3, 4.1, 4.2). The MIC and SYS labels are the labels of their pins: a click flips the channel (3.3, 6). The pill opens with its controls out (392×48) and remembers the last choice (4.4). A warning (amber light) draws no triangle; the light says it (3.7). The ⋯ menu has no cut shadow, grows out of its button and marks the row in the grey of the lists (2.8, 3.6, 4.4).

> **v1.6.10 (2026-12-14, design v36): Settings › Output, decision by Gabriel (point 12, option B).** The output folder in a well (icon, name, the folder above in DM Mono, CHANGE inside); Format and Quality as latched keycaps, one row each, instead of selects (4.8).

> **v1.6.9 (2026-12-13, design v35): Settings and alerts refined (points 5, 9, 11, 16, 19).** Settings (4.8): HOTKEYS is a disclosure that starts collapsed and opens by itself when a hotkey has a warning; the OK and GET caps of the model rows share one width (at least 48 px), so the column lines up in every language; the headers of Settings, Library and About move the window, like those of Idle and Sources (5). Discard confirmation (3.7): the [esc] hint is a 24 px mini cap with a 10 px legend. Windows (5): the shape of the window is sent again when it shows on a display of another scale, so no alert is cut in two on mixed-DPI setups. The HTML prototype still draws HOTKEYS open; the generator and the app are the reference.

> **v1.6.8 (2026-12-11, design v33): first-run model screen built.** The Windows and Linux first-run model screen (4.9, Jornada 04) leaves the proposal stage and goes into the app at 360×368: knob tiny · base · small resting on base, the descriptions of tiny and small are set, the download shows the header Loading loop (2.8) and ends in Idle with the "You’re all set" alert.

> **v1.6.7 (2026-12-10, design v28): countdown particles, approved by Gabriel.** Countdown (4.3, 2.8): the 88 px progress ring and the per-beat ripple are removed; on every digit colored particles burst from the cap's edges, behind it: 12 on 3 and 2 (`--meter-low`, `--meter-mid`, `--meter-high`, `--focus`), 16 on 1 (all `--rec-dot`); 2–4 px, half squares (0.5 px corner, spinning) and half round; start ~29 px from the center after 0–30 ms, travel 18–34 px with `cubic-bezier(.23,1,.32,1)` plus a 3–7 px quadratic gravity arc, live 450–650 ms (opacity 1 to 35 %, then ease-out to 0; scale 1 → 0.6). Drawn by `mulberry32` with seed `9137 + (3 − digit) · 7919` (algorithm in 4.3). Press and `kr-cd-shake` stay. Reduced motion: no particles. The digit stays in Sora 300, the keycap legend font (decided 2026-12-11: follow the design). Reference: `docs/design/revisao-telas/contagem.py`.

> **v1.6.6 (2026-12-10, design v27): opening slower, countdown shakes, decisions by Gabriel.** Opening (2.8, 4.1; MARCA.md §6): the slower version without the jitter replaces the v1.6.5 timing. K E Y R E start 90 ms apart (0.00 / 0.09 / 0.18 / 0.27 / 0.36 s), each pushes 2.5 px in 100 ms with `easing.outStrong` and returns with a 420 ms spring, bounce 0; no squash. The c takes the beat at 0.45 s (4 px: 100 ms, back 0.45 s bounce 0; press 2 px: 100 ms, back 0.36 s bounce 0), cuts to red at 0.55 s under the 0.7 px blur (±30 ms), lights 0.74–0.86 s (linear) and breathes with `kr-breathe` (1.6 s) from 0.86 s. Reduced motion unchanged (c red and lit, steady). Countdown (4.3): on every digit change the cap vibrates for 320 ms (`kr-cd-shake`, `translate` X and `rotate`, composed with the press); no shake with reduced motion.

> **v1.6.5 (2026-12-09, design v26): opening, decision by Gabriel:** "Essa abertura final desenvolvida, eu quero que ela seja a abertura inicial do programa. E eu vou ficar com ela." On every app start, a beat runs along the compact Wordmark in the Idle header (20 px caps, 3 px gap), with no full screen: K E Y R E push 2.5 px and back, 45 ms apart; at 0.23 s the c takes the beat, moves 4 px and presses 2 px; at 0.29 s, at the bottom of the press, it cuts from the white sprite to the red one under a 0.7 px blur; at 0.46 s it lights (`.kc.red.lit`, 120 ms); from 0.58 s it breathes with `kr-breathe` (1.6 s) for as long as Idle is shown, the blink of the recording pill. Reduced motion: the row stands still and the c is red and lit, steady. Loading (model download, Whisper warm-up) uses the calm loop of the same beat, with the c red and never lit. The blinking red c is the "recording" signal (MARCA.md §2); using it here is Gabriel's choice. It replaces the "Teclado aceso" film, which is kept as history in `docs/design/motion/abertura/` (2.8, 3.9, 4.1; MARCA.md §6; source `docs/design/motion/abertura/abertura-idle.html`).

> **Sources footer (2026-12-09, decision by Gabriel):** room around the footer: 16 px between the channels and the footer (the section gap, 2.5), 16 px to the bottom and right edges, so the window is **360×428** (grid, header, mode row and channels stay where they are). One key only, the neutral DONE at the right edge, in both states: with a region kept there is no REC in Sources any more; DONE goes back to Idle with the region kept, its source line shows it, and the REC of Idle records it, as everywhere else. The caption reads "Area kept for your next recording." (pt-BR "Área guardada para a próxima gravação."). Sources is back to 4 keycaps (1) (4.2).

> **Sources (2026-12-08, decisions closed by Gabriel):** the mode row comes first, then the thumbnails, the channels and DONE (order A); thumbnails 148×84 in two `space-between` columns aligned with the mode caps, in a scroller of their own; the window is 360×420 (360×428 since 2026-12-09); a kept region shows on its display's thumbnail (preview P1) with the caption "REC records this area." (replaced on 2026-12-09, see above) (3.4, 4.2).

> **Pill end padding (2026-12-08, asked by Gabriel):** the caps at the two ends of the pill, `[II]`/`[▶]` and the red `[■]`, get the same room: padding 0 16 at both ends (was 0 6 0 12, which left the `[■]` 6px from the right end and its focus ring 1.5px outside the pill). The pill becomes **280×48** (392×48 with the controls kept open), 8px wider, so the readouts keep their gaps; the height stays 48. Alerts under the pill follow its width (3.7, 4.4, 4.5, 2.8, 6).

> **PinSwitch: side lever V3 (2026-12-06, chosen by Gabriel):** every on/off is now the side lever: today's knurled pin seen from the side, turning ±26° about a pivot over a PBT pill base, with a thin green slit of light in the base inside a hairline frame. The light is part of the component (`led` prop, default on; out when disabled). sm 36×30 (hit 36×32), md 58×48; spring 260 ms, 1:1 drag, light 140 ms after 150 ms. It replaces the five-frame pin and its round LED (3.5, 7.3; tokens `hardware.pin.*`).

> **Pill: mic mute and controls kept open (2026-12-06, direction C chosen by Gabriel):** the pill is 272×48 and has a flat mic mute button 4 px after the meter, a toggle with `aria-pressed` (live, muted, unavailable); the merged meter shows only the inputs going into the file and falls to the muted state when none is (3.3, 4.4). The ⋯ menu is 224 px: Mute mic (⌘⇧U / Ctrl+Shift+U), Mute system, Add marker, Keep controls open (a checkbox), Discard…. Kept open, Mute system, Add marker and Discard… join the same row and the pill widens to 384×48 at the same height; the ⋯ becomes Collapse controls (4.4, 4.5). IconButton gains a toggle form (3.9); motion of the widening (2.8); ARIA and announcements (6); Settings › Hotkeys gains Mute mic (4.8). Window sizes, the widening rule, `pill.controls` and the shortcut registration are pending in 5 (REC).

> **v1.6.4 (2026-12-05, design v21):** Idle footer: "Start recording" over the shortcut on the left and REC at the right edge, where the primary action of a footer sits (3.1, 4.1); the 4.1 diagram drops the tagline (compact Wordmark, as in 3.9). The Idle source line shows the icon of the kind: `monitor` (Screen), `app-window` (Window), `scan` (Region); both icons join the asset index. Spacing and hit areas: header tools (⚙ ✕) are 8 px apart (3.9); a pin in a list row has a 32 px tall hit box, not the 44 px sprite square, and Settings rows with a pin are 36 px, so no two controls share a point (3.5, 4.8); model rows keep 32 px with 6 px between them, so the GET caps no longer touch (4.8). Menu shortcut hints in the design system CSS are `text.secondary`, as 3.6 says. **Pin state light (3.5):** every PinSwitch has a small LED at the top right of its base, part of the component (on by default, a `led` prop turns it off): lit green when on, an unlit dim lens when off.

> **v1.6.3 (2026-12-05):** contrast values in 6 now record what `tests/e2e/a11y/contrast.spec.ts` measures (tertiary 2.88:1 in light, orange legend 5.36:1, green legend 8.27:1). Accessibility wins over the prototype: text links (Back, `.kr-view__link`) are `text.secondary`, not focus blue (3.9:1); the highlighted menu item uses `color-mix(focus, text-on-light 28%)` under white text (3.6); blue and orange cap legends sit on an opaque face (6). The settings button uses the `settings-2` sliders icon, never a gear (3.9). Recording warnings under the pill: microphone disconnected, with and without system audio, and low disk space about 10 min ahead (4.4, Jornada 12). The `hard-drive` icon is in the asset index. The prototype Wordmark follows MARCA.md v1.6 (neutral R, no LED at rest).

> **v1.6.2 (2026-12-05):** recovery notice with Discard and Recover (3.7); shortcut hints always `text.secondary` (3.6, 6); Enter in region selection confirms and returns to Sources with the region kept (4.2, Jornada 08); pill ⋯ menu: Mute mic, Add marker, Discard (4.4); Settings Format webm/mp4 and Quality high/medium/low (4.8); Library row menu: Open transcript, Open video, Show in folder, Copy transcript, Re-transcribe… (picks the language), Move to Trash (Jornada 19).

> **v1.6.1 (2026-11-30):** pill order: the main controls sit at the two ends, pause/resume at the far left and the stop cap (the recording light) at the far right; the ⋯ menu follows the pause cap and the readouts (time, meter) fill the middle (4.4, 4.5). Sources: the mode caps use the `act` size (36 px) under a MODE label, after the thumbnails (4.2). The green cap is retired; forward actions use the blue cap. The opening film shows the LED on the c as a brand demonstration only (MARCA.md §6). Final review: the pause legend is drawn as two bars and the paused ■ has no glow (4.4, 4.5); the countdown adds a ripple per beat and a red last second (4.3); the no-space block also veils the shortcut and stops the meters (4.1); decision caps in notices and in Done (failed) put the neutral alternative first and the blue primary last; a disabled orange cap (COPY) looks exactly like the disabled neutral cap next to it (SAVE), not a faded orange.

> **v1.6 (2026-11-30):** (1) **LED rule:** the c has an LED only while something is being recorded. At rest, with the app open or closed, the c is red with no LED; recording blinks it (1600 ms; reduced motion: steady). Tray: closed = white cap, no LED; open = red cap, no LED; recording = red cap, blinking LED; transcribing = red cap with a loading arc in place of the LED. App icon: red c, no LED. (2) **Keycap scale (3.1):** new `act` size (36 px) for footer action caps with long labels (Relaunch KEYREC, CONTINUE, DONE, CANCEL, SAVE, COPY, NEW REC, RESTART TO UPDATE, CHECK NOW); row caps such as ALLOW use `sm`. (3) **CONTINUE and advance actions use the blue cap**; the green cap is retired from the UI. Disabled blue is a neutral cap with a grey legend (3.1).


> **v1.5 (2026-11-30):** brand closed (`docs/design/MARCA.md` wins on brand questions). Only the **c** is colored: K E Y R E are neutral caps, the blue-glass R left the Wordmark (the blue-glass cap stays as a UI variant, e.g. Relaunch). (Superseded in v1.6: the LED only exists while recording.)  The panel header uses the compact Wordmark (20 px caps, no tagline); the tagline stays on Permissions, the first-run model screen, the opening film and marketing. Tray icon: a small c keycap, white when closed, red when open, red with the LED blinking while recording (v1.6). App icon: the red c on Night Board. The screen-by-screen journey (20 screens) lives in the design system group Jornada.

> **v1.4 (2026-11-28):** hardware controls. On/off is now the knurled **PinSwitch** (3.5) and a choice of 3 or 4 values is the **crista Knob** (3.10); the pill Toggle is gone. Idle keeps its compact rows with small pins and grows to **360×236** (4.1). Sources keeps the capture caps and shows audio as two channel columns (4.2). Settings keeps its order with pins on the right and two knobs (Countdown, Theme) at the end (4.8). Done picks the export format with a knob, then SAVE, COPY, NEW REC (4.7). Countdown is unchanged.

> **v1.3 (2026-11-27):** no REC dot. While recording the whole red cap lights up and breathes; it sits at the left of the pill and stops the recording. Paused keeps the timer and meter, with the light off (3.1, 4.4, 4.5). Tray icon: under review.

> **v1.2 (2026-11-27):** Sora replaces Inter, Inter Tight and (on keycaps) JetBrains Mono; DM Mono replaces JetBrains Mono for numbers (2.4). Keycaps are path-traced sprites with lowercase legends (2.7, 3.1).

> **v1.1 (2026-11-27):** sculpted, photo-real keycap (section 2.7); calmer release spring and 90ms press (2.8); timer tracking −0.03em (2.4); small labels use `text-secondary` (6); recording pill fit and hidden PAUSED word (4.4, 4.5); reduced-transparency and high-contrast rules (6). The live reference is the Claude design system artifact "KEYREC".

**KEYREC: Transcription & Recording.** A floating pop-up for Electron on Windows, macOS and Linux. It records the screen and audio, then transcribes locally with whisper.cpp.
Companion file: `docs/design/tokens.json` (W3C Design Tokens format). If this document and the JSON disagree, the JSON wins.

---

## 1. Design principles

1. **The keycap is the brand.** Every primary action is a physical keycap. Secondary UI is flat and quiet so the caps get the attention. Use at most 4 keycaps per screen and at most 1 colored cap per screen, apart from the REC cap.
2. **Physical honesty.** A press moves the cap down by `translateY(2px)` and tightens its contact shadow (`shadow.keycap.sculpted.pressed`). The release springs back with a barely visible overshoot. Nothing scales and nothing glows on hover. Hover only raises the cap 1px and deepens the shadow, and only on a fine pointer (`@media (hover:hover) and (pointer:fine)`).
3. **Restraint.** Use one translucent surface, one accent per state, and no gradients except the convex top face of a keycap. Do not use purple gradients, glassmorphism stacks, emoji, generic "AI sparkle" icons, or default 8px drop shadows.
4. **Real typographic hierarchy.** There are three voices:
   - **Sora** for UI text and for the lowercase keycap legends.
   - **DM Mono** for the timer, timestamps, sizes and shortcut hints.
   - **Tracked uppercase micro labels** (11px, +0.14em) for section labels. These echo the tagline.
   The timer uses tabular numerals so the digits never jitter.
5. **Motion has mass.** Use springs for anything the user touches and short ease-outs for anything the system does. No animation runs longer than 400ms, except the ambient REC pulse.
6. **Calm while recording.** During capture the pop-up collapses to a small pill. The only thing that moves is the REC dot.
7. **Native manners.** Use the macOS vibrancy material, and the solid surface on Windows and Linux (2.9). Follow the OS light/dark setting by default.

---

## 2. Tokens

### 2.1 Color: light ("Studio Grey")

| Token | Value | Use |
|---|---|---|
| `color.bg.canvas` | `#D6D6D6` | Marketing and Figma canvas background |
| `color.surface.popup` | `rgba(243,243,242,0.80)` | Pop-up surface over the blur (v1.6.15; was `rgba(236,235,232,0.78)`) |
| `color.surface.popupSolid` | `#F3F3F2` | Fallback when vibrancy is unavailable: the panel of Windows and Linux (v1.6.15, neutral; was `#ECEBE8`) |
| `color.surface.sunken` | `rgba(0,0,0,0.05)` | Wells, meter track, transcript area |
| `color.surface.raised` | `#FFFFFF` | Menus, toasts (v1.6.15; was `#F7F6F3`) |
| `color.border.hairline` | `rgba(0,0,0,0.14)` | 1px dividers (v1.6.15; was 0.08) |
| `color.border.popup` | `rgba(255,255,255,0.6)` | Inner top highlight of the window, 0.5px |
| `color.border.window` | `rgba(0,0,0,0.20)` | v1.6.15: 1px ring inside the edge of the pop-up, the pill, the region bar and hint; the ring of `shadow.menu` |
| `color.border.control` | `rgba(0,0,0,0.46)` | v1.6.15: 1px outline of a control with no edge of its own (select, search fields, language field; pill and region dividers), 3.3:1 |
| `color.text.primary` | `#1C1C1E` | 15.3:1 on `popupSolid` |
| `color.text.secondary` | `#4A4A4F` | 7.9:1 (v1.6.15; was `#5E5E63`, 5.4:1) |
| `color.text.tertiary` | `#606065` | Placeholders, timestamps, disabled: 5.6:1, 5.1:1 on `surface.sunken` (v1.6.15; was `#8A8A8F`, 2.9:1) |
| `color.text.onColor` | `#FFFFFF` | Text on red and blue |
| `color.text.onLight` | `#2A2A2A` | Text on neutral, orange, green and amber caps |
| `color.focus` | `#2F6BFF` | Fills and selection: the chosen thumbnail and model, the active language, menu hover |
| `color.focusRing` | `#2058E0` | v1.6.15: the 2px focus ring, 5.4:1 (white on it 5.9:1) |
| `color.success` | `#248A3D` | Check icons, 4.0:1 (v1.6.15; was `#34C759`) |
| `color.ink.warning` | `#9A5C00` | v1.6.15: warning icons, the invalid region size, the low-confidence underline, 4.8:1 |
| `color.meter.track` | `rgba(0,0,0,0.08)` | v1.6.15: an unlit meter bar, the progress track, the clip dot, over `surface.sunken` (the old hairline, same look) |
| `color.meter.bar.low` / `.mid` / `.high` | `#33821A` / `#A26600` / `#D42B21` | v1.6.15: lit meter bars; 3.3 / 3.2 / 3.4:1 on an unlit bar |
| `color.keycap.edge` | `#7E8085` | v1.6.15: 1px contour of the neutral keycaps and the lever base, 3.6:1 |
| `color.keycap.ledRim` | `#5D7C41` | v1.6.15: 1px rim of the LED of a latched cap |
| `color.wordmark.halo` / `.haloGlow` | `rgba(255,45,32,0.5)` / `rgba(255,45,32,0.3)` | v1.6.15: the halo of the lit C of the Wordmark, half of `recDot` |

### 2.2 Color: dark ("Night Board")

| Token | Value |
|---|---|
| `color.bg.canvas` | `#000000` |
| `color.surface.popup` | `rgba(22,22,24,0.72)` |
| `color.surface.popupSolid` | `#161618` |
| `color.surface.sunken` | `rgba(255,255,255,0.06)` |
| `color.surface.raised` | `#232326` |
| `color.border.hairline` | `rgba(255,255,255,0.08)` |
| `color.border.popup` | `rgba(255,255,255,0.12)` |
| `color.text.primary` | `#F2F2F4` |
| `color.text.secondary` | `#A1A1A8` |
| `color.text.tertiary` | `#6C6C73` |
| `color.focus` | `#5C8BFF` |
| `color.focusRing` | `#5C8BFF` (the focus blue, unchanged) |
| `color.border.window`, `color.border.control` | `transparent` (none, unchanged) |
| `color.ink.warning` | `#FF9F0A` (`warning`) |
| `color.meter.track` | `rgba(255,255,255,0.08)` (the hairline, unchanged) |
| `color.meter.bar.low` / `.mid` / `.high` | `#9BE15D` / `#FFB43C` / `#FF3B30` (the meter colours) |
| `color.keycap.edge`, `color.keycap.ledRim` | `transparent` (none) |
| `color.wordmark.halo` / `.haloGlow` | `#FF2D20` / `rgba(255,45,32,0.6)` (`recDot` and its glow) |

v1.6.15: the tokens added for the light theme keep the values the dark theme had, so dark does not change.

### 2.3 Keycap palette (same in both themes; dark mode adds glow)

| Cap | Top face | Wall (skirt) | Legend | Dark-mode glow |
|---|---|---|---|---|
| `neutral` | `#DCDEE0` to `#D2D4D6` (the face of `white.webp`, v1.6.15; was `#EFECE6` to `#E2DED6`); 1px contour `keycap.edge` | `#BDB8AE` | `#2A2A2A` (9.7:1) | none |
| `neutral` (dark theme) | `#2C2C2F` to `#232326` | `#121214` | `#E8E6E1` | none |
| `red-rec` | `#F0453A` to `#D42B21` | `#9E1A13` | `#FFFFFF` | `0 0 24px rgba(255,59,48,0.45)` |
| `blue-glass` | `rgba(70,110,200,0.55)` to `rgba(40,70,150,0.70)` | `rgba(20,40,100,0.85)` | `#FFFFFF` | `0 0 24px rgba(60,110,255,0.40)` |
| `orange` | `#FF7A2E` to `#F25E0F` | `#B8440A` | `#2A1300` | `0 0 24px rgba(255,106,26,0.45)` |
| `green` | `#A8E86C` to `#8FD650` | `#5E9E2C` | `#1A2E0A` | `0 0 24px rgba(155,225,93,0.40)` |
| `amber` (status only) | `rgba(255,180,60,0.70)` to `rgba(230,140,20,0.80)` | `#9A5E08` | `#2A1A00` | `0 0 20px rgba(255,170,40,0.40)` |
| `green-glass` (OK, a state; 2026-12-08) | `rgba(130,215,60,0.55)` to `rgba(95,170,30,0.70)`; sprite `keycaps/greenglass.webp`, dish mean `#73B12F` | `rgba(40,90,10,0.85)` | `#0B2205` | `0 0 10px rgba(155,225,93,0.40)` |

Semantic colors:
- `rec` `#FF3B30`
- `recDot` `#FF2D20`, with a glow of `0 0 6px #FF2D20, 0 0 12px rgba(255,45,32,0.6)`
- `success` `#248A3D` (light, v1.6.15; was `#34C759`) / `#30D158` (dark)
- `warning` `#FF9F0A` (the warning light; icons and text marks use `ink.warning`, `#9A5C00` light / `#FF9F0A` dark)
- `danger` = `rec`
- `info` `#2F6BFF`

Meter gradient: `#9BE15D` from 0 to 70%, `#FFB43C` from 70 to 90%, `#FF3B30` from 90 to 100%. These are the dark bars and the colours of the lights. Light bars (v1.6.15) are `meter.bar.*`: `#33821A`, `#A26600`, `#D42B21`, since the bright colours measured 1.0–1.1:1 on an unlit bar.

### 2.4 Typography

All fonts are free under the SIL OFL and are bundled locally, with no CDN at runtime (`@fontsource-variable/sora`, `@fontsource/dm-mono`).

- **UI and keycap legends:** Sora (OFL, variable). Fallbacks: `-apple-system, "Segoe UI Variable", system-ui`.
- **Numbers:** DM Mono (OFL, weights 300/400/500), with fallback `ui-monospace, "SF Mono", Consolas`.
- Use DM Mono wherever digits must not jitter. Text at 11px and under stays at weight 400 or more.

| Style | Font | Size/Line | Weight | Tracking |
|---|---|---|---|---|
| `type.display` | Sora | 22/28 | 500 | -0.01em |
| `type.title` | Sora | 15/20 | 500 | -0.005em |
| `type.body` | Sora | 13/18 | 300 | 0 |
| `type.bodyStrong` | Sora | 13/18 | 500 | 0 |
| `type.caption` | Sora | 11/14 | 400 | 0.01em |
| `type.label` | Sora | 10/12 | 500 | 0.14em, UPPERCASE |
| `type.keycap` | Sora | 11/11 | 300 (400 on sm) | 0.1em, lowercase |
| `type.keycapLg` | Sora | 14/14 | 300 | 0.1em, lowercase |
| `type.timer` | DM Mono | 28/32 | 300 | -0.03em |
| `type.timerSm` | DM Mono | 13/16 | 400 | 0 |
| `type.mono` | DM Mono | 12/18 | 400 | 0 (transcript timestamps) |
| `type.transcript` | Sora | 13/20 | 300 | 0 |

### 2.5 Spacing (4pt base)

`space.0=0, 1=2, 2=4, 3=6, 4=8, 5=12, 6=16, 7=20, 8=24, 9=32, 10=40`.
- Pop-up padding: 16px.
- Gap between keycaps: 8px.
- Gap between sections: 16px.
- Header height: 40px.

### 2.6 Radii

| Token | Value | Use |
|---|---|---|
| `radius.xs` | 4px | Meter bars, chips |
| `radius.sm` | 6px | Inputs, menu items |
| `radius.keycap` | 9px | 40px keycaps |
| `radius.keycapLg` | 12px | 56px keycaps |
| `radius.md` | 10px | Toast, menu |
| `radius.popup` | 18px | Window |
| `radius.pill` | 999px | Recording pill |

### 2.7 Elevation and keycap shadows (exact CSS)

**v1.2 rendered keycap (current).** Each cap is a path-traced image of a moulded PBT cap seen from above (`docs/design/keycaps/render.py`, `sprites.py`; 192px WebP per color: white, dark, red, blue, orange, green, amber).
- **Drawing:** nine-slice the sprite: `border-image: <sprite> 56 fill / calc(size * .292) stretch`, so wide caps keep their corners. The element is `size` tall; the legend is centred on the dish (bottom padding 22% of the size).
- **blue-glass:** translucent resin that shows the switch mount.
- **Dark theme:** neutral caps use the `dark` sprite; colored caps add a drop-shadow glow of their own color.
- **States:** rest `drop-shadow(0 3px 3px rgba(0,0,0,.28))`; hover lifts 1px (fine pointers only); pressed and latched move 2px down with `brightness(.93)`; disabled 45% opacity and `saturate(.35)`.
- **Focus:** `outline: 2px solid color.focus; outline-offset: 3px`.
- **LEDs:** red-rec has a 5px light-core dot with a red glow; latched caps show a 4px green dot; the PinSwitch has its own state light (3.5).
- The `keycap.*` colors and `shadow.keycap.*` tokens describe the earlier CSS caps and are legacy.

The v1.0 and v1.1 CSS recipes are superseded. The v1.0 CSS below is kept for reference only.

A keycap is drawn as one element whose wall comes from a hard offset shadow. The layers, in order, are:
1. Inner top highlight
2. Inner bottom shade
3. Hard wall
4. Contact shadow
5. Ambient shadow

**Neutral light**
```css
/* rest */
box-shadow:
  inset 0 1px 0 rgba(255,255,255,0.85),
  inset 0 -2px 0 rgba(0,0,0,0.06),
  0 4px 0 #BDB8AE,
  0 5px 2px rgba(0,0,0,0.18),
  0 10px 18px -4px rgba(0,0,0,0.22);
transform: translateY(0);
/* hover */
box-shadow:
  inset 0 1px 0 rgba(255,255,255,0.95),
  inset 0 -2px 0 rgba(0,0,0,0.06),
  0 5px 0 #BDB8AE,
  0 6px 3px rgba(0,0,0,0.18),
  0 12px 22px -4px rgba(0,0,0,0.24);
transform: translateY(-1px);
/* pressed */
box-shadow:
  inset 0 1px 0 rgba(255,255,255,0.6),
  inset 0 -1px 0 rgba(0,0,0,0.08),
  0 1px 0 #BDB8AE,
  0 2px 1px rgba(0,0,0,0.20),
  0 3px 6px -2px rgba(0,0,0,0.18);
transform: translateY(3px);
/* active (latched, e.g. a selected source) */
pressed shadow, then transform: translateY(2px), plus a 3px x 3px LED dot in color.accent at top-right (6px inset)
/* disabled */
rest shadow at 40% opacity, legend color.text.tertiary, filter: saturate(0.3)
```

**Colored caps.** Use the same structure. Replace the wall color with the cap's skirt value from section 2.3. Change the inset highlight to `rgba(255,255,255,0.45)` and the bottom shade to `rgba(0,0,0,0.15)`. In dark theme, append the glow layer at rest and hover. Halve the glow when pressed.

**Blue-glass.** Add `backdrop-filter: blur(6px) saturate(160%)` and a 1px inner border `rgba(255,255,255,0.25)`. The top face is translucent, so content behind it shows through faintly.

**Neutral dark**
```css
box-shadow:
  inset 0 1px 0 rgba(255,255,255,0.10),
  inset 0 -2px 0 rgba(0,0,0,0.4),
  0 4px 0 #121214,
  0 5px 2px rgba(0,0,0,0.6),
  0 10px 18px -4px rgba(0,0,0,0.7);
```

**Top-face convexity.** Every cap has `background: linear-gradient(180deg, top 0%, bottom 100%)` plus an inner "dish": a pseudo-element inset 3px with `radius-3px` and `background: radial-gradient(120% 80% at 50% 0%, rgba(255,255,255,0.35), transparent 60%)`.

**Surface elevation**

| Token | Value |
|---|---|
| `shadow.popup` (light) | `0 0 0 0.5px rgba(0,0,0,0.12), 0 12px 32px rgba(0,0,0,0.18), 0 2px 6px rgba(0,0,0,0.08)` |
| `shadow.popup` (dark) | `0 0 0 0.5px rgba(255,255,255,0.10), 0 16px 40px rgba(0,0,0,0.6)` |
| `shadow.menu` | `0 0 0 1px rgba(0,0,0,0.20), 0 8px 24px rgba(0,0,0,0.16)` (light, v1.6.15: the ring is `border.window`; was `0 0 0 0.5px rgba(0,0,0,0.10)`); dark `0 0 0 0.5px rgba(255,255,255,0.1), 0 8px 24px rgba(0,0,0,0.5)` |
| `shadow.well` | `inset 0 1px 2px rgba(0,0,0,0.10)` |

### 2.8 Motion

| Token | Value | Use |
|---|---|---|
| `duration.instant` | 80ms | Press down |
| `duration.fast` | 140ms | Hover |
| `duration.base` | 220ms | Panel and content swaps |
| `duration.slow` | 360ms | Window resize morph |
| `duration.pulse` | 1600ms | REC dot loop |
| `easing.press` | `cubic-bezier(0.3, 0, 0.5, 1)` | Press down |
| `easing.spring` | `cubic-bezier(0.34, 1.2, 0.64, 1)` | Release (small overshoot; a click carries no momentum) |
| `easing.outStrong` | `cubic-bezier(0.23, 1, 0.32, 1)` | Press down and hover (90ms) |
| `easing.out` | `cubic-bezier(0.22, 1, 0.36, 1)` | System enter |
| `easing.in` | `cubic-bezier(0.55, 0, 1, 0.45)` | Exit |
| `spring.keycap` | stiffness 700, damping 30, mass 1 | JS spring alternative |
| `spring.window` | stiffness 380, damping 34, mass 1 | |

Rules:
- Press uses 90ms `easing.outStrong`. Release uses 200ms `easing.spring`.
- Hover effects run only on fine pointers. Touch taps show the pressed state, never hover.
- Window size changes animate height and width over `duration.slow` with `easing.out`. Content cross-fades over 120ms and shifts by 4px.
- REC dot: opacity animates 1 → 0.35 → 1 and the glow animates 12px → 4px → 12px, over 1600ms ease-in-out, looping forever.
- Countdown digits: each digit scales 1.25 → 1 with opacity 0 → 1 over 300ms `easing.spring`. The previous digit exits upward over 160ms.
- Countdown particles (v1.6.7, 2026-12-10, 4.3): on every digit 12 particles (16 on 1) burst from the cap's edges after 0–30 ms, travel 18–34 px with `easing.outStrong` (`cubic-bezier(.23,1,.32,1)`) plus a 3–7 px quadratic gravity arc, live 450–650 ms (opacity 1 until 35 %, then ease-out to 0; scale 1 → 0.6). Colors on 3 and 2: `--meter-low`, `--meter-mid`, `--meter-high`, `--focus`; on 1 all `--rec-dot`. The draw is `mulberry32` seeded with `9137 + (3 − digit) · 7919`, so the app reproduces the design exactly; the full algorithm is in 4.3. Reduced motion: no particles. The ring and the ripple are gone.
- Settings hotkeys disclosure (2026-12-13, 4.8): the section's height (`grid-template-rows` 0fr ↔ 1fr) and the chevron's 180° turn run over `duration.base` (220 ms) with `easing.out`, both ways. Reduced motion: no transition.
- Pill controls kept open (2026-12-06, 4.4): the pill widens 280 → 392 over `duration.base` (220 ms) with `easing.out`; it narrows faster, in 160 ms (leaving is quicker than arriving). The new controls fade in over 120 ms after a 60 ms delay, and fade out at once. From a keyboard shortcut, or with reduced motion, the width changes at once. Mute toggles never animate (only the button's sunk state changes).
- Menus (2026-12-14, 3.6 and 4.4, menu ⋯ proposal 2): a Menu opens from its button and closes back into it: `transform-origin` at the centre of the button, scale 0.9 → 1 and opacity 0 → 1 over `duration.fast` (140 ms) with `easing.out`; closing runs back over `duration.instant` (80 ms) with `easing.in` (leaving is quicker than arriving). The pill's ⋯ menu aims at the ⋯ also when it grows up over a pill at the bottom edge. Reduced motion: no scale, a 120 ms linear fade. The list of a Select keeps the fade and 8 px slide.
- Alerts (2026-12-06, 3.7): enter with a fade and 8 px down over `duration.base` `easing.out`; the state light comes on 220 ms later over `duration.fast` (an error blinks 3 times in 1080 ms, `steps(1)`); exit: light out in `duration.instant`, then fade and 4 px up in 140 ms. Hold to discard: 600 ms linear fill, 200 ms snap back. Reduced motion: opacity only, 120 ms linear, no blink.
- **Opening (2026-12-09, decision by Gabriel; motion exception):** runs on every app start in the Idle header, on the compact Wordmark (20 px caps, 3 px gap), never full screen; 0.86 s, then the c stays lit and still (slower version without the jitter, approved by Gabriel 2026-12-10, v1.6.6). Exact values and the pure scene functions: `docs/design/motion/abertura/abertura-idle.html`. Springs are given by duration and bounce (damping 1 − bounce, ω = 2π/duration).
  - 0.00 s: Idle opens with the c in the neutral face (white sprite in light, the theme's neutral cap in dark, as K E Y R E). K E Y R E start at 0.00 / 0.09 / 0.18 / 0.27 / 0.36 s; each pushes 2.5 px right in 100 ms with `easing.outStrong` (`cubic-bezier(.23,1,.32,1)`, it arrives with zero speed) and comes back with a 420 ms spring, bounce 0 (critically damped: no cap overshoots its place). No squash. The gap is 3 px, so no cap touches the next.
  - 0.45 s: the c takes the beat: it moves 4 px (100 ms out, 450 ms spring back, bounce 0) and presses 2 px down, the `.kc` press: 100 ms `easing.outStrong`, back with a 360 ms spring, bounce 0, scale 0.97 and the pressed shadow and `brightness(.93)` at the bottom.
  - 0.55 s: at the bottom of the press the sprite cuts from white to red (the legend turns white) under a blur that peaks at 0.67 px and fades over ±30 ms.
  - 0.74 s: the c lights: `.kc.red.lit`, a linear ramp (0.74 → 0.86 s).
  - 0.86 s: the c stays red, lit and **still** for as long as Idle is shown: no `kr-breathe`, no blink (2026-12-14, point 15, decision by Gabriel; until then it breathed with the `[■]` of the recording pill from 0.86 s). The lit face is the peak of `.kc.red.lit` with `animation: none`, the same as under reduced motion.
  - Reduced motion: no transform; the row stands still and the c is red and lit, steady (`animation: none`), as in the pill.
  - Loading (First model download, Transcribing while Whisper warms up): a loop of 1.4 s; each cap pushes 2 px (the c 1.5 px), 80 ms apart, out in 90 ms, back with a 500 ms spring, bounce 0.10; the c stays red and never lights, because loading must not look like recording. Reduced motion: no movement; the white caps dip to 65 % opacity in a 450 ms wave.
  - The blinking red c is the "recording" signal (MARCA.md §2), and only the pill uses it. The opening ends on the c lit and still (point 15, 2026-12-14), so Idle never looks like a recording.

### 2.9 Blur and vibrancy

- macOS: `vibrancy: 'hud'` (dark) or `'popover'` (light), with `visualEffectState: 'active'`.
- Windows (10 and 11) and Linux: a transparent window with `color.surface.popupSolid` at 0.96 opacity, and no system material.
- No acrylic on Windows 11 (2026-12-12, approved by Gabriel; it was `backgroundMaterial: 'acrylic'`): acrylic needs an opaque window, and Windows draws its own frame around one: a 1 px line in the accent colour of the system, pink or purple on some machines, and a corner of about 8 px that left a grey wedge outside our 18 px corner. The only edge of the pop-up is its own.
- In the solid form the panel and the pill have no outer shadow, only the inner 0.5 px top line: the window ends at the surface, so `shadow.popup` was cut off and left grey in the corners.
- Window ring (v1.6.15, light only): the panel and the pill, in every form, and the region bar and hint draw a 1 px ring of `border.window` (`rgba(0,0,0,0.20)`) inside their edge (`box-shadow: inset 0 0 0 1px`), so the window never melts into a light desktop. Dark has none (`transparent`).
- CSS fallback layer: `backdrop-filter: blur(30px) saturate(180%)`.
- Noise overlay: 2% monochrome noise PNG over the surface to prevent banding (optional).

---

## 3. Component inventory

### 3.1 Keycap (`Keycap`)
- **Sizes:**
  - `sm`: 32×32, radius 8, 3px wall
  - `md`: 40×40, radius 9, 4px wall
  - `lg`: 56×56, radius 12, 5px wall (the main REC cap)
  - `wide`: height 40, width set by content (min 64), horizontal padding 14
  - `act` (v1.6, footer action cap with a long label): **36 px** tall (9 steps of 4 pt), min width 88, horizontal padding 12, legend Sora 11 px / 400, tracking .08em. Used by Relaunch KEYREC, RESTART TO UPDATE, CONTINUE, DONE, CANCEL, SAVE, COPY, NEW REC and CHECK NOW. Reason: at 40 px with the old padding a long legend made a wide, heavy cap that competed with the content; 36 px keeps the 28 px touch target with margin and still reads as more important than `sm`.
  - Scale in one line: `sm` 32 (shortcut caps and row actions such as ALLOW and GET; legend 10 px; also the one key of an alert, 3.7) · `act` 36 (footer actions such as CONTINUE, RETRY and USE A SMALLER MODEL, and the Sources mode caps since v1.6.1; 11 px) · `md` 40 (toggle caps, 11 px) · `lg` 56 (REC, 14 px). Gap between caps in a footer: 8 px. One primary cap per footer or decision row, at the right edge (last).
- **Anatomy:**
  - `wall` (the shadow)
  - `face`: inset from the cap edge by 0 at top and 4px at bottom. The face sits above the wall.
  - `dish`
  - `legend`: icon 16px and/or lowercase Sora text
  - `led`: optional 4px dot at top-right
- **Variants:** `neutral | red-rec | blue-glass | orange | green` (plus `amber` for status-only display). In v1.6 `green` is retired from the UI: advance actions (CONTINUE, Relaunch KEYREC, RESTART TO UPDATE) use `blue-glass`. Reason: the green read as a success or "on" state, and its disabled form (faded lime) looked like a rendering bug. Blue is already the accent (`info`, focus), so the primary action and the focus ring share one family; only the c stays red.
- **OK (`green-glass`, 2026-12-08, asked by Gabriel):** the translucent cap of `blue-glass` tinted with the green of the meter and the LED (render tint `#80D400` in `keycaps/render.py`, sprite `keycaps/greenglass.webp`). Same size and proportions as GET: `sm` 32 (`sm` wide in a model row, min 48). Legend `ok` in dark ink `#0B2205`: **6.5:1** on the mean of its dish (`#73B12F`, painted with a feathered edge right under the letters to clear the switch mount seen through the glass) and **5.5:1** on the raw sprite pixels, the same in both themes; dark theme glow `rgba(155,225,93,0.40)`. **It is a state, never an action:** it marks a model that is on disk (4.8). There is nothing to do with it (the row chooses the model, the ✕ deletes it), so it is not a button: no hover, no press, no focus stop; the element around it carries `role="img"` and the state as its name ("tiny downloaded"). This is the one place where green is a cap again: green here means "on this computer", the meaning that made it wrong for an action.
- **Blue (advance) states:** rest = blue cap, white legend (about 8:1) · hover = lifts 1 px with a blue glow (pointer devices only) · pressed = sinks 2 px, brightness .93 · disabled = **the same blue cap at 45 % opacity**, no glow, no lift (2026-12-06: every CONTINUE is the blue key, also while it waits; it was a neutral cap with a grey legend). The low opacity and the missing glow and lift set it apart from rest; a disabled control is exempt from the contrast minimum.
- **States:** `rest | hover | pressed | active | disabled | focus` (focus is an overlay ring, see section 6).
- **red-rec special:** no LED dot. While recording the whole cap is lit: `brightness(1.35) saturate(1.4)` plus a strong red halo, breathing over `duration.pulse` (static with reduced motion). Legend `rec` at rest, `■` while lit. The lit C of the Wordmark uses `wordmark.halo` and `wordmark.haloGlow` for its halo: in light half of `recDot` and its glow (v1.6.15, point 13: the full halo turned into a pink blot on the light panel), in dark the same as the pill.
- **Legends:** keyboard-style abbreviations in lowercase Sora Light, e.g. `rec`, `ii` (pause), `■` (stop), `esc`, `⌘⇧r`. Icons are Lucide (ISC license) at 1.75 stroke.
- **Edge in light (v1.6.15, point 13):** the white sprite measures 1.3:1 against the panel at its top and left, so a neutral cap gets a 1 px contour of `keycap.edge` (`#7E8085`, 3.6:1 on the panel, 4.0:1 on white): two drop-shadows with no blur, `drop-shadow(1px 1px 0 edge) drop-shadow(-1px -1px 0 edge)`, first in the cap's filter list, so the contact shadow follows the outlined shape. The sprite and its face do not change and the sprites are not rendered again. Coloured caps have no contour (`transparent`), nor do the Wordmark's caps (a logo, MARCA.md) or a disabled orange cap that is not shown white. Dark: `keycap.edge` is `transparent`.
- **LED of a latched cap in light (v1.6.15):** a 1 px rim of `keycap.ledRim` (`#5D7C41`, `color-mix(meter.low 45%, text.onLight)`, the rim of the all-set light), `box-shadow: 0 0 0 1px`, so the green dot reads on the white face. Dark: none.

### 3.2 Recording timer (`Timer`)
- Format `HH:MM:SS` in `type.timer` (expanded) or `type.timerSm` (pill). Show hours only after 59:59.
- Colon separators use `color.text.tertiary`.
- Paused: the digits blink at 50% opacity every 1s. Reduced motion: show a static "PAUSED" label instead.

### 3.3 Audio level meter (`LevelMeter`)
- 12 vertical bars, each 3px wide with a 2px gap. Height 16 (pill) or 24 (expanded). `radius.xs`.
- Track color is `surface.sunken` with `meter.track` over it (`rgba(0,0,0,0.08)` light, `rgba(255,255,255,0.08)` dark; until v1.6.15 the hairline, same values). Lit bars use the meter gradient by index: bars 1 to 8 green, 9 to 11 amber, 12 red, in `meter.bar.low`, `.mid` and `.high`: the meter colours in dark, and in light (v1.6.15) leaf green `#33821A`, dark amber `#A26600` and red `#D42B21`, 3.3, 3.2 and 3.4:1 on an unlit bar (the bright ones measured 1.0–1.1:1).
- Attack is instant. Release decays at 300ms. A peak-hold tick lasts 800ms.
- One meter per source (mic and system), labeled `MIC` / `SYS` in `type.label`.
- Where the readings come from: the capture meter (a 50 ms AudioWorklet window, at most 20 readings a second) while a recording is prepared and runs; in Sources also the live microphone test (2026-12-14, point 6, 4.2). Idle shows no reading of its own.
- Muted: all bars at the track color and a slashed icon.
- Pill meter (2026-12-06): the merged 8-bar meter shows only the inputs that are going into the file. With the mic muted it moves with the system audio alone; with every input muted it shows the muted state, all bars at the track color at 50 % opacity, with no slash. The slashed icon is the mic button next to it (4.4).
- Muted vs unavailable: muted is a choice the user undoes with one click (the button is sunk); unavailable is a missing input (off in Idle, or disconnected). An unavailable input's own meter is `.meter.cut` (empty bars with a diagonal stroke); the merged pill meter never shows the stroke.
- Off vs unavailable in Idle and Sources (2026-12-14, decision by Gabriel, point 8): a channel the person switched off (its pin off) has empty bars crossed by the same diagonal stroke in grey, `text.tertiary` (`.meter.off`; `aria-valuetext` "Off" / "Desligado"). An unavailable channel keeps its stroke in `text.secondary` (`.meter.cut`, which wins over off) and, so that the two are never confused, the word **Unavailable** (pt-BR **Indisponível**) takes the place of the device name; the reason (for example "Needs macOS 13 or later") becomes the tooltip of that word and the description of the disabled pin. The pill keeps its own rules: muted, no stroke.

### 3.4 Source picker (`SourcePicker`)
- **Row 1, "MODE":** a segmented row of three `wide` neutral keycaps: `SCREEN`, `WINDOW`, `REGION`. The selected cap uses the `active` state (latched down with an LED).
- **Audio:** two channel columns side by side (`SourceRow`, one each for `MIC` and `SYSTEM`): the tracked label, an md `PinSwitch`, a `LevelMeter` (sm) and the device name (11px, truncated) with its `▾` menu trigger. The Idle summary shows the same inputs as compact rows.
- **Label flips the channel (2026-12-14, decision by Gabriel, point 17):** in Idle and Sources a click on the `MIC` / `SYS` (`SYSTEM`) label turns the channel on or off, as the pin of the same row does. The label is the `<label for>` of the pin, so the pin stays the one control: one switch for assistive technology (named by the channel, "Microphone", "System audio"), and the keyboard reaches it only on the switch. The label's hit area is at least 24 px tall and 4 px wider than its text on each side, laid around the text (a `::before`), so no row or column grows; the label goes to `text.primary` under the pointer. While the pin is disabled (unavailable, or Idle veiled for want of disk) the label is inert, with the default cursor. In the pill the mic and system buttons already toggle the mute (4.4).
- **Thumbnail grid (row 2, under the mode row; SCREEN, WINDOW, and REGION with an area kept):** 2 columns of 148×84 thumbnails spread with `space-between` (16 to 344 px), `radius.sm`, the name under each, in a scroller of its own. Selected = 2px `focus` outline plus a 2px offset. Details in 4.2 (2026-12-08).

### 3.5 Pin switch (`PinSwitch`): side lever, V3 (2026-12-06, chosen by Gabriel)
- **The part:** today's knurled aluminium pin seen from the side, a lever that turns about a pivot over a PBT pill base (the plastic of the keycaps: white on light, dark on dark), with a thin slit of light along the base inside a hairline dark frame. Path-traced in the keycap and knob pipeline (`docs/design/keycaps/hw7.py`): `keycaps/hw/alav-base-w.webp` / `alav-base-d.webp` (base, unlit), `alav-base-w-on.webp` / `alav-base-d-on.webp` (the same base with the slit lit), `alav-pino.webp` (the pin, the same in both themes), all 192 px squares; geometry in `alav-meta.json` (pivot at 69.49 % of the square, the middle of the knurl at 29.20 %). Tokens: `hardware.pin.*` in `tokens.json`. It replaces the five-frame pin (`pin-w/d-0..4`, v1.4–v1.6.4) in every use: Idle, Sources, Settings.
- **States:** off = the lever leans left, −26°; on = it leans right, +26° (`hardware.pin.throw`). The side of the lever is the first sign of the state; the slit is the second: **off** a groove of the same plastic, **on** a thread of the keycap LED green with a short halo (rendered in the lit base, no CSS colour). So the state never rests on colour alone, and `role="switch"` with `aria-checked` carries it to assistive technology.
- **The light belongs to the component** and is on by default, so every use shows it with no per-screen change. A `led` prop (boolean, default `true`; `.pin.no-led` in the design system CSS) leaves the slit out where Gabriel decides a row must stay without it; the lever and `aria-checked` still carry the state there. **Disabled:** the slit stays out even when the stored value is on, so an unavailable source never looks live; the lever still shows the stored side, and the whole part fades to opacity .4.
- **Sizes:** sm, the rows of Idle and Settings: a **36×30** box drawn from a 40 px sprite square (`size.pinSm`); md, the channel columns of Sources: a **58×48** box from a 64 px square (`size.pinMd`). The square is centred across the box with its top 11.3 % of the square above it (the tip of the upright pin), so it overhangs the box by 2–3 px at the sides; the box is what the layout sees, with no negative margins. The turning arm is clipped to its square (its empty corners would otherwise widen a scroller).
- **Hit box (v1.6.4 rule kept):** at sm the hit box reaches 1 px above and below the box, 36×32; md takes its 58×48 box. A row that holds a pin is at least 32 px (Idle) or 36 px (Settings), so two hit boxes never overlap and a pin never reaches into the control above or below it.
- **Motion:** a state change springs the arm across in `hardware.pin.springDuration` (260 ms) with `easing.spring`. A press gives 4° toward the other side at once (`hardware.pin.preload`, `duration.press` 90 ms, `easing.outStrong`), so the press is felt before the release. Past 3 px of horizontal travel (`hardware.pin.dragSlop`) the lever follows the pointer 1:1, the middle of the knurl staying under it (degrees per px = 1 rad / the pivot-to-knurl distance), with the knob's rubber band past the throw (`hardware.pin.rubberBand` .55, never past twice the throw); on release the velocity is projected (a decay of .99 per ms, as the knob) and picks the side; a release without a drag toggles. The slit comes on as the lever seats: `duration.fast` (140 ms) `easing.outStrong` after `hardware.pin.lightDelay` (150 ms); it goes out as soon as the lever leaves, in `duration.instant` (80 ms). Space / Enter (and assistive technology) toggle at once with no motion, and so does a change that comes from the owner. Reduced motion: no transition at all.
- `<button role="switch" aria-checked aria-label>`. Focus: 2px `focusRing` ring, 2 px outside the box (radius 12 % of the sprite square). Disabled: opacity .4, out of the tab order. Contact shadows: base `drop-shadow(1px 1px 0 #7E8085) drop-shadow(-1px -1px 0 #7E8085) drop-shadow(0 3px 3px rgba(0,0,0,.28))` on light (v1.6.15: the `keycap.edge` contour first, as on the neutral keycaps, since the white base measured 1.5–2.0:1 at its top), `drop-shadow(0 0 .6px rgba(255,255,255,.3)) drop-shadow(0 3px 4px rgba(0,0,0,.5))` on dark (a thin rim light); the arm `drop-shadow(0 2px 2px rgba(0,0,0,.22))`. Forced colors: the picture stays as it is (`forced-color-adjust: none`), the lever side carries the state, and the ring takes the system colour.
- The round state lamp of v1.6.4 (an LED beside the old pin: a dim lens of `text.secondary` 18 % with a rim at 80 % off; `keycap-led`/meter green with a darker rim and a `0 0 6px 1px` glow on) left the pin with V3; its recipe lives on as the alert light (3.7).

### 3.6 Menu (`Menu`)
- `surface.raised` with vibrancy, `radius.md`, `shadow.menu` (the pill's ⋯ menu draws an inner hairline instead, 4.4, 2026-12-14), 4px padding, minimum width 180. In light the ring of `shadow.menu` is 1 px of `border.window` (v1.6.15), so the white menu has an edge on the light panel.
- Items are 26px tall, `radius.sm`, 8px horizontal padding, using `type.body`.
- Hover and keyboard highlight (2026-12-14, menu ⋯ proposal 3, approved by Gabriel): background `surface.sunken`, the grey of a hovered row of the app's lists (IconButton, the device of a channel), with the text in `text.primary`; the icon and the shortcut hint stay `text.secondary`. It replaces the blue of v1.6.3 (`color-mix(in srgb, focus, text-on-light 28%)` with white text), which the list of a Select still uses for its active option. One highlight at a time: it is the entry's focus, whether the pointer or the keys put it there. Windows High Contrast keeps `Highlight`/`HighlightText`.
- Motion (2026-12-14, menu ⋯ proposal 2): the menu comes out of its button and goes back into it, scale 0.9 → 1 and opacity, with `transform-origin` at the centre of the button wherever the menu sits (under it, over it, or where the pill puts it, 4.4); timings in 2.8.
- Shortcut hints go on the right in `type.mono` `text.secondary` (never tertiary).
- Separators: 1px `border.hairline` with 4px vertical margin.
- Checkbox items (2026-12-06, "Keep controls open" in the pill ⋯): `role="menuitemcheckbox"` with `aria-checked`; a ✓ (13 px) at the right, where a shortcut hint would sit, only while checked. The pill ⋯ menu is 224 px wide, because the Windows hint "Ctrl+Shift+M" does not fit in 200.

### 3.7 Toast (`Toast`): alerts, "lâmpada de painel" (2026-12-06, direction A)
Every alert is the same plate with a **state light** at the left, beside the leading icon and on the title line (2026-12-08, Gabriel's request; it was in the top-right corner, next to the ✕), like an indicator lamp on a rack panel. The light is the PinSwitch light (3.5) in the meter colours; the 4 px coloured stripe and the coloured icons are gone. No new colours.
- **No triangle on warnings (2026-12-14, point 20, decision by Gabriel):** a warning (`meter-mid` light) draws no `alert` triangle, neither as its level's icon nor when one is asked for: the amber light already says it. The text then starts right after the light, at 12 + 8 + 8 = **28** (one grid column), and so do the body and the action row. A warning that names its subject keeps that icon (`mic-off`, `hard-drive`), and info, success and error keep theirs. The level is still told without colour: `role="alert"` and the words (title and body); the light stays `aria-hidden`.
- **Plate:** `surface.raised`, `radius.md`, `shadow.menu` (in light its ring is 1 px of `border.window`, v1.6.15, so a white alert on the panel has an edge), padding 12 (`space.5`; at the bottom 8 under a key row and 6 under a text-only row, so the visible gap stays 12: the key face ends above its wall and link text sits 6 px inside its 28 px target). Grid: light 8 px, 8 px gap (`space.4`), icon 16 px (`text.secondary`, it names the subject: `mic-off`, `hard-drive`, `monitor-off`…; none on a warning without a subject, point 20), 8 px gap, then title (`bodyStrong`, 13/18 weight 500) and body (`caption`, 11/14 weight 400, `text.secondary`). Only the ✕ pads the right: 24 px on the title and on the body with ✕, so a second line never runs under it; without ✕ both use the full width. The action row starts 8 px under the body (2 px for a text-only row).
- **Widths:** the alert takes the width of its host. Under the panel 328 (the content edges, 360 − 2 × 16), centred. Under the pill the pill's width (280, 392 with the controls kept open), left-aligned with it.
- **Proportions (checked as a modal in the layout, 2026-12-06):** the plate is a smaller sibling of its host: radius `md` 10 (the Menu's, also opened under the pill) against the panel's 18; padding 12 against the panel's 16; title `bodyStrong` under the panel's `title`, so it never outranks the screen. Every edge is on the 4 pt grid: the light (left 12, top 17, 8 px), the icon (left 28, top 13, 16 px) and the ✕ (top 7, 28 px) are centred on the 18 px title line (centre 21), so the row reads light · icon · title, and the text starts at 12 + 8 + 8 + 16 + 8 = 52 (it was 36); on a warning with no icon it starts at 28 (point 20). The light comes **before** the icon: it is the plate's status, read first and always on the 12 px content edge, the same column on every alert and on the welcome one (where it sits before the title, since the wordmark has no icon); the icon after it names the subject and leads straight into the title, so the pair icon + title stays together. With ✕ the button box is 8 from the right edge and its 14 px glyph lands 3 px inside the content edge. The corner now holds only the ✕. Measured heights: 58 (title + one line, no action), 82 (text action), 94 (key row), 108 (Discard at 272, body on two lines). The cards draw the alert 12 px under its host.
- **Levels (the light):**

| Level | Light | Role | Examples |
|---|---|---|---|
| info | off: lens `text.secondary` 18 %, rim 80 %, no glow | `status` | Paused while the computer slept, Recording stopped by the system, Recording discarded, Import cancelled, Compacting cancelled, The video is already compact |
| success ("all set") | `meter-low`, rim `color-mix(meter-low 45%, text-on-light)`, glow `0 0 6px 1px` | `status` | You're all set, Copied 1,842 words, Saved transcript.srt, Compact copy saved · 1.2 GB (Show) |
| warning | `meter-mid`, rim `color-mix(meter-mid 45%, text-on-light)`, glow at 80 %; **no triangle** (2026-12-14, point 20): only a subject icon, if any | `alert` | Microphone disconnected, Low disk space, Paused: disk too slow, Compact copy not made |
| error | `meter-high`, rim `color-mix(meter-high 60%, text-on-light)`, glow at 70 %; **blinks 3 times** when it lights (1080 ms, `steps(1)`), then steady | `alert` | Recording stopped, Microphone unavailable, Can't start recording, Can't import this file, Couldn't import the video |
| decision | the light of its level | `alert` | Recover the last recording?, Microphone unavailable |
| destructive confirmation | `meter-mid` | `alertdialog` (+ `aria-label`) | Discard this recording? (Jornada 11) |

  The light is 8 px (`aria-hidden`; the words carry the meaning, never the colour alone). In dark the rim is the pure light colour (the darkened rim vanishes on the dark plate). Measured rims: light ok 4.39, warn 4.73, err 6.00, off 3.84; dark ok 9.94, warn 8.84, err 4.42, off 4.45. Text: title 15.74 / 14.02, body 5.97 / 6.10 (light / dark).
- **Buttons (one rule):** at most **one key** per alert: the primary action, the system's **small key `kc sm`** (32 px, legend 10 px, the same key as GET, ALLOW and CHANGE in panel rows; no alert-specific size), blue, or red when it deletes, at the far right of an action row aligned with the title. Any other real choice is **quiet text** (12/16 weight 500, `text.secondary`, underlined at 45 %, 28 px tall hit area) at the left of the row. A button that would only close (OK, Dismiss, Keep, Not now) is never drawn as a button: it is the **✕ in the corner** (IconButton 3.9, 28 × 28, `ic('x')` 14 px, `aria-label` of what it does: "Dismiss", "Not now", "Keep recording"), alone in the top-right corner. Esc does what the ✕ does. Tab order: text → key → ✕.
- **Behaviour:** if an alert has a control (✕, key or text), it **stays until used**; if it has none, it **goes after 4 s**, and the timer stops while the pointer or the focus is on it. This **replaces the old rule "every toast disappears after 4 s"** (which `Toast.vue` follows today: `TOAST_DURATION_MS` 4000 unless `duration: 0`). At most 3 at once, newest at the bottom.

| Type | Examples | Today | Now | Closes with | Role |
|---|---|---|---|---|---|
| All set | Copied, You're all set | 4 s, pauses on hover/focus | 4 s; **6 s** when it carries a text action (Saved transcript.srt · Show) | time, esc | status |
| Info | Paused while the computer slept, Recording stopped by the system, Recording discarded | 4 s | 4 s | time, esc | status |
| Warning | Microphone disconnected, Low disk space, Paused: disk too slow | 4 s | stays with ✕; also goes when the cause ends | ✕, esc, cause | alert |
| Error, no decision | Recording stopped | 4 s | stays with ✕ | ✕, esc | alert |
| Decision | Recover, Microphone unavailable, Recording failed (permission) | Recover stays; others 4 s | stays until a choice: one key + text; ✕ "Not now" only where not choosing is valid; **Recover has no ✕** | key, text, ✕ | alert |
| Blocking | Can't start recording (< 500 MB) | toast over the veiled Idle | stays while blocked, **no controls** (the panel's ✕ stays active); goes by itself when space returns | cause | alert |
| Destructive confirmation | Discard this recording? | menu with KEEP and DISCARD | KEEP became the ✕ "Keep recording" (initial focus); **hold DISCARD 600 ms**; esc keeps | ✕, esc, hold | alertdialog |

- **Discard confirmation (Jornada 11):** under the pill, at its width. Title "Discard this recording?", body "12:47 of video and audio will be deleted. Hold to discard.", a `[esc] keeps` hint (24 px mini cap with a 10 px legend, not focusable; it was 20 px, too faint, until 2026-12-13) at the left of the row, lined up with the title at 28 (no triangle since 2026-12-14, point 20; it was at 52, after the icon), DISCARD (red `sm`, 32 px) at the right, ✕ "Keep recording" in the corner with the focus when it opens. Hold: the face fills from the bottom over 600 ms linear (`text-on-color` at 34 %, `clip-path`), releasing early snaps back in 200 ms; Space/Enter must be held too; a click with no pointer (assistive technology, `detail === 0`) confirms at once. If holding proves too much in use, fall back to a simple click.
- **Motion:** enters with a fade and `translateY(-8px)` → 0 over `duration.base` (220 ms) `easing.out`; the light comes on 220 ms later as a `duration.fast` (140 ms) colour change (the error then blinks 3 times). Exit: the light goes out in `duration.instant` (80 ms), then the plate fades and rises 4 px in 140 ms. Key press as 3.1 (down 2 px in 90 ms, back in 200 ms spring); the ✕ scales to .94 and text to .97 over 120 ms `easing.outStrong`. Hover only on fine pointers. Reduced motion: opacity only, 120 ms linear, the light on at once, no blink; the hold fill still shows (it is the information).
- **Inline notes** (a row in a panel, `note_line`): a 6 px light of the same level and `caption` text in `text.secondary`, no tinted band; a single action is text (Re-run as… in Done).
- **Recovery notice (Jornada 06):** a decision. RECOVER is the key (blue, far right) and opens the recovered recording; Discard is text and moves the recovered recordings to the Trash. No ✕.
- **Decided by Gabriel (2026-12-06):** the error light is `meter-high` red blinking 3 times; the duration rule (no control: 4 s; with a control: stays until used, replacing "every toast disappears after 4 s"); Recover has no ✕; the alert sits where the design draws it today (under the panel or the pill; `ToastHost`'s top placement in the app must follow); the alert key is the system's small key (`sm`, 32 px), not a size of its own, for consistency with the other screens. Still open: **Tab trap: not decided** (whether focus stays inside the Discard confirmation while it is open is still open; today only the initial focus on ✕ and esc are specified).

### 3.8 Transcript view (`TranscriptView`)
- `surface.sunken` well, `radius.sm`, `shadow.well`, 12px padding, scrolls vertically.
- Each segment: a timestamp column 64px wide (`type.mono`, tertiary, `00:01:23`) followed by text (`type.transcript`).
- Active or hovered segment: background `rgba(47,107,255,0.08)`.
- Low-confidence words get a dotted underline in `warning`.
- Search field on top, 28px tall. Focus (2026-12-14, point 14, Gabriel): no ring and no blue line around the field; see the search-field rule in 6.
- Scrollbar: thin, 6px, overlay style.

### 3.9 Smaller parts
- **`ProgressBar`:** 4px tall, `radius.pill`, track `surface.sunken`, fill `color.info`. In indeterminate mode a 30% segment loops every 1.2s.
- **`IconButton`:** 28×28, flat, `radius.sm`. Hover: `surface.sunken`. Header tools (⚙ ✕) sit 8 px apart (v1.6.4), because they are two commands with different consequences. The settings button uses the registered `settings` icon, which is Lucide `settings-2` (two sliders), never a gear (v1.6.3).
  - Toggle form (2026-12-06, pill mutes): `<button aria-pressed>` with a fixed `aria-label`; the state is in `aria-pressed`, never in the label. Pressed = sunk: background `surface.sunken`, inset shadow `0 1px 2px rgba(0,0,0,.14)` (`.5` in dark) and the icon in `text.primary`; the icon also changes (`mic` → `mic-off`, `volume` → `volume-x`), so the state never rests on the background alone. Disabled: opacity .4, no hover, no click. CSS: `.iconbtn.tgl`.
  - Icons added to the asset index for the pill: `flag` (Add marker), `trash-2` (Discard…), `chevrons-right-left` (Collapse controls), next to the existing `mic`, `mic-off`, `volume`, `volume-x`.
- **`Select`:** 28px tall, `radius.sm`, `surface.sunken`, chevron on the right.
- **`KeyComboField`:** shows the combo as a row of `sm` neutral keycaps (e.g. `⌘` `⇧` `R`). On click it says "Press keys…" with a blinking caret.
- **`Wordmark`:** 6 keycaps K E Y R E C. K E Y R E are `neutral`, C is `red-rec`; its LED exists only while recording (off at rest, blinking while recording, steady with reduced motion; MARCA.md §2, v1.6). Exception (v1.6.5, 2026-12-09): in the Idle header the c plays the opening and then stays lit (`.kc.red.lit`, 2.8, 4.1), and **still**: no breathing, no blink, since 2026-12-14 (point 15, Gabriel). `wordmark(tag, led='off'|'blink'|'lit')`. Full form: `sm` caps, 4px gap, tagline below in `type.label` with +0.24em tracking, `text.secondary`. Compact form (panel header): 20px caps, 3px gap, no tagline. Every app screen uses only the compact form, left-aligned in the 40 px header, Permissions and the first-run model included (2026-12-06, MARCA.md §8); the full form with the tagline is for brand material and marketing, never an app screen.

---

### 3.10 Knob (`Knob`)
- The crista knob: a fin (chicken-head) knob in dark PBT with a light line on top. Path-traced every 10° from −150° to +150° (`keycaps/hw/nk-crista-0..30.webp`, generator `keycaps/hw4.py`), packed as one sprite sheet. The body itself turns: the two nearest frames are cross-faded.
- Used for a choice of 3 or 4 fixed values: Countdown (off · 3 · 5 · 10 s), Theme (Auto · Light · Dark), Export format (TXT · SRT · VTT · MD). 3 values sweep 140°, 4 values 200°.
- Sizes: `size.knob` 52 (Settings) and `size.knobLg` 56 (Done). The control box is size + 56 tall to hold the detent dots (3px, 55% opacity) and the value labels (Sora 11px, `text-secondary`; the current one 600 in `text-primary`).
- Drag 1:1 with pointer capture: 36px of travel per detent, right or up turns clockwise. Past the ends the value rubber-bands (`o·0.55 / (1 + 0.55·|o|)`). On release the velocity is projected to a detent and a critically damped spring (period 0.3s) settles there; grabbing it mid-flight takes over from the current angle. A click without drag steps to the next value; a click on a label goes to it. Press: `scale(.97)`, 120ms.
- Arrow keys, Home and End change the value instantly, with no animation. Reduced motion: every change is instant.
- `role="slider"` with `aria-valuemin`, `aria-valuemax`, `aria-valuenow` and `aria-valuetext` (the label). Focus ring 2px `focusRing`, offset 8px.
- Shadow (`shadow.knob`): light `drop-shadow(0 4px 4px rgba(0,0,0,.32))`; dark adds a thin rim light `drop-shadow(0 0 .6px rgba(255,255,255,.42))` before `drop-shadow(0 4px 5px rgba(0,0,0,.55))`, so the dark body separates from the dark panel.

## 4. Screens and states

The pop-up width is fixed at **360px** for every panel state. Height varies, and the window morphs between heights. Recording states use the compact **pill** form. All heights include the 16px padding.

### 4.1 Idle (360×236)
```
╭──────────────────────────────────────────╮
│ [K][E][Y][R][E][C]               ⚙   ✕  │ compact Wordmark (no tagline), drag region
│ 🖥 Screen · Display 1                  ▾ │ source line, no well (click → 4.2)
│  MIC  MacBook Pro Mic       ⫽ ▮▮▮▮▮▯▯▯   │ label, device, then pin glued to its meter
│  SYS  System Audio          ⫽ ▮▮▯▯▯▯▯▯   │
│                                ┌─────┐   │
│  Start recording               │ rec │   │ label over the key hint, lg red-rec cap
│  ⌘⇧R                           └─────┘   │ at the right edge (v1.6.4)
╰──────────────────────────────────────────╯
```
Opening (v1.6.5, 2026-12-09, decision by Gabriel; slower since v1.6.6, 2026-12-10): on every app start the Idle header plays the opening on its compact Wordmark (2.8): a calm beat runs K E Y R E, 90 ms apart and with no overshoot, the c presses, turns from white to red at the bottom of the press, lights (0.74–0.86 s) and then stays red, lit and still for as long as Idle is shown, with no `kr-breathe` and no blink (2026-12-14, point 15, decision by Gabriel; it breathed from 0.86 s until then); reduced motion shows the same c red and lit, steady. So the resting state of the Idle header is the c red and lit (`.kc.red.lit`), not the plain red c of the other screens; the static frames show that state. The opening plays once per start, not on each return to Idle from Sources or Settings.
Header and source (v1.6.4): the compact Wordmark with ⚙ and ✕ 8 px apart, and no rule under the header. The source line is plain text on the surface (no well): the icon of the kind (`monitor` for Screen, `app-window` for Window, `scan` for Region), "Kind · Name" in `bodyStrong` `text.primary` (truncated with an ellipsis) and a `▾` at the far right. Footer (v1.6.4): the primary action sits at the right edge, as in every footer (3.1): "Start recording" (`title`) over the shortcut (`mono`, `text.secondary`) on the left, REC at the right.
Compact rows ("Linhas compactas"): in v1.6 the small pin switch sits right next to its meter (pair [pin][meter] at the right end); the label and the device name stay on the left. Unavailable channel (for example SYS before macOS 13): the pin is disabled and the meter shows empty bars with a diagonal cut (`.meter.cut`, aria-label "Unavailable"). Since 2026-12-14 (point 8) a channel that is off is also struck, in grey (`text.tertiary`, `.meter.off`), so the unavailable one says **Unavailable** in place of the device name, with the reason as its tooltip and as the description of the pin (it was the reason itself until then). The rule is shared with Sources (4.2) and defined in 3.3. The MIC and SYS labels flip their channels as the pins do (2026-12-14, point 17; rule in 3.4). Not enough disk (<500 MB): a veil in the popup surface colour covers gear, source row, inputs, REC and the shortcut hint (78% surface in light, 80% in dark); the meters stop (empty, nothing is monitored); the label reads "Not enough space" and only ✕ stays active. First run: a "You're all set" toast carries the Wordmark; the keys press 2 px in sequence (60 ms stagger, 180 ms each, 0.72 s total, no LED) and stay still; with `prefers-reduced-motion` it is static. Alerts follow 3.7 (2026-12-06): one small key (`kc sm`, 32 px, the same as GET, ALLOW and CHANGE) at the right for the primary, the alternative as text, ✕ for what only closes; the welcome toast has a `meter-low` light and no control, so it goes after 4 s. The no-space alert ("Can't start recording", error light) has no control and stays while the disk is short. **Height note:** the pins need 28px rows, so Idle is 236 tall (was 220). The Electron window height for Idle changes to match; Countdown keeps its own 220 frame.

### 4.2 Source selection (360×428)
```
╭──────────────────────────────────────────╮
│ ‹ Back          Sources                  │
│ MODE                                     │ label
│ [ SCREEN ]•      [ WINDOW ]    [ REGION ]│ act mode caps (36 px), spread, first
│ DISPLAYS  (WINDOWS · REGION)             │ label follows the mode
│ ┌────────────┐            ┌────────────┐ │ thumbnails 148×84, two columns
│ │ ▤▤  ▥      │            │   ▤▤▤      │ │ space-between (16 to 344 px),
│ └────────────┘            └────────────┘ │ in their own scroller
│ Display 1                 Display 2      │ name under the tile
│        MIC                SYSTEM         │ two channel columns
│         ⫽                   ⫽            │ md PinSwitch
│     ▮▮▮▮▮▮▯▯▯           ▮▮▮▯▯▯▯▯▯        │ LevelMeter
│  MacBook Pro Mic ▾     System Audio ▾    │ device + menu
│                                          │ 16 px (section gap)
│                                 [ DONE ] │ act neutral cap, right edge, 16 from bottom and right
╰──────────────────────────────────────────╯
```
"Teclas e canais": the three capture caps stay because they decide in one click; Mic and System become two channel columns.
Header (2026-12-14, point 7): ‹ Back, then the title 12 px after it (`space.5`), the same header as Settings, Library and About (4.8); the chevron sits 2 px (`space.1`) from the word. The header is a drag region and Back opts out (5); the title is never laid over Back.

Order A (2026-12-08, chosen by Gabriel; replaces the v1.6 order with the thumbnails first): 1) the MODE label and the SCREEN / WINDOW / REGION caps, which say how to capture; 2) the thumbnail label and the grid, which choose the monitor or the window; 3) the audio channels; DONE last. The mode label reads **Mode** (pt-BR **Modo**; tracked caps by `type.label`, so it shows as MODE), in the app, the cards and the prototype alike ("Capture" is retired). The thumbnail label follows the mode: Displays (SCREEN), Windows (WINDOW), Region (REGION with an area kept, see below). Since v1.6.1 the caps use the `act` size (36 px).
Frame (2026-12-08, chosen by Gabriel): the thumbnails are **148×84** (the box the OS listing fits a picture into, so a 16:9 display fills it), and the window grows to **360×420** to hold them (was 360×400 with 148×64 tiles). Footer room (2026-12-09, chosen by Gabriel): the footer sits **16 px** under the channels (the device names), the section gap of 2.5 (it was 8, the gap inside a group, so the footer hung from the SYSTEM channel), and keeps 16 px to the bottom and right edges (DONE at 256–344, under REGION); the window grows to **360×428** for those 8 px, which go above the footer and not into the grid (in the app a Sources-only `padding-block-start: var(--space-4)` on the footer, over the view's 8 px gap).
Thumbnail grid (2026-12-08, chosen by Gabriel): two 148 px columns with `justify-content: space-between`, so the first column starts at the left content edge (16 px) and the second ends at the right one (344 px), under SCREEN and REGION; 12 px between rows. The grid is the only part of Sources that scrolls: header, mode row, channels and footer stay where they are, and the grid takes the room left between the mode row and the channels (at 360×428 exactly one row, 118 px, as at 360×420; the header rides 4 px into the padding as in every view, `.kr-view__hdr`).
Grid scroller (2026-12-08): it scrolls vertically only, by wheel, by dragging the thumb and with the arrow keys (the focused tile is scrolled into view, `block: nearest`). The scrollbar is a 6 px thumb in `--scrollbar-thumb`, radius 3, with no track; it sits in the pop-up's right padding (4 px from the window edge) and its gutter is always reserved, so the columns never move when the list grows. The scroller has 4 px of padding around the tiles (8 px at the bottom, laid over the gap above the channels), so the outline of the chosen tile is never cut, and the focused tile is scrolled clear of the edge (`scroll-padding`). Where tiles are hidden, its edge fades out over 10 px (a mask, bottom, top or both), which at rest falls in the padding and never dims a name; when every tile fits there is no fade and no scrollbar. The scrollbar is the hint that more is below; there is no "more" label or arrow.
Tile (2026-12-08): the preview is 148×84, `radius.sm`, on `surface.sunken` with a 0.5 px `border.hairline` inner line. In the app it is the OS thumbnail, drawn whole (`object-fit: contain`: a window narrower than 16:9 sits centred on the sunken ground, never cropped); before the picture comes the tile shows the icon of its kind (`monitor` or `app-window`, 16 px, `text.tertiary`) in the middle. The design cards and the prototype draw a believable stand-in of the OS picture (a desktop with a taskbar and windows, a document window, a terminal) in muted neutral colours, never KEYREC colours or keycaps. The name sits under the preview, 6 px below: `type.caption`, `text.secondary`, one line cut with an ellipsis (the full name in the tooltip). Chosen: a 2 px `focus` outline 2 px out around the preview and the name in `text.primary` at weight 500; no check badge (the outline and the name carry it, `aria-checked` tells assistive technology). Keyboard focus adds a 2 px band of `focus` at 30 % inside the outline gap, so focus is seen even on the chosen tile.
Mode row spread (2026-12-08, asked by Gabriel): the three mode caps are spread across the content width with `justify-content: space-between`: SCREEN on the left content edge (16 px), REGION on the right one (344 px), equal space between them. The caps keep their `act` size (36 px, min width 88), they are not stretched; 8 px stays the least gap. At 360 px that is 88 + 32 + 88 + 32 + 88 = 328.
Live MIC meter (2026-12-14, decision by Gabriel, point 6): while Sources is shown, the MIC meter moves with the chosen microphone, with no test button, so the person can check it before recording. The pop-up opens that device (the default one when none is chosen) with the capture's own constraints (echo cancellation, noise suppression and automatic gain off) and measures it with the capture's meter; nothing is recorded, written or played. It opens only a microphone the OS already lets the app use (`granted`, or `unknown` where the OS cannot say), so it never brings up a consent dialog. A channel that is off measures nothing (its meter is struck, 3.3); the "No signal" hint (after 5 s below -55 dBFS) and the clip LED work on these readings as during a recording. The test stops when Sources goes (Back, DONE, Esc, Settings, REGION, or a countdown that starts, which comes at least 3 s before the recorders) and while the pop-up is hidden. The SYSTEM meter stays still in Sources: the system audio only comes with a screen capture (loopback through `getDisplayMedia`), which main grants to the hidden capture window alone, for one recording; measuring it here would take a screen capture of its own, left for later.
Channel labels (2026-12-14, point 17): a click on MIC or SYSTEM flips that channel, as its pin does (3.4).
Long device names (2026-12-08): each channel column fills its half and never grows with its text; a device name wider than the column is cut at its end with an ellipsis (the start of the name stays readable), the `▾` stays after it, and the full name is in the tooltip and in the accessible name of the device button. A name never overlaps the other channel or leaves the pop-up.
Unavailable input (2026-12-06, same rule as Idle, 4.1 and 3.3): the channel column keeps its place; the pin is disabled, the meter is `.meter.cut` (empty bars with the diagonal stroke in `text.secondary`, aria-label "Unavailable"), and the device name gives way with no `▾` because there is no list (Jornada 07). Off and unavailable (2026-12-14, decision by Gabriel, point 8): a channel that is off has its meter crossed by the grey stroke (`text.tertiary`, `.meter.off`) and keeps its device name; an unavailable one shows the word **Unavailable** (pt-BR **Indisponível**) in place of the device name, and the reason ("Needs macOS 13 or later"; on Linux without support "Not available on this system") is the tooltip of that word and the description of the disabled pin.
REGION: the pop-up hides and a full-screen crosshair overlay appears. The selection box has a 1px white border with a 0.5 black outer line. Enter confirms and returns to Sources with the region kept; Esc cancels and returns to Sources unchanged.
Region bar and hint (2026-12-14, point 10, decision by Gabriel: the dark chip and the dark hint plate with bold key names "looked like a stock Bootstrap component"): both are now the app's own pill, in the pop-up's material and border, and follow the system's light or dark theme; the lines of the box, the crosshair and the dim stay white and black, since they are drawn over any screen.
- **Bar of the box** (`role="group"`, "Selected area"): the size in physical pixels (`1280 × 720`) in `type.mono` (DM Mono 12/18, tabular, `text.primary`; `warning` when the box is too small to record), a 1 × 16 `border.hairline` rule, the small **esc** cap (`sm` compact, 30 px, neutral; `aria-label` "Cancel", a click cancels) and the **DONE** cap of Sources (`act`, 36 px, min width 88, neutral; Enter's action, disabled while the box is too small). The pill: 48 tall, `radius.pill`, padding 0 16, gap 8, background `surface.popupSolid` at 96 % (the Windows material of the pop-up), `shadow.popup` with the 0.5 px `border.popup` top highlight, the 1 px `--outline-contrast` under increased contrast, fully solid under reduced transparency. It hangs 8 px under the box's bottom-right corner (the primary action at the right edge, as in every footer); with no room under the box it goes 8 px above it, below the hint's 64 px at the top of the window; with no room there either, inside the box, 8 px from its bottom-right corner. When ending at the box's right edge would run off the left of the display it starts at the box's left edge instead. A press on the bar never starts a drag and a double click on it never confirms; Enter or Space on a focused cap press that cap.
- **Hint** (top centre, 16 px from the top, `aria-hidden`; the live region says the same): "Drag to select · [enter] confirm · [esc] cancel" in `type.caption`, `text.secondary`, the keys as the mini caps of the alerts (the `sm` cap at 75 %, 24 px, legend 10 px, decorative), on the same material in a 32 px pill with `shadow.menu`. It takes no pointer.
- Windows High Contrast: the bar and the hint take the system palette (`forced-color-adjust: auto`, caps as bordered system keys); the box lines keep their own colours.
Region kept, preview P1 (2026-12-08, chosen by Gabriel; replaces the caption-only state of v1.6.4, Jornada 07): REGION stays latched, the thumbnail label reads **Region** and the grid of displays stays. The display the area was drawn on is the chosen tile and shows the area in its picture, the overlay's box scaled down: outside the area a near-black veil (`text.onLight`) at 42 %, the area edged by 1 px white (`text.onColor`) with a 0.5 px near-black outer line at 70 %, and the size in physical pixels (`1280 × 720`) in a DM Mono 10/12 chip, white on `text.onLight` at 62 %, `radius.xs`, 3 px inside the area's top-left corner (kept inside the tile). The area is placed on the picture in the shape of the display (contained in 148×84), not on the letterbox around it. App note: the recording snapshot carries the area's rectangle in physical pixels but not its display or the display's size (they stay in main); until it does, the app draws it on the first display, measured against the display the pop-up is on. The other display is a normal tile: choosing it switches to SCREEN on that display and forgets the area. Footer (2026-12-09, chosen by Gabriel; replaces the caption "REC records this area." and the `[ REC ] [ DONE ]` pair of 2026-12-08): the caption **"Area kept for your next recording."** (pt-BR **"Área guardada para a próxima gravação."**; `type.caption`, `text.secondary`, on the left, one line next to DONE in both languages), then only the neutral `[ DONE ]` at the right edge, the same key as without a region. There is no REC in Sources: DONE goes back to Idle with the area kept, the Idle source line shows it (`scan` icon, "Region · 1280 × 720", 4.1), and the REC of Idle records it, as for every source. So Sources keeps 4 keycaps (1) and no coloured cap.

### 4.3 Countdown (360×220, unchanged; the window shrinks 16px from Idle)
```
╭──────────────────────────────────────────╮
│                                          │
│                 ╭───╮                    │
│                 │ 3 │                    │ lg neutral cap, keycapLg 28px digit; particles burst around it
│                 ╰───╯                    │
│          Recording starts…   ESC cancel  │
╰──────────────────────────────────────────╯
```
Each digit is a cap that "presses" once per second. Per beat (1 s): the cap sinks 2px and returns over 450ms and the digit settles 1.25 → 1 in 100ms. Shake (v1.6.6, 2026-12-10, Gabriel: "a keycap realmente balance, ela treme… como se estivesse vibrando mesmo a cada mudança de número"): on every digit change (0, 1 and 2 s of the 3 s cycle), starting with the press (`kr-cd-tap`), the cap vibrates for 320 ms, `kr-cd-shake`, linear between nine evenly spaced keyframes: `translate` X 0, −2.5, 2.5, −2, 2, −1.2, 1.2, −0.5, 0 px (real size, 56 px cap) and `rotate` 0, −2, 2, −1.5, 1.5, −0.8, 0.8, −0.3, 0 deg, around the center. It uses the individual `translate` and `rotate` properties, so it composes with the press `transform` instead of overriding it. The last digit (1) shakes the same. 

Particles (v1.6.7, 2026-12-10, approved by Gabriel; they replace the v1.6 ring and the v1.6.1 ripple, both removed): on every digit, together with the press and the shake, colored particles burst from the cap's edges. **Count:** 12 on each digit except the last, 16 on 1. **Shape:** 2 to 4 px, the even ones (index 0, 2, 4…) squares with a 0.5 px corner, the odd ones round; behind the cap (`z-index` under it), origin at the cap's center. **Color:** on 3 and 2 each particle draws one of `--meter-low` #9BE15D, `--meter-mid` #FFB43C, `--meter-high` #FF3B30, `--focus` (#2F6BFF light, #5C8BFF dark); on 1 all are `--rec-dot` #FF2D20. **Draw (exact, so the app matches the design pixel for pixel):** `mulberry32` (`a = a + 0x6D2B79F5 | 0; t = imul(a ^ a >>> 15, 1 | a); t = t + imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 2^32`) seeded with `9137 + (3 − digit) · 7919` (3 → 9137, 2 → 17056, 1 → 24975; longer countdowns use the same formula). One draw `off = R() · 6.283`, then for each particle i of n, in this order: angle `a = off + (i + 0.15 + R() · 0.7) / n · 6.283`; distance `d = 18 + R() · 16` px; gravity `g = 3 + R() · 4` px; life `dur = 0.45 + R() · 0.2` s; delay `del = R() · 0.03` s; size `sz = 2 + R() · 2` px; spin `rot = (R() − 0.5) · 120`°; then, only on 3 and 2, color `[low, mid, high, focus][floor(R() · 4)]`. Start radius `r0 = min(29 / max(|cos a|, |sin a|), 34)` (the square edge of the cap, ~29 px from the center). **Motion (pure in u, seconds since the digit began):** `k = (u − del) / dur`, drawn only for 0 < k < 1; `m = cubic-bezier(.23, 1, .32, 1)(k)` (`easing.outStrong`); `r = r0 + d · m`; position `x = cos a · r`, `y = sin a · r + g · k²` (a quadratic gravity arc down); opacity 1 until k = 0.35, then `1 − ease-out((k − 0.35) / 0.65)` with ease-out = `cubic-bezier(0, 0, .58, 1)`; scale `(1 − 0.4 · m) · sz / 3` on a 3 px element (so 1 → 0.6 of its size); squares rotate `rot · (0.3 + m)`, round ones do not. Only `transform` and `opacity` change. Reference implementations: `docs/design/revisao-telas/contagem.py` (the approved player) and `design-system/gerador-fluxos/particulas.py` (the same draw in Python and JS).

The last second is announced by the particles: all `--rec-dot` and more of them (16). The whole sequence is exactly the countdown length. The press, shake and digits are CSS (`.cd-live` in bundle.css); the particles cannot be CSS-random, so the design system paints them with the script in `particulas.py` (the ScreenCountdown preview runs 3-2-1 in a 3 s loop) and the still cards carry the positions precomputed from the same seeds (the burst of 3 at 150 ms). The digit is Sora 300, the keycap legend font, not DM Mono (decided 2026-12-11: follow the design). With `prefers-reduced-motion` nothing moves: no shake and no particles, only the first digit. The particles are decorative (`aria-hidden`); the cap carries `role="timer"` and an `aria-label` ("Recording starts in N"). The window hides itself during the last 200ms so it is not captured (unless "Show pop-up in recording" is on).

### 4.4 Recording (pill 280×48; controls kept open 392×48)
```
╭───────────────────────────────────────────────╮
│ [II] ⋯  00:12:47  ▮▮▮▮▯▯ (mic)        [■ lit] │   compact, 280×48
╰───────────────────────────────────────────────╯
╭───────────────────────────────────────────────────────────────────╮
│ [II] >< 00:12:47  ▮▮▮▮▯▯ (mic) (sys) (flag) │ (trash)     [■ lit] │   kept open, 392×48
╰───────────────────────────────────────────────────────────────────╯
```
(mic = mic mute · sys = Mute system · flag = Add marker · │ = hairline · trash = Discard… · >< = Collapse controls, in place of ⋯; each is a flat Lucide IconButton.)
- Position rule (v1.6.1): the main controls sit at the two ends, with the focus on the right. `[II]` (or `[▶]`) at the far left, then `⋯` as far left as possible, the readouts (timer, meter) in the middle, and the lit `[■]` (the recording light and the stop button) at the far right, where the eye lands. Stop never moves between recording and paused. The `⋯` menu opens under the `⋯`. The blink/pulse of the lit `[■]` is unchanged.
- `radius.pill`. There is no REC dot: the `[■]` cap (sm red-rec, 30px) is lit. It is the recording light and the stop button.
- Warnings while recording (v1.6.3, Jornada 12) show as an alert (3.7) right under the pill, at its width and left-aligned: warnings carry the `meter-mid` light and a ✕ and stay until closed or until the cause ends; info ones ("No sound from the mic") go after 4 s:
  - Microphone disconnected (icon `mic-off`), title "Microphone disconnected" / "Microfone desconectado". With system audio on: "Recording continues with system audio." / "A gravação continua com o áudio do sistema." With system audio off: "Recording continues without sound." / "A gravação continua sem som."
  - Low disk space (icon `hard-drive`), shown about 10 min of recording before the disk is full: "Low disk space" / "Pouco espaço em disco", body "About N min of recording left." / "Restam cerca de N min de gravação."
- The timer uses `timerSm`. Both meters are merged into one 8-bar meter (38px wide).
- `[II]` is an `sm` neutral cap at 30px. Its legend is drawn as two bars (SVG, `currentColor`), not the text "II", because cap legends are lowercased.
- Padding 0 16 at both ends (2026-12-08; it was 0 6 0 12), gap 6, children never shrink, `⋯` button 28px wide (the hit target minimum, 6). The 16 sets the 30px cap at each end (`[II]`/`[▶]` and `[■]`) into the curve of the 24px end radius, 9px from the edge all around like above and below it, so the cap, its hover lift and press travel, and its focus ring (offset 3 + 2) stay at least 4px inside the pill in every state. With 6 at the right the `[■]` ring crossed the pill's outline by 1.5px. The `[■]` is pushed to the end by an auto margin, not a spacer element (a spacer costs two gaps). The lit glow is light, not the cap, and may spill past the outline.
- **Mic mute (2026-12-06):** a flat IconButton (28 px, toggle form of 3.9), 4 px after the meter so the two read as a pair, as in Idle where each pin sits by its meter. It is flat, not a cap: caps are kept for the main actions (pause, stop) and secondary UI stays flat (1). Order: `[II] ⋯ timer meter [mic] … [■]`; the pill grows from 248 to **272** px to hold it, and to **280** with the 16px end padding (2026-12-08). `aria-label` "Mute microphone" never changes; the `title` reads "Mute mic · ⌘⇧U" / "Unmute mic · ⌘⇧U" (Ctrl+Shift+U on Windows; only the current OS is shown). States:
  - **live:** icon `mic`, `text.secondary`, `aria-pressed="false"`.
  - **muted:** icon `mic-off`, sunk (`surface.sunken`, inset shadow, icon `text.primary`), `aria-pressed="true"`. The merged meter goes on with the system audio; with every input muted it shows the muted state (3.3).
  - **unavailable:** the mic was off in Idle or is disconnected (warning in Jornada 12): icon `mic-off` at 40 %, disabled, `title` "Microphone unavailable".
- Global shortcut **Mute mic** `CmdOrCtrl+Shift+U` (configurable in Settings › Hotkeys, 4.8). M is the marker; U is for "mute". On Linux (phase 2) IBus owns Ctrl+Shift+U for Unicode input, so Linux needs another default.
- `⋯` (compact pill) opens a menu (3.6), 224 px wide, under the `⋯` (over it when the pill grows up, 5). **Menu ⋯ (2026-12-14, three proposals approved by Gabriel):** (1) no drop shadow: the window is shaped to the menu's own box (PILL_MENU_GAP and the room rounded to 4 px), so `shadow.menu` was cut at the window's edge; the menu draws a 1 px `border.hairline` inside its box (`inset 0 0 0 1px`) instead, which fits; (2) it opens and closes out of the `⋯` itself (2.8); (3) the highlighted entry is the grey hover of the lists (3.6). The menu: Mute mic (becomes Unmute mic; hint ⌘⇧U / Ctrl+Shift+U), Mute system (becomes Unmute system), Add marker (⌘⇧M on macOS, Ctrl+Shift+M on Windows and Linux; disabled while paused), separator, **Keep controls open** (`menuitemcheckbox`), separator, Discard… (opens the confirmation of Jornada 11). The Mute mic item is disabled when the mic is unavailable.
- **Controls kept open (direction C, 2026-12-06):** checking Keep controls open closes the menu and puts the controls in the **same row**, between the readouts and the `[■]`: Mute system (toggle, `volume` / `volume-x`), Add marker (`flag`, `aria-keyshortcuts="Control+Shift+M"`), a 1 px × 16 px hairline, Discard… (`trash-2`). The group is `role="group"` with `aria-label="More controls"`, 4 px after the mic button. The pill widens to **392×48**; the height never changes, so it grows neither up nor down at either screen edge. The `⋯` is replaced by **Collapse controls** (`chevrons-right-left`, `aria-expanded="true"`, `aria-controls` = the group); collapsing returns to 280 and puts focus on the `⋯`. Focus moves to Collapse controls when the controls open. Esc does not collapse (the user pinned them); Esc only closes menus and the discard confirmation. The choice is remembered across recordings (`pill.controls`: `expanded` by default since 2026-12-14, or `compact`; point 18, decision by Gabriel: the pill starts with its controls kept open, and once a person collapses it the next recording starts collapsed. Only the default changed, with no migration, so a settings file that already says `compact` keeps it); "Reset window position" does not change it; Settings has no control for it (only the `⋯`). Motion in 2.8. Known costs, accepted by Gabriel: 392 px at the top of the screen covers tabs and titles; nine controls in one row, with Discard near stop (it still asks first); the merged meter does not tell which channel is muted, the sunk buttons do.
- **Pending in 5 (Window behavior, owned by REC):** the pill window sizes 280×48 and 392×48, how the window widens (decided 2026-12-06: it keeps the pill's center, 280 to 392, height 48, clamped to the work area), the `pill.controls` setting and the registration of the Mute mic global shortcut. Until REC writes them there, this section is the reference.
- The whole pill is a drag region except the caps and buttons, and is excluded from capture with `setContentProtection(true)` by default, with the opened controls.

### 4.5 Paused (pill 280×48; controls kept open 392×48)
```
╭───────────────────────────────────────────────╮
│ [▶] ⋯  00:12:47  ▯▯▯▯▯▯ (mic)         [■ off] │
╰───────────────────────────────────────────────╯
```
- The light goes off (no glow either, also in dark). The timer blinks. The meter stays in place, empty.
- The word PAUSED is not shown; screen readers hear "Paused" from the shared `aria-live="polite"` region.
- The `[▶]` cap is neutral and takes the place of `[II]`; `[■]` keeps its position and still stops. Notices that show the pill (card 12, auto-pause) use the same arrangement.
- Mutes while paused (2026-12-06): the mic button (and Mute system, when the controls are open) still works and its state is kept; the meter is empty as in every pause, not in the muted state.
- With the controls kept open (4.4) the pill stays 392 wide while paused; Add marker is disabled (in the row and in the menu), because a marker would fall on the cut.

### 4.6 Processing / Transcribing (360×200)
```
╭──────────────────────────────────────────╮
│ [K][E][Y][R][E][C]                   ✕   │
│ TRANSCRIBING                             │
│ meeting-2026-11-27.mp4 · 12:47           │
│ ▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬░░░░░░░░░  64%        │ ProgressBar
│ whisper · base · pt-BR      ~0:38 left   │ caption tertiary
│ "…e então decidimos mover o lançamento"  │ live last segment, italic, secondary
│                          [ CANCEL ]      │
╰──────────────────────────────────────────╯
```
Steps shown in the label: `SAVING VIDEO` → `EXTRACTING AUDIO` → `TRANSCRIBING` (determinate).

**Import (v1.6.14, 2026-12-14):** the same panel, 360×200, shows an imported video: `IMPORTING VIDEO` → `EXTRACTING AUDIO` → `TRANSCRIBING` → `COMPACTING VIDEO`. The title is `<file> · <length>` (the length in DM Mono digits, left out while it is not known). IMPORTING VIDEO copies the file into the library folder, byte for byte, with a determinate bar by the bytes copied, and the caption line says "The original file is not changed." (pt-BR "O arquivo original não é alterado.") in place of the quote. EXTRACTING AUDIO has a determinate bar by ffmpeg's fraction. TRANSCRIBING is the step of a recording, unchanged. COMPACTING VIDEO runs only for a video of 2 GiB or 2 h or more, above 1 Mbit/s on average: a determinate bar, `~h:mm left` at the right of the meta line, `WebM · VP9 + Opus` in place of "whisper · base · pt-BR", and "The transcript is saved. The original stays as it is." (pt-BR "A transcrição já está salva. O original fica como está.") in place of the quote. CANCEL works in every step and ends the steps that are left: while importing or extracting nothing is added to the library and the panel goes back to Idle with the info alert "Import cancelled. Nothing was added to the library."; while transcribing it is the CANCEL of a recording (Done without a transcript) and the compacting does not run; while compacting the original and the transcript are kept, Done opens with the info alert "Compacting cancelled. The original and the transcript are saved.". Its accessible name says the effect of the step ("Cancel compacting. The original and the transcript are kept."). The end of the compacting is an alert over Done: success "Compact copy saved · 1.2 GB" with the text action Show (6 s), info "The video is already compact. Only the original was kept." when the copy would reach 90 % of the original, warning "Compact copy not made" (body "The original and the transcript are saved.", ✕) when it failed. The pop-up does not hide on blur in these steps (5), and nothing can record until the import ends (Start is disabled in the tray menu, the hotkey does nothing).

### 4.7 Done (360×480)
```
╭──────────────────────────────────────────╮
│ ✓ Ready · 12:47 · 1,842 words     ⚙  ✕   │
│ ┌──────────────────────────────────────┐ │
│ │ 🔍 Search transcript                 │ │ TranscriptView, 150px tall
│ │ 00:00:02  Bom dia a todos, vamos…    │ │
│ └──────────────────────────────────────┘ │
│ EXPORT                                   │
│            SRT   VTT                     │
│        TXT  (knob)  MD                   │ crista Knob, size 56
│   [ SAVE ] [ COPY ] [ NEW REC ]          │ neutral · orange · red-rec
│     ▶ Open video     📁 Show in folder   │ text buttons
╰──────────────────────────────────────────╯
```
"Knob de formato": turn the knob to pick the format, then SAVE writes it straight to the output folder and shows a success toast with "Show" (one step more than the old row of format caps). Copy shows a toast saying "Copied 1,842 words". Both carry the `meter-low` light (3.7): Copied has no control and goes after 4 s; Saved has "Show" as text and stays 6 s. Uncertain language (< 50 %): an inline note (3.7) in the well, a 6 px unlit light, "Detected PT · 42% sure" and Re-run as… as text; no tinted band.
Failed (Jornada 16): one error, one light. The header shows the `meter-high` light in an 18 px recessed bezel before "Not transcribed"; the well shows it at 10 px in a 24 px bezel (`surface.sunken`, `shadow.well`; it blinks 3 times when it lights) over the title and the reason. One key: RETRY (`act`, blue) at the right; "Use a smaller model" (only when whisper ran out of memory) is text before it.

### 4.8 Settings (360×520, scrolls)
```
╭──────────────────────────────────────────╮
│ ‹ Back          Settings                 │ header: a drag region (5); Back stays no-drag
│ MODEL                                    │
│ ○ tiny    75 MB    fastest     [OK]      │ OK: green-glass, a state (3.1)
│ ● base   142 MB    balanced    [OK]      │
│ ○ small  466 MB    better      [GET]     │
│ ○ medium 1.5 GB    best        ▬▬▬░ 61%  │ download progress, cancel ✕
│ ○ large-v3 2.9 GB  max         [GET]     │
│ LANGUAGE   [ Auto-detect          ▾ ]    │
│ Translate to English               ⫽     │ sm PinSwitch
│ HOTKEYS                              ▾   │ 2026-12-13: collapsed by default, a disclosure
│ Start/Stop     [⌘][⇧][R]                 │ (drawn open: the rows show after a click)
│ Pause/Resume   [⌘][⇧][P]                 │
│ Marker         [⌘][⇧][M]                 │
│ Mute mic       [⌘][⇧][U]                 │ 2026-12-06: mutes the mic while recording (4.4)
│ Show/Hide      [⌘][⇧][K]                 │
│ OUTPUT                                   │
│ ╭ ▤ KEYREC ───────────── [ CHANGE ] ╮    │  well: folder name, the folder above in mono
│ ╰    ~/Movies                       ╯    │
│ Format              [webm] [mp4•]        │  latched keycaps (KeycapChoice), the chosen one down with its LED
│ Quality      [high•] [medium] [low]      │
│ GENERAL                                  │
│ Launch at login                    ⫽ •   │ sm PinSwitch at right, with its light
│ Hide pop-up in capture             ⫽ •   │
│ App language            [ English ▾ ]    │
│     COUNTDOWN           THEME            │
│  off (knob) 10 s    Auto (knob) Dark     │ two crista Knobs, size 52
│ LIBRARY                                  │
│ Recordings              14 · 3.2 GB  ›   │ link row 32px → Library (Jornada 19)
│ ABOUT                                    │
│ KEYREC                       1.0.0   ›   │ link row 32px → About (Jornada 20)
╰──────────────────────────────────────────╯
```
LIBRARY and ABOUT (v1.6.4) close the list as two link rows (32 px, label left, value in `mono` `text.secondary` and a `›` right). **Library** (sub-screen, Back to Settings): search field on top (no ring on the focus, 6), recordings grouped Today · This week · Earlier, a row menu (Open transcript, Open video, Show in folder, Copy transcript, Re-transcribe…, Move to Trash) and two text links at the bottom (v1.6.14): "Open recordings folder" (`folder`) at the left and "Import video…" (`file-video-camera`) at the right, the place of a footer's main action (3.1); both `kr-link`, `text.secondary`, 16 px icon, 28 px hit area. "Import video…" opens the system's file dialog in main (Videos folder, one file, the filter "Videos (MP4, MOV, MKV, WebM)"); the page never gets a path. A file that cannot be imported changes nothing and shows an error alert under the panel, with ✕: "Can't import this file" and the reason (format, codec, no sound, longer than 6 hours, already in the library, busy); when the disk is short the body says "Needs {needed}. {free} free." with the sizes in DM Mono digits. An import that starts moves the pop-up to Processing (4.6). Before the first recording an empty state ("No recordings yet"); when the list cannot be read, an error state with `role="alert"` ("Couldn’t read the library", recordings still on disk, Try again), never the empty state; a failed search says so (`role="alert"`) instead of "no results". **About** (sub-screen, Back to Settings): the compact Wordmark, the version and the local-only line, then UPDATES: updates are manual (decision of 2026-12-04), so there is no CHECK NOW, no background download and no restart-to-update; a caption says how to update and a link "Download new version" opens the GitHub Releases page.
"Lista com hardware": today's order in rows; switches are pins at the right; Countdown and Theme are knobs side by side at the end. Model rows are 32px tall with 6px between them (v1.6.4), so the `[GET]` caps never touch. `[GET]` is an `sm` wide neutral cap. Rows with a pin (Translate, Launch at login, Hide pop-up) are 36px tall and the pin's hit box is 32px (3.5). A downloaded model shows the **OK key** (`green-glass`, 3.1; 2026-12-08, it was a ✓ in `success`): when a download finishes, `[GET]` becomes `[OK]` in the same place and size. OK is a state, not a button. The chosen model keeps the same green OK: the filled blue radio is what marks the choice (a blue OK for the chosen row was weighed and set aside, see `revisao-telas/decisoes_modelo.py`: blue is the advance key, and two cap colours in one column break the one-colored-cap rule). A downloaded model that is not chosen swaps its OK for the delete ✕ on hover and focus; the slot keeps the OK width, so nothing in the row moves. Hotkey conflicts show a `warning` caption under the row.
**Output (2026-12-14, Gabriel, point 12, option B):** the output folder sits in a well (`surface.sunken` with `shadow.well`, the well of the transcript and of Permissions; at least 48 px tall, `radius.sm`): the `folder` icon (16 px, `text.secondary`), the folder's own name in Sora 500 13/16 `text.primary`, the folder above it in DM Mono 11/14 `text.secondary`, cut at its start when it does not fit, and CHANGE (`sm`) inside at the right; the whole path is the tooltip. Format (WebM · MP4) and Quality (High · Medium · Low) are one row each (36 px), with the label at the left and the choices as `sm wide` keycaps at the right: a radio group, the chosen cap latched (down 2 px, green LED) as the mode caps of Sources (3.4), arrow keys move the choice, one click changes it. They were selects, which hid the options that were not chosen; the format list of Jornada 18 is gone with them.

**Hotkeys disclosure (2026-12-13, Gabriel):** the HOTKEYS section starts collapsed; its label is a full-width header button (a `button` inside the `h2`, with `aria-expanded` and `aria-controls` pointing at the rows' `role="region"`), with the `chevron-down` of the selects (14 px, `text.secondary`) at the right edge, turned 180° when open. Click, Space or Enter toggle it; the focus ring is the global `:focus-visible` one; the hit area is 28 px tall. Opening and closing animate the height (`grid-template-rows` 0fr ↔ 1fr) and the chevron over `duration.base` with `easing.out`; reduced motion: no animation, it opens and closes at once. A collapsed section is `inert` and hidden, so Tab skips its fields. The state is not remembered: Settings always opens with it collapsed, except when a hotkey needs attention (a clash, a conflict with another app or an invalid combination): then it opens by itself, so the `warning` caption is never hidden.
**Drag regions (2026-12-13, Gabriel):** the headers of Settings and of its Library and About sub-screens are drag regions, like the Idle and Sources headers (5): the empty space and the title move the window; Back and every control inside stay `no-drag`. The Library search field sits under the header, outside the drag region.
**Cap column (2026-12-13, Gabriel):** every cap of the model column has the same width and the same place: OK, GET and the GET that resumes a stopped download are one `sm` wide cap (32 px tall, 14 px padding), as wide as the wider of the two legends in the app language ("ok" and "get" in English, "ok" and "baixar" in Portuguese), never under 48. Each cap reserves the other legend's width, so the column lines up on both edges, not only on the right, and OK and GET keep the same proportions. The delete ✕ sits centered on the OK it replaces (the OK keeps its place, hidden). The download state (bar, %, cancel ✕) is wider than a cap and keeps its right edge on the caps' right edge.

### 4.9 First-run permissions (macOS) (360×368)
```
╭──────────────────────────────────────────╮
│ [K][E][Y][R][E][C]                       │ compact Wordmark (no tagline), as in 4.1
│ Two quick permissions                    │ type.display
│ KEYREC records and transcribes on this   │
│ Mac. Nothing leaves your computer.       │
│ ┌──────────────────────────────────────┐ │
│ │ 🖥 Screen Recording     [ ALLOW ]    │ │ row 56px; after grant: ✓ Granted
│ │   Needed to capture screen & windows │ │
│ ├──────────────────────────────────────┤ │
│ │ 🎙 Microphone           [ ALLOW ]    │ │
│ │   Needed to record your voice        │ │
│ └──────────────────────────────────────┘ │
│ System audio uses ScreenCaptureKit (13+) │ caption tertiary
│                                          │ 24px above the footer
│                        [ CONTINUE ]      │ blue `act` cap, disabled until both (the blue cap at 45 %)
╰──────────────────────────────────────────╯
```
`ALLOW` opens the System Settings pane, and the app polls the status every 1s. After Screen Recording is granted, macOS needs a relaunch: show "Relaunch KEYREC" (blue-glass cap). Header (2026-12-06): the compact Wordmark of 4.1, left-aligned, with no tagline; the first-run model screen uses the same header. Rhythm (2026-12-06): padding 16, header 40 (the Wordmark sits at the same spot as in Idle), 16 to the title, 4 title to lead, 16 lead to panel, 8 panel to caption, then at least 24 above the footer cap. The window fits its tallest state instead of leaving an empty band above CONTINUE: 360×368 (was 360×440). The first-run model screen (Windows and Linux) has the same rhythm and the same 360×368 window, so both first-run screens open at one size. On Windows and Linux, skip straight to model choice (v1.6): the list became a crista Knob (tiny · base · small, resting on base, 52 px) in a sunken panel; beside it the model detail (name, size in DM Mono, "Recommended" on base, one-line description). Downloading: the knob dims and stops turning, the panel shows a progress bar with a ✕ to cancel, CONTINUE disabled. Not enough space: the panel warns "Needs N MB. Only M MB free on C:." and the footer suggests turning to tiny. Descriptions (2026-12-11, asked by Gabriel to build the screen): tiny "Fastest. Good for clear speech.", base "Balanced speed and accuracy." with "Recommended", small "More accurate, a bit slower."; the footer reads "Downloads N MB once." while choosing and "Downloading base · X of N MB" during the download. The space check asks for the model size plus 10 %. While downloading, the header Wordmark plays the Loading loop (2.8). When the download ends, Idle opens with the "You’re all set" alert (3.7), as after permissions on macOS.

---

## 5. Window behavior

- **BrowserWindow:**
  - `frame:false, transparent:true, resizable:false, hasShadow:true`, `alwaysOnTop: true` with level `'floating'` (pill: `'screen-saver'`)
  - `skipTaskbar:true`, `fullscreenable:false`, `roundedCorners:true`
  - `visibleOnAllWorkspaces:true` on macOS
- **Sizes:**
  - Panel: 360 wide, 200 to 520 tall
  - Pill: 248×48
  - Size changes use `setBounds` animated over 360ms, keeping the top-center anchor.
- **Position:**
  - (2026-12-05, product owner) Panels always open centered in the work area of their display (the tray icon's display, else the pointer's). A panel's position is never remembered.
  - The pill defaults to top-center, 12px below the top of the work area. The setting `window.pillEdge` (`top` by default, or `bottom`) puts it at bottom-center instead, 12px above the bottom of the work area (the top of the taskbar).
  - After the user drags the pill, its position is remembered per display, together with the work area size and the display scale. It is used only while the display, its work area and its scale are unchanged and the pill fits inside the work area; otherwise the pill goes back to its default. The work area keeps it clear of the taskbar and the menu bar. What is remembered is the place of the pill itself, never of its grown window.
  - The ⋯ menu and the toasts open below the pill while the pill's center is in the upper half of its work area. In the lower half (the bottom edge, or a drag there) they open above it, mirrored, with the same gaps (8px menu, 12px toasts): the window grows up and the pill does not move. The direction is decided when the menu or a toast opens.
  - "Reset window position" in the tray menu (pt-BR "Restaurar posição padrão"), and the IPC channel `popup.resetPosition`, forget the remembered places on every display and put a visible pop-up back at its default at once: a panel centered, the pill at its `window.pillEdge` default.
- **Drag regions:** the header (40px) and the pill background use `-webkit-app-region: drag`. All interactive elements use `no-drag`. Every panel header is one, Settings and its Library and About sub-screens included (2026-12-13, 4.8); a field (the Library search) is never part of a drag region.
- **Tray / menu bar:**
  - 16×16 colored icon, the same on every OS: a small c keycap. Closed (pop-up hidden): white cap, no LED. Open: red cap, no LED. Recording: red cap, LED blinking (1600 ms; reduced motion keeps it steady), plus the elapsed time as the macOS tray title. Transcribing: red cap with a loading arc (3/4 ring, white on a dark-red disc) turning where the LED sits, at most 4 fps; reduced motion: the arc stays still. The cap is the realistic keycap of the sprites, drawn on the pixel grid at each Windows scale: 16, 20, 24 and 32 px (100%, 125%, 150%, 200%), with the c as a pixel-aligned arc. Ship colored PNG frames at those four scales (`build/tray/`); no template image. Source: `docs/design/icones/icones.py` (MARCA.md §3).
  - App icon (MARCA.md §4): the realistic red c keycap, no LED, on Night Board. Three drawings: master (96 px and up), medium optical size with a larger Sora 600 c (40 to 64 px), pixel grid (16, 20, 24, 32 px). ICO with 16, 20, 24, 32, 40, 48, 64, 128 and 256 px for the exe, the one-click installer and the uninstaller; ICNS; Linux PNG 16 to 512. Source: `docs/design/icones/icones.py`; rendered by `build/icons/generate-icons.cjs`.
  - Left click toggles the pop-up. Right click opens a menu: Start/Stop, Pause, Open last transcript, Import video… (v1.6.14; pt-BR "Importar vídeo…", enabled in Idle, Done, Settings and Error: it shows the pop-up and opens the file dialog), Settings, Reset window position (pt-BR "Restaurar posição padrão"), Quit.
  - Importing and compacting a video (v1.6.14) show the transcribing icon, the red cap with the turning arc, and the tooltips "KEYREC: importing" and "KEYREC: compacting". Start recording is disabled in those states.
- **Global hotkeys (defaults, configurable):**
  - Start/Stop `CmdOrCtrl+Shift+R`
  - Pause `CmdOrCtrl+Shift+P`
  - Marker `CmdOrCtrl+Shift+M`
  - Show/Hide `CmdOrCtrl+Shift+K`
  - Esc cancels the countdown or region selection (local only).
- **Dismissal:** in panel states the pop-up hides on blur, except in Settings, Processing (importing and compacting a video included) and Done. The pill never hides on blur.

---

## 6. Accessibility

- **Contrast:**
  - Body text is at least 4.5:1 against the surface solid fallback (`#1C1C1E` on `#F3F3F2` = 15.3:1; `#F2F2F4` on `#161618` ≈ 17:1).
  - `text.secondary` is at least 4.5:1; in light at least 7:1 (v1.6.15, point 13: `#4A4A4F` measures 7.9:1 on the panel, 8.8:1 on `surface.raised`, 7.1:1 on `surface.sunken`).
  - Essential text is always at least AA (4.5:1).
  - `text.tertiary` is for non-essential text only (placeholders, timestamps, disabled). In light it measures 5.6:1 on the panel and 5.1:1 on `surface.sunken`, a placeholder on a field, at least 4.5:1 (v1.6.15; it was 2.88:1). Dark keeps `#6C6C73`. Shortcut hints always use `text.secondary`.
  - Text links (Back, `.kr-view__link`) use `text.secondary`. The focus blue is for rings and fills, never link text (v1.6.3).
  - Focus ring: `focusRing`, at least 4.5:1 in light (`#2058E0`, 5.4:1 on the panel, 5.9:1 on white; v1.6.15, it was the `focus` blue at 3.9–4.1:1). `focus` keeps `#2F6BFF` for fills and selection; white on the darker ring blue is 5.9:1.
  - Control outlines (WCAG 1.4.11, v1.6.15, light): at least 3:1 against the panel. The select, the search fields and the language field draw 1 px of `border.control` (3.3:1); the pill and region dividers use it too; the neutral keycaps and the lever base draw 1 px of `keycap.edge` (3.6:1); the knob body is above 9:1 as it is. Dark keeps its outlines as they were (the new tokens are `transparent` there).
  - Meters (v1.6.15, light): a lit bar is at least 3:1 on an unlit bar (3.2–3.4:1) and 4:1 on the panel. Warning icons (`ink.warning`) 4.8:1, check icons (`success`) 4.0:1.
  - Alerts and menus on the panel (light): the white plate (1.1:1 on the panel) is set apart by the 1 px `border.window` ring of `shadow.menu`.
  - v1.1: the 10px uppercase section labels use `text.secondary`, not `text.tertiary` (tertiary is ~3:1).
  - Legends on caps: white on `#D42B21` = 5.0:1; `#2A1300` on orange = 5.36:1 on the darker face (measured, v1.6.3; was "≥ 7"); `#1A2E0A` on green = 8.27:1 (measured; was "≥ 9"; green is retired from the UI). Blue and orange caps that carry a legend have an opaque face (v1.6.3), so white text on blue stays ≥ 4.5:1 whatever is behind the window. Test it over the worst-case background, and make the face opaque at 0.85 when "Reduce transparency" is on.
- **Focus:** a visible `:focus-visible` ring that is `0 0 0 2px surface, 0 0 0 4px color.focusRing` (`focus` until v1.6.15), follows the element radius plus 2, and has no animation. On keycaps the ring wraps the face and wall.
  - Search fields (2026-12-14, point 14, decision by Gabriel): the search of the TranscriptView (3.8), of the Library (4.8) and of the language picker draw **no ring and no border** on the focus. A focus that comes from the keyboard (Tab, or a picker opened with a key that moves the focus into its search) lays one more step of `surface.sunken` over the field's fill (`background-image: linear-gradient(surface.sunken, surface.sunken)`): a little darker in light, a little lighter in dark, the grey step of a hovered row. A click shows the text caret only. Chromium matches `:focus-visible` on every focused text input, so the app tells the two apart by the last input (a key or a pointer) when the field takes the focus (`useKeyboardFocus`) and marks the field `.is-keyboard-focus`. Measured: typed text stays at least 11.4:1 on the darker fill in both themes; the fill itself moves 1.1:1 (light) to 1.2:1 (dark), a hint and not a ring. Windows High Contrast (`forced-colors`) keeps a 2 px `Highlight` outline, 2 px out, on any focus of the field, since a fill in `Canvas` cannot show it. At rest, in light, these fields have the 1 px `border.control` outline of every field (v1.6.15); the focus adds nothing to it.
- **Keyboard:** every action is reachable with Tab/Shift-Tab. Arrow keys move within segmented controls and model lists. Space/Enter presses a cap and shows the pressed visual.
- **Screen readers:**
  - Caps are `<button>` with an `aria-label` (e.g. "Start recording").
  - The timer uses `role="timer"` and `aria-live="off"`. State changes are announced through an `aria-live="polite"` region ("Recording started", "Paused").
  - Meters use `role="meter"`.
  - Channel labels (2026-12-14, point 17, 3.4): `MIC` and `SYS` in Idle and Sources are the `<label for>` of their `PinSwitch`; the switch keeps its own `aria-label`, so there is one control per channel, no second button with the same name, and the label takes no focus.
  - Import (v1.6.14, 4.6): the step label of Processing is an `aria-live="polite"` region, so "Importing video", "Extracting audio", "Transcribing" and "Compacting video" are announced as they change; the progress bar is labelled by its step ("Import progress", "Compacting progress"); CANCEL keeps its legend and takes the accessible name of its effect in the step. "Import video…" in the Library is a `button`.
  - Settings hotkeys (2026-12-13, 4.8): the section header is a `<button aria-expanded aria-controls>` inside the `h2`; the rows are a `role="region"` labelled by that button, `inert` while collapsed.
  - Pill (2026-12-06, 4.4): the mic mute is `<button aria-pressed aria-keyshortcuts="Control+Shift+U">` with the fixed label "Mute microphone"; Mute system is `aria-pressed` with the fixed label "Mute system audio"; Collapse controls has `aria-expanded="true"` and `aria-controls` pointing at the `role="group"` "More controls"; Keep controls open is a `menuitemcheckbox` with `aria-checked`. The pill's live region also says "Microphone muted", "Microphone on", "System audio muted", "System audio on", "Controls open" and "Controls collapsed". Focus is visible on every control; opening the controls moves focus to Collapse controls, collapsing moves it back to `⋯`.
- **Reduced motion (`prefers-reduced-motion`):**
  - Springs are replaced by 120ms linear.
  - The REC pulse becomes a static dot with a steady glow.
  - Countdown digits cross-fade only.
  - The window morph becomes an instant resize.
  - The pill widening for the controls kept open (280 ↔ 392) is instant; the controls appear without a fade.
  - The Settings hotkeys disclosure (4.8) opens and closes at once.
- **Reduced transparency / high contrast:** use the solid surfaces, remove backdrop blur, and darken borders to `rgba(0,0,0,0.3)`. Windows High Contrast follows `forced-colors`.
  - v1.1 CSS: `@media (prefers-reduced-transparency: reduce)` sets `.popup, .pill` to `surface.popupSolid` with no backdrop filter and drops the blur on blue-glass caps. `@media (prefers-contrast: more)` adds a 1px `rgba(0,0,0,.3)` outline (white at .3 in dark) to the pop-up, pill, menu, toast, wells and search field.
  - Never stack a translucent surface on another: a well inside the translucent pop-up gets an 80% solid base.
- **Alerts (3.7, 2026-12-06):** `role="status"` for info and all-set, `role="alert"` for warnings, errors and decisions, `role="alertdialog"` with `aria-label` for the Discard confirmation (focus on ✕ "Keep recording" when it opens; esc keeps; a Tab trap is not decided). The light is `aria-hidden`; the level is in the words. The ✕ has an `aria-label` of what it does. The auto-dismiss timer (only for alerts with no control) stops under the pointer or the focus. The hold to discard is also a held Space/Enter, and a click without a pointer confirms at once. Forced colors: the light is a `CanvasText` ring, filled with `Highlight` when lit; the plate gets a 1 px `CanvasText` border.
- **Hit targets:** at least 28×28 (pill caps are 32; the pill's IconButtons, including the mutes, are 28×28). A label that repeats a control's action (the channel labels of Idle and Sources, 2026-12-14, point 17) is a second target of that control and is at least 24 px tall; the control itself keeps its own target.

---

## 7. Figma build guide

### 7.1 File and pages (in this exact order)
1. `00 Cover`: one 1440×900 frame named `Cover`, background `#D6D6D6`, with the Wordmark at 4x.
2. `01 Tokens`: frames `Tokens/Color-Light`, `Tokens/Color-Dark`, `Tokens/Type`, `Tokens/Spacing-Radii`, `Tokens/Elevation`, `Tokens/Motion`.
3. `02 Components`: one frame per component set (section 7.3).
4. `03 Screens-Light`: the 9 screens and pill states, background `#D6D6D6`.
5. `04 Screens-Dark`: the same screens, background `#000000`.
6. `05 Flows`: a prototype with the connections Idle → Countdown → Recording ⇄ Paused → Processing → Done.

### 7.2 Variables (Figma Variables)
- **Collection `Primitives`** (single mode): every raw hex from section 2, named like `red/500 #F0453A`, `grey/150 #F3F3F2`.
- **Collection `Theme`** (modes `Light`, `Dark`): every `color.*` semantic token from sections 2.1 and 2.2, aliasing Primitives. v1.6.15 adds `border/window`, `border/control`, `focusRing`, `ink/warning`, `meter/track`, `meter/bar/low|mid|high`, `keycap/edge`, `keycap/ledRim`, `wordmark/halo` and `wordmark/haloGlow`; their Dark mode is today's dark value (`transparent` where dark had nothing).
- **Collection `Size`** (single mode): `space/*`, `radius/*` as numbers.
- **Text styles:** `KEYREC/Display`, `/Title`, `/Body`, `/Body Strong`, `/Caption`, `/Label`, `/Keycap`, `/Keycap Lg`, `/Timer`, `/Timer Sm`, `/Mono`, `/Transcript`, using the exact values from 2.4.
- **Effect styles:**
  - `Keycap/Neutral/Rest|Hover|Pressed`
  - `Keycap/NeutralDark/Rest|Hover|Pressed`
  - `Keycap/Red/...`, `Keycap/Blue/...`, `Keycap/Orange/...`, `Keycap/Green/...`
  - `Surface/Popup-Light`, `Surface/Popup-Dark`, `Surface/Menu`, `Surface/Well`
  - Each layer from 2.7 becomes one Drop Shadow or Inner Shadow effect in the same order. A spread of 0 is allowed. The hard wall becomes a drop shadow with Y=4 and blur 0.
  - Background blur on the popup: 30.

### 7.3 Component sets (name / variant properties)
Name every component `Category/Name`. Variant properties are Title Case and values are lowercase.

| Set | Properties | Build |
|---|---|---|
| `Keycap` | `Variant`=neutral,red-rec,blue-glass,orange,green,amber,green-glass (OK, a state: rest only, no hover or press) · `State`=rest,hover,pressed,active,disabled · `Size`=sm,md,lg,wide · `Theme`=light,dark | Root frame `Keycap` with auto layout vertical, hug, padding 0, and the effect style. Child `Face` uses auto layout horizontal, center/center, gap 4, padding H 0 (wide: 14), fixed height = size − wall, a linear fill (top→bottom), and the radius from the token. Children: `Dish` (absolute, inset 3, radial fill), `Legend` (text, Keycap style), `Icon` (instance swap, 16px, hidden by default), `LED` (absolute, 4×4 top-right offset 6, hidden unless active or red-rec). Pressed/active: set the Root's top padding to 3 or 2 to simulate translateY. Exposed props: `Label` (text), `Show Icon` (bool), `Icon` (instance swap), `Show LED` (bool). |
| `Timer` | `Size`=lg,sm · `State`=running,paused | Auto layout horizontal, gap 0. Text uses the Timer style. |
| `LevelMeter` | `Size`=sm,lg · `Level`=0,25,50,75,100 · `Muted`=false,true | Auto layout horizontal, gap 2. 12 bar rectangles, 3 wide. |
| `SourceRow` | `Type`=mic,system · `State`=on,off | Auto layout horizontal, fill width, height 36, gap 8, center. |
| `SegmentedSource` | `Selected`=screen,window,region | Auto layout horizontal, gap 8 (the least space), 3 Keycap/wide instances. In Sources the row is spread with `space-between` across the content width, 16 to 344 px (4.2). |
| `PinSwitch` | `On`=true,false · `Size`=sm,md · `Disabled`=false,true · `Light`=true,false | Side lever V3 (3.5): fixed frame 36×30 (sm) or 58×48 (md); children `Base` (image fill `alav-base-w/d`), `Lit` (image fill `alav-base-w/d-on`, visible when On and not Disabled and Light), `Arm` (image fill `alav-pino`, rotation −26° off / +26° on about the pivot at 69.49 % of the 40/64 px sprite square). Disabled: opacity 40 %. |
| `Knob` | `Values`=3,4 · `Value`=0..3 · `Size`=52,56 | Image fill from the crista frame nearest the detent angle; labels around. |
| `Menu` | none (items via slot) | Auto layout vertical, padding 4, gap 0, width 200. Child `MenuItem` set `State`=default,hover,disabled · `Shortcut`=bool. |
| `Toast` | `Level`=info,success,warning,error · `Close`=false,true · `Action`=none,text,key,key+text | Grid 16 + fill, width 328 (pill alerts: the pill width), padding 12 (bottom 8 with a key, 6 with text only), left padding 28 (light 8 + gap 8), gap 8. Child `Light` (8 px, absolute left 12 top 17, before the icon; the ✕ 28 px stays at top 7 right 8). No stripe. Key: `Keycap` `Size`=sm. |
| `TranscriptSegment` | `State`=default,active,lowconf | Auto layout horizontal, gap 12, timestamp fixed 64 width. |
| `TranscriptView` | none | Auto layout vertical, gap 6, padding 12, clip content, height fixed 260. |
| `ProgressBar` | `Mode`=determinate,indeterminate · `Value`=0,25,50,75,100 | Height 4, fill width. |
| `ModelRow` | `Status`=available,downloading,installed,selected | Auto layout horizontal, height 32, fill width, space-between. Trailing slot min width 48: available = `Keycap` GET (`Size`=sm, wide); installed and selected = `Keycap` OK (`Variant`=green-glass, `Size`=sm, wide), selected also fills the radio with `focus`. |
| `KeyCombo` | `Keys`=2,3 · `Recording`=false,true | Auto layout horizontal, gap 4, Keycap/sm instances. |
| `Wordmark` | `Theme`=light,dark · `Tagline`=true,false | Auto layout vertical, gap 6. Row of 6 Keycap/sm (all neutral except C=red-rec with its LED), gap 4; variant `Compact`=true uses 20px caps, gap 3, no tagline. Tagline uses the Label style with tracking 24%. Screen frames use only `Compact`=true (3.9); `Tagline`=true is for brand material. |
| `Popup` | `Form`=panel,pill · `Theme`=light,dark | Root with auto layout vertical, padding 16, gap 16, radius 18 (pill: 999, padding 8/12, horizontal, gap 10), Theme popup fill + background blur + Surface effect style. Child `Header` is horizontal, height 40, space-between. |

### 7.4 Screen frames
Frame names use the form `Screen/<Theme>/<NN State>`, e.g. `Screen/Light/01 Idle`, `/02 Sources`, `/02b Region Overlay` (1440×900), `/03 Countdown`, `/04 Recording`, `/05 Paused`, `/06 Processing`, `/07 Done`, `/08 Settings`, `/09 Permissions`. Each is a `Popup` instance at the exact dimensions in section 4, centered in a 600×700 presentation frame (the pill sits in a 600×200 frame). Every element is an instance; there are no detached layers.

### 7.5 Auto-layout rules
- Every container uses auto layout. No absolute positioning except `Dish`, `LED`, the REC dot glow, the Knob labels and detent dots.
- Panel children use `Fill container` width. Keycaps hug.
- Section labels sit 8px above their content (wrap each in a `Section` frame with vertical layout and gap 8).
- Spacing values must be token variables, never raw numbers.
- Layer names are lowercase-kebab inside components (`face`, `legend`, `led`) and Title Case for frames on the canvas.

### 7.6 Prototype
- Smart Animate, spring preset (stiffness 700, damping 30) for keycap state changes on While Pressing.
- Screen transitions use Smart Animate with ease-out at 360ms.
- REC dot: an After Delay 800ms loop between two variants of `RecDot` (`Phase`=a,b).
