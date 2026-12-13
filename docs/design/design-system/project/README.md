# KEYREC

**Transcription & Recording.** A floating pop-up for Windows, macOS and Linux that records the screen and audio, then transcribes locally with whisper.cpp. Nothing leaves the computer.

The identity is a row of sculpted mechanical keycaps spelling K E Y R E C: matte grained PBT caps with only the C colored: red, with an LED that exists only while recording (blinking); at rest, open or closed, the c has no LED. Brand rules: `docs/design/MARCA.md`. The caps are path-traced studio renders seen from above. Two themes follow the OS: **Studio Grey** (light) and **Night Board** (dark).

Sources: `docs/design/DESIGN_SPEC.md` v1.0, `docs/design/tokens.json` (wins on conflict) and the Figma file *KEYREC — Design System & Pop-up*. The keycaps were redone after the spec to match the user's photo references (source: `docs/design/keycaps/`).

## Jornada

As telas na ordem em que o usuário as encontra, uma por cartão no grupo **Jornada** em Components (20 cartões): Jornada01Bandeja (ícone, primeiro contato; não há login), 02 Menu do ícone, 03 Permissões, 04 Modelo na primeira execução, 05 Idle, 06 Avisos no Idle, 07 Sources, 08 Região, 09 Contagem, 10 Gravando, 11 Descartar, 12 Avisos na gravação, 13 Pausado, 14 Transcrevendo, 15 Concluído, 16 Concluído sem transcrição, 17 Settings, 18 Listas, atalhos e downloads, 19 Biblioteca e 20 Sobre. A seção **Jornada** traz a tabela e as decisões pendentes.

## Mapa de fluxo

Antes de implementar ou mudar uma tela, veja o caminho que leva a ela: o grupo **Fluxos** em Components mostra cada processo passo a passo, com as telas reais, o ponto de clique e para onde se vai. Comece por **Fluxo0Mapa** (visão geral); depois Fluxo1Abrir, Fluxo2PrimeiraVez, Fluxo3Configurar e Fluxo3Opcoes, Fluxo4Fontes, Fluxo5Gravar, Fluxo6Transcrever e Fluxo7Erros. A seção **Fluxos** lista o que ainda não está desenhado e onde as fontes divergem.

## Principles

1. **The keycap is the brand.** Every primary action is a physical keycap; everything else is flat and quiet. At most 4 caps per screen and 1 colored cap besides REC.
2. **Physical honesty.** A press moves the cap down 2px and tightens its shadow (`shadow-cap-pressed`); release springs back with a small overshoot (`ease-spring`, 200ms). Hover lifts 1px. Nothing scales, nothing glows on hover. A red cap glows only while it records.
3. **Restraint.** One translucent surface, one accent per state, no gradients in the interface. No purple gradients, glass stacks, emoji or AI-sparkle icons.
4. **One family, two jobs.** Sora for everything people read, including the lowercase keycap legends; DM Mono for the timer, timestamps, sizes and shortcuts. Tracked uppercase micro labels (`label`) echo the tagline.
5. **Motion has mass.** Springs for what the user touches, short ease-outs for what the system does, nothing over 400ms except the breathing light.
6. **Calm while recording.** The pop-up collapses to a 280×48 pill (392×48 with the controls kept open) and only the recording light moves.
7. **Native manners.** macOS vibrancy; the solid surface (`surface-popup-solid`) on Windows and Linux, with no acrylic (2026-12-12).

## Voice

Short, plain, calm. Labels say what happens: "Start recording", "Copied 1,842 words", "Relaunch KEYREC". Section labels are uppercase micro text (CAPTURE, AUDIO, EXPORT, MODEL). Errors say what broke and how to fix it: "Screen permission was revoked."

## Color

Neutrals are warm greys biased toward the beige caps. Text uses `text-primary` / `text-secondary` on `surface-popup-solid`; uppercase section labels use `text-secondary`; `text-tertiary` is only for placeholders and non-essential text (it fails 4.5:1 for body copy, kept from the source on purpose). Semantic colors: `rec`, `success`, `warning`, `info`. The meter runs `meter-low` → `meter-mid` → `meter-high`. Keycap colors are baked into the rendered sprites; the `cap-*` tokens are legacy. Legends: white on red and blue (5.0:1 on the red top), dark ink on neutral, orange, green and amber.

## Type

| Style | Font | Size/Line | Use |
|---|---|---|---|
| display | Sora 500 | 22/28 | Permission headline |
| title | Sora 500 | 15/20 | Panel title, primary action |
| body / body-strong | Sora 300 / 500 | 13/18 | UI text |
| caption | Sora 400 | 11/14 | Secondary info |
| label | Sora 500, +0.14em, uppercase | 10/12 | Section labels |
| transcript | Sora 300 | 13/20 | Transcript text |
| keycap / keycap-lg | Sora 300, lowercase, +0.1em | 11 / 14 | Legends (400 on the 32px cap) |
| timer / timer-sm | DM Mono 300 / 400, tabular | 28/32 · 13/16 | Recording time |
| mono | DM Mono 400 | 12/18 | Timestamps, shortcuts, sizes |

Text at 11px and under stays at weight 400 or more. Both fonts are OFL and bundled locally in the app; previews load them from Google Fonts.

## Space, radius, elevation

4pt scale (`space-0` … `space-10`). Pop-up padding and section gap `space-6` (16), keycap gap `space-4` (8), header 40. Radii: `radius-popup` 18 for the window, `radius-md` for menus and toasts, `radius-sm` for inputs, `radius-pill` for the recording pill; keycaps use 24% of their size. Elevation: `shadow-popup`, `shadow-menu`, `shadow-well` and the three `shadow-cap-*` states.

## Motion

`duration-instant` 80ms press · `duration-fast` 140ms hover · `duration-base` 220ms content swap · `duration-release` 200ms spring release · `duration-slow` 360ms window morph · `duration-pulse` 1600ms record light. Reduced motion: springs become 120ms linear, the record light stops breathing, the window resizes instantly.

## Hardware controls

Besides keycaps, two more pieces of the same keyboard: the **crista Knob** (fin knob in dark PBT, light line on top) for a choice of 3 or 4 values, and the **PinSwitch** (since 2026-12-06 the side lever, V3: the knurled aluminium pin seen from the side, turning over a PBT pill base with a thin slit of light) for on/off. Both are path-traced sprites (`docs/design/keycaps/hw/`), embedded in `components/bundle.css`.

- Where: Idle rows (sm pins for MIC and SYS) · Sources channel columns (md pins) · Settings (pins for Translate, Launch at login, Hide pop-up in capture; knobs for Countdown and Theme) · Done (format knob before SAVE, COPY, NEW REC). Countdown itself stays a keycap with the number.
- Knob: drag 1:1 with pointer capture, momentum projected to a detent, rubber-band past the ends, critically damped spring that can be interrupted; arrows, Home and End are instant; click a label to go there.
- Pin (lever): off leans left −26°, on leans right +26°; a click springs it across in 260 ms, a sideways drag follows the pointer 1:1, Space is instant. The light is the slit of the base: lit green when on, an unlit groove when off, out when disabled (on by default; `led` prop / `.pin.no-led`).
- Reduced motion makes both instant. Dark theme adds a thin rim light around knobs.
- Sizes: knob 52 (Settings) and 56 (Export); pin sm 36×30 (40 px sprite) and md 58×48 (64 px sprite) (`size-*` tokens).

## Iconography

Lucide (ISC) at 16px with a 1.75 stroke, colored `text-secondary` by default, also inside toasts (since 2026-12-06 the level of an alert is its state light, DESIGN_SPEC §3.7). Keyboard glyphs on caps are typed text (⌘ ⇧ ⏎ esc), never icons.

## Accessibility

Focus ring on every control: a 2px `focus` outline, offset 3px on caps, 2px on icon buttons, 8px around knobs and 2px outside the pin switches. Reduced transparency makes the pop-up and pill solid; increased contrast adds 30% borders. Every cap is a `<button>` with an `aria-label`; pin switches are `role="switch"`, knobs `role="slider"` with `aria-valuetext`; meters `role="meter"`; the timer `role="timer"` with state changes announced in a polite live region. Hit targets at least 28×28.8

---

## Consuming this system (generated — do not edit)

Every path named below is under `project/` in this design system: read `project/api/tokens.md`, not `api/tokens.md`.

37 components are documented without a runnable `components/bundle.js`: read each component’s card, and its README where it has one (`components/<Comp>/README.md`), and build to those guidelines. Tokens: the values are on `api/tokens.md`; a Slides deck or Design canvas also takes `tokens.json` by file path. On a Design canvas, also copy `tokens.css` to `project/ds/<folder>/tokens.css` in the call that installs this system, and link it in each artboard that uses this system, right after the `support.js` line and before the system’s other stylesheets: `<link rel="stylesheet" href="ds/<folder>/tokens.css">` (with one `../` in front for each folder the artboard is in).

**Read, per thing:** a component’s props, parts and examples: `api/components/<Comp>.md`; token values: `api/tokens.md`; stored assets and their paths: `api/assets/<Group>.md`. After this README, fetch the cards and fonts you need in ONE message as parallel calls — none depends on another.

**Two rules.** Before you use a thing — a component, a token group, an icon, an asset — read its card from the index below; a value you did not read from a card is a guess. `tokens.json`, `manifest.json` and `design-system.json` are sources for tools: hand them over. `components/<Comp>/README.md` and `assets/<Group>/README.md` are the long-form second read a card links to; `SKILL.md` and `artifact-type/` beside them are authoring guidance, not needed to consume the system.

## Index (generated — do not edit)

**Tokens**

- `api/tokens.md` — Every token: surface, text, fill, border, palette, type, spacing, radius, shadow, duration, easing. (17.4k)

**Icons and assets**

- `api/assets/Logos.md` — 7 files, by asset id. (1.7k)
- `api/assets/Icons.md` — 21 files, by asset id. (2.5k)

**Components** (`api/components/<Comp>.md`, 37; 9 of them showcase pages)

- **Fluxos**: `Fluxo0Mapa` (showcase page) — Mapa geral dos sete processos do KEYREC, com miniaturas das telas reais ligadas por setas · `Fluxo1Abrir` (showcase page) — Como abrir o KEYREC pela bandeja ou atalho, qual tela vem primeiro e os pontos de clique do 01 Idle · `Fluxo2PrimeiraVez` (showcase page) — Primeira execução no macOS: liberar Screen Recording e Microphone, reabrir e continuar · `Fluxo3Configurar` (showcase page) — Configuração, parte 1 de 2: como abrir 08 Settings, escolher e baixar o modelo e o idioma · `Fluxo3Opcoes` (showcase page) — Configuração, parte 2 de 2: trocar atalhos, pasta e formato de saída, opções gerais e concluir com Back · `Fluxo4Fontes` (showcase page) — Como escolher o que gravar (tela, janela ou região) e as fontes de áudio, a partir do 01 Idle · `Fluxo5Gravar` (showcase page) — O processo de gravação: abrir o pop-up, clicar em REC, contagem, pílula, pausa, marcador, mudo, descartar e parar · `Fluxo6Transcrever` (showcase page) — Depois de parar: salvar o vídeo, extrair o áudio, transcrever e o que fazer na tela 07 Concluído · `Fluxo7Erros` (showcase page) — Erros e exceções: o que está desenhado vira tela; o restante está listado como não desenhado
- **Brand**: `Icon` — Lucide (ISC) icons at 16px, stroke 1.75, round caps and joins · `TrayIcon` — 16×16 tray icon: a small c keycap, white when closed, red without LED when open, red with the LED blinking while recording, red with a loading arc while transcribing · `Wordmark` — The six sm keycaps K E Y R E C with a 4px gap: only the c is colored (red-rec); the LED exists only while recording
- **Controls**: `IconButton` — 28×28, flat, radius-sm; hover fills surface-sunken · `ProgressBar` — 4px tall, radius-pill, track surface-sunken, fill info · `Toggle` — 32×18 pill with a 14px mini-keycap thumb
- **Settings**: `KeyCombo` — Shows a shortcut as a row of sm neutral caps with a 4px gap · `ModelRow` — 32px row for a whisper model: radio, name, size in mono, a one-word speed note, and a trailing slot that shows the state: installed ✓ in success, a GET sm cap,…
- **Keycaps**: `Keycap` — The physical keycap is the brand: every primary action is one
- **Recording**: `LevelMeter` — 12 bars, 3px wide, 2px gap, height 16 (pill) or 24 (expanded), radius-xs · `Pill` — The recording form of the pop-up: 280×48 (392×48 with Keep controls open), radius-pill, padding 0 16 at both ends, gap 6, mic mute after the meter · `RecDot` — The only thing that moves while recording · `Timer` — HH:MM:SS in timer (expanded) or timer-sm (pill), tabular numerals so the digits never jitter
- **Overlays**: `Menu` — surface-raised with vibrancy, radius-md, shadow-menu, 4px padding, width 200 · `MenuItem` — One 26px row of a Menu: label left, optional shortcut right in mono text-tertiary · `Toast` — alert plate with a state light in the corner (no stripe), 328 wide under the panel or the pill's width under the pill, radius-md, surface-raised, shadow-menu; one key (the system's sm, 32px), text alternative, ✕ for close-only; stays if it has a control, else 4s (DESIGN_SPEC §3.7)
- **Screens**: `PopupIdle` — The panel form of the pop-up, shown in its Idle state: 360 wide, padding 16, gap 16, radius-popup, surface-popup over a 30px backdrop blur, shadow-popup · `ScreenCountdown` — 03 Countdown, 360×220 · `ScreenDone` — 07 Done, 360×480 · `ScreenPermissions` — 09 Permissions (macOS first run), 360×368 · `ScreenProcessing` — 06 Processing, 360×200 · `ScreenRegion` — 02b Region overlay, full screen · `ScreenSettings` — 08 Settings, 360×520 and scrolls · `ScreenSources` — 02 Sources, 360×428
- **Capture**: `SegmentedSource` — Three wide neutral caps: SCREEN, WINDOW, REGION · `SourceRow` — 36px row: icon, device name (body, truncated), a ▾ device menu, a small LevelMeter and a Toggle
- **Transcript**: `TranscriptSegment` — One line of the transcript: a 64px mono timestamp column, a 12px gap, then wrapping transcript text · `TranscriptView` — A sunken well (surface-sunken, shadow-well, radius-sm, 12px padding, 260px tall in Done) with a 28px search field on top
