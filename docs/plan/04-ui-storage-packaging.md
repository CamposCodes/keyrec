# KEYREC Plan 04: Renderer UI, Window/Tray/Hotkeys, Storage, Packaging

Status: draft v1 (2026-11-27). Owner: planning architect.
Related: `docs/design/DESIGN_SPEC.md` (design agent, not yet written when this was drafted; it is the source of truth for visual tokens, sizes and motion curves. This plan defines structure, not look.)

> **Version policy.** The versions below are a baseline drawn from the planner's knowledge (cutoff mid-2026). I could not check live advisories while writing this. Task PKG-01 has to confirm every pin against the npm registry, GitHub Security Advisories, `npm audit` and the Electron security release notes **before** the first commit. Rules: (1) use exact versions (no `^`/`~`) and a committed lockfile; (2) Electron must be a major the Electron team still supports (the latest 3 majors), on its latest patch; (3) no dependency may have an open High/Critical advisory; (4) Renovate/Dependabot opens weekly PRs, and Electron security patches merge within 7 days.

| Package | Baseline pin (verify) | Role |
|---|---|---|
| electron | latest stable of newest supported major (>= 38.x) | runtime |
| electron-vite | 4.x latest | build (main/preload/renderer) |
| vite | 7.x latest patch (several dev-server CVEs fixed in 5/6 lines; stay on patched) | bundler |
| react / react-dom | 19.x latest | renderer UI |
| typescript | 5.9.x | language |
| xstate / @xstate/react | 5.x latest | state machine |
| motion (ex framer-motion) | 12.x latest | animations |
| electron-store | 10.x latest (ESM) | settings |
| better-sqlite3 | 12.x latest | recordings library/history |
| zod | 4.x | schema validation (IPC + settings) |
| i18next / react-i18next | 25.x / 16.x latest | i18n |
| electron-builder | 26.x latest | packaging |
| electron-updater | 6.x latest | auto-update |
| @electron/notarize | 3.x | macOS notarization (via builder `notarize`) |
| vitest / @playwright/test | 3.x / 1.5x latest | tests (Playwright `_electron`) |

---

## 1. Architecture overview

```
main process (Node)
 ├─ WindowManager    (pop-up BrowserWindow, vibrancy/acrylic, positioning)
 ├─ TrayManager      (tray / menu-bar icon + context menu)
 ├─ HotkeyManager    (globalShortcut register/validate/conflict)
 ├─ SettingsService  (electron-store + zod schema + migrations)
 ├─ LibraryService   (SQLite: recordings, transcripts, history)
 ├─ PathsService     (output folders, safe path resolution)
 ├─ UpdateService    (electron-updater, signed feeds)
 └─ IPC router       (typed channels, zod-validated)
preload (contextBridge) -> window.keyrec API (narrow, typed)
renderer (React 19 + XState 5) -> pop-up UI states
```

Security baseline (applies to every window): `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`, strict CSP (`default-src 'self'; media-src 'self' blob: mediastream:; img-src 'self' data: blob:`), no `remote`, `setWindowOpenHandler` denies everything, `will-navigate` blocked, and the Electron Fuses `RunAsNode=false`, `EnableNodeOptionsEnvironmentVariable=false`, `EnableNodeCliInspectArguments=false`, `EnableEmbeddedAsarIntegrityValidation=true`, `OnlyLoadAppFromAsar=true`, `EnableCookieEncryption=true`.

Capture/transcription engines are covered in other plan docs. This doc only uses them through IPC events: `capture:*`, `transcribe:progress|done|error`.

---

## 2. (a) Renderer UI

### 2.1 Stack choice
- **React 19 + TypeScript + Vite (electron-vite).** It has the best ecosystem for XState and Motion. Svelte would also fit, but React keeps the hiring and agent surface simple.
- **Fonts:** Sora (UI and keycap legends) and DM Mono (numbers), bundled with `@fontsource-variable/sora` and `@fontsource/dm-mono`; the CSP keeps `font-src 'self'`. Keycaps use the sprites in `docs/design/keycaps`.
- **Styling: CSS Modules + CSS custom properties (design tokens)**. No Tailwind runtime, no CSS-in-JS. Tokens live in `src/renderer/styles/tokens.css` and are generated from DESIGN_SPEC (color, radius, elevation, keycap depth, motion durations). Light/dark come from `prefers-color-scheme` plus a manual override using `nativeTheme.themeSource`.
- **Animations: Motion (`motion/react`)** for state transitions (layout + AnimatePresence) and CSS transitions for micro-interactions (key press depth). `prefers-reduced-motion` is respected globally through a `useReducedMotion` gate, which falls back to opacity-only.

### 2.2 Component architecture
```
src/renderer/
  app/App.tsx                 # mounts machine, routes state -> view
  machine/popupMachine.ts     # XState v5 machine (setup({types, actions, guards, actors}))
  machine/actors/             # fromCallback actors bridging IPC events
  components/keycap/
    Keycap.tsx                # base: pressed/latched/disabled/danger/accent, size s|m|l
    KeycapGroup.tsx           # row with roving tabindex, arrow-key nav
    KeycapToggle.tsx          # latched (mic on/off, system audio)
    KeycapIcon.tsx, KeyLegend.tsx (shortcut hint glyph)
  components/primitives/      # Surface (translucent panel), Meter (audio level), Timer, ProgressRing, Toast, DragRegion
  views/
    IdleView, SourceSelectView, CountdownView, RecordingView, PausedView,
    TranscribingView, DoneView, SettingsView, PermissionsView
  hooks/ useKeyrecApi, useHotkeyHints, useAudioLevel, useTheme
  i18n/ index.ts, locales/en/*.json, locales/pt-BR/*.json
  styles/ tokens.css, global.css, keycap.module.css
```
- **Keycap** is a native `<button>` with `aria-pressed` for toggles and visible focus. The keycap "travel" uses a `transform: translateY` plus a shadow-stack change that runs about 80 ms on `:active` / when the machine reports `pressed`. Hotkey-triggered actions animate the matching keycap through a `data-pressed` flash, so the user sees the shortcut take effect.
- Views are pure: they take `state` and `send`, plus selectors. They hold no business logic.
- `DragRegion` uses `-webkit-app-region: drag`. Every interactive child uses `no-drag`.

### 2.3 State machine (XState v5)
Top-level states and events:

| State | Entry | Key events -> target |
|---|---|---|
| `boot` | load settings, check permissions | `PERMS_MISSING` -> permissions; `READY` -> idle |
| `permissions` | show per-OS checklist (mac: Screen Recording, Microphone; Win/Linux: mic, PipeWire portal note) | `RECHECK` -> boot; `SKIP` (if only optional missing) -> idle |
| `idle` | compact size | `START` -> sourceSelect (or countdown if "remember source"); `OPEN_SETTINGS` -> settings |
| `sourceSelect` | fetch `desktopCapturer` sources via main | `PICK(source)` -> countdown; `CANCEL` -> idle |
| `countdown` | 3-2-1 (configurable 0-10s) | `TICK`; `DONE` -> recording; `CANCEL` -> idle |
| `recording` | timer, levels, invoke capture actor | `PAUSE` -> paused; `STOP` -> transcribing (or done if transcription off); `CAPTURE_ERROR` -> idle + toast |
| `paused` | | `RESUME` -> recording; `STOP` -> transcribing |
| `transcribing` | progress ring from `transcribe:progress` | `T_DONE` -> done; `T_ERROR` -> done (with error flag); `CANCEL_T` -> done (no transcript) |
| `done` | show file, transcript snippet, actions (open, copy, reveal, delete) | `NEW` -> idle; auto-collapse after N s |
| `settings` (parallel tabs: general, audio, transcription, hotkeys, storage, about) | | `CLOSE` -> history (back) |

- Use a `history` pseudo-state so Settings returns to the previous state. Settings is blocked during `recording` and `paused`, so recording state can never be lost.
- Guards: `hasPermissions`, `transcriptionEnabled`, `rememberSource`.
- Global hotkeys arrive as IPC events (`hotkey:toggle-record`, `hotkey:pause`) and map to the same machine events. Main also mirrors the authoritative recording state, so the tray can show the correct status even when the window is hidden.
- The machine is unit-tested with `createActor` plus simulated events (vitest). The `@xstate/inspect`/Stately inspector is enabled only in dev.

### 2.4 Window sizing per state
The window resizes through `win.setBounds` with animation on mac (`setBounds(b, true)`). On Win/Linux it uses an instant resize, and the renderer cross-fades. Sizes come from DESIGN_SPEC. Placeholders: idle 320x88, sourceSelect 420x320, recording 280x72, done 380x200, settings 560x480.

---

## 3. (b) Window, tray and hotkeys

### 3.1 Pop-up window
- `frame: false`, `transparent: true` (Windows: use `backgroundMaterial` instead of transparent; see below), `resizable: false`, `skipTaskbar: true`, `alwaysOnTop: true` with level `'floating'` (mac `'screen-saver'` only while recording, so it sits above full-screen apps), `visibleOnAllWorkspaces: true` on mac (`{visibleOnFullScreen: true}`), `hasShadow: true`, `show: false` until `ready-to-show`.
- **macOS:** `vibrancy: 'hud'` (or `'popover'`), `visualEffectState: 'active'`, `titleBarStyle: 'hidden'` + `trafficLightPosition` hidden. `app.dock.hide()` when the "menu-bar only" setting is on.
- **Windows 10 and 11:** `transparent: true` and the solid token color at 96% opacity (DESIGN_SPEC 2.9). No `backgroundMaterial: 'acrylic'` since 2026-12-12: Windows 11 draws an accent-colour line and its own 8px corner around the opaque window that acrylic needs.
- **Linux:** no native blur. Use `transparent: true` with a semi-opaque CSS surface. Under Wayland, always-on-top and positioning are compositor-dependent, so the doc says so and the app degrades gracefully (`--ozone-platform-hint=auto`).
- **Content protection:** `win.setContentProtection(true)` during recording (default on, configurable), so the pop-up does not appear in its own recording on Windows and macOS.
- **Position:** remember the last position per display (stored in settings, keyed by display id). Clamp to `screen.getDisplayMatching().workArea` on show and on `display-removed`.

### 3.2 Tray / menu bar
- Use template icons on mac (`iconTemplate.png` @1x/@2x). On Windows use a `.ico` with 16/24/32 sizes, plus light/dark variants chosen from `nativeTheme.shouldUseDarkColors`. Linux uses a PNG and needs AppIndicator (document the `libayatana-appindicator` dependency).
  - As built (2026-12-05, DESIGN_SPEC tray section): one colored icon for light and dark bars, no template and no theme variants (the white cap has a 1 px edge). Each frame is a PNG at the four Windows scales, 16, 20, 24 and 32 px (`build/tray/`, `name.png`, `@1.25x`, `@1.5x`, `@2x`), loaded as nativeImage representations by `src/main/tray/image.ts`.
- The icon state shows idle, recording (red dot) or transcribing (spinner frames, at most 4 fps).
- Menu items: Start/Stop recording (with accelerator hint), Pause, Show KEYREC, Open recordings folder, Recent (5 latest), Settings, Check for updates, Language, Quit.
- Click behavior: left-click toggles the pop-up near the tray (mac/Win). On Linux, click events are unreliable, so the menu is the primary path.

### 3.3 Global shortcuts
- Defaults (all user-rebindable): Toggle record `CommandOrControl+Shift+R`, Pause/Resume `CommandOrControl+Shift+P`, Show/Hide `CommandOrControl+Shift+K`, Cancel `CommandOrControl+Shift+Backspace` (only while recording).
- `HotkeyManager.register()` checks the return value of `globalShortcut.register` and `isRegistered`. On a conflict it marks the binding invalid, and Settings shows "in use by another app".
- The rebinding UI captures key combos in the renderer, normalizes them to Electron accelerator syntax, and validates them through a zod regex plus a main-side trial registration.
- Unregister everything on `will-quit`. Wayland: `globalShortcut` support is limited, so the doc covers the XDG GlobalShortcuts portal (Electron flag `GlobalShortcutsPortal`) and the tray fallback.
- Single instance: `app.requestSingleInstanceLock()`. A second launch shows the pop-up.
- Optional auto-launch uses `app.setLoginItemSettings` on mac/Win and an `.desktop` autostart file on Linux.

---

## 4. (c) Storage

### 4.1 Settings: electron-store
- Settings live in `app.getPath('userData')/config.json`, with a zod schema as the single source of truth. A `schemaVersion` field drives `migrations` keyed by app semver.
- Key groups: `general` (language, theme, launchAtLogin, menuBarOnly, countdownSec), `capture` (lastSourceId, rememberSource, fps, includeSystemAudio, micDeviceId, contentProtection), `transcription` (enabled, modelId, language, autoStart), `hotkeys`, `storage` (outputDir, filenamePattern `KEYREC_{yyyy-MM-dd_HH-mm-ss}`, retentionDays, maxLibraryGB), `window` (positions per display), `updates` (channel stable|beta, autoDownload).
- The renderer has no direct access. It goes through `settings:get`, `settings:set(partial)` and `settings:onChange`, all validated by zod in main. Secrets: none are expected. If any appear, they go through `safeStorage`, never plain JSON.
- Corrupt-file recovery: if parsing fails, back up the file to `config.corrupt-<ts>.json` and reset to defaults.

### 4.2 Recordings library: SQLite (better-sqlite3)
- The DB lives in `userData/library.db` with WAL mode. It must be rebuilt for Electron's ABI through `@electron/rebuild` (builder does this automatically). Alternative if native modules become a problem: `node:sqlite`, if the Electron Node version has it stable. Revisit during PKG-01.
- Tables:
  - `recordings(id TEXT PK uuid, created_at, duration_ms, file_path, file_size, container, video_codec, audio_tracks, source_kind, source_label, thumb_path, status[recording|finalized|missing|deleted])`
  - `transcripts(id PK, recording_id FK, model, language, created_at, txt_path, srt_path, vtt_path, json_path, word_count, status, error)`
  - `transcripts_fts` (FTS5 over the transcript text, for library search)
  - `history(id, ts, event, recording_id, meta_json)`: audit/activity feed
  - `schema_migrations(version)`
- Migrations are plain SQL files run in a transaction at startup.
- Reconciliation: on startup, plus a debounced `fs.watch` on outputDir, mark rows whose files are gone as `missing`. An outside video can be imported (Library footer and tray menu, DESIGN_SPEC v1.6.14): it is copied into its own folder, transcribed, and a long one gets a compact WebM copy; the row has `source_kind = 'import'`, and `compact_path`, `compact_size` and `audio_path` come with migration 0002 (src/main/import, docs/plan/deps-audit.md 8.3.1).
- Retention: an optional job deletes recordings older than `retentionDays` or beyond `maxLibraryGB`. It always uses `shell.trashItem` (recoverable) and never unlinks directly.

### 4.3 Output folders
- Default: `~/Videos/KEYREC` (Win: `app.getPath('videos')`; mac: `~/Movies/KEYREC`; Linux: XDG videos dir). Each recording goes in its own folder, `<outputDir>/<yyyy-MM>/<basename>/` holding `video.mp4|webm`, `transcript.{txt,srt,vtt,json}` and `thumb.jpg`.
- `PathsService` sanitizes filename patterns (no `..`, reserved Windows names, max path length) and checks write access on change. The user picks folders with `dialog.showOpenDialog`.
- Write to `*.partial` and rename atomically when finalized, so a crash never leaves a half file registered as complete. Startup recovery offers to salvage `.partial` files.
- The renderer opens files only through main (`shell.openPath` and `shell.showItemInFolder`), restricted to paths inside known library folders.

### 4.4 History UI
The Done view shows the latest recording. A "Library" panel inside Settings (or a separate optional window later) lists recordings with search (FTS), filter by date, and actions: open, reveal, copy transcript, re-transcribe, delete to trash.

---

## 5. (d) Packaging and distribution

### 5.1 electron-builder vs Electron Forge
| | electron-builder | Forge |
|---|---|---|
| Targets | NSIS, MSI, portable, DMG, pkg, AppImage, deb, rpm, snap, flatpak | Squirrel.Win, WiX MSI, DMG, deb, rpm, flatpak |
| Auto-update | electron-updater (GitHub/S3/generic, staged, differential on NSIS and AppImage) | update.electronjs.org / Squirrel only |
| Code-sign Windows | Azure Trusted Signing support built in, signtool, custom sign hook | via `@electron/windows-sign` |
| Native modules + vite | electron-vite integrates cleanly | official vite plugin is still marked experimental |

**Decision: electron-builder + electron-updater.** It gives one config across 3 OSes, update support for Linux AppImage, NSIS differential updates and simple Fuses integration (`electronFuses` in the config). Forge is the officially maintained tool, but its update story on Linux and its NSIS story are weaker for this app.

### 5.2 Targets
- **Windows:** NSIS (x64 + arm64, per-user install, no admin needed). Optional MSI for enterprise later. Sign with **Azure Trusted Signing** (cheapest EV-equivalent SmartScreen reputation path) or an OV/EV cert on HSM, using RFC 3161 timestamping.
- **macOS:** DMG + ZIP (ZIP is required by the updater), universal or separate x64/arm64 builds. Use Developer ID Application signing, hardened runtime, and entitlements `com.apple.security.device.audio-input`, `com.apple.security.cs.allow-jit` (V8), with no `disable-library-validation` unless whisper dylib requires it. Info.plist needs `NSMicrophoneUsageDescription` and `NSScreenCaptureUsageDescription` (localized). Notarize with `notarytool` through builder `mac.notarize` (App Store Connect API key in CI secrets), then staple.
- **Linux:** AppImage (auto-update), deb and rpm. Flatpak is a later wave because it needs portal-based capture. Sign AppImages with a GPG detached signature and publish `SHA256SUMS` + `.asc`.
- whisper.cpp binaries/models: binaries go in `extraResources` per arch, kept out of asar, and are signed or notarized as nested code on mac. Models download on first run with a SHA-256 check, so they are not bundled.

### 5.3 Auto-update with signature verification
- Feed: GitHub Releases (private or public) or a generic HTTPS host. Always HTTPS.
- **Windows:** electron-updater checks that the downloaded installer's Authenticode signature matches `publisherName`/certificate subject (`verifyUpdateCodeSignature`, which is on by default; keep it on and set `win.signtoolOptions.publisherName` / `azureSignOptions`).
- **macOS:** Squirrel.Mac validates that the new bundle carries the same Developer ID designated requirement. Unsigned updates are refused by construction.
- **Linux AppImage:** no OS verification exists, so add an app-level check. Release CI signs `latest-linux.yml` + the AppImage SHA-512 with an Ed25519 key, and the app embeds the public key and verifies the signature in the `update-downloaded` hook before `quitAndInstall`. On failure, discard the file and log it. deb/rpm update through the user's package manager or notify-only.
- `latest*.yml` sha512 is checked by electron-updater on every platform.
- UX: check at startup + every 6 h, download in background (setting), and never install while recording. The machine guard blocks `quitAndInstall` until idle. Release notes appear in the About tab. Channels are `latest` and `beta`.

### 5.4 CI/CD
GitHub Actions matrix (windows-latest, macos-latest arm64 + x64, ubuntu-22.04 for glibc compat). Steps: install with `npm ci`, lint/test, `npm audit --audit-level=high` (fails the build), build, sign, notarize, publish draft release, generate an SBOM (CycloneDX), add provenance attestation (`actions/attest-build-provenance`). Secrets are kept in environment-protected jobs, and tagged builds only run from `main`.

### 5.5 i18n (pt-BR + en)
- i18next + react-i18next in the renderer. Main process (tray menu, dialogs, notifications) uses the same JSON resources through a tiny shared `t()` loaded in main.
- Language order: setting, then `app.getPreferredSystemLanguages()`, then `en`. Changing language at runtime re-renders the renderer and rebuilds the tray menu.
- Namespaces: `common`, `states`, `settings`, `permissions`, `tray`, `errors`. Keys are typed (TS module augmentation from `en` resources). A CI check fails if pt-BR is missing keys.
- Format dates, durations and sizes with `Intl` (`Intl.DateTimeFormat`, `Intl.NumberFormat`, `Intl.RelativeTimeFormat`).
- macOS: `InfoPlist.strings` for `en.lproj` and `pt-BR.lproj` (builder `mac.extendInfo` + `electronLanguages: ['en','pt-BR','pt_BR']`, which also trims unused Chromium locales). Installer: NSIS `installerLanguages: ['en_US','pt_BR']`, `multiLanguageInstaller: true`.

---

## 6. Risks
| Risk | Mitigation |
|---|---|
| Linux Wayland: no always-on-top/global hotkeys | portal shortcuts, tray-first UX, documented limitations |
| Acrylic flicker/perf on Win when resizing | fixed-size per state; avoid continuous resize animation on Win |
| better-sqlite3 ABI breaks on Electron bumps | prebuilt via @electron/rebuild in CI; smoke test opens DB |
| mac notarization failing on nested whisper binaries | sign every Mach-O in extraResources with hardened runtime; CI `codesign --verify --deep --strict` + `spctl -a` |
| SmartScreen warnings on new cert | Azure Trusted Signing; publish consistently under the same identity |
| Update installs mid-recording | machine guard + main-side `isRecording` lock |

---

## 7. TASK BREAKDOWN

Size: S is up to about half a day for one agent, M is about 1 to 2 days. Every task ends with lint, typecheck and its own tests green.

### Wave 0: foundation (sequential, 1 agent)
| ID | Goal | Files | Deps | Acceptance criteria | Size |
|---|---|---|---|---|---|
| PKG-01 | Scaffold electron-vite + React + TS. Verify and pin all versions (no CVEs), set up lockfile, Renovate, security baseline (CSP, sandbox, Fuses) | `package.json`, `electron.vite.config.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/main.tsx`, `renovate.json`, `docs/plan/VERSIONS.md` | none | `npm audit --audit-level=high` clean; Electron on a supported major; app opens a blank sandboxed window; Electronegativity/`@doyensec` scan has no high findings | M |
| PKG-02 | Typed IPC contract + preload bridge with zod validation | `src/shared/ipc.ts`, `src/preload/api.ts`, `src/main/ipc/router.ts` | PKG-01 | invalid payloads are rejected and logged; renderer exposes only `window.keyrec`; unit tests | S |

### Wave 1: parallel (5 agents)
| ID | Goal | Files | Deps | Acceptance criteria | Size |
|---|---|---|---|---|---|
| UI-01 | Design tokens + global styles from DESIGN_SPEC (placeholder tokens if spec is missing) + light/dark | `src/renderer/styles/tokens.css`, `global.css`, `hooks/useTheme.ts` | PKG-01 | theme follows OS and override; reduced-motion respected; no hard-coded colors outside tokens | S |
| UI-02 | Popup XState machine (all 9 states + history + guards) with unit tests | `src/renderer/machine/popupMachine.ts`, `machine/*.test.ts` | PKG-02 | every transition in table 2.3 has a test; settings blocked while recording; 100% state coverage | M |
| STO-01 | SettingsService: electron-store + zod schema + migrations + IPC | `src/main/services/settings.ts`, `src/shared/settingsSchema.ts` | PKG-02 | defaults load; invalid set rejected; corrupt file is backed up and reset; migration test v0->v1 | S |
| STO-02 | LibraryService: SQLite schema, migrations, FTS5, CRUD + IPC | `src/main/services/library/*.ts`, `migrations/*.sql` | PKG-02 | WAL on; CRUD + search tests; DB opens in packaged build (ABI check) | M |
| PKG-03 | i18n infrastructure (renderer + main), en + pt-BR namespaces, missing-key CI check | `src/shared/i18n/*`, `src/renderer/i18n/*`, `locales/{en,pt-BR}/*.json`, `scripts/check-i18n.ts` | PKG-01 | runtime switching works; CI fails on a missing pt-BR key; typed keys | S |

### Wave 2: parallel (5 agents)
| ID | Goal | Files | Deps | Acceptance criteria | Size |
|---|---|---|---|---|---|
| UI-03 | Keycap component family (Keycap, Group, Toggle, Legend) with press animation and a11y | `src/renderer/components/keycap/*` | UI-01 | keyboard nav (arrows/Enter/Space); `aria-pressed`; visible focus; Storybook-like test page or vitest+testing-library tests | M |
| UI-04 | Primitives: Surface, DragRegion, Timer, Meter, ProgressRing, Toast | `src/renderer/components/primitives/*` | UI-01 | drag works and children are clickable; Timer is accurate across pause; Meter at 30 fps without jank | S |
| UI-05 | WindowManager: frameless pop-up, vibrancy/acrylic/Linux fallback, per-state bounds, per-display position memory, content protection | `src/main/window/popupWindow.ts`, `platform.ts` | PKG-02, STO-01 | manual matrix: mac vibrancy, Win11 acrylic, Win10 fallback, Linux X11; stays on top over fullscreen (mac); position restored and clamped after display removal | M |
| STO-03 | PathsService: output dir defaults, filename pattern sanitizer, `.partial` atomic finalize, safe open/reveal | `src/main/services/paths.ts` | STO-01 | path traversal tests rejected; reserved Win names handled; rename-on-finalize test; open restricted to library roots | S |
| PKG-04 | electron-builder config for all targets (unsigned), Fuses, `electronLanguages`, extraResources for whisper | `electron-builder.yml`, `build/entitlements.mac.plist`, `build/icons/*` | PKG-01 | `npm run dist` produces NSIS, DMG+ZIP, AppImage, deb and rpm locally/CI; Fuses verified with `npx @electron/fuses read` | M |

### Wave 3: parallel (5 agents)
| ID | Goal | Files | Deps | Acceptance criteria | Size |
|---|---|---|---|---|---|
| UI-06 | Views: Idle, SourceSelect, Countdown, Recording, Paused (wired to machine + capture IPC stubs) | `src/renderer/views/{Idle,SourceSelect,Countdown,Recording,Paused}View.tsx` | UI-02, UI-03, UI-04 | E2E (Playwright `_electron`) with mocked capture: idle → record → pause → resume → stop; animated transitions; strings are i18n-only | M |
| UI-07 | Views: Transcribing, Done, Permissions (per-OS checklist, deep links to system settings) | `src/renderer/views/{Transcribing,Done,Permissions}View.tsx` | UI-02, UI-03, UI-04, STO-02 | progress from mocked events; Done actions call open/reveal/copy/trash; mac permission deep link opens `x-apple.systempreferences:` | M |
| UI-08 | Tray/menu-bar manager with state icons and localized menu | `src/main/tray/*`, `build/tray/*` | UI-05, PKG-03 | icon reflects idle/recording/transcribing; menu rebuilds on language change; Recent shows 5 latest from library | S |
| UI-09 | HotkeyManager: defaults, register/conflict detection, single-instance, Wayland portal note | `src/main/hotkeys/*` | STO-01, PKG-02 | conflict surfaces in settings; hotkeys drive the machine while hidden; all unregistered on quit | S |
| STO-04 | Reconciliation + retention jobs (missing files, trash-based retention, `.partial` recovery) | `src/main/services/library/reconcile.ts`, `retention.ts` | STO-02, STO-03 | deleted file is marked missing; retention moves to trash only; recovery prompt lists partial files | S |

### Wave 4: parallel (4 agents)
| ID | Goal | Files | Deps | Acceptance criteria | Size |
|---|---|---|---|---|---|
| UI-10 | Settings view (general, audio, transcription, hotkeys rebinding, storage, about) + Library panel with FTS search | `src/renderer/views/settings/*`, `views/library/*` | UI-06, UI-09, STO-01, STO-02 | every setting persists and survives restart; hotkey capture validates; search returns transcript hits; full pt-BR coverage | M |
| PKG-05 | Signing + notarization in CI (Azure Trusted Signing or cert; Developer ID + notarytool; GPG for Linux), SBOM, provenance | `.github/workflows/release.yml`, `electron-builder.yml` (sign sections), `scripts/verify-signatures.*` | PKG-04 | `signtool verify /pa`, `codesign --verify --deep --strict`, `spctl -a -t exec`, `stapler validate` and `gpg --verify` all pass in CI; SBOM attached to release | M |
| PKG-06 | UpdateService: electron-updater, channels, idle-only install guard, Ed25519 verification for AppImage | `src/main/services/updater.ts`, `scripts/sign-linux-update.ts` | PKG-04, UI-02 | tampered installer or yml rejected (test on each OS); no install while recording; beta channel switch works | M |
| PKG-07 | Localized installer/OS metadata (NSIS languages, InfoPlist.strings, .desktop translations) | `build/locales/*`, `electron-builder.yml` | PKG-03, PKG-04 | permission prompts on mac show pt-BR text under a pt-BR locale; NSIS offers pt-BR | S |

### Wave 5: hardening (2 agents)
| ID | Goal | Files | Deps | Acceptance criteria | Size |
|---|---|---|---|---|---|
| PKG-08 | Cross-OS E2E smoke on packaged builds (install, launch, record mock, update from N-1) | `e2e/packaged/*.spec.ts`, CI job | PKG-05, PKG-06, UI-10 | green on Win/mac/Linux runners; N-1 → N update succeeds signed and fails unsigned | M |
| UI-11 | Accessibility + motion polish pass against DESIGN_SPEC (contrast, screen reader labels, reduced motion) | renderer-wide | UI-10 | axe-core has no serious violations; VoiceOver/NVDA can operate record/stop; visual diff matches spec screenshots | S |


Critical path: PKG-01 → PKG-02 → UI-02 → UI-06 → UI-10 → PKG-08.
