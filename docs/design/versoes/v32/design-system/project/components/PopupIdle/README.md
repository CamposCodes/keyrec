# PopupIdle

The panel form of the pop-up, shown in its Idle state: 360 wide, padding 16, `radius-popup`, `surface-popup` over a 30px backdrop blur, `shadow-popup`. The header is the drag region (wordmark left, settings and close right).

01 Idle uses the compact rows ("Linhas compactas"): the source summary, then one row per audio input with the MIC / SYS label and the device name on the left and the pair [small PinSwitch][LevelMeter] at the right end (v1.6: the control sits right next to its display); then the red REC cap. The c of the wordmark has no LED here (the LED only exists while recording). The pins make the panel 236 tall (was 220).

All panel states (Figma frames `Screen/<Theme>/<NN State>`): 01 Idle 360×236 · 02 Sources 360×428 · 03 Countdown 360×220 · 04 Recording pill 248×48 · 05 Paused pill · 06 Processing 360×200 · 07 Done 360×480 · 08 Settings 360×520 (scrolls) · 09 Permissions 360×368. The window morphs height over 360ms `ease-out` keeping the top-center anchor.
