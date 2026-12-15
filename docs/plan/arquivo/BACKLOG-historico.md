# Backlog arquivado: tabela de tamanhos de janela (v1.4, superada pelo DESIGN_SPEC §4/§5), integração pós-onda 3, ondas, conflitos de arquivo, caminho crítico e perguntas já respondidas.

Os tamanhos de janela vigentes estão em `docs/design/DESIGN_SPEC.md`; as respostas das perguntas, em `docs/plan/00-decisions.md`.

## Window sizes (DESIGN_SPEC §4, §5: these replace 04 §2.4 placeholders)

| Machine state | Form | Size (W×H, incl. 16px padding) | Always-on-top level | Hide on blur |
|---|---|---|---|---|
| idle | panel | 360×236 | floating | yes |
| sourceSelect | panel | 360×428 | floating | yes |
| regionSelect | full-screen overlay per display; pop-up hidden | display bounds | screen-saver | n/a |
| countdown | panel | 360×220 (hides during last 200ms unless "show pop-up in recording") | floating | yes |
| recording | pill | 248×48 (top-center, 12px below menu bar) | screen-saver | never |
| paused | pill | 248×48 | screen-saver | never |
| transcribing (Processing) | panel | 360×200 | floating | no |
| importing, compressing (Processing of an imported video, DESIGN_SPEC v1.6.14) | panel | 360×200 | floating | no |
| done | panel | 360×480 | floating | no |
| settings | panel | 360×520, scrolls | floating | no |
| permissions (first run, macOS) | panel | 360×368 | floating | no |
| firstModel (first run on Win/Linux while no model is installed; DESIGN_SPEC 4.9, 2026-12-11) | panel | 360×368 | floating | no |

Idle is 360×236 since spec v1.4 (`--size-idle-height`: the pins need 28px rows); Countdown keeps its own 360×220 frame.

Resize = `setBounds` animated over 360ms with the top-center anchor kept, content cross-fade 120ms / 4px. Reduced motion = instant resize.

## Applied after Wave 3 (integration, 2026-11-28)

The post-Wave-3 integration closed the accepted change requests (docs/plan/CHANGE-REQUESTS.md) that touched the files of finished tasks: the preload channels plugin and the `migrations` folder in electron.vite.config.ts, the two ESLint doors (windows only through the factory, utility processes only through src/main/utility), the Electron download and the `package` job in ci.yml, the licence and macOS strings checks of verify-package.ts, the v1.4 design tokens, and the one Wayland rule that ARCH-14 now takes from the capture probe. What it leaves to tasks:

- **Linux v1 has no system audio** (00-decisions.md). The capture probe reports `systemAudio: { available: false, reason: 'linux-loopback-disabled' }`, and the Sources view shows the system-audio option disabled with an explanation (UI-06). Nobody turns on Chromium's `PulseaudioLoopbackForScreenShare` feature: CAP-05 must not add it to `enable-features`. The `Monitor of <sink>` fallback of 02-capture.md cannot work either, because Chromium leaves monitor sources out of its input list. CAP-14 marks the Linux system-audio cells "not in v1". Windows and macOS keep system audio.
- **Spec v1.4 (hardware controls).** The pill `Toggle` is gone: on/off is the `PinSwitch` and a choice of 3 or 4 values is the `Knob`, built by the new task UI-03b. The tokens they need are in src/renderer/styles/tokens.css: `--size-pin-sm`, `--size-pin-md`, `--size-knob`, `--size-knob-lg`, `--size-idle-height`, the pin frames and the knob sheet (`--pin-sprite-0..4`, `--knob-sprite-crista`), the shadows (`--shadow-pin`, `--shadow-knob`) and the motion constants.
- **New tasks:** UI-03b (Wave 4) and CAP-15 (Wave 5).
- **Ownership that nobody had, now assigned:** the clipboard channel (copy transcript) and the user-facing copy of every error code → UI-07; the output-folder picker (`paths.chooseOutputDir`) and applying `launchAtLogin` → UI-10; the `Icon` component and the Lucide licence → UI-12; `library.open|reveal|trash` → STO-03; `Menu.setApplicationMenu(null)`, dev tools only when the app is not packaged, deleting the ARCH-02 placeholder window and the window material for `Surface` → UI-05; the boot plugin that applies the saved theme and language, and the forwarding of renderer errors → UI-02.

## Waves

A wave starts when all its tasks' dependencies are done. **Wave 0 (ARCH-01) gates everything:** no task may start, and no code may be written, until deps-audit.md shows 0 open advisories.

| Wave | Tasks | Count |
|---|---|---|
| W0 | ARCH-01 | 1 |
| W1 | ARCH-02, ARCH-03, ARCH-04, ARCH-05, DES-01, TRX-04 | 6 |
| W2 | ARCH-06, ARCH-07, ARCH-08, ARCH-09, ARCH-10, ARCH-11, ARCH-15, ARCH-20, UI-01, PKG-03, CAP-04, TRX-02, TRX-07, TEST-01, TEST-04 | 15 |
| W3 | ARCH-12, ARCH-13, ARCH-14, ARCH-16, CAP-01, CAP-02, CAP-03, STO-01, STO-02, TRX-03, PKG-07, UI-03, UI-04, TEST-02 | 14 |
| W4 | ARCH-17, ARCH-18, ARCH-19, UI-05, STO-03, UI-09, CAP-05, CAP-07, CAP-08, TRX-05, TRX-08, UI-12, UI-03b, CAP-06, TEST-03, TEST-05 | 16 |
| W5 | CAP-13, CAP-09, CAP-10, STO-04, TRX-09, CAP-15, TEST-06, TEST-07, TEST-08 | 9 |
| W6 | UI-08, UI-02, CAP-11, CAP-12, TRX-10, PKG-06 | 6 |
| W7 | UI-06, TRX-11, TRX-12 | 3 |
| W8 | UI-07, UI-10, CAP-14, TEST-09 | 4 |
| W9 | UI-11, PKG-08, TEST-10, TEST-11 | 4 |

### Same-file conflicts inside a wave

After the ownership rules above, **no two tasks in the same wave own the same file.** Points that need watching:

- **W1: package.json scripts.** ARCH-02, ARCH-03 and ARCH-04 each need npm scripts. Resolved by ARCH-01 predeclaring them. If one is missing, raise a DEP-AMEND; do not edit package.json inside those tasks.
- **W2: ci.yml vs check:i18n.** PKG-03 creates `scripts/check-i18n.ts`, which ARCH-05 (W1) already calls. PKG-03 must not edit ci.yml.
- **W3: `src/utility/transcriber/index.ts`.** ARCH-13 creates the stub (W3) and TRX-09 replaces it (W5). They are in different waves, so this is a hand-off, not a conflict.
- **W4: electron-builder.yml.** ARCH-17 needs the sign blocks and CAP-08/CAP-05 may need entitlements. All of these live in ARCH-15 (W2). Any gap found in W4 becomes a change request to ARCH-15's owner, applied serially.
- **W4: `PLACEHOLDER_EXCLUDES`.** UI-05 deletes src/main/modules/scaffold-window.ts and must remove its entry in vitest.config.mts (TEST-01's file) in the same change, or tests/unit/vitest-config.test.ts fails. UI-02 (W6) does the same for src/renderer/App.vue. UI-03b (W4) owns src/renderer/components/hardware/ and edits no token: tokens.css is UI-01's, and the v1.4 tokens are already in it.
- **W4: `src/main/windows/`.** UI-05 (popup.ts, platform.ts, sizes.ts), CAP-06 (capture/capture-window.ts) and CAP-08 (overlay) all consume ARCH-07's factory.ts and do not edit it.
- **W8: Settings model list.** UI-10 embeds TRX-11's component (W7) and UI-07 reuses it for first-run. Both import it read-only.
- **W9: UI-11 is renderer-wide.** It runs with only PKG-08 (tests/e2e/packaged), so there is no overlap. Its fixes go back to the owning files' tasks as change requests.
- **Test tasks (05-test-strategy.md).** TEST-01 takes over `vitest.config.ts` from ARCH-04 only after W1 closes. TEST-03 amends `playwright.config.ts` (ARCH-11, W2) in W4, a hand-off. ARCH-19 (W4) and TEST-03 (W4) share no files: ARCH-19 owns `tests/e2e/packaged/launch.spec.ts`, TEST-03 owns `tests/e2e/fixtures/*`. UI-11 owns `tests/visual/app-states.spec.ts` and `tests/e2e/a11y/*` except TEST-07/TEST-08 files. TEST-01 and TEST-08 carry DEP-AMENDs applied serially to ARCH-01's files.

## Critical path (10 waves)

ARCH-01 → ARCH-02 → ARCH-06 → ARCH-12 → CAP-06 → CAP-09 → UI-02 → UI-06 → UI-10 → PKG-08 / UI-11

A parallel near-critical chain runs through transcription: ARCH-06 → TRX-03 → TRX-05 → TRX-10 (needs TRX-09: TRX-04 → TRX-07, ARCH-13, CAP-02 → CAP-07) → TRX-11 → UI-10. Any slip in TRX-10 delays UI-10 directly. CAP-09 is the main merge point (7 inputs), so its inputs (CAP-05, CAP-06, CAP-07, UI-09, STO-01) should get priority staffing in W3/W4.

## Open questions for the user

1. **Animation:** CSS-only (smaller, matches the exact CSS in DESIGN_SPEC) or CSS + `@vueuse/motion` for the springs? This plan assumes both, with motion used only for springs.
2. **Dependency bot:** Dependabot (doc 01) or Renovate (doc 04)? This plan chose Dependabot.
3. **Resolved 2026-12-04: no signing.** **Windows signing:** Azure Trusted Signing or a purchased OV/EV certificate? Who holds the Apple Developer account?
4. **Update hosting:** GitHub Releases or another server for electron-updater feeds?
5. **CUDA pack:** ship it as an optional download (03 recommends this), or skip it in v1?
6. **Resolved 2026-12-04: no Figma.** **Figma timing:** must DES-01 finish before UI-03/UI-12 start, or can components be built from DESIGN_SPEC tokens in parallel, with Figma used only for the final parity check (current plan)?
7. **Snyk:** is a Snyk account acceptable, or should the audit rely on npm audit + GHSA only?
