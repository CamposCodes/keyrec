# KEYREC Design Spec v1.6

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
7. **Native manners.** Use the macOS vibrancy material, Windows 11 Mica/Acrylic, and a solid fallback on Linux. Follow the OS light/dark setting by default.

---

## 2. Tokens

### 2.1 Color: light ("Studio Grey")

| Token | Value | Use |
|---|---|---|
| `color.bg.canvas` | `#D6D6D6` | Marketing and Figma canvas background |
| `color.surface.popup` | `rgba(236,235,232,0.78)` | Pop-up surface over the blur |
| `color.surface.popupSolid` | `#ECEBE8` | Fallback when vibrancy is unavailable |
| `color.surface.sunken` | `rgba(0,0,0,0.05)` | Wells, meter track, transcript area |
| `color.surface.raised` | `#F7F6F3` | Menus, toasts |
| `color.border.hairline` | `rgba(0,0,0,0.08)` | 1px dividers |
| `color.border.popup` | `rgba(255,255,255,0.6)` | Inner top highlight of the window, 0.5px |
| `color.text.primary` | `#1C1C1E` | |
| `color.text.secondary` | `#5E5E63` | |
| `color.text.tertiary` | `#8A8A8F` | Labels and placeholders (large text or decorative only) |
| `color.text.onColor` | `#FFFFFF` | Text on red and blue |
| `color.text.onLight` | `#2A2A2A` | Text on neutral, orange, green and amber caps |
| `color.focus` | `#2F6BFF` | Focus ring |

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

### 2.3 Keycap palette (same in both themes; dark mode adds glow)

| Cap | Top face | Wall (skirt) | Legend | Dark-mode glow |
|---|---|---|---|---|
| `neutral` | `#EFECE6` to `#E2DED6` | `#BDB8AE` | `#2A2A2A` | none |
| `neutral` (dark theme) | `#2C2C2F` to `#232326` | `#121214` | `#E8E6E1` | none |
| `red-rec` | `#F0453A` to `#D42B21` | `#9E1A13` | `#FFFFFF` | `0 0 24px rgba(255,59,48,0.45)` |
| `blue-glass` | `rgba(70,110,200,0.55)` to `rgba(40,70,150,0.70)` | `rgba(20,40,100,0.85)` | `#FFFFFF` | `0 0 24px rgba(60,110,255,0.40)` |
| `orange` | `#FF7A2E` to `#F25E0F` | `#B8440A` | `#2A1300` | `0 0 24px rgba(255,106,26,0.45)` |
| `green` | `#A8E86C` to `#8FD650` | `#5E9E2C` | `#1A2E0A` | `0 0 24px rgba(155,225,93,0.40)` |
| `amber` (status only) | `rgba(255,180,60,0.70)` to `rgba(230,140,20,0.80)` | `#9A5E08` | `#2A1A00` | `0 0 20px rgba(255,170,40,0.40)` |

Semantic colors:
- `rec` `#FF3B30`
- `recDot` `#FF2D20`, with a glow of `0 0 6px #FF2D20, 0 0 12px rgba(255,45,32,0.6)`
- `success` `#34C759` (light) / `#30D158` (dark)
- `warning` `#FF9F0A`
- `danger` = `rec`
- `info` `#2F6BFF`

Meter gradient: `#9BE15D` from 0 to 70%, `#FFB43C` from 70 to 90%, `#FF3B30` from 90 to 100%.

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
- **LEDs:** red-rec has a 5px light-core dot with a red glow; latched caps show a 4px green dot.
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
| `shadow.menu` | `0 0 0 0.5px rgba(0,0,0,0.10), 0 8px 24px rgba(0,0,0,0.16)` |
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

### 2.9 Blur and vibrancy

- macOS: `vibrancy: 'hud'` (dark) or `'popover'` (light), with `visualEffectState: 'active'`.
- Windows 11: `backgroundMaterial: 'acrylic'`.
- Linux and older systems: `color.surface.popupSolid` at 0.96 opacity.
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
  - Scale in one line: `sm` 32 (shortcut caps and row actions such as ALLOW, GET, KEEP, DISCARD and the decision caps of notices; legend 10 px) · `act` 36 (footer actions such as CONTINUE, RETRY and USE A SMALLER MODEL, and the Sources mode caps since v1.6.1; 11 px) · `md` 40 (toggle caps, 11 px) · `lg` 56 (REC, 14 px). Gap between caps in a footer: 8 px. One primary cap per footer or decision row, at the right edge (last).
- **Anatomy:**
  - `wall` (the shadow)
  - `face`: inset from the cap edge by 0 at top and 4px at bottom. The face sits above the wall.
  - `dish`
  - `legend`: icon 16px and/or lowercase Sora text
  - `led`: optional 4px dot at top-right
- **Variants:** `neutral | red-rec | blue-glass | orange | green` (plus `amber` for status-only display). In v1.6 `green` is retired from the UI: advance actions (CONTINUE, Relaunch KEYREC, RESTART TO UPDATE) use `blue-glass`. Reason: the green read as a success or "on" state, and its disabled form (faded lime) looked like a rendering bug. Blue is already the accent (`info`, focus), so the primary action and the focus ring share one family; only the c stays red.
- **Blue (advance) states:** rest = blue cap, white legend (about 8:1) · hover = lifts 1 px with a blue glow (pointer devices only) · pressed = sinks 2 px, brightness .93 · disabled = **neutral cap, grey legend** (`#5E5E66` on the light cap, `#A4A4AC` on the dark cap, both above 5:1), no glow, no lift. Disabled is therefore clearly different from rest in shape of color, not only in opacity.
- **States:** `rest | hover | pressed | active | disabled | focus` (focus is an overlay ring, see section 6).
- **red-rec special:** no LED dot. While recording the whole cap is lit: `brightness(1.35) saturate(1.4)` plus a strong red halo, breathing over `duration.pulse` (static with reduced motion). Legend `rec` at rest, `■` while lit.
- **Legends:** keyboard-style abbreviations in lowercase Sora Light, e.g. `rec`, `ii` (pause), `■` (stop), `esc`, `⌘⇧r`. Icons are Lucide (ISC license) at 1.75 stroke.

### 3.2 Recording timer (`Timer`)
- Format `HH:MM:SS` in `type.timer` (expanded) or `type.timerSm` (pill). Show hours only after 59:59.
- Colon separators use `color.text.tertiary`.
- Paused: the digits blink at 50% opacity every 1s. Reduced motion: show a static "PAUSED" label instead.

### 3.3 Audio level meter (`LevelMeter`)
- 12 vertical bars, each 3px wide with a 2px gap. Height 16 (pill) or 24 (expanded). `radius.xs`.
- Track color is `surface.sunken`. Lit bars use the meter gradient by index: bars 1 to 8 green, 9 to 11 amber, 12 red.
- Attack is instant. Release decays at 300ms. A peak-hold tick lasts 800ms.
- One meter per source (mic and system), labeled `MIC` / `SYS` in `type.label`.
- Muted: all bars at the track color and a slashed icon.

### 3.4 Source picker (`SourcePicker`)
- **Row 1, "CAPTURE":** a segmented row of three `wide` neutral keycaps: `SCREEN`, `WINDOW`, `REGION`. The selected cap uses the `active` state (latched down with an LED).
- **Audio:** two channel columns side by side (`SourceRow`, one each for `MIC` and `SYSTEM`): the tracked label, an md `PinSwitch`, a `LevelMeter` (sm) and the device name (11px, truncated) with its `▾` menu trigger. The Idle summary shows the same inputs as compact rows.
- **Thumbnail grid (WINDOW or SCREEN with several options):** 2 columns, 148×64 thumbnails, `radius.sm`. Selected = 2px `focus` outline plus a 2px offset.

### 3.5 Pin switch (`PinSwitch`)
- A knurled aluminium pin tilting in a PBT base, path-traced: five frames per theme (`keycaps/hw/pin-w-0..4.webp` on the light base, `pin-d-0..4.webp` on the dark base). Frame 0 = off, lying well down; frame 4 = on, standing and leaning up. No LED beside it.
- Sizes: `size.pinSm` 44 (Idle rows, Settings rows) and `size.pinMd` 64 (Sources channels). The sprite has transparent padding, so negative margins (−8/−10 and −6/−12) trim the layout box to about 24×28 and 40×52.
- Click toggles and animates through the frames, 30ms each. A vertical flick of 10px sets the state directly (up = on, down = off). Space / Enter toggles instantly with no animation. Reduced motion: instant.
- `<button role="switch" aria-checked aria-label>`. Focus: 2px `focus` ring inset 6px. Disabled: opacity .4. Contact shadow `drop-shadow(0 3px 3px rgba(0,0,0,.3))`.

### 3.6 Menu (`Menu`)
- `surface.raised` with vibrancy, `radius.md`, `shadow.menu`, 4px padding, minimum width 180.
- Items are 26px tall, `radius.sm`, 8px horizontal padding, using `type.body`.
- Hover and keyboard highlight (v1.6.3): background `color-mix(in srgb, focus, text-on-light 28%)` with white text. White on plain `focus` fails AA, so the macOS-style plain blue is not used.
- Shortcut hints go on the right in `type.mono` `text.secondary` (never tertiary).
- Separators: 1px `border.hairline` with 4px vertical margin.

### 3.7 Toast (`Toast`)
- 280px wide, auto height, `radius.md`, `surface.raised`, `shadow.menu`.
- Layout: a 4px left accent stripe (variants info/success/warning/danger), an icon, a title (`bodyStrong`) and a body (`caption`), with an optional action link.
- Enters by sliding down 8px with a fade over 220ms `easing.out`. Auto-dismisses after 4s.
- Recovery notice (Jornada 06): does not auto-dismiss. It has two actions as keycaps, `Discard` (neutral, first) and `Recover` (blue primary, far right). Recover opens the recovered recording; Discard moves the recovered recordings to the Trash.

### 3.8 Transcript view (`TranscriptView`)
- `surface.sunken` well, `radius.sm`, `shadow.well`, 12px padding, scrolls vertically.
- Each segment: a timestamp column 64px wide (`type.mono`, tertiary, `00:01:23`) followed by text (`type.transcript`).
- Active or hovered segment: background `rgba(47,107,255,0.08)`.
- Low-confidence words get a dotted underline in `warning`.
- Search field on top, 28px tall.
- Scrollbar: thin, 6px, overlay style.

### 3.9 Smaller parts
- **`ProgressBar`:** 4px tall, `radius.pill`, track `surface.sunken`, fill `color.info`. In indeterminate mode a 30% segment loops every 1.2s.
- **`IconButton`:** 28×28, flat, `radius.sm`. Hover: `surface.sunken`. The settings button uses the registered `settings` icon, which is Lucide `settings-2` (two sliders), never a gear (v1.6.3).
- **`Select`:** 28px tall, `radius.sm`, `surface.sunken`, chevron on the right.
- **`KeyComboField`:** shows the combo as a row of `sm` neutral keycaps (e.g. `⌘` `⇧` `R`). On click it says "Press keys…" with a blinking caret.
- **`Wordmark`:** 6 keycaps K E Y R E C. K E Y R E are `neutral`, C is `red-rec`; its LED exists only while recording (off at rest, blinking while recording, steady with reduced motion; MARCA.md §2, v1.6). `wordmark(tag, led='off'|'blink')`. Full form: `sm` caps, 4px gap, tagline below in `type.label` with +0.24em tracking, `text.secondary`. Compact form (panel header): 20px caps, 3px gap, no tagline.

---

### 3.10 Knob (`Knob`)
- The crista knob: a fin (chicken-head) knob in dark PBT with a light line on top. Path-traced every 10° from −150° to +150° (`keycaps/hw/nk-crista-0..30.webp`, generator `keycaps/hw4.py`), packed as one sprite sheet. The body itself turns: the two nearest frames are cross-faded.
- Used for a choice of 3 or 4 fixed values: Countdown (off · 3 · 5 · 10 s), Theme (Auto · Light · Dark), Export format (TXT · SRT · VTT · MD). 3 values sweep 140°, 4 values 200°.
- Sizes: `size.knob` 52 (Settings) and `size.knobLg` 56 (Done). The control box is size + 56 tall to hold the detent dots (3px, 55% opacity) and the value labels (Sora 11px, `text-secondary`; the current one 600 in `text-primary`).
- Drag 1:1 with pointer capture: 36px of travel per detent, right or up turns clockwise. Past the ends the value rubber-bands (`o·0.55 / (1 + 0.55·|o|)`). On release the velocity is projected to a detent and a critically damped spring (period 0.3s) settles there; grabbing it mid-flight takes over from the current angle. A click without drag steps to the next value; a click on a label goes to it. Press: `scale(.97)`, 120ms.
- Arrow keys, Home and End change the value instantly, with no animation. Reduced motion: every change is instant.
- `role="slider"` with `aria-valuemin`, `aria-valuemax`, `aria-valuenow` and `aria-valuetext` (the label). Focus ring 2px `focus`, offset 8px.
- Shadow (`shadow.knob`): light `drop-shadow(0 4px 4px rgba(0,0,0,.32))`; dark adds a thin rim light `drop-shadow(0 0 .6px rgba(255,255,255,.42))` before `drop-shadow(0 4px 5px rgba(0,0,0,.55))`, so the dark body separates from the dark panel.

## 4. Screens and states

The pop-up width is fixed at **360px** for every panel state. Height varies, and the window morphs between heights. Recording states use the compact **pill** form. All heights include the 16px padding.

### 4.1 Idle (360×236)
```
╭──────────────────────────────────────────╮
│ [K][E][Y][R][E][C]              ⚙   ✕   │ header, drag region
│ TRANSCRIPTION & RECORDING                │
│  SCREEN · Display 1          ▾           │ source summary (click → 4.2)
│  MIC  MacBook Pro Mic       ⫽ ▮▮▮▮▮▯▯▯   │ label, device, then pin glued to its meter
│  SYS  System Audio          ⫽ ▮▮▯▯▯▯▯▯   │
│   ┌─────┐                                │
│   │ rec │   Start recording    ⌘⇧R       │ lg red-rec cap + label + key hint
│   └─────┘                                │
╰──────────────────────────────────────────╯
```
Compact rows ("Linhas compactas"): in v1.6 the small pin switch sits right next to its meter (pair [pin][meter] at the right end); the label and the device name stay on the left. Unavailable channel (for example SYS before macOS 13): the meter shows empty bars with a diagonal cut (`.meter.cut`, aria-label "Unavailable"), different from "off" (only dimmed). Not enough disk (<500 MB): a veil in the popup surface colour covers gear, source row, inputs, REC and the shortcut hint (78% surface in light, 80% in dark); the meters stop (empty, nothing is monitored); the label reads "Not enough space" and only ✕ stays active. First run: a "You're all set" toast carries the Wordmark; the keys press 2 px in sequence (60 ms stagger, 180 ms each, 0.72 s total, no LED) and stay still; with `prefers-reduced-motion` it is static. Toasts with decisions align their actions to the right as keycaps (`sm`, 32 px, above the 28 px target); the primary action is last (blue key), secondaries are neutral keys. **Height note:** the pins need 28px rows, so Idle is 236 tall (was 220). The Electron window height for Idle changes to match; Countdown keeps its own 220 frame.

### 4.2 Source selection (360×400)
```
╭──────────────────────────────────────────╮
│ ‹ Back          Sources                  │
│ DISPLAYS  (WINDOWS in WINDOW mode)       │ label follows the mode
│ ┌────────────┐ ┌────────────┐            │
│ │ Display 1  │ │ Display 2  │            │ thumbnails 148×64, first
│ └────────────┘ └────────────┘            │
│ MODE                                     │ label
│ [ SCREEN ]•  [ WINDOW ]   [ REGION ]     │ act mode caps (36 px), SCREEN active
│        MIC                SYSTEM         │ two channel columns
│         ⫽                   ⫽            │ md PinSwitch
│     ▮▮▮▮▮▮▯▯▯           ▮▮▮▯▯▯▯▯▯        │ LevelMeter
│  MacBook Pro Mic ▾     System Audio ▾    │ device + menu
│                         [ DONE ]         │ wide neutral cap
╰──────────────────────────────────────────╯
```
"Teclas e canais": the three capture caps stay because they decide in one click; Mic and System become two channel columns.
Order (v1.6, top to bottom): 1) thumbnails, which choose the monitor or the window; 2) the SCREEN / WINDOW / REGION mode caps; 3) the audio channels; DONE last. The thumbnail label reads Displays (SCREEN, REGION) or Windows (WINDOW). Since v1.6.1 the mode row has its own MODE label and the caps use the `act` size (36 px), which frees the room the label needs inside the 400 px frame.
REGION: the pop-up hides and a full-screen crosshair overlay appears. The selection box has a 1px white border with a 0.5 black outer line. The size readout is a mono chip in the top-left. Enter confirms and returns to Sources with the region kept; Esc cancels and returns to Sources unchanged.

### 4.3 Countdown (360×220, unchanged; the window shrinks 16px from Idle)
```
╭──────────────────────────────────────────╮
│                                          │
│                 ╭───╮                    │
│                 │ 3 │                    │ lg neutral cap, keycapLg 28px digit, inside a 88px ring
│                 ╰───╯                    │
│          Recording starts…   ESC cancel  │
╰──────────────────────────────────────────╯
```
Each digit is a cap that "presses" once per second. v1.6 adds a thin progress ring (88px, 2px stroke, `--focus` over a hairline track) around the cap. Per beat (1 s): the cap sinks 2px and returns over 450ms, the digit settles 1.25 → 1 in 100ms, the ring fills from the top clockwise (linear, 1 s) and restarts, and a 2px ripple leaves the cap and fades (scale 1 → 1.45, opacity .45 → 0, 1 s ease-out). In the last second the ring and the ripple turn `--rec-dot` red, announcing the recording. The whole sequence is exactly the countdown length. It is CSS only (`.cd-live` in bundle.css; the preview runs 3-2-1 in a 3 s loop). With `prefers-reduced-motion` nothing moves: the first digit and a static ring (about two thirds full). The ring is decorative (`aria-hidden`); the cap carries `role="timer"` and an `aria-label` ("Recording starts in N"). The window hides itself during the last 200ms so it is not captured (unless "Show pop-up in recording" is on).

### 4.4 Recording (pill 248×48)
```
╭──────────────────────────────────────────╮
│ [II] ⋯  00:12:47  ▮▮▮▮▯▯         [■ lit] │
╰──────────────────────────────────────────╯
```
- Position rule (v1.6.1): the main controls sit at the two ends, with the focus on the right. `[II]` (or `[▶]`) at the far left, then `⋯` as far left as possible, the readouts (timer, meter) in the middle, and the lit `[■]` (the recording light and the stop button) at the far right, where the eye lands. Stop never moves between recording and paused. The `⋯` menu opens under the `⋯`. The blink/pulse of the lit `[■]` is unchanged.
- `radius.pill`. There is no REC dot: the `[■]` cap (sm red-rec, 30px) is lit. It is the recording light and the stop button.
- Warnings while recording (v1.6.3, Jornada 12) show as a warning toast right under the pill; no new visual:
  - Microphone disconnected (icon `mic-off`), title "Microphone disconnected" / "Microfone desconectado". With system audio on: "Recording continues with system audio." / "A gravação continua com o áudio do sistema." With system audio off: "Recording continues without sound." / "A gravação continua sem som."
  - Low disk space (icon `hard-drive`), shown about 10 min of recording before the disk is full: "Low disk space" / "Pouco espaço em disco", body "About N min of recording left." / "Restam cerca de N min de gravação."
- The timer uses `timerSm`. Both meters are merged into one 8-bar meter (38px wide).
- `[II]` is an `sm` neutral cap at 30px. Its legend is drawn as two bars (SVG, `currentColor`), not the text "II", because cap legends are lowercased.
- Padding 0 6 0 12, gap 6, children never shrink, `⋯` button 24px wide.
- `⋯` opens a menu: Mute mic (becomes Unmute mic), Mute system, Add marker (⌘⇧M on macOS, Ctrl+Shift+M on Windows and Linux), Discard.
- The whole pill is a drag region except the caps, and is excluded from capture with `setContentProtection(true)` by default.

### 4.5 Paused (pill 248×48)
```
╭──────────────────────────────────────────╮
│ [▶] ⋯  00:12:47  ▯▯▯▯▯▯          [■ off] │
╰──────────────────────────────────────────╯
```
- The light goes off (no glow either, also in dark). The timer blinks. The meter stays in place, empty.
- The word PAUSED is not shown; screen readers hear "Paused" from the shared `aria-live="polite"` region.
- The `[▶]` cap is neutral and takes the place of `[II]`; `[■]` keeps its position and still stops. Notices that show the pill (card 12, auto-pause) use the same arrangement.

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
"Knob de formato": turn the knob to pick the format, then SAVE writes it straight to the output folder and shows a success toast with "Show" (one step more than the old row of format caps). Copy shows a toast saying "Copied 1,842 words".

### 4.8 Settings (360×520, scrolls)
```
╭──────────────────────────────────────────╮
│ ‹ Back          Settings                 │
│ MODEL                                    │
│ ○ tiny    75 MB    fastest     ✓         │
│ ● base   142 MB    balanced    ✓         │
│ ○ small  466 MB    better      [GET]     │
│ ○ medium 1.5 GB    best        ▬▬▬░ 61%  │ download progress, cancel ✕
│ ○ large-v3 2.9 GB  max         [GET]     │
│ LANGUAGE   [ Auto-detect          ▾ ]    │
│ Translate to English               ⫽     │ sm PinSwitch
│ HOTKEYS                                  │
│ Start/Stop     [⌘][⇧][R]                 │
│ Pause/Resume   [⌘][⇧][P]                 │
│ Marker         [⌘][⇧][M]                 │
│ OUTPUT                                   │
│ ~/Movies/KEYREC              [ CHANGE ]  │
│ Format [MP4 ▾]  Quality [High ▾]         │ Format: MP4 or WebM; Quality: High, Medium, Low
│ GENERAL                                  │
│ Launch at login                    ⫽     │ sm PinSwitch at right
│ Hide pop-up in capture             ⫽     │
│     COUNTDOWN           THEME            │
│  off (knob) 10 s    Auto (knob) Dark     │ two crista Knobs, size 52
╰──────────────────────────────────────────╯
```
"Lista com hardware": today's order in rows; switches are pins at the right; Countdown and Theme are knobs side by side at the end. Model rows are 32px tall. `[GET]` is an `sm` wide neutral cap. A downloaded model shows a ✓ in `success`. Hotkey conflicts show a `warning` caption under the row.

### 4.9 First-run permissions (macOS) (360×440)
```
╭──────────────────────────────────────────╮
│      [K][E][Y][R][E][C]                  │
│      TRANSCRIPTION & RECORDING           │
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
│                        [ CONTINUE ]      │ blue `act` cap, disabled until both (neutral cap, grey legend)
╰──────────────────────────────────────────╯
```
`ALLOW` opens the System Settings pane, and the app polls the status every 1s. After Screen Recording is granted, macOS needs a relaunch: show "Relaunch KEYREC" (blue-glass cap). On Windows and Linux, skip straight to model choice (v1.6): the list became a crista Knob (tiny · base · small, resting on base, 52 px) in a sunken panel; beside it the model detail (name, size in DM Mono, "Recommended" on base, one-line description). Downloading: the knob dims and stops turning, the panel shows a progress bar with a ✕ to cancel, CONTINUE disabled. Not enough space: the panel warns "Needs N MB. Only M MB free on C:." and the footer suggests turning to tiny. Descriptions for tiny and small are still to be defined.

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
- **Drag regions:** the header (40px) and the pill background use `-webkit-app-region: drag`. All interactive elements use `no-drag`.
- **Tray / menu bar:**
  - 16×16 colored icon, the same on every OS: a small c keycap. Closed (pop-up hidden): white cap, no LED. Open: red cap, no LED. Recording: red cap, LED blinking (1600 ms; reduced motion keeps it steady), plus the elapsed time as the macOS tray title. Transcribing: red cap with a loading arc (3/4 ring, white on a dark-red disc) turning where the LED sits, at most 4 fps; reduced motion: the arc stays still. The cap is the realistic keycap of the sprites, drawn on the pixel grid at each Windows scale: 16, 20, 24 and 32 px (100%, 125%, 150%, 200%), with the c as a pixel-aligned arc. Ship colored PNG frames at those four scales (`build/tray/`); no template image. Source: `docs/design/icones/icones.py` (MARCA.md §3).
  - App icon (MARCA.md §4): the realistic red c keycap, no LED, on Night Board. Three drawings: master (96 px and up), medium optical size with a larger Sora 600 c (40 to 64 px), pixel grid (16, 20, 24, 32 px). ICO with 16, 20, 24, 32, 40, 48, 64, 128 and 256 px for the exe, the one-click installer and the uninstaller; ICNS; Linux PNG 16 to 512. Source: `docs/design/icones/icones.py`; rendered by `build/icons/generate-icons.cjs`.
  - Left click toggles the pop-up. Right click opens a menu: Start/Stop, Pause, Open last transcript, Settings, Reset window position (pt-BR "Restaurar posição padrão"), Quit.
- **Global hotkeys (defaults, configurable):**
  - Start/Stop `CmdOrCtrl+Shift+R`
  - Pause `CmdOrCtrl+Shift+P`
  - Marker `CmdOrCtrl+Shift+M`
  - Show/Hide `CmdOrCtrl+Shift+K`
  - Esc cancels the countdown or region selection (local only).
- **Dismissal:** in panel states the pop-up hides on blur, except in Settings, Processing and Done. The pill never hides on blur.

---

## 6. Accessibility

- **Contrast:**
  - Body text is at least 4.5:1 against the surface solid fallback (`#1C1C1E` on `#ECEBE8` ≈ 15:1; `#F2F2F4` on `#161618` ≈ 17:1).
  - `text.secondary` is at least 4.5:1.
  - Essential text is always at least AA (4.5:1).
  - `text.tertiary` measures 2.88:1 in light (v1.6.3, measured), so it is decorative or non-essential only (placeholders, timestamps, disabled). Shortcut hints always use `text.secondary`.
  - Text links (Back, `.kr-view__link`) use `text.secondary`. Focus blue on the surface is 3.9:1, so it marks focus rings only, never link text (v1.6.3).
  - v1.1: the 10px uppercase section labels use `text.secondary`, not `text.tertiary` (tertiary is ~3:1).
  - Legends on caps: white on `#D42B21` = 5.0:1; `#2A1300` on orange = 5.36:1 on the darker face (measured, v1.6.3; was "≥ 7"); `#1A2E0A` on green = 8.27:1 (measured; was "≥ 9"; green is retired from the UI). Blue and orange caps that carry a legend have an opaque face (v1.6.3), so white text on blue stays ≥ 4.5:1 whatever is behind the window. Test it over the worst-case background, and make the face opaque at 0.85 when "Reduce transparency" is on.
- **Focus:** a visible `:focus-visible` ring that is `0 0 0 2px surface, 0 0 0 4px color.focus`, follows the element radius plus 2, and has no animation. On keycaps the ring wraps the face and wall.
- **Keyboard:** every action is reachable with Tab/Shift-Tab. Arrow keys move within segmented controls and model lists. Space/Enter presses a cap and shows the pressed visual.
- **Screen readers:**
  - Caps are `<button>` with an `aria-label` (e.g. "Start recording").
  - The timer uses `role="timer"` and `aria-live="off"`. State changes are announced through an `aria-live="polite"` region ("Recording started", "Paused").
  - Meters use `role="meter"`.
- **Reduced motion (`prefers-reduced-motion`):**
  - Springs are replaced by 120ms linear.
  - The REC pulse becomes a static dot with a steady glow.
  - Countdown digits cross-fade only.
  - The window morph becomes an instant resize.
- **Reduced transparency / high contrast:** use the solid surfaces, remove backdrop blur, and darken borders to `rgba(0,0,0,0.3)`. Windows High Contrast follows `forced-colors`.
  - v1.1 CSS: `@media (prefers-reduced-transparency: reduce)` sets `.popup, .pill` to `surface.popupSolid` with no backdrop filter and drops the blur on blue-glass caps. `@media (prefers-contrast: more)` adds a 1px `rgba(0,0,0,.3)` outline (white at .3 in dark) to the pop-up, pill, menu, toast, wells and search field.
  - Never stack a translucent surface on another: a well inside the translucent pop-up gets an 80% solid base.
- **Hit targets:** at least 28×28 (pill caps are 32).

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
- **Collection `Primitives`** (single mode): every raw hex from section 2, named like `red/500 #F0453A`, `grey/100 #EFECE6`.
- **Collection `Theme`** (modes `Light`, `Dark`): every `color.*` semantic token from sections 2.1 and 2.2, aliasing Primitives.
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
| `Keycap` | `Variant`=neutral,red-rec,blue-glass,orange,green,amber · `State`=rest,hover,pressed,active,disabled · `Size`=sm,md,lg,wide · `Theme`=light,dark | Root frame `Keycap` with auto layout vertical, hug, padding 0, and the effect style. Child `Face` uses auto layout horizontal, center/center, gap 4, padding H 0 (wide: 14), fixed height = size − wall, a linear fill (top→bottom), and the radius from the token. Children: `Dish` (absolute, inset 3, radial fill), `Legend` (text, Keycap style), `Icon` (instance swap, 16px, hidden by default), `LED` (absolute, 4×4 top-right offset 6, hidden unless active or red-rec). Pressed/active: set the Root's top padding to 3 or 2 to simulate translateY. Exposed props: `Label` (text), `Show Icon` (bool), `Icon` (instance swap), `Show LED` (bool). |
| `Timer` | `Size`=lg,sm · `State`=running,paused | Auto layout horizontal, gap 0. Text uses the Timer style. |
| `LevelMeter` | `Size`=sm,lg · `Level`=0,25,50,75,100 · `Muted`=false,true | Auto layout horizontal, gap 2. 12 bar rectangles, 3 wide. |
| `SourceRow` | `Type`=mic,system · `State`=on,off | Auto layout horizontal, fill width, height 36, gap 8, center. |
| `SegmentedSource` | `Selected`=screen,window,region | Auto layout horizontal, gap 8, 3 Keycap/wide instances. |
| `PinSwitch` | `On`=true,false · `Size`=sm,md · `Disabled`=false,true | Image fill from the pin frames (w/d per theme). |
| `Knob` | `Values`=3,4 · `Value`=0..3 · `Size`=52,56 | Image fill from the crista frame nearest the detent angle; labels around. |
| `Menu` | none (items via slot) | Auto layout vertical, padding 4, gap 0, width 200. Child `MenuItem` set `State`=default,hover,disabled · `Shortcut`=bool. |
| `Toast` | `Tone`=info,success,warning,danger | Auto layout horizontal, width 280, padding 12, gap 10. |
| `TranscriptSegment` | `State`=default,active,lowconf | Auto layout horizontal, gap 12, timestamp fixed 64 width. |
| `TranscriptView` | none | Auto layout vertical, gap 6, padding 12, clip content, height fixed 260. |
| `ProgressBar` | `Mode`=determinate,indeterminate · `Value`=0,25,50,75,100 | Height 4, fill width. |
| `ModelRow` | `Status`=available,downloading,installed,selected | Auto layout horizontal, height 32, fill width, space-between. |
| `KeyCombo` | `Keys`=2,3 · `Recording`=false,true | Auto layout horizontal, gap 4, Keycap/sm instances. |
| `Wordmark` | `Theme`=light,dark · `Tagline`=true,false | Auto layout vertical, gap 6. Row of 6 Keycap/sm (all neutral except C=red-rec with its LED), gap 4; variant `Compact`=true uses 20px caps, gap 3, no tagline. Tagline uses the Label style with tracking 24%. |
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
