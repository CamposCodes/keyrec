# Open change requests (orchestrator log)

## From ARCH-10
- TEST-02/03: do NOT use --use-fake-ui-for-media-stream (bypasses permission policy); use-fake-device-for-media-stream only.
- UI-07/UI-12: copy transcript via IPC + main `clipboard` (navigator.clipboard denied by policy).
- APP_ORIGIN single owner = src/main/security/protocol.ts (ARCH-06 router.ts, ARCH-08 navigation.ts must import it).
- CAP-05: validate request.frame + securityOrigin in display-media handler.
- security-permissions.ts: replace console.warn with ARCH-20 logger.

## From TRX-02
- ARCH-15: models.json is embedded in main bundle; no extraResources copy needed (runtime must never read one).
- TRX-10: call getManifest() in module ready hook (fail fast).
- TRX-05: accept DownloadableFile; strict URL rule => tests use typed objects / TEST-02 network seam. HF 302 → signed CDN; X-Linked-ETag = sha256.
- TRX-12: RAM column not in manifest; CHANGE REQUEST to TRX-02 if needed.
- TEST-06: consider adding scratchpad/tools/verify-manifest.mjs as nightly check (scripts/models/verify-manifest.mjs).

## From CAP-04
- TEST-01: tone-1k-minus20dbfs-48k.wav must have PEAK 0.1 (±3277 @16-bit), not RMS 0.1.
- CAP-06: use attachMeters(ctx,{mic,system},onLevels,{onError}); dispose() before ctx.close(); resume ctx; don't connect to destination; tolerate attachMeters rejection. Worklet import `./meter-processor?worker&url`.
- CAP-09 IPC schema: rms/peak finite in [-100,100]; NOT .max(0).
- ARCH-08: script-src 'self' suffices for worklet on app:// ({standard,secure,supportFetchAPI}); corsEnabled not needed.
- UI (UI-08/UI-12): clip LED > -1 dBFS and "no signal 5s < -55 dBFS" hint are UI's job.

## From ARCH-07
- scaffold-window.ts (ARCH-02): use createWindow('popup',...) + rendererUrl(), or delete at UI-05.
- eslint (ARCH-03 / ARCH-18): ban `new BrowserWindow|BaseWindow|WebContentsView|BrowserView` outside src/main/windows/factory.ts + tests (no-restricted-syntax NewExpression[callee.name=/^(BrowserWindow|BaseWindow|WebContentsView|BrowserView)$/]).
- UI-05/UI-08: Menu.setApplicationMenu(null) — default menu keeps Ctrl+R/Ctrl+Shift+I/zoom on Win/Linux. Nobody owns it yet → assign UI-05.
- Consider devTools: !app.isPackaged.
- UI-05/CAP-06/CAP-08: use createWindow(kind, opts); windows start hidden.
- Watch: show:false windows failed to load under machine starvation (unexplained) — re-test ready-to-show in UI-05.

## From TRX-04
- TRX-07/09: layout resources/whisper/<platform>-<arch>/whisper-cli(.exe)+MANIFEST.json; spawn with controlled cwd + scrubbed env (GGML_BACKEND_PATH); pass -l auto; progress line `whisper_print_progress_callback: progress = N%`; `auto-detected language: xx (p = 0.97)`; --help is not a backend probe.
- ARCH-15/16/17: re-signing changes MANIFEST hashes → TRX-07 startup check must use post-signing hashes or verify code signature. release.yml can call whisper-build.yml (workflow_call, sign:true).
- DEP-AMEND (optional): "test:scripts": "node --test scripts/whisper/build.test.mjs" + ci.yml step.
- binaries.json must be committed by human after first whisper-build release run.

## From ARCH-06
- scaffold-window.ts: loadFile → file:// → all IPC rejected (IPC_E_SENDER). Must use loadURL(rendererUrl('index.html')) + createWindow. BLOCKS e2e IPC tests (ARCH-11/TEST-03). → fix in post-W2 cleanup.
- electron.vite.config.ts watchNewModules: also watch src/main/ipc/handlers + src/shared/ipc.
- TEST-05: tolerate contracts without handlers (TRX-03 W3 before TRX-10 W6) or TRX-03 ships stub handler.
- ARCH-12: use KeyrecApi + expectedApiKeys; ≤1 arg to invoke; listeners get payload only; decodeIpcError; no zod in preload.
- ARCH-09 navigation.ts / ARCH-10 permissions.ts: import APP_ORIGIN from protocol.ts.
- Option: IpcError extends KeyrecError.

## Shared scratchpad hazard
Agents share scratchpad and have overwritten/deleted each other's probe files. Future prompts: use scratchpad/<TASK-ID>/ only.

## From ARCH-20
- ARCH-06 modules/ipc.ts: pass logger: createLogger('ipc') (ARCH-06 report says already done — verify in review).
- UI-02/ARCH-12/CAP-06/CAP-08: each renderer entry calls installRendererErrorForwarding(window, r => window.keyrec.log.rendererError(r), {page}); popup sets app.config.errorHandler → forwarder.report('vue',...).
- TEST-02/03: test mode → app.setAppLogsPath(join(userData,'logs')) in init (macOS logs outside userData).
- ARCH-02 lifecycle.ts (optional): log startup/dispose failures via logger.
- TEST-06: import ERROR_CODES from src/shared/errors.ts; prune unused codes via CR to ARCH-20.
- PLAN GAPS (no owner): locales/*/errors.json user-facing copy per code (→ PKG-03/UI-07?); utility-process log forwarding (→ ARCH-13).
- log.integration.test.ts may move to tests/integration/log/ after TEST-01.

## From ARCH-09
- USER DECISION PENDING: EXTERNAL_LINK_HOSTS = ['github.com'] (assumed).
- ARCH-14: settings deep links (x-apple.systempreferences:, ms-settings:) → call shell.openExternal directly with constants.
- UI-07/UI-10: new external host needs EXTERNAL_LINK_HOSTS change; external links use target="_blank".
- UI-05: windows only via factory; nobody else calls setWindowOpenHandler.
- TEST-03/06: fold launchEnv/assertBuilt copies into fixtures. TEST-02: network seam must not clash with webRequest.onBeforeRequest use in redirect test.
- ARCH-10 permissions.ts still defines APP_ORIGIN → import from protocol.ts (cleanup).
- ARCH-08: app-protocol.spec.ts had 7 failures at that time — verify.

## From ARCH-08
- scaffold-window.ts → loadURL(rendererUrl('index.html')) (post-W2 cleanup; UI-05 same).
- ARCH-10 permissions.ts APP_ORIGIN → import from ./protocol.
- UI-01: fonts unresolved (@fontsource not in deps) → DEP-AMEND or vendor; ≥4KiB.
- ARCH-11: tighten launch.spec toHaveURL to app:// after scaffold fix.
- ALL renderer authors: no static style="" (Vue static hoisting drops it under CSP); use class / :style.
- Dev CSP adds style-src-elem 'unsafe-inline' (dev only). webRequest.onHeadersReceived reserved for ARCH-08 dev hook.
- registerSchemesAsPrivileged only once → future schemes go in registerAppScheme.
- ARCH-15: keep out/renderer inside asar, not unpacked.
- TEST-03: one window must stay alive in fixtures (app quits on last window close).

## From ARCH-11
- ARCH-12: bridge must equal expectedApiKeys(registry) exactly (drop `platform`); shared/ipc/*.ts must load in plain Node.
- ARCH-16/19: EnableNodeCliInspectArguments fuse OFF breaks Playwright launch → packaged E2E needs test build with fuse on (decide).
- TEST-03: lift userDataDir/app/popup fixtures; consolidate assertBuilt/launchEnv copies; decide video (needs `npx playwright install ffmpeg`) + DOM tracing.
- TEST-06 e2e.yml: xvfb-run -a on Linux; KEYREC_E2E_SANDBOX unset; upload test-results + playwright-report.
- Everyone running E2E locally: --output=<private> and PLAYWRIGHT_HTML_REPORT=<private>.

## From PKG-03
- ALL feature tasks: own locales/{en,pt-BR}/<ns>.json; register ns via declaration merging (snippet in src/shared/i18n/schema.ts); renderer uses useT() (not $t); strict syntax ({name}, a|b|c plurals, no HTML/linked); plural t(key,{count: format.number(n)}, n); natural-case labels, CSS uppercases.
- STO-01: settings.language = z.enum(LANGUAGE_SETTINGS).default(DEFAULT_LANGUAGE_SETTING).
- Main wiring (UI-10 / STO-01): i18n.setLocale(resolveLocale(settings.language, app.getPreferredSystemLanguages())); UI-08 tray uses i18n.onLocaleChange; new IPC event pushes locale → renderer useLocale().setLocale. NEEDS OWNER (suggest UI-10 + contract in ARCH-12/STO domain).
- errors.json gap: errors.<CODE> keys, 38 codes. ASSIGN → UI-07.
- ARCH-02 optional: watchNewModules also watch locales/.
- TEST-11: createFormatter(locale); missing key renders as key.
- Hazard: JSDoc mentioning eval/new Function trips ARCH-08 renderer-build scan.
- pt-BR copy not reviewed by native speaker.

## From UI-01
- Spec is v1.2: fonts Sora + DM Mono (user chose "opção C"). Figma still Inter → DES-01/UI-11 must update Figma or use font tolerance.
- ARCH-02/UI-02: add src/renderer/plugins/theme.ts calling useTheme() before mount (data-theme on html/body for E2E).
- STO-01/UI-05/UI-10: theme setting → nativeTheme.themeSource (main) + useTheme().setPreference() (renderer).
- ARCH-15: ship src/renderer/assets/fonts/OFL-*.txt in app (licenses/fonts/).
- TEST-01: add **/*.testkit.ts to NOT_MEASURED.
- UI-03: use --keycap-sprite-* tokens; forced-colors needs forced-color-adjust:none or 1px ButtonText border.
- TRX-07 binary.test.ts had 2 failures at that time.

## From ARCH-15
- USER INPUT NEEDED: appId (com.keyrec.app — permanent after release), homepage, author name/email, license, repository owner/repo, linux.maintainer. Then DEP-AMEND package.json + drop extraMetadata.
- ARCH-05 ci.yml: add per-OS `package` job (apt rpm; fetch:ffmpeg/whisper; CSC_IDENTITY_AUTO_DISCOVERY=false npm run dist; verify-package.ts --allow-missing ffmpeg,whisper).
- ARCH-16: add afterPack: ./build/afterPack-fuses.ts to electron-builder.yml (or native electronFuses key).
- ARCH-17/PKG-06: Azure flags via -c..., forceCodeSigning=true, publish github owner/repo via -c; fail if ".invalid" remains.
- PKG-07: build/locales/mac/{en,pt_BR}.lproj/InfoPlist.strings.
- ARCH-19 paths: dist/win-unpacked/KEYREC.exe, dist/linux-unpacked/keyrec, dist/mac*/KEYREC.app/Contents/MacOS/KEYREC.
- Icon is placeholder → replace from DES-01 via build/icons/generate-icons.py --from-png.
- Optional DEP-AMEND: verify:package script; explicit devDeps app-builder-lib, builder-util, @electron/asar (tests import them).

## From TEST-01
- ARCH-02 tsconfig: add tests/component/**/* to web include, exclude from node; fix comment "vitest.config.ts".
- ARCH-03 .prettierignore: add /tests/fixtures/.
- TRX-07 slow test: fixed by TRX-07 (256 entries, 20s timeout).
- Flip GATE_LOCAL_RUNS=true after post-wave integration.
- HUMAN: confirm jfk.wav license (US gov public domain) before publishing.
- TEST-03: call ensureFixtures() (y4m generated on demand) before fake-video launch. HTTP Range/ETag fixture server needed (TRX-05/TEST-03).
- UI-01: mediaStub.testkit.ts duplicates tests/component/helpers/matchMedia.ts. ARCH-20: move log.integration.test.ts to tests/integration/.

## From TRX-07
- ARCH-15 electron-builder.yml: win.signExts ["!whisper-cli.exe"] (+ ggml dlls?), mac.signIgnore ["/Contents/Resources/whisper/"]; release calls whisper-build.yml sign:true before packaging; post-pack guard `fetch-whisper.mjs --check`.
- TEST-02: setWhisperBinaryOverride({command: process.execPath, args:[stub], env:{ELECTRON_RUN_AS_NODE:'1',STUB_MODE}}); never in prod bundle.
- TRX-09: buildWhisperSpawn; -l auto; windowsHide, no shell; exit 0 only success if -oj file exists+parses; GPU crash → disableGpu + retry once.
- TRX-10: one resolver; resolve() at startup not awaited by window, try/catch; preferCpu from settings; reset() after repair; surface TRX_E_BINARY_* early.
- TRX-04: optional CPU-only folder; MANIFEST schemaVersion contract fields.
- TEST-06 nightly: KEYREC_REAL_BINARY=1 binary integration test on 3 OSes after fetch:whisper.

## From TEST-04
- TEST-01 catalog: register whisper/ & ffmpeg/ fixtures (sha table in TEST-04 report); test-fixtures.test.ts needs `text: true` exemption from binary gitattributes rule.
- TRX-09 whisper facts: `--vad` (not -vad); unknown arg → exit 0 no file; -ojf implies -oj; map pt-BR → `-l pt`; progress only with --print-progress, per 30s window; CRLF on Windows (trim \r); drop [_BEG_]/[_TT_n] tokens; <100ms audio → 0 segments; silence → " [BLANK_AUDIO]".
- CAP-07: ffmpeg stub infers job from output ext/-fflags; requires -y; add unknown no-value flags to NO_VALUE in ffmpeg-stub.mjs.
- TRX-07: integration "kills a binary that hangs" flaky under load (1s probe timeout) → use TEST-04 hang mode.
- Stub env contract: STUB_MODE, STUB_CALLS_FILE, STUB_SLOW_MS, STUB_MAX_LIFETIME_MS, STUB_FIXTURE, STUB_PROBE_DURATION, STUB_ENCODERS.
