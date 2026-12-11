# Wordmark

Six keycaps spelling K E Y R E C. Only the **c** is colored (red, and it only has an LED while recording); K, E, Y, R and E are neutral caps. The blue-glass R is no longer part of the mark. Source of the rule: `docs/design/MARCA.md`.

| Form | Where | Caps |
|---|---|---|
| full, with the tagline "Transcription & Recording" | opening film, marketing and brand material; never an app screen (2026-12-06) | sm 32 px, gap 4 |
| compact, no tagline | the header of every app screen, left-aligned: Idle, Permissions, first-run model, Processing, About | 20 px, gap 3, legend 8 px |

LED of the c: it exists **only while something is being recorded**. At rest, with the app open or closed, the c is red **without an LED**. While recording it **blinks** (`duration-pulse`, 1600 ms); reduced motion keeps it lit and steady. The tray icon follows the same rule (TrayIcon).

Never recolor the caps, never set it as flat text, never use more than one per screen. It does not count toward the 4-caps-per-screen limit, which counts action caps only. Markup: `wordmark(tag, led)` with `led='off'` (default) or `'blink'` in `design-system/gerador-fluxos/screens.py`.
