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

## From ARCH-14
- TEST-02: setPermissionsOverride(partial host: platform, env, readMediaAccess, askForMicrophone, registerScreenCapture, openExternal, relaunch); platform:'darwin' to test mac rows.
- ARCH-18: allowlist src/main/services/permissions.ts as direct shell.openExternal caller (3 constants only).
- UI-07: ALLOW from `action`, Relaunch from `relaunchRequired`, PipeWire caption from `notes`; startPolling on mount/stopPolling unmount; errors.CAP_E_PERMISSION_* copy.
- CAP-09: assertGranted([...]) preflight; request('microphone') first; Win/Linux don't route boot to permissions.
- ARCH-12/TEST-05: permissions bridge keys = onChanged, openSettings, relaunch, request, startPolling, status, stopPolling.
- CAP-01: unify isWaylandSession.
- Linux status = 'unknown' → treat as usable.
- CAP-13: verify mac deep-link anchors on macOS 15/26.

## From TRX-03
- Stable exports used by others: LANGUAGE_AUTO, modelNameSchema, transcriptionLanguageSchema, WHISPER_LANGUAGES, recordingIdSchema, TRX_STAGES, Transcript.
- TEST-05: treat IPC_E_NO_HANDLER as "not implemented yet" for trx until TRX-10.
- TRX-10: replace handlers/trx.ts + its test; cancel ≤3s tree gone; models.* events ≤4Hz; trx.get null when absent; Transcript v1 createdAt ISO; .en models coerce/refuse language/translate; invariants (error iff state error; installed ⇔ downloaded==bytes). Fetch Silero VAD internally. Consider dropping transcriptPath from trx.done (no paths to renderer).
- TRX-09: normalizer (trim, drop [_BEG_]/[_TT_n], drop [BLANK_AUDIO], merge tokens→words, skip tokens w/o offsets, unique ids, sort when merging tracks); -l as is; toWhisperLanguage for locales; trim \r.
- TRX-08: import types from shared/transcription/types.ts; speaker id → i18n label; segments may be empty.
- STO-01: no transcription.vad/speakers fields → callers pass vad:true, speakers:false (or add fields).
- STO-02: segment.speaker store 'me'|'others'.
- UI-07/TRX-11: CLIPBOARD CHANNEL STILL UNOWNED → assign UI-07 (main clipboard via IPC). Indeterminate bar while pct null; language-confidence banner; models.list + models.changed.
- CAP-09: reuse TrxStartRequest/TrxProgress/TrxDone/TrxFailure.

## From CAP-01
- USER DECISION PENDING: Linux system audio (Chromium PulseaudioLoopbackForScreenShare disabled by default; "Monitor of" fallback impossible). Ship v1 without, or enable feature (CAP-05 merges into enable-features) + verify in CAP-14.
- macOS 14.2+ uses CoreAudio Tap → separate "System Audio Recording" permission with no status API; denial = track already ended. 13.0–14.1 ScreenCaptureKit.
- ARCH-14: replace local isWaylandSession with import from ../capture/capabilities; update tests; fix comment "System audio rides on screen".
- CAP-05: use getCaptureCapabilities() for loopback/useSystemPicker/portal; appendSwitch REPLACES enable-features → merge.
- CAP-06: missing/immediately-ended system track = unavailable; no "Monitor of".
- CAP-08: displayServer wayland → still-frame crop.
- UI-06/UI-07: copy for reasons os-too-old (minOsVersion) / os-version-unknown / linux-loopback-disabled; DESIGN_SPEC 4.9 caption wrong for 14.2+.
- TEST-02: optional setCaptureCapabilitiesOverride seam. TEST-05: mock electron/capabilities.
- CAP-14 manual matrix: mac 13.x, 14.0-14.1, 14.2+ deny, 15 picker; Linux X11/Wayland ±feature; Win10.
- Docs: update 02-capture.md §1,3,8 + CAP-05/UI-07 rows.

## From PKG-07
- ARCH-15 verify-package: assert Contents/Resources/{en,pt_BR}.lproj/InfoPlist.strings exist for darwin.
- Optional: pt.lproj copy for pt-PT users. pt_BR mac strings unreviewed by native speaker.

## From STO-01
- UI-02 boot plugin: settings.get() → useTheme().setPreference(general.theme) + setLocale(resolveLocale(general.language, navigator.languages)); subscribe settings.onChanged. (Closes PKG-03/UI-01 locale/theme push.)
- UI-10: COUNTDOWN_SECONDS; theme Auto='system'; acceleratorSchema/canonicalAccelerator; clash → STO_E_SETTINGS_INVALID hotkeys.<action>. UI switch "Hide pop-up in capture" = !showPopupInRecording.
- UNOWNED → assign UI-10: main-side folder picker channel (paths.chooseOutputDir) — renderer cannot write paths.
- UI-05: window.positions keyed by display id (≤32), prune, write on move end.
- UI-09: reuse src/shared/accelerator.ts; onDidChange hotkeys; revert via set in listener ok.
- Consumers read getSettingsService().get(); TRX-10 resolve({preferCpu}).
- TEST-05: setSettingsService(createMemorySettingsService().service). Tests loading modules/settings.ts must mock ../services/settings-store (electron-store imports real electron).
- launchAtLogin stored but unapplied → assign UI-10/UI-08.
- ARCH-20 optional: STO_E_SETTINGS_WRITE code.

## From STO-02
- UNOWNED → assign STO-03: library.open|reveal|trash IPC (add to library domain once PathsService exists).
- TRX-10: saveTranscript(recordingId,{model,language,durationMs,createdAt,jsonPath,segments}); failed run status:'error'; trx.get reads getTranscriptInfo(id).jsonPath. (Library stores text only; speaker ids live in transcript.json.)
- CAP-09/CAP-12: createRecording then updateRecording({status:'finalized',filePath}); sourceKind screen|window|region|audio; tracks mic|system; explicit title; normalize path case; tolerate getLibrary() undefined.
- UI-08 recent 5: listRecordings({limit:5,status:['finalized']}).
- STO-04: listRecordings/updateRecording('missing')/listRecordingFiles/deleteRecording/recordEvent. Prune library.corrupt-*.db backups.
- ARCH-02 optional: migrations in GLOBBED_FOLDERS.
- ESLint: ignore /coverage-*/ (gitignore + prettierignore done by orchestrator).
- TEST-05: setActiveLibrary(openLibrary({path: MEMORY})).
- SQLite quirks: named params only; FTS MATCH+rowid filter broken → MATERIALIZED CTE.

## From ARCH-16
- ARCH-05 ci.yml package job: after dist, `node build/afterPack-fuses.ts --check <app> --profile release` for each existing unpacked app (fail if none). Never set KEYREC_FUSE_PROFILE.
- ARCH-19: build with KEYREC_FUSE_PROFILE=e2e npm run dist -- --dir -c.directories.output=dist-e2e (mac: -c.mac.identity=- -c.mac.hardenedRuntime=false); --check --profile e2e; KEYREC_E2E_EXECUTABLE; tamper spec via tamperAsarHeader (skip Linux).
- ARCH-17: --check --profile release after signing; forceCodeSigning=true; fail if out/ contains __KEYREC_TEST_SEAM__.
- ARCH-11: reword playwright.config comment → KEYREC_FUSE_PROFILE=e2e.
- TEST-02/03: binaries seam (ELECTRON_RUN_AS_NODE) only in unpackaged Electron.
- ARCH-13: utilityProcess.fork only (child_process.fork breaks with RunAsNode off).
- TRX-05: use net.fetch (OS trust store); NODE_EXTRA_CA_CERTS ignored packaged.
- Docs: 01 §4 add 9th fuse WasmTrapHandlers + e2e profile.
- mac: watch EnableCookieEncryption keychain prompt in unsigned CI.

## From TEST-02
- TEST-03: launch build:test with KEYREC_TEST_CONFIG=<abs json> + --user-data-dir; types TestConfig (src/main/testing/config) & KeyrecTestBridge; app.evaluate(() => globalThis.__keyrecTest?...); ensureFixtures() first. Seams default on: shell, dialogs, hotkeys, tray, network, permissions, sources, binaries; faults always; clock/capabilities opt-in.
- CAP-02/07: keep setFfmpegBinaryOverride({ffmpeg, ffprobe}) in src/main/ffmpeg/locate.ts.
- CAP-03/06/09/11: expose fs/fault override setter (ChunkWriter fs via CaptureService; reuse FaultyFs) → CR to TEST-02 to wire enospc@chunk:N (1-based), trackEnded@ms, stopTimeout.
- UI-09: call globalShortcut via electron import at call time; invalid accel TypeError; conflict → false.
- UI-08: call tray.setImage after construction.
- TRX-05: net.request/net.fetch intercepted; no redirect:'manual' (Electron 45 rejects).
- PKG-06: update check must tolerate ERR_FAILED in tests.
- ARCH-18: exclude src/main/testing/** from scans.
- CAP-05: fake ids like screen:90001:0; video swapped for request.frame.
- Docs: guard is import.meta.env.MODE === 'test' (not KEYREC_TEST).

## From UI-03
- SPEC v1.4: Toggle removed; PinSwitch (3.5) + Knob (3.10) added. NEW TASK UI-03b (after tokens): PinSwitch.vue + Knob.vue. UI-01 follow-up: tokens size.knob/knobLg/pinSm/pinMd/idleHeight + pin (5 frames/theme) & knob (31-frame sheet) sprite tokens + shadows (design-tokens.test.ts currently failing on these). Needed by UI-06/07/10.
- UI-01 optional: tokens for 30px pill cap + lit halo.
- DESIGN: red-rec legend contrast 4.43 (<AA 4.5); orange 6.1 (spec says ≥7).
- TEST-06: run tests/visual/keycap in Linux visual job (xvfb, Electron); generate baselines there (--update-snapshots first run).
- TEST-08: AxeBuilder in Electron needs .setLegacyMode().
- UI-06/UI-12: compact (pill), lit (red-rec), pressed (countdown digit), --keycap-legend-size:28px for digit, aria-label on glyph legends, listen to `select` for region overlay.

## From ARCH-13
- ARCH-05 ci.yml verify / TEST-06: before npm test run `node node_modules/electron/install.js`; set KEYREC_REQUIRE_ELECTRON=1 (else real-Electron integration tests skip).
- TRX-09/TRX-10: replace src/utility/transcriber/* stub; ?modulePath + createUtilityProcess; cancel via context.signal, kill whisper tree there + onShutdown; throw KeyrecError('TRX_E_*'); NEVER print transcript text to stdout/stderr (logged raw). TRX-10 dispose order 100.
- ARCH-15/ARCH-19/PKG-08: verify utility fork from asar in packaged build (packaged ping + verify-package check).
- ARCH-18 optional: restrict utilityProcess.fork / MessageChannelMain to src/main/utility/**.

## From ARCH-12
- ACCEPTED (apply in post-W3 integration): electron.vite.config.ts preload `plugins: [keyrecBridgeChannels()]` from src/preload/vite-plugin.ts (zod-free preload 7.6KB vs 238KB).
- ARCH-11: delete dead STUB_KEY_TREE branch in tests/e2e/launch.spec.ts.
- UI-02/CAP-06/CAP-08/UI-05: installRendererErrorForwarding from page main world (not preload); read codes with decodeIpcError (errors cross bridge as plain Error, no code).
- CAP-06: send new Uint8Array(await blob.arrayBuffer()), never Blob.
- TEST-05: createKeyrecBridge(registry, fakeIpc) for key tree.
- Payloads not frozen across bridge; class instances → plain objects; functions/Symbols fail.

## From UI-04
- UI-05/UI-02: pass window material to Surface (native mac/Win11; solid Linux/Win10/test).
- UNOWNED → assign UI-12: Icon component (Lucide set) + ISC license in licenses/.
- UI-06 usage: <Surface form="pill">, Timer size sm, LevelMeter :bars=8, dbfsToLevel(rms/peak); DragRegion header; data-no-drag on custom controls.
- TEST-06/TEST-09: wire tests/perf/vitest.config.mjs into nightly; real-app 30Hz check later.
- UI-01: add 5 v1.4 size tokens (knob, knobLg, pinSm, pinMd, idleHeight).
- UI-03/06/11: axe label-content-name-mismatch on glyph caps (■ "Stop recording") → aria-label must contain visible legend or use aria-hidden legend + sr text.
- Paused timer reduced-motion uses text-secondary (50% opacity = 3.14:1 fails AA) → confirm with design.
- vitest under load: --maxWorkers=2.

## From CAP-03
- CAP-09: one ChunkWriter per session; update({state,pauses}) on pause/resume/stop (pauses replaces array); close({state:'finalizing'}); on onError stop recorders then close(); ALWAYS close(). Later states via writeManifest(dir, patchManifest(m,{state})). sources shape strict — request displayId/region additions from CAP-03. Auto-pause on backpressure level critical (CAP_E_DISK_SLOW).
- CAP-06: call write() synchronously in IPC handler; don't mutate chunk; tracks 'video' (A/V) & 'audio' (sidecar).
- CAP-11: stats() for bitrate/remaining; CAP_E_DISK_LOW preflight only.
- CAP-12: readManifest never throws; manifest is lower bound, .part authoritative; torn tail expected; ignore manifest.json.tmp.
- TEST-02: wire enospc@chunk:N via ChunkWriter fs option + FaultyFs.failChunk(n) (testkit exists).
- Reusable crash-test pattern: tests/integration/capture/helpers/register-ts.mjs + writer-child.ts.

## From CAP-02
- ARCH-05 ci.yml package job: npm run fetch:ffmpeg before dist (win: --target win32-x64 --target win32-arm64; linux both; mac --allow-missing); after dist `fetch:ffmpeg -- --smoke --out <unpacked>/resources/bin`.
- TEST-06 nightly: fetch:ffmpeg then KEYREC_REAL_BINARY=1 npm run test:integration.
- ARCH-15: licenses extraResources ships licenses/ffmpeg/.gitattributes (cosmetic); verify-package check NOTICE.txt + COPYING.LGPLv3.
- ARCH-17: release runs fetch:ffmpeg; mac.signIgnore must NOT cover resources/bin.
- CAP-07: createFfmpegLocator(); absolute paths; force input format; -protocol_whitelist file; prefer h264_mf/videotoolbox/vaapi over libopenh264; decide on ffprobe (138MB on Win).
- TEST-04/TEST-01: decouple version.txt recapture from re-pin.
- NEW TASK NEEDED: macOS ffmpeg LGPL build-from-source CI workflow.
- HUMAN: mirror 4 archives before 2026-12-11 as CamposCodes/keyrec release + pin.mirrors; accept NOTICE source-offer; re-pin to month-end/9.1.1.

## From TRX-08
- TRX-10 trx.export: exportTranscript(format, transcript, {speakerLabels, title, timestamps?, nativeEol}); UTF-8 no BOM; atomic via STO-03 .partial+rename; decide 0-byte SRT/TXT for no-speech.
- TRX-11: locales transcription.json speaker labels (Me/Eu, Others/Outros); decide UI vs transcript language.
- UI-07: COPY may reuse exportTxt.
- TEST-01: README row for transcription/; 0-byte fixture impossible; UPDATE_GOLDEN flow.
- TEST-09/06: reuse parseSrt/parseVtt testkits for nightly real-model validity.
- TRX-09: one word per whitespace word; fix marker regex in types.test.ts → /^\[_[A-Z]+_\d*\]$/.
- Tooling: write \u{XXXX} not \uXXXX; Bash collapses \.

## From CAP-05
- TEST-02 seams/sources.ts translate(): pass null on refusal, not {} (real callback throws for {}).
- CAP-06/CAP-09: getDisplayMedia refusal/portal cancel/refusalFor = AbortError (not NotAllowedError); decide via lease.mode + permission status.
- CAP-09: armDisplayMedia({source?, kinds?, systemAudio, webContentsId}); one-shot 10s; Wayland no source (kinds ['screen'] for region); mac15+ region needs our picker source.
- UI-06: sources.list {thumbnails:false} first then full; picker 'portal' → no grid; thumbs ≤148x84 (crop to 148x64 per spec).
- TEST-05: fake desktopCapturer / mock src/main/capture/sources.
- CAP-01: exact `capture` namespace key assertion fragile.

## From CAP-07
- ACCEPTED (post-W4 integration): drop ffprobe from package — createFfmpegLocator({tools:['ffmpeg']}); electron-builder filter !ffprobe* on resources/bin entries; fetch:ffmpeg --smoke + ci step tolerate missing ffprobe; service default locator ffmpeg-only.
- Docs 02-capture/deps-audit: h264_mf needs -hw_encoding true + NV12 for GPU; no below-normal priority; ffmpeg exit 0 "Output file is empty" handled; WebM refuses H.264 → .mkv; Windows unsigned exit codes.
- CAP-09: getFfmpegService(); durationHintMs; .mkv for H.264; wav16k durationMs 0 = nothing to transcribe; stray .tmp cleanup by CAP-12/STO-04.
- CAP-12: recover returns truncated/durationMs; nothing readable → fail, don't mark recovered.
- TRX-09/10: wav16k({input,output,track?,signal,onProgress}).
- TEST-06: nightly real ffmpeg picks service.real.test.ts (KEYREC_FFMPEG_REAL_ROOT).
- ARCH-18: allowlist src/main/ffmpeg/service.ts for child_process.
- Hard-kill: Windows ffmpeg child survives app crash (consider Job Object later).

## From TRX-05
- TRX-10: setModelDownloader(createModelDownloader()) in ready + getManifest(); forward onChanged/onProgress → models.changed/progress; trx.start uses pathOf + TRX_E_MODEL_MISSING; VAD via ensure(manifest.vad,{signal}); dispose order 100.
- GAP → TRX-10/TEST-02: test-mode models seam/test catalog (real manifest pins HF hashes; fake-tiny fails SHA). FixtureServer ready (tests/e2e/fixtures/server.ts).
- UI-07/TRX-11 copy: DISK mid-download keeps partial; CHECKSUM deletes; DOWNLOAD resumable; downloading=queued too; cancel → resumable.
- UI-10/STO-03: modelsDir change moves no files.

## From TEST-03
- TEST-02: add `locale` to TestConfig patching getPreferredSystemLanguages()/getLocale().
- UI-05/TEST-02: __keyrecTestPopup into KeyrecTestBridge (typed).
- UI-05 popup-window.spec: multi-display position test fails (nearest display); remove waitForTimeout.
- UI-03/UI-03b visual specs: import launchEnv from tests/e2e/fixtures/build.ts.
- TEST-06: xvfb-run -a; upload test-results/playwright-report; cache y4m keyed on catalog.json.
- TEST-08: axe.ts extends test from ./app. Docs 05 §5.3/5.5 update fixtures list.

## From UI-03b
- TEST-06: visual job --update-snapshots for hardware (62 PNGs).
- UI-10: pt-BR "Automático" overflows 150px knob → use "Auto".
- UI-01 optional: --knob-press-scale/.97, --knob-press-duration/120ms tokens.

## From UI-05
- ACCEPTED: ARCH-07 factory webPreferencesFor devTools: !app.isPackaged (+test) — post-W4 integration.
- UI-02: readWindowMaterial(location.search) → <Surface :material>; never window.close() to hide.
- GAP → new IPC popup.hide (✕/Esc) → assign UI-06.
- CAP-09/UI-06: getPopup().setState(state) per machine state.
- UI-08: getPopup().toggle({trayBounds}) on tray click. UI-09: hotkey/second-instance toggle()/show().
- UI-10: setLoginItemSettings args ['--hidden'] on Windows.
- TEST-*: __keyrecTestPopup; setHidesOnBlur(true) before blur tests; KEYREC_LOAD_TEST=1 nightly.
- UI-04/UI-11: native material OS corner (~8px) vs Surface 18px radius mismatch.
- CAP-14: macOS SCK ignores setContentProtection → pill may appear in recording.
- macOS menu = appMenu+editMenu (deviation, for Cmd+C/V/Q).

## From CAP-06
- ARCH-20: split src/shared/errors.ts (zod schema vs codes/KeyrecError/installRendererErrorForwarding) so renderers avoid zod; then remove src/capture-renderer/errors.ts copy. → post-W4 integration.
- Docs 02-capture line ~119: AbortError.
- CAP-09: getCaptureWindow().warmUp(); armDisplayMedia with capture.webContentsId just before prepare; isScreenRefusal(error); stop() complete:false = 5s timeout; A/V file vs sidecar t0 offset 40-60ms unreported → transcript alignment needs it; consider lag detection / process priority.
- TEST-02/CAP-09: trackEnded@ms/stopTimeout faults not wired (needs recorder fault command).
- disable-renderer-backgrounding set app-wide in capture-window init.
- FINDING: video pipeline can lag real time under CPU load (VP9 1564x742@30) → lost tail. Consider lower res/fps or detection (CAP-09/CAP-11).
