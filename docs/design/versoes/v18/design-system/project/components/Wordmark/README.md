# Wordmark

Six keycaps spelling K E Y R E C. Only the **c** is colored (red, with its LED); K, E, Y, R and E are neutral caps. The blue-glass R is no longer part of the mark. Source of the rule: `docs/design/MARCA.md`.

| Form | Where | Caps |
|---|---|---|
| full, with the tagline "Transcription & Recording" | Permissions, first-run model, opening film, marketing | sm 32 px, gap 4 |
| compact, no tagline | panel header (Idle, Processing, About) | 20 px, gap 3, legend 8 px |

LED of the c (the app state): **off** when the mark stands alone or the app is closed · **on** inside the open pop-up · **blinking** (`duration-pulse`, 1600 ms) while recording; reduced motion keeps it on. The tray icon follows the same rule (TrayIcon).

Never recolor the caps, never set it as flat text, never use more than one per screen. It does not count toward the 4-caps-per-screen limit, which counts action caps only. Markup: `wordmark(tag, led)` in `design-system/gerador-fluxos/screens.py`.
