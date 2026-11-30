# PopupIdle

The panel form of the pop-up, shown in its Idle state: 360 wide, padding 16, `radius-popup`, `surface-popup` over a 30px backdrop blur, `shadow-popup`. The header is the drag region (wordmark left, settings and close right).

01 Idle uses the compact rows ("Linhas compactas"): the source summary, then one row per audio input with a small PinSwitch at the left, the MIC / SYS label, the device name and the LevelMeter; then the red REC cap. The pins make the panel 236 tall (was 220).

All panel states (Figma frames `Screen/<Theme>/<NN State>`): 01 Idle 360×236 · 02 Sources 360×400 · 03 Countdown 360×220 · 04 Recording pill 248×48 · 05 Paused pill · 06 Processing 360×200 · 07 Done 360×480 · 08 Settings 360×520 (scrolls) · 09 Permissions 360×440. The window morphs height over 360ms `ease-out` keeping the top-center anchor.
