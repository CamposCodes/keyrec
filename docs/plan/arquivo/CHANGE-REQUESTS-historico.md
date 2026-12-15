> Arquivo: log completo de change requests até 2026-12-15 (255 itens, cada um com seu "Estado"). Só restam abertos os listados em `../CHANGE-REQUESTS.md`.

# Open change requests (orchestrator log)

## Reconferência 2026-12-12

Os 75 itens que estavam pendentes foram lidos de novo contra o código da `main` (`b452a87`) e ganharam no fim um "Estado 2026-12-12". Resultado: 62 aplicados (o do ffprobe, as duas notas de 02-capture e os seis de testes nesta reconferência), 4 obsoletos (um deles o hard-kill, conferido), 6 de fase 2, 2 parciais e 1 aberto. Os que valem para a v1 do Windows, por impacto: o atraso do vídeo sob carga e o deslocamento entre vídeo e áudio (CAP-09), e o canto e a borda da janela no Windows 11 (UI-04/UI-11).

## Resumo da reconferência 2026-12-04 (pacote V)

Itens: 255. Aplicados: 165 (dos quais notas de referência sem ação: 47). Pendentes: 79. Obsoletos: 11 (sem assinatura, sem Figma, ícones finais, revisão pt-BR fora, auto-update futuro, Linux sem áudio do sistema).

Pendentes por pacote (número da linha neste arquivo, seção de origem):

- A: L8 (From ARCH-10); L53 (From ARCH-20); L56 (From ARCH-20); L329 (From CAP-06)
- C: L142 (From ARCH-14); L157 (From TRX-03); L189 (From STO-02); L253 (From CAP-03); L281 (From CAP-05); L282 (From CAP-05); L290 (From CAP-07); L320 (From UI-05); L331 (From CAP-06)
- C/D: L165 (From CAP-01)
- D: L255 (From CAP-03); L289 (From CAP-07); L295 (From CAP-07); L330 (From CAP-06); L334 (From CAP-06)
- E: L256 (From CAP-03); L291 (From CAP-07)
- F: L191 (From STO-02)
- G: L126 (From TRX-07); L133 (From TEST-04); L152 (From TRX-03); L230 (From ARCH-13); L276 (From TRX-08); L292 (From CAP-07)
- H: L127 (From TRX-07); L151 (From TRX-03); L154 (From TRX-03); L188 (From STO-02); L298 (From TRX-05); L299 (From TRX-05)
- I: L272 (From TRX-08); L300 (From TRX-05)
- J: L36 (From TRX-04)
- K: L22 (From CAP-04); L245 (From UI-04); L283 (From CAP-05); L318 (From UI-05); L319 (From UI-05)
- L: L89 (From PKG-03); L166 (From CAP-01)
- M: L301 (From TRX-05)
- N: L223 (From UI-03); L225 (From UI-03); L248 (From UI-04); L249 (From UI-04); L324 (From UI-05)
- P: L15 (From TRX-02); L54 (From ARCH-20); L63 (From ARCH-09); L81 (From ARCH-11); L82 (From ARCH-11); L120 (From TEST-01); L129 (From TRX-07); L206 (From ARCH-16); L224 (From UI-03); L246 (From UI-04); L262 (From CAP-02); L293 (From CAP-07); L304 (From TEST-03); L306 (From TEST-03); L307 (From TEST-03); L308 (From TEST-03); L309 (From TEST-03); L312 (From UI-03b)
- Q: L91 (From PKG-03); L275 (From TRX-08)
- R: L168 (From CAP-01); L169 (From CAP-01); L325 (From UI-05)
- S: L146 (From ARCH-14)
- T: L267 (From CAP-02)
- U: L231 (From ARCH-13)
- X: L288 (From CAP-07)
- humano/usuário: L59 (From ARCH-09); L268 (From CAP-02)

Cada item abaixo termina com "Estado 2026-12-04". "Aplicado" foi conferido por grep no código da árvore de trabalho, incluindo arquivos sem commit.


## From ARCH-10
- TEST-02/03: do NOT use --use-fake-ui-for-media-stream (bypasses permission policy); use-fake-device-for-media-stream only. — Estado 2026-12-04: aplicado, scripts/verify-signatures.guards.ts:57 proíbe o switch.
- UI-07/UI-12: copy transcript via IPC + main `clipboard` (navigator.clipboard denied by policy). — Estado 2026-12-04: aplicado, src/shared/ipc/clipboard.ts:13.
- APP_ORIGIN single owner = src/main/security/protocol.ts (ARCH-06 router.ts, ARCH-08 navigation.ts must import it). — Estado 2026-12-04: aplicado, src/main/security/protocol.ts:16.
- CAP-05: validate request.frame + securityOrigin in display-media handler. — Estado 2026-12-04: aplicado, src/main/capture/display-media.ts:56.
- security-permissions.ts: replace console.warn with ARCH-20 logger. — Estado 2026-12-04: aplicado, src/main/modules/security-permissions.ts:21 (logger `security.permissions`); as recusas do app:// também vão ao logger, src/main/modules/security-protocol.ts:34 (o console.warn de protocol.ts fica só como padrão de quem não passa `onDenied`).

## From TRX-02
- ARCH-15: models.json is embedded in main bundle; no extraResources copy needed (runtime must never read one). — Estado 2026-12-04: aplicado (nota de referência), manifesto embutido, src/main/models/manifest.ts:234.
- TRX-10: call getManifest() in module ready hook (fail fast). — Estado 2026-12-04: aplicado, getManifest no ready, src/main/models/manifest.ts:234 (fail fast no módulo de transcrição).
- TRX-05: accept DownloadableFile; strict URL rule => tests use typed objects / TEST-02 network seam. HF 302 → signed CDN; X-Linked-ETag = sha256. — Estado 2026-12-04: aplicado, src/main/models/downloader.ts.
- TRX-12: RAM column not in manifest; CHANGE REQUEST to TRX-02 if needed. — Estado 2026-12-04: aplicado (nota de referência), sem pedido aberto.
- TEST-06: consider adding scratchpad/tools/verify-manifest.mjs as nightly check (scripts/models/verify-manifest.mjs). — Estado 2026-12-04: pendente, scripts/models/verify-manifest.mjs não existe; pacote P (nightly). Estado 2026-12-12: aplicado, scripts/verify-models.ts (com teste) confere no Hugging Face o X-Linked-Size e o X-Linked-ETag de cada modelo e do VAD contra resources/models/models.json, sem baixar nada; roda no nightly (real-binary, Linux). Na primeira execução: 28 arquivos conferidos, 0 problemas.

## From CAP-04
- TEST-01: tone-1k-minus20dbfs-48k.wav must have PEAK 0.1 (±3277 @16-bit), not RMS 0.1. — Estado 2026-12-04: aplicado, tests/fixtures/media/tone-1k-minus20dbfs-48k.wav, catálogo.
- CAP-06: use attachMeters(ctx,{mic,system},onLevels,{onError}); dispose() before ctx.close(); resume ctx; don't connect to destination; tolerate attachMeters rejection. Worklet import `./meter-processor?worker&url`. — Estado 2026-12-04: aplicado (nota de referência), regras de uso do attachMeters.
- CAP-09 IPC schema: rms/peak finite in [-100,100]; NOT .max(0). — Estado 2026-12-04: aplicado, src/shared/ipc/recorder.ts.
- ARCH-08: script-src 'self' suffices for worklet on app:// ({standard,secure,supportFetchAPI}); corsEnabled not needed. — Estado 2026-12-04: aplicado (nota de referência), CSP sem corsEnabled.
- UI (UI-08/UI-12): clip LED > -1 dBFS and "no signal 5s < -55 dBFS" hint are UI's job. — Estado 2026-12-04: pendente, LED de clip e aviso de sem sinal; pacote K. Estado 2026-12-12: aplicado, SourceRow.vue (LED de clip e "sem sinal") com useChannelSignal; SourceRow.test.ts.

## From ARCH-07
- scaffold-window.ts (ARCH-02): use createWindow('popup',...) + rendererUrl(), or delete at UI-05. — Estado 2026-12-04: aplicado, scaffold-window.ts apagado, src/main/modules/popup.ts:40.
- eslint (ARCH-03 / ARCH-18): ban `new BrowserWindow|BaseWindow|WebContentsView|BrowserView` outside src/main/windows/factory.ts + tests (no-restricted-syntax NewExpression[callee.name=/^(BrowserWindow|BaseWindow|WebContentsView|BrowserView)$/]). — Estado 2026-12-04: aplicado, eslint.config.js:63.
- UI-05/UI-08: Menu.setApplicationMenu(null) — default menu keeps Ctrl+R/Ctrl+Shift+I/zoom on Win/Linux. Nobody owns it yet → assign UI-05. — Estado 2026-12-04: aplicado, src/main/windows/platform.ts:178-183.
- Consider devTools: !app.isPackaged. — Estado 2026-12-04: aplicado, devToolsAllowed, src/main/windows/popup.ts:335.
- UI-05/CAP-06/CAP-08: use createWindow(kind, opts); windows start hidden. — Estado 2026-12-04: aplicado, createWindow no factory; janelas começam ocultas.
- Watch: show:false windows failed to load under machine starvation (unexplained) — re-test ready-to-show in UI-05. — Estado 2026-12-04: aplicado (nota de referência), reavaliar em UI-05; sem falha registrada.

## From TRX-04
- TRX-07/09: layout resources/whisper/<platform>-<arch>/whisper-cli(.exe)+MANIFEST.json; spawn with controlled cwd + scrubbed env (GGML_BACKEND_PATH); pass -l auto; progress line `whisper_print_progress_callback: progress = N%`; `auto-detected language: xx (p = 0.97)`; --help is not a backend probe. — Estado 2026-12-04: aplicado (nota de referência), src/main/transcription/binary.ts.
- ARCH-15/16/17: re-signing changes MANIFEST hashes → TRX-07 startup check must use post-signing hashes or verify code signature. release.yml can call whisper-build.yml (workflow_call, sign:true). — Estado 2026-12-04: obsoleto, sem assinatura de código: hashes pós-assinatura não se aplicam.
- DEP-AMEND (optional): "test:scripts": "node --test scripts/whisper/build.test.mjs" + ci.yml step. — Estado 2026-12-04: aplicado, scripts/whisper/build.test.mjs + ci.yml.
- binaries.json must be committed by human after first whisper-build release run. — Estado 2026-12-04: pendente, resources/whisper/binaries.json ausente; pacote J. Estado 2026-12-12: aplicado, commit 54cbe9a do usuário (whisper-v1.9.6-r1).

## From ARCH-06
- scaffold-window.ts: loadFile → file:// → all IPC rejected (IPC_E_SENDER). Must use loadURL(rendererUrl('index.html')) + createWindow. BLOCKS e2e IPC tests (ARCH-11/TEST-03). → fix in post-W2 cleanup. — Estado 2026-12-04: aplicado, scaffold apagado, src/main/modules/popup.ts:40.
- electron.vite.config.ts watchNewModules: also watch src/main/ipc/handlers + src/shared/ipc. — Estado 2026-12-04: aplicado, electron.vite.config.ts:56 GLOBBED_FOLDERS.
- TEST-05: tolerate contracts without handlers (TRX-03 W3 before TRX-10 W6) or TRX-03 ships stub handler. — Estado 2026-12-04: aplicado, handlers/trx.ts existe.
- ARCH-12: use KeyrecApi + expectedApiKeys; ≤1 arg to invoke; listeners get payload only; decodeIpcError; no zod in preload. — Estado 2026-12-04: aplicado, src/preload/.
- ARCH-09 navigation.ts / ARCH-10 permissions.ts: import APP_ORIGIN from protocol.ts. — Estado 2026-12-04: aplicado, protocol.ts:16 é a única definição.
- Option: IpcError extends KeyrecError. — Estado 2026-12-04: aplicado (nota de referência), opção não adotada.

## Shared scratchpad hazard
Agents share scratchpad and have overwritten/deleted each other's probe files. Future prompts: use scratchpad/<TASK-ID>/ only. — Estado 2026-12-04: aplicado (nota de referência), regra de scratchpad/<TASK-ID>/ nas instruções de agentes.

## From ARCH-20
- ARCH-06 modules/ipc.ts: pass logger: createLogger('ipc') (ARCH-06 report says already done — verify in review). — Estado 2026-12-04: aplicado, src/main/ipc/router.ts usa logger.
- UI-02/ARCH-12/CAP-06/CAP-08: each renderer entry calls installRendererErrorForwarding(window, r => window.keyrec.log.rendererError(r), {page}); popup sets app.config.errorHandler → forwarder.report('vue',...). — Estado 2026-12-04: aplicado, src/renderer/plugins/boot.ts, src/overlay/boot.ts:58, src/capture-renderer/errors.ts.
- TEST-02/03: test mode → app.setAppLogsPath(join(userData,'logs')) in init (macOS logs outside userData). — Estado 2026-12-04: aplicado, src/main/testing/early.ts:147.
- ARCH-02 lifecycle.ts (optional): log startup/dispose failures via logger. — Estado 2026-12-04: aplicado, src/main/lifecycle.ts:102 (logger `lifecycle`; falha de início :105, de dispose :118, timeout :126; o console.error continua para quando o arquivo de log nunca abriu).
- TEST-06: import ERROR_CODES from src/shared/errors.ts; prune unused codes via CR to ARCH-20. — Estado 2026-12-04: pendente, TEST-06 ainda não existe; pacote P. Estado 2026-12-12: aplicado, 32 códigos, todos usados no src; errors.test.ts.
- PLAN GAPS (no owner): locales/*/errors.json user-facing copy per code (→ PKG-03/UI-07?); utility-process log forwarding (→ ARCH-13). — Estado 2026-12-04: aplicado, locales/*/errors.json (32 códigos) e src/main/utility/log-forwarding.ts.
- log.integration.test.ts may move to tests/integration/log/ after TEST-01. — Estado 2026-12-04: aplicado, movido para tests/integration/log/renderer-errors.test.ts:1 (projeto integration do vitest).

## From ARCH-09
- USER DECISION PENDING: EXTERNAL_LINK_HOSTS = ['github.com'] (assumed). — Estado 2026-12-04: pendente, decisão do usuário pendente (ANDAMENTO §2 item 2); navigation.ts:38. Estado 2026-12-12: obsoleto, decidido em 00-decisions (só github.com); navigation.ts.
- ARCH-14: settings deep links (x-apple.systempreferences:, ms-settings:) → call shell.openExternal directly with constants. — Estado 2026-12-04: aplicado, src/main/services/permissions.ts:86.
- UI-07/UI-10: new external host needs EXTERNAL_LINK_HOSTS change; external links use target="_blank". — Estado 2026-12-04: aplicado, src/renderer/views/settings/AboutPanel.vue:54.
- UI-05: windows only via factory; nobody else calls setWindowOpenHandler. — Estado 2026-12-04: aplicado, factory único.
- TEST-03/06: fold launchEnv/assertBuilt copies into fixtures. TEST-02: network seam must not clash with webRequest.onBeforeRequest use in redirect test. — Estado 2026-12-04: pendente, fixtures de TEST-03 ainda com cópias de launchEnv; pacote P. Estado 2026-12-12: aplicado, as quatro galerias visuais importam launchEnv de tests/e2e/fixtures/build.ts.
- ARCH-10 permissions.ts still defines APP_ORIGIN → import from protocol.ts (cleanup). — Estado 2026-12-04: aplicado, protocol.ts:16.
- ARCH-08: app-protocol.spec.ts had 7 failures at that time — verify. — Estado 2026-12-04: aplicado (nota de referência), verificar no pacote A ao rodar E2E.

## From ARCH-08
- scaffold-window.ts → loadURL(rendererUrl('index.html')) (post-W2 cleanup; UI-05 same). — Estado 2026-12-04: aplicado, scaffold apagado.
- ARCH-10 permissions.ts APP_ORIGIN → import from ./protocol. — Estado 2026-12-04: aplicado, protocol.ts:16.
- UI-01: fonts unresolved (@fontsource not in deps) → DEP-AMEND or vendor; ≥4KiB. — Estado 2026-12-04: aplicado, src/renderer/assets/fonts/*.woff2 (vendorizado).
- ARCH-11: tighten launch.spec toHaveURL to app:// after scaffold fix. — Estado 2026-12-04: aplicado, tests/e2e/launch.spec.ts:101.
- ALL renderer authors: no static style="" (Vue static hoisting drops it under CSP); use class / :style. — Estado 2026-12-04: aplicado, renderer usa :style (Knob.vue:339).
- Dev CSP adds style-src-elem 'unsafe-inline' (dev only). webRequest.onHeadersReceived reserved for ARCH-08 dev hook. — Estado 2026-12-04: aplicado (nota de referência), regra de CSP dev.
- registerSchemesAsPrivileged only once → future schemes go in registerAppScheme. — Estado 2026-12-04: aplicado (nota de referência), regra de esquema.
- ARCH-15: keep out/renderer inside asar, not unpacked. — Estado 2026-12-04: aplicado (nota de referência), regra de asar.
- TEST-03: one window must stay alive in fixtures (app quits on last window close). — Estado 2026-12-04: aplicado (nota de referência), regra de fixture.

## From ARCH-11
- ARCH-12: bridge must equal expectedApiKeys(registry) exactly (drop `platform`); shared/ipc/*.ts must load in plain Node. — Estado 2026-12-04: aplicado, ponte por expectedApiKeys.
- ARCH-16/19: EnableNodeCliInspectArguments fuse OFF breaks Playwright launch → packaged E2E needs test build with fuse on (decide). — Estado 2026-12-04: aplicado, .github/workflows/e2e-packaged.yml:145 KEYREC_FUSE_PROFILE=e2e.
- TEST-03: lift userDataDir/app/popup fixtures; consolidate assertBuilt/launchEnv copies; decide video (needs `npx playwright install ffmpeg`) + DOM tracing. — Estado 2026-12-04: pendente, consolidação de fixtures, vídeo e trace; pacote P. Estado 2026-12-12: aplicado, tests/e2e/fixtures/app.ts e trace.ts; playwright.config.ts (trace retain-on-failure, vídeo off).
- TEST-06 e2e.yml: xvfb-run -a on Linux; KEYREC_E2E_SANDBOX unset; upload test-results + playwright-report. — Estado 2026-12-04: pendente, e2e.yml não existe; pacote P. Estado 2026-12-12: aplicado, e2e.yml com xvfb e upload.
- Everyone running E2E locally: --output=<private> and PLAYWRIGHT_HTML_REPORT=<private>. — Estado 2026-12-04: aplicado (nota de referência), regra local.

## From PKG-03
- ALL feature tasks: own locales/{en,pt-BR}/<ns>.json; register ns via declaration merging (snippet in src/shared/i18n/schema.ts); renderer uses useT() (not $t); strict syntax ({name}, a|b|c plurals, no HTML/linked); plural t(key,{count: format.number(n)}, n); natural-case labels, CSS uppercases. — Estado 2026-12-04: aplicado (nota de referência), regra de i18n.
- STO-01: settings.language = z.enum(LANGUAGE_SETTINGS).default(DEFAULT_LANGUAGE_SETTING). — Estado 2026-12-04: aplicado, src/shared/settingsSchema.ts:124.
- Main wiring (UI-10 / STO-01): i18n.setLocale(resolveLocale(settings.language, app.getPreferredSystemLanguages())); UI-08 tray uses i18n.onLocaleChange; new IPC event pushes locale → renderer useLocale().setLocale. NEEDS OWNER (suggest UI-10 + contract in ARCH-12/STO domain). — Estado 2026-12-04: aplicado, src/main/modules/settings.ts:43.
- errors.json gap: errors.<CODE> keys, 38 codes. ASSIGN → UI-07. — Estado 2026-12-04: pendente, textos finais de todos os códigos; pacote L. Estado 2026-12-12: aplicado, src/renderer/views/errors-copy.test.ts (en e pt-BR = ERROR_CODES).
- ARCH-02 optional: watchNewModules also watch locales/. — Estado 2026-12-04: aplicado, electron.vite.config.ts:56.
- TEST-11: createFormatter(locale); missing key renders as key. — Estado 2026-12-04: pendente, TEST-11; pacote Q. Estado 2026-12-12: aplicado, translator.test.ts; tests/e2e/app-suite/i18n.spec.ts.
- Hazard: JSDoc mentioning eval/new Function trips ARCH-08 renderer-build scan. — Estado 2026-12-04: aplicado (nota de referência), aviso.
- pt-BR copy not reviewed by native speaker. — Estado 2026-12-04: obsoleto, revisão pt-BR fora do escopo (decisão 2026-12-04).

## From UI-01
- Spec is v1.2: fonts Sora + DM Mono (user chose "opção C"). Figma still Inter → DES-01/UI-11 must update Figma or use font tolerance. — Estado 2026-12-04: obsoleto, sem Figma; DESIGN_SPEC.md:14 já em Sora e DM Mono.
- ARCH-02/UI-02: add src/renderer/plugins/theme.ts calling useTheme() before mount (data-theme on html/body for E2E). — Estado 2026-12-04: aplicado, src/renderer/plugins/theme.ts:9.
- STO-01/UI-05/UI-10: theme setting → nativeTheme.themeSource (main) + useTheme().setPreference() (renderer). — Estado 2026-12-04: aplicado, src/main/modules/settings.ts:16.
- ARCH-15: ship src/renderer/assets/fonts/OFL-*.txt in app (licenses/fonts/). — Estado 2026-12-04: aplicado, electron-builder.yml:156-161.
- TEST-01: add **/*.testkit.ts to NOT_MEASURED. — Estado 2026-12-04: aplicado, vitest.config.mts:60.
- UI-03: use --keycap-sprite-* tokens; forced-colors needs forced-color-adjust:none or 1px ButtonText border. — Estado 2026-12-04: aplicado, src/renderer/styles/tokens.css:37.
- TRX-07 binary.test.ts had 2 failures at that time. — Estado 2026-12-04: aplicado (nota de referência), falhas pontuais da época.

## From ARCH-15
- USER INPUT NEEDED: appId (com.keyrec.app — permanent after release), homepage, author name/email, license, repository owner/repo, linux.maintainer. Then DEP-AMEND package.json + drop extraMetadata. — Estado 2026-12-04: aplicado, electron-builder.yml:83 appId; extraMetadata ainda em :96, pacote X confirma.
- ARCH-05 ci.yml: add per-OS `package` job (apt rpm; fetch:ffmpeg/whisper; CSC_IDENTITY_AUTO_DISCOVERY=false npm run dist; verify-package.ts --allow-missing ffmpeg,whisper). — Estado 2026-12-04: aplicado, .github/workflows/ci.yml:181.
- ARCH-16: add afterPack: ./build/afterPack-fuses.ts to electron-builder.yml (or native electronFuses key). — Estado 2026-12-04: aplicado, electron-builder.yml:51.
- ARCH-17/PKG-06: Azure flags via -c..., forceCodeSigning=true, publish github owner/repo via -c; fail if ".invalid" remains. — Estado 2026-12-04: obsoleto, sem assinatura de código (Azure, forceCodeSigning).
- PKG-07: build/locales/mac/{en,pt_BR}.lproj/InfoPlist.strings. — Estado 2026-12-04: aplicado, electron-builder.yml:207.
- ARCH-19 paths: dist/win-unpacked/KEYREC.exe, dist/linux-unpacked/keyrec, dist/mac*/KEYREC.app/Contents/MacOS/KEYREC. — Estado 2026-12-04: aplicado (nota de referência), caminhos.
- Icon is placeholder → replace from DES-01 via build/icons/generate-icons.py --from-png. — Estado 2026-12-04: obsoleto, ícones finais já decididos (2026-12-04).
- Optional DEP-AMEND: verify:package script; explicit devDeps app-builder-lib, builder-util, @electron/asar (tests import them). — Estado 2026-12-04: aplicado (nota de referência), opcional.

## From TEST-01
- ARCH-02 tsconfig: add tests/component/**/* to web include, exclude from node; fix comment "vitest.config.ts". — Estado 2026-12-04: aplicado, tsconfig.web.json:21.
- ARCH-03 .prettierignore: add /tests/fixtures/. — Estado 2026-12-04: aplicado, .prettierignore:20.
- TRX-07 slow test: fixed by TRX-07 (256 entries, 20s timeout). — Estado 2026-12-04: aplicado, feito pelo TRX-07.
- Flip GATE_LOCAL_RUNS=true after post-wave integration. — Estado 2026-12-04: aplicado, vitest.config.mts:75.
- HUMAN: confirm jfk.wav license (US gov public domain) before publishing. — Estado 2026-12-04: aplicado, tests/fixtures/README.md:22 (MIT, whisper.cpp).
- TEST-03: call ensureFixtures() (y4m generated on demand) before fake-video launch. HTTP Range/ETag fixture server needed (TRX-05/TEST-03). — Estado 2026-12-04: pendente, servidor Range/ETag e ensureFixtures nas fixtures; pacote P. Estado 2026-12-12: aplicado, tests/e2e/fixtures/server.ts (Range/ETag); global-setup.ts.
- UI-01: mediaStub.testkit.ts duplicates tests/component/helpers/matchMedia.ts. ARCH-20: move log.integration.test.ts to tests/integration/. — Estado 2026-12-04: aplicado, mediaStub.testkit.ts mantido; log.integration movido para tests/integration/log/renderer-errors.test.ts:1.

## From TRX-07
- ARCH-15 electron-builder.yml: win.signExts ["!whisper-cli.exe"] (+ ggml dlls?), mac.signIgnore ["/Contents/Resources/whisper/"]; release calls whisper-build.yml sign:true before packaging; post-pack guard `fetch-whisper.mjs --check`. — Estado 2026-12-04: obsoleto, sem assinatura: signExts/signIgnore viram irrelevantes (electron-builder.yml:190,229).
- TEST-02: setWhisperBinaryOverride({command: process.execPath, args:[stub], env:{ELECTRON_RUN_AS_NODE:'1',STUB_MODE}}); never in prod bundle. — Estado 2026-12-04: aplicado, src/main/testing/install.ts:17.
- TRX-09: buildWhisperSpawn; -l auto; windowsHide, no shell; exit 0 only success if -oj file exists+parses; GPU crash → disableGpu + retry once. — Estado 2026-12-04: pendente, pacote G (TRX-09). Estado 2026-12-12: aplicado, transcription/binary.ts e service.ts (disableGpu e nova tentativa na CPU).
- TRX-10: one resolver; resolve() at startup not awaited by window, try/catch; preferCpu from settings; reset() after repair; surface TRX_E_BINARY_* early. — Estado 2026-12-04: pendente, pacote H (TRX-10). Estado 2026-12-12: aplicado, modules/transcription.ts.
- TRX-04: optional CPU-only folder; MANIFEST schemaVersion contract fields. — Estado 2026-12-04: aplicado (nota de referência), opcional.
- TEST-06 nightly: KEYREC_REAL_BINARY=1 binary integration test on 3 OSes after fetch:whisper. — Estado 2026-12-04: pendente, nightly; pacote P. Estado 2026-12-12: aplicado, nightly.yml roda a suíte real-binary.

## From TEST-04
- TEST-01 catalog: register whisper/ & ffmpeg/ fixtures (sha table in TEST-04 report); test-fixtures.test.ts needs `text: true` exemption from binary gitattributes rule. — Estado 2026-12-04: aplicado, tests/fixtures/catalog.json:31.
- TRX-09 whisper facts: `--vad` (not -vad); unknown arg → exit 0 no file; -ojf implies -oj; map pt-BR → `-l pt`; progress only with --print-progress, per 30s window; CRLF on Windows (trim \r); drop [_BEG_]/[_TT_n] tokens; <100ms audio → 0 segments; silence → " [BLANK_AUDIO]". — Estado 2026-12-04: pendente, fatos para o pacote G (TRX-09). Estado 2026-12-12: aplicado, transcription/service.ts, progress-parser.ts, types.ts (toWhisperLanguage).
- CAP-07: ffmpeg stub infers job from output ext/-fflags; requires -y; add unknown no-value flags to NO_VALUE in ffmpeg-stub.mjs. — Estado 2026-12-04: aplicado, stub de ffmpeg nas fixtures.
- TRX-07: integration "kills a binary that hangs" flaky under load (1s probe timeout) → use TEST-04 hang mode. — Estado 2026-12-04: aplicado, modo hang do TEST-04.
- Stub env contract: STUB_MODE, STUB_CALLS_FILE, STUB_SLOW_MS, STUB_MAX_LIFETIME_MS, STUB_FIXTURE, STUB_PROBE_DURATION, STUB_ENCODERS. — Estado 2026-12-04: aplicado (nota de referência), contrato de env do stub.

## From ARCH-14
- TEST-02: setPermissionsOverride(partial host: platform, env, readMediaAccess, askForMicrophone, registerScreenCapture, openExternal, relaunch); platform:'darwin' to test mac rows. — Estado 2026-12-04: aplicado, src/main/testing/seams/.
- ARCH-18: allowlist src/main/services/permissions.ts as direct shell.openExternal caller (3 constants only). — Estado 2026-12-04: aplicado, eslint.config.js.
- UI-07: ALLOW from `action`, Relaunch from `relaunchRequired`, PipeWire caption from `notes`; startPolling on mount/stopPolling unmount; errors.CAP_E_PERMISSION_* copy. — Estado 2026-12-04: aplicado, src/renderer/views/PermissionsView.vue:6.
- CAP-09: assertGranted([...]) preflight; request('microphone') first; Win/Linux don't route boot to permissions. — Estado 2026-12-04: pendente, preflight assertGranted na máquina; pacote C. Estado 2026-12-12: aplicado, capture/commands.ts (assertGranted no preflight).
- ARCH-12/TEST-05: permissions bridge keys = onChanged, openSettings, relaunch, request, startPolling, status, stopPolling. — Estado 2026-12-04: aplicado, chaves da ponte de permissions em src/shared/ipc/permissions.ts.
- CAP-01: unify isWaylandSession. — Estado 2026-12-04: aplicado, src/main/services/permissions.ts:13.
- Linux status = 'unknown' → treat as usable. — Estado 2026-12-04: aplicado (nota de referência), regra Linux.
- CAP-13: verify mac deep-link anchors on macOS 15/26. — Estado 2026-12-04: pendente, pacote S (CAP-13). Estado 2026-12-12: fase 2 (macOS, escopo de 2026-12-04).

## From TRX-03
- Stable exports used by others: LANGUAGE_AUTO, modelNameSchema, transcriptionLanguageSchema, WHISPER_LANGUAGES, recordingIdSchema, TRX_STAGES, Transcript. — Estado 2026-12-04: aplicado (nota de referência), exports estáveis.
- TEST-05: treat IPC_E_NO_HANDLER as "not implemented yet" for trx until TRX-10. — Estado 2026-12-04: aplicado, handlers/trx.ts existe.
- TRX-10: replace handlers/trx.ts + its test; cancel ≤3s tree gone; models.* events ≤4Hz; trx.get null when absent; Transcript v1 createdAt ISO; .en models coerce/refuse language/translate; invariants (error iff state error; installed ⇔ downloaded==bytes). Fetch Silero VAD internally. Consider dropping transcriptPath from trx.done (no paths to renderer). — Estado 2026-12-04: pendente, pacote H (TRX-10). Estado 2026-12-12: aplicado, handlers/trx.ts, service.ts (250 ms), downloader.ts.
- TRX-09: normalizer (trim, drop [_BEG_]/[_TT_n], drop [BLANK_AUDIO], merge tokens→words, skip tokens w/o offsets, unique ids, sort when merging tracks); -l as is; toWhisperLanguage for locales; trim \r. — Estado 2026-12-04: pendente, pacote G (TRX-09). Estado 2026-12-12: aplicado, transcription/normalize.ts.
- TRX-08: import types from shared/transcription/types.ts; speaker id → i18n label; segments may be empty. — Estado 2026-12-04: aplicado, src/shared/transcription/types.ts.
- STO-01: no transcription.vad/speakers fields → callers pass vad:true, speakers:false (or add fields). — Estado 2026-12-04: pendente, vad/speakers por chamada; pacote H. Estado 2026-12-12: aplicado, transcription/bridge.ts.
- STO-02: segment.speaker store 'me'|'others'. — Estado 2026-12-04: aplicado, library guarda me|others.
- UI-07/TRX-11: CLIPBOARD CHANNEL STILL UNOWNED → assign UI-07 (main clipboard via IPC). Indeterminate bar while pct null; language-confidence banner; models.list + models.changed. — Estado 2026-12-04: aplicado, clipboard.writeText em src/shared/ipc/clipboard.ts:13; barra e banner no pacote I.
- CAP-09: reuse TrxStartRequest/TrxProgress/TrxDone/TrxFailure. — Estado 2026-12-04: pendente, pacote C (CAP-09). Estado 2026-12-12: aplicado, transcription/bridge.ts.

## From CAP-01
- USER DECISION PENDING: Linux system audio (Chromium PulseaudioLoopbackForScreenShare disabled by default; "Monitor of" fallback impossible). Ship v1 without, or enable feature (CAP-05 merges into enable-features) + verify in CAP-14. — Estado 2026-12-04: obsoleto, decidido: v1 sem áudio do sistema no Linux (display-media.test.ts:1224); confirmar ANDAMENTO §2 item 1.
- macOS 14.2+ uses CoreAudio Tap → separate "System Audio Recording" permission with no status API; denial = track already ended. 13.0–14.1 ScreenCaptureKit. — Estado 2026-12-04: aplicado (nota de referência), fato do macOS.
- ARCH-14: replace local isWaylandSession with import from ../capture/capabilities; update tests; fix comment "System audio rides on screen". — Estado 2026-12-04: aplicado, src/main/services/permissions.ts:13.
- CAP-05: use getCaptureCapabilities() for loopback/useSystemPicker/portal; appendSwitch REPLACES enable-features → merge. — Estado 2026-12-04: aplicado, src/main/capture/capabilities.ts:47-51.
- CAP-06: missing/immediately-ended system track = unavailable; no "Monitor of". — Estado 2026-12-04: aplicado (nota de referência), regra.
- CAP-08: displayServer wayland → still-frame crop. — Estado 2026-12-04: pendente, pacote C/D. Estado 2026-12-12: fase 2 (Linux); o corte já existe em capture/region.ts.
- UI-06/UI-07: copy for reasons os-too-old (minOsVersion) / os-version-unknown / linux-loopback-disabled; DESIGN_SPEC 4.9 caption wrong for 14.2+. — Estado 2026-12-04: pendente, textos das razões; pacote L. Estado 2026-12-12: aplicado, composables/unavailable.ts; locales/*/capture.json.
- TEST-02: optional setCaptureCapabilitiesOverride seam. TEST-05: mock electron/capabilities. — Estado 2026-12-04: aplicado, seams em src/main/testing.
- CAP-14 manual matrix: mac 13.x, 14.0-14.1, 14.2+ deny, 15 picker; Linux X11/Wayland ±feature; Win10. — Estado 2026-12-04: pendente, pacote R (CAP-14). Estado 2026-12-12: fase 2 para mac e Linux; a parte do Windows está em docs/qa/capture-matrix.md.
- Docs: update 02-capture.md §1,3,8 + CAP-05/UI-07 rows. — Estado 2026-12-04: pendente, docs 02-capture; pacote R. Estado 2026-12-12: aplicado, 02-capture.md §1, §3 e §8.

## From PKG-07
- ARCH-15 verify-package: assert Contents/Resources/{en,pt_BR}.lproj/InfoPlist.strings exist for darwin. — Estado 2026-12-04: aplicado, scripts/verify-package.ts:72.
- Optional: pt.lproj copy for pt-PT users. pt_BR mac strings unreviewed by native speaker. — Estado 2026-12-04: obsoleto, revisão pt-BR fora do escopo.

## From STO-01
- UI-02 boot plugin: settings.get() → useTheme().setPreference(general.theme) + setLocale(resolveLocale(general.language, navigator.languages)); subscribe settings.onChanged. (Closes PKG-03/UI-01 locale/theme push.) — Estado 2026-12-04: aplicado, src/renderer/plugins/boot.ts.
- UI-10: COUNTDOWN_SECONDS; theme Auto='system'; acceleratorSchema/canonicalAccelerator; clash → STO_E_SETTINGS_INVALID hotkeys.<action>. UI switch "Hide pop-up in capture" = !showPopupInRecording. — Estado 2026-12-04: aplicado, src/renderer/views/settings/.
- UNOWNED → assign UI-10: main-side folder picker channel (paths.chooseOutputDir) — renderer cannot write paths. — Estado 2026-12-04: aplicado, src/main/ipc/handlers/paths.ts, SettingsView.vue:189.
- UI-05: window.positions keyed by display id (≤32), prune, write on move end. — Estado 2026-12-04: aplicado, src/main/windows/geometry.ts:137.
- UI-09: reuse src/shared/accelerator.ts; onDidChange hotkeys; revert via set in listener ok. — Estado 2026-12-04: aplicado, src/main/hotkeys/manager.ts.
- Consumers read getSettingsService().get(); TRX-10 resolve({preferCpu}). — Estado 2026-12-04: aplicado (nota de referência), regra.
- TEST-05: setSettingsService(createMemorySettingsService().service). Tests loading modules/settings.ts must mock ../services/settings-store (electron-store imports real electron). — Estado 2026-12-04: aplicado (nota de referência), regra de teste.
- launchAtLogin stored but unapplied → assign UI-10/UI-08. — Estado 2026-12-04: aplicado, src/main/modules/login-item.ts:6.
- ARCH-20 optional: STO_E_SETTINGS_WRITE code. — Estado 2026-12-04: aplicado (nota de referência), opcional.

## From STO-02
- UNOWNED → assign STO-03: library.open|reveal|trash IPC (add to library domain once PathsService exists). — Estado 2026-12-04: aplicado, src/shared/ipc/library.ts:15.
- TRX-10: saveTranscript(recordingId,{model,language,durationMs,createdAt,jsonPath,segments}); failed run status:'error'; trx.get reads getTranscriptInfo(id).jsonPath. (Library stores text only; speaker ids live in transcript.json.) — Estado 2026-12-04: pendente, pacote H. Estado 2026-12-12: aplicado, transcription/service.ts (saveTranscript, também na falha).
- CAP-09/CAP-12: createRecording then updateRecording({status:'finalized',filePath}); sourceKind screen|window|region|audio; tracks mic|system; explicit title; normalize path case; tolerate getLibrary() undefined. — Estado 2026-12-04: pendente, pacote C. Estado 2026-12-12: aplicado, capture/service.ts (registerRecording).
- UI-08 recent 5: listRecordings({limit:5,status:['finalized']}). — Estado 2026-12-04: aplicado, src/main/services/library/service.ts:54; bandeja no pacote M.
- STO-04: listRecordings/updateRecording('missing')/listRecordingFiles/deleteRecording/recordEvent. Prune library.corrupt-*.db backups. — Estado 2026-12-04: pendente, validar no pacote F (reconcile.ts:71 já poda backups). Estado 2026-12-12: aplicado, library/reconcile.ts; modules/library-maintenance.ts.
- ARCH-02 optional: migrations in GLOBBED_FOLDERS. — Estado 2026-12-04: aplicado, electron.vite.config.ts:56.
- ESLint: ignore /coverage-*/ (gitignore + prettierignore done by orchestrator). — Estado 2026-12-04: aplicado, .gitignore/.prettierignore.
- TEST-05: setActiveLibrary(openLibrary({path: MEMORY})). — Estado 2026-12-04: aplicado (nota de referência), regra de teste.
- SQLite quirks: named params only; FTS MATCH+rowid filter broken → MATERIALIZED CTE. — Estado 2026-12-04: aplicado (nota de referência), peculiaridade do SQLite.

## From ARCH-16
- ARCH-05 ci.yml package job: after dist, `node build/afterPack-fuses.ts --check <app> --profile release` for each existing unpacked app (fail if none). Never set KEYREC_FUSE_PROFILE. — Estado 2026-12-04: aplicado, .github/workflows/ci.yml:288.
- ARCH-19: build with KEYREC_FUSE_PROFILE=e2e npm run dist -- --dir -c.directories.output=dist-e2e (mac: -c.mac.identity=- -c.mac.hardenedRuntime=false); --check --profile e2e; KEYREC_E2E_EXECUTABLE; tamper spec via tamperAsarHeader (skip Linux). — Estado 2026-12-04: aplicado, .github/workflows/e2e-packaged.yml:145.
- ARCH-17: --check --profile release after signing; forceCodeSigning=true; fail if out/ contains __KEYREC_TEST_SEAM__. — Estado 2026-12-04: obsoleto, sem assinatura; guarda do seam aplicada em scripts/verify-signatures.guards.ts:48.
- ARCH-11: reword playwright.config comment → KEYREC_FUSE_PROFILE=e2e. — Estado 2026-12-04: aplicado, e2e-packaged.yml:14.
- TEST-02/03: binaries seam (ELECTRON_RUN_AS_NODE) only in unpackaged Electron. — Estado 2026-12-04: aplicado (nota de referência), regra.
- ARCH-13: utilityProcess.fork only (child_process.fork breaks with RunAsNode off). — Estado 2026-12-04: aplicado, src/main/utility/spawn.ts.
- TRX-05: use net.fetch (OS trust store); NODE_EXTRA_CA_CERTS ignored packaged. — Estado 2026-12-04: aplicado, src/main/models/downloader.ts.
- Docs: 01 §4 add 9th fuse WasmTrapHandlers + e2e profile. — Estado 2026-12-04: aplicado, docs/plan/01-architecture-security.md:79.
- mac: watch EnableCookieEncryption keychain prompt in unsigned CI. — Estado 2026-12-04: pendente, observar no CI do mac; pacote P. Estado 2026-12-12: fase 2 (macOS).

## From TEST-02
- TEST-03: launch build:test with KEYREC_TEST_CONFIG=<abs json> + --user-data-dir; types TestConfig (src/main/testing/config) & KeyrecTestBridge; app.evaluate(() => globalThis.__keyrecTest?...); ensureFixtures() first. Seams default on: shell, dialogs, hotkeys, tray, network, permissions, sources, binaries; faults always; clock/capabilities opt-in. — Estado 2026-12-04: aplicado, src/main/testing/config.ts.
- CAP-02/07: keep setFfmpegBinaryOverride({ffmpeg, ffprobe}) in src/main/ffmpeg/locate.ts. — Estado 2026-12-04: aplicado, src/main/ffmpeg/locate.ts.
- CAP-03/06/09/11: expose fs/fault override setter (ChunkWriter fs via CaptureService; reuse FaultyFs) → CR to TEST-02 to wire enospc@chunk:N (1-based), trackEnded@ms, stopTimeout. — Estado 2026-12-04: aplicado, src/main/testing/seams/faults.ts:9-13.
- UI-09: call globalShortcut via electron import at call time; invalid accel TypeError; conflict → false. — Estado 2026-12-04: aplicado, src/main/hotkeys/manager.ts.
- UI-08: call tray.setImage after construction. — Estado 2026-12-04: aplicado, src/main/tray/.
- TRX-05: net.request/net.fetch intercepted; no redirect:'manual' (Electron 45 rejects). — Estado 2026-12-04: aplicado (nota de referência), regra.
- PKG-06: update check must tolerate ERR_FAILED in tests. — Estado 2026-12-04: obsoleto, auto-update futuro (PKG-06).
- ARCH-18: exclude src/main/testing/** from scans. — Estado 2026-12-04: aplicado, eslint.config.js.
- CAP-05: fake ids like screen:90001:0; video swapped for request.frame. — Estado 2026-12-04: aplicado (nota de referência), ids falsos do seam de fontes.
- Docs: guard is import.meta.env.MODE === 'test' (not KEYREC_TEST). — Estado 2026-12-04: aplicado, guarda MODE test em src/main/testing.

## From UI-03
- SPEC v1.4: Toggle removed; PinSwitch (3.5) + Knob (3.10) added. NEW TASK UI-03b (after tokens): PinSwitch.vue + Knob.vue. UI-01 follow-up: tokens size.knob/knobLg/pinSm/pinMd/idleHeight + pin (5 frames/theme) & knob (31-frame sheet) sprite tokens + shadows (design-tokens.test.ts currently failing on these). Needed by UI-06/07/10. — Estado 2026-12-04: aplicado, src/renderer/components/hardware/Knob.vue.
- UI-01 optional: tokens for 30px pill cap + lit halo. — Estado 2026-12-04: aplicado (nota de referência), opcional.
- DESIGN: red-rec legend contrast 4.43 (<AA 4.5); orange 6.1 (spec says ≥7). — Estado 2026-12-04: pendente, contraste do red-rec; pacote N. Estado 2026-12-12: aplicado, contrast.spec.ts (≥ 4.5); DESIGN_SPEC registra 5.0.
- TEST-06: run tests/visual/keycap in Linux visual job (xvfb, Electron); generate baselines there (--update-snapshots first run). — Estado 2026-12-04: pendente, pacote P. Estado 2026-12-12: aplicado, commit 617126e (baselines do keycap no Linux).
- TEST-08: AxeBuilder in Electron needs .setLegacyMode(). — Estado 2026-12-04: pendente, pacote N. Estado 2026-12-12: aplicado, tests/e2e/fixtures/axe.ts.
- UI-06/UI-12: compact (pill), lit (red-rec), pressed (countdown digit), --keycap-legend-size:28px for digit, aria-label on glyph legends, listen to `select` for region overlay. — Estado 2026-12-04: aplicado, src/renderer/components/keycap/Keycap.vue:231.

## From ARCH-13
- ARCH-05 ci.yml verify / TEST-06: before npm test run `node node_modules/electron/install.js`; set KEYREC_REQUIRE_ELECTRON=1 (else real-Electron integration tests skip). — Estado 2026-12-04: aplicado, .github/workflows/ci.yml:154.
- TRX-09/TRX-10: replace src/utility/transcriber/* stub; ?modulePath + createUtilityProcess; cancel via context.signal, kill whisper tree there + onShutdown; throw KeyrecError('TRX_E_*'); NEVER print transcript text to stdout/stderr (logged raw). TRX-10 dispose order 100. — Estado 2026-12-04: pendente, transcriber ainda é stub (src/utility/transcriber/contract.ts:49); pacote G. Estado 2026-12-12: aplicado, src/utility/transcriber/handlers.ts (transcribeOnce, sem logar texto).
- ARCH-15/ARCH-19/PKG-08: verify utility fork from asar in packaged build (packaged ping + verify-package check). — Estado 2026-12-04: pendente, pacote U. Estado 2026-12-12: aplicado, tests/e2e/packaged/launch.spec.ts.
- ARCH-18 optional: restrict utilityProcess.fork / MessageChannelMain to src/main/utility/**. — Estado 2026-12-04: aplicado (nota de referência), opcional.

## From ARCH-12
- ACCEPTED (apply in post-W3 integration): electron.vite.config.ts preload `plugins: [keyrecBridgeChannels()]` from src/preload/vite-plugin.ts (zod-free preload 7.6KB vs 238KB). — Estado 2026-12-04: aplicado, electron.vite.config.ts:106.
- ARCH-11: delete dead STUB_KEY_TREE branch in tests/e2e/launch.spec.ts. — Estado 2026-12-04: aplicado, STUB_KEY_TREE não existe mais em tests/e2e/launch.spec.ts.
- UI-02/CAP-06/CAP-08/UI-05: installRendererErrorForwarding from page main world (not preload); read codes with decodeIpcError (errors cross bridge as plain Error, no code). — Estado 2026-12-04: aplicado, src/renderer/plugins/boot.ts.
- CAP-06: send new Uint8Array(await blob.arrayBuffer()), never Blob. — Estado 2026-12-04: aplicado, src/capture-renderer/.
- TEST-05: createKeyrecBridge(registry, fakeIpc) for key tree. — Estado 2026-12-04: aplicado (nota de referência), regra de teste.
- Payloads not frozen across bridge; class instances → plain objects; functions/Symbols fail. — Estado 2026-12-04: aplicado (nota de referência), regra da ponte.

## From UI-04
- UI-05/UI-02: pass window material to Surface (native mac/Win11; solid Linux/Win10/test). — Estado 2026-12-04: aplicado, Surface com material.
- UNOWNED → assign UI-12: Icon component (Lucide set) + ISC license in licenses/. — Estado 2026-12-04: aplicado, licenses/lucide/LICENSE:1.
- UI-06 usage: <Surface form="pill">, Timer size sm, LevelMeter :bars=8, dbfsToLevel(rms/peak); DragRegion header; data-no-drag on custom controls. — Estado 2026-12-04: pendente, pacote K. Estado 2026-12-12: aplicado, App.vue; RecordingView.vue.
- TEST-06/TEST-09: wire tests/perf/vitest.config.mjs into nightly; real-app 30Hz check later. — Estado 2026-12-04: pendente, pacote P. Estado 2026-12-12: aplicado, nightly.yml roda a suíte perf.
- UI-01: add 5 v1.4 size tokens (knob, knobLg, pinSm, pinMd, idleHeight). — Estado 2026-12-04: aplicado, tokens de knob e pin (Knob.vue).
- UI-03/06/11: axe label-content-name-mismatch on glyph caps (■ "Stop recording") → aria-label must contain visible legend or use aria-hidden legend + sr text. — Estado 2026-12-04: pendente, pacote N. Estado 2026-12-12: aplicado, glifos da pílula são ícones com aria-label; regra ligada em composite.spec.ts e hardware.spec.ts.
- Paused timer reduced-motion uses text-secondary (50% opacity = 3.14:1 fails AA) → confirm with design. — Estado 2026-12-04: pendente, pacote N. Estado 2026-12-12: aplicado, Timer.vue (secondary 5.4:1).
- vitest under load: --maxWorkers=2. — Estado 2026-12-04: aplicado (nota de referência), regra local.

## From CAP-03
- CAP-09: one ChunkWriter per session; update({state,pauses}) on pause/resume/stop (pauses replaces array); close({state:'finalizing'}); on onError stop recorders then close(); ALWAYS close(). Later states via writeManifest(dir, patchManifest(m,{state})). sources shape strict — request displayId/region additions from CAP-03. Auto-pause on backpressure level critical (CAP_E_DISK_SLOW). — Estado 2026-12-04: pendente, pacote C. Estado 2026-12-12: aplicado, capture/commands.ts e service.ts.
- CAP-06: call write() synchronously in IPC handler; don't mutate chunk; tracks 'video' (A/V) & 'audio' (sidecar). — Estado 2026-12-04: aplicado, src/main/capture/chunk-writer.ts.
- CAP-11: stats() for bitrate/remaining; CAP_E_DISK_LOW preflight only. — Estado 2026-12-04: pendente, pacote D (CAP-11). Estado 2026-12-12: aplicado, capture/commands.ts (monitorRecordingSpace e preflight).
- CAP-12: readManifest never throws; manifest is lower bound, .part authoritative; torn tail expected; ignore manifest.json.tmp. — Estado 2026-12-04: pendente, pacote E (CAP-12). Estado 2026-12-12: aplicado, capture/manifest.ts; recovery.ts.
- TEST-02: wire enospc@chunk:N via ChunkWriter fs option + FaultyFs.failChunk(n) (testkit exists). — Estado 2026-12-04: aplicado, src/main/testing/seams/faults.ts:9.
- Reusable crash-test pattern: tests/integration/capture/helpers/register-ts.mjs + writer-child.ts. — Estado 2026-12-04: aplicado (nota de referência), padrão reutilizável.

## From CAP-02
- ARCH-05 ci.yml package job: npm run fetch:ffmpeg before dist (win: --target win32-x64 --target win32-arm64; linux both; mac --allow-missing); after dist `fetch:ffmpeg -- --smoke --out <unpacked>/resources/bin`. — Estado 2026-12-04: aplicado, .github/workflows/ci.yml:264.
- TEST-06 nightly: fetch:ffmpeg then KEYREC_REAL_BINARY=1 npm run test:integration. — Estado 2026-12-04: pendente, pacote P (nightly). Estado 2026-12-12: aplicado, nightly.yml (passo Fetch).
- ARCH-15: licenses extraResources ships licenses/ffmpeg/.gitattributes (cosmetic); verify-package check NOTICE.txt + COPYING.LGPLv3. — Estado 2026-12-04: aplicado, licenses/ffmpeg/NOTICE.txt.
- ARCH-17: release runs fetch:ffmpeg; mac.signIgnore must NOT cover resources/bin. — Estado 2026-12-04: obsoleto, sem assinatura; fetch:ffmpeg no release.yml:84.
- CAP-07: createFfmpegLocator(); absolute paths; force input format; -protocol_whitelist file; prefer h264_mf/videotoolbox/vaapi over libopenh264; decide on ffprobe (138MB on Win). — Estado 2026-12-04: aplicado, src/main/ffmpeg/service.ts.
- TEST-04/TEST-01: decouple version.txt recapture from re-pin. — Estado 2026-12-04: aplicado (nota de referência), opcional.
- NEW TASK NEEDED: macOS ffmpeg LGPL build-from-source CI workflow. — Estado 2026-12-04: pendente, pacote T (CAP-15). Estado 2026-12-12: fase 2 (macOS); .github/workflows/ffmpeg-build.yml já existe.
- HUMAN: mirror 4 archives before 2026-12-11 as CamposCodes/keyrec release + pin.mirrors; accept NOTICE source-offer; re-pin to month-end/9.1.1. — Estado 2026-12-04: pendente, mirrors vazio (resources/ffmpeg/VERSION.json:102), prazo 2026-12-11; humano. Estado 2026-12-12: obsoleto, VERSION.json: sem espelho do KEYREC (opção C, 2026-12-05).

## From TRX-08
- TRX-10 trx.export: exportTranscript(format, transcript, {speakerLabels, title, timestamps?, nativeEol}); UTF-8 no BOM; atomic via STO-03 .partial+rename; decide 0-byte SRT/TXT for no-speech. — Estado 2026-12-04: aplicado, src/main/transcription/service.ts:229.
- TRX-11: locales transcription.json speaker labels (Me/Eu, Others/Outros); decide UI vs transcript language. — Estado 2026-12-04: pendente, pacote I. Estado 2026-12-12: aplicado, locales/*/transcription.json; modules/transcription.ts.
- UI-07: COPY may reuse exportTxt. — Estado 2026-12-04: aplicado, DoneView.vue:5.
- TEST-01: README row for transcription/; 0-byte fixture impossible; UPDATE_GOLDEN flow. — Estado 2026-12-04: aplicado (nota de referência), regra de teste.
- TEST-09/06: reuse parseSrt/parseVtt testkits for nightly real-model validity. — Estado 2026-12-04: pendente, pacote Q. Estado 2026-12-12: aplicado, tests/integration/transcription/real-model.test.ts (tag real-binary, KEYREC_WHISPER_MODEL) transcreve speech-16k-mono.wav com o whisper-cli e um modelo reais e lê o SRT e o VTT exportados com parseSrt e parseVtt; o nightly baixa o ggml-tiny.bin fixado e confere tamanho e SHA-256. Passou com ggml-base no Windows.
- TRX-09: one word per whitespace word; fix marker regex in types.test.ts → /^\[_[A-Z]+_\d*\]$/. — Estado 2026-12-04: pendente, pacote G. Estado 2026-12-12: aplicado, transcription/normalize.ts.
- Tooling: write \u{XXXX} not \uXXXX; Bash collapses \. — Estado 2026-12-04: aplicado (nota de referência), regra de ferramenta.

## From CAP-05
- TEST-02 seams/sources.ts translate(): pass null on refusal, not {} (real callback throws for {}). — Estado 2026-12-04: aplicado, src/main/testing/seams/sources.ts.
- CAP-06/CAP-09: getDisplayMedia refusal/portal cancel/refusalFor = AbortError (not NotAllowedError); decide via lease.mode + permission status. — Estado 2026-12-04: pendente, pacote C. Estado 2026-12-12: aplicado, capture-window.ts; commands.ts.
- CAP-09: armDisplayMedia({source?, kinds?, systemAudio, webContentsId}); one-shot 10s; Wayland no source (kinds ['screen'] for region); mac15+ region needs our picker source. — Estado 2026-12-04: pendente, pacote C. Estado 2026-12-12: aplicado, capture/commands.ts (armDisplayMedia).
- UI-06: sources.list {thumbnails:false} first then full; picker 'portal' → no grid; thumbs ≤148x84 (crop to 148x64 per spec). — Estado 2026-12-04: pendente, pacote K. Estado 2026-12-12: aplicado, SourceSelectView.vue; SourcePicker.vue; sources.ts.
- TEST-05: fake desktopCapturer / mock src/main/capture/sources. — Estado 2026-12-04: aplicado (nota de referência), regra de teste.
- CAP-01: exact `capture` namespace key assertion fragile. — Estado 2026-12-04: aplicado (nota de referência), aviso.

## From CAP-07
- ACCEPTED (post-W4 integration): drop ffprobe from package — createFfmpegLocator({tools:['ffmpeg']}); electron-builder filter !ffprobe* on resources/bin entries; fetch:ffmpeg --smoke + ci step tolerate missing ffprobe; service default locator ffmpeg-only. — Estado 2026-12-04: pendente, service.ts:83 já não usa ffprobe, mas electron-builder.yml não filtra !ffprobe*; pacote X. Estado 2026-12-12: aplicado, electron-builder.yml filtra !ffprobe* nas três plataformas; locate.ts exige só o ffmpeg; fetch:ffmpeg --smoke --package no ci.yml e no release.yml; verify-package confere que o ffprobe não está no pacote (instalador x64 de 212 para 168 MB).
- Docs 02-capture/deps-audit: h264_mf needs -hw_encoding true + NV12 for GPU; no below-normal priority; ffmpeg exit 0 "Output file is empty" handled; WebM refuses H.264 → .mkv; Windows unsigned exit codes. — Estado 2026-12-04: pendente, docs 02-capture; pacote D. Estado 2026-12-12: aplicado, 02-capture.md §8 (h264_mf com -hw_encoding e NV12, .mkv para H.264, prioridade normal, "Output file is empty", só ffmpeg no pacote) e deps-audit.md achado 5.
- CAP-09: getFfmpegService(); durationHintMs; .mkv for H.264; wav16k durationMs 0 = nothing to transcribe; stray .tmp cleanup by CAP-12/STO-04. — Estado 2026-12-04: pendente, pacote C. Estado 2026-12-12: aplicado, capture/service.ts (.mkv para H.264, durationHint, wav de 0 ms); a limpeza de .tmp solto depois de uma queda fica de fora.
- CAP-12: recover returns truncated/durationMs; nothing readable → fail, don't mark recovered. — Estado 2026-12-04: pendente, pacote E. Estado 2026-12-12: aplicado, capture/recovery.ts; ffmpeg/service.ts.
- TRX-09/10: wav16k({input,output,track?,signal,onProgress}). — Estado 2026-12-04: pendente, pacote G. Estado 2026-12-12: aplicado, transcription/service.ts.
- TEST-06: nightly real ffmpeg picks service.real.test.ts (KEYREC_FFMPEG_REAL_ROOT). — Estado 2026-12-04: pendente, pacote P. Estado 2026-12-12: aplicado, tests/integration/ffmpeg/service.real.test.ts (tag real-binary).
- ARCH-18: allowlist src/main/ffmpeg/service.ts for child_process. — Estado 2026-12-04: aplicado, eslint.config.js.
- Hard-kill: Windows ffmpeg child survives app crash (consider Job Object later). — Estado 2026-12-04: pendente, Job Object no Windows; futuro, pacote D. Estado 2026-12-12: obsoleto, conferido no Windows 11 com o Electron do projeto: o libuv do Node põe todo filho de `spawn` num Job Object com KILL_ON_JOB_CLOSE, e com o main encerrado à força (taskkill /F) morrem tanto um ffmpeg filho do main quanto um ffmpeg neto, lançado de um utility process (o caminho do whisper-cli).

## From TRX-05
- TRX-10: setModelDownloader(createModelDownloader()) in ready + getManifest(); forward onChanged/onProgress → models.changed/progress; trx.start uses pathOf + TRX_E_MODEL_MISSING; VAD via ensure(manifest.vad,{signal}); dispose order 100. — Estado 2026-12-04: pendente, pacote H. Estado 2026-12-12: aplicado, modules/transcription.ts.
- GAP → TRX-10/TEST-02: test-mode models seam/test catalog (real manifest pins HF hashes; fake-tiny fails SHA). FixtureServer ready (tests/e2e/fixtures/server.ts). — Estado 2026-12-04: pendente, seam de modelos de teste; pacote H. Estado 2026-12-12: aplicado, testing/config.ts (modelBaseUrl); tests/e2e/transcription/models.spec.ts.
- UI-07/TRX-11 copy: DISK mid-download keeps partial; CHECKSUM deletes; DOWNLOAD resumable; downloading=queued too; cancel → resumable. — Estado 2026-12-04: pendente, pacote I. Estado 2026-12-12: aplicado, locales/*/transcription.json models.errors.
- UI-10/STO-03: modelsDir change moves no files. — Estado 2026-12-04: pendente, pacote M. Estado 2026-12-12: obsoleto, não há troca de modelsDir na interface.

## From TEST-03
- TEST-02: add `locale` to TestConfig patching getPreferredSystemLanguages()/getLocale(). — Estado 2026-12-04: pendente, locale no TestConfig ausente (src/main/testing/config.ts); pacote P. Estado 2026-12-12: aplicado, `systemLanguages` no TestConfig (src/main/services/systemLanguages.ts substitui app.getPreferredSystemLanguages() do main); os fixtures passam o `locale` do teste, e o E2E I18N-05 abre em pt-BR com o idioma `system` e confere o pop-up e a bandeja.
- UI-05/TEST-02: __keyrecTestPopup into KeyrecTestBridge (typed). — Estado 2026-12-04: aplicado, src/main/windows/test-handle.ts:18.
- UI-05 popup-window.spec: multi-display position test fails (nearest display); remove waitForTimeout. — Estado 2026-12-04: pendente, waitForTimeout ainda em tests/e2e/recording-flow.spec.ts:36; pacote P. Estado 2026-12-12: aplicado; os dois waitForTimeout que restam são de propósito (recording-flow.spec.ts só com capturas pedidas por variável; recording/states.spec.ts segura DESCARTAR, que pede 600 ms). O teste da pílula na borda de baixo (popup-window.spec.ts) segue instável só no Linux, que é fase 2.
- UI-03/UI-03b visual specs: import launchEnv from tests/e2e/fixtures/build.ts. — Estado 2026-12-04: pendente, tests/visual/keycap e hardware ainda com launchEnv próprio (keycap.spec.ts:128); pacote P. Estado 2026-12-12: aplicado, keycap.spec.ts e hardware.spec.ts importam launchEnv de tests/e2e/fixtures/build.ts.
- TEST-06: xvfb-run -a; upload test-results/playwright-report; cache y4m keyed on catalog.json. — Estado 2026-12-04: pendente, pacote P. Estado 2026-12-12: aplicado, e2e.yml (cache do y4m recusado pela regra sem cache de dependências; o y4m é gerado no global-setup).
- TEST-08: axe.ts extends test from ./app. Docs 05 §5.3/5.5 update fixtures list. — Estado 2026-12-04: pendente, pacote P. Estado 2026-12-12: aplicado, fixtures/axe.ts; 05-test-strategy.md.

## From UI-03b
- TEST-06: visual job --update-snapshots for hardware (62 PNGs). — Estado 2026-12-04: pendente, pacote P. Estado 2026-12-12: aplicado, tests/visual/__screenshots__/hardware (62 imagens).
- UI-10: pt-BR "Automático" overflows 150px knob → use "Auto". — Estado 2026-12-04: aplicado, locales/pt-BR/settings.json:42.
- UI-01 optional: --knob-press-scale/.97, --knob-press-duration/120ms tokens. — Estado 2026-12-04: aplicado (nota de referência), opcional.

## From UI-05
- ACCEPTED: ARCH-07 factory webPreferencesFor devTools: !app.isPackaged (+test) — post-W4 integration. — Estado 2026-12-04: aplicado, src/main/windows/popup.ts:335.
- UI-02: readWindowMaterial(location.search) → <Surface :material>; never window.close() to hide. — Estado 2026-12-04: pendente, pacote K. Estado 2026-12-12: aplicado, App.vue (Surface).
- GAP → new IPC popup.hide (✕/Esc) → assign UI-06. — Estado 2026-12-04: pendente, IPC popup.hide não existe em src/shared/ipc; pacote K. Estado 2026-12-12: aplicado, comando hide em shared/ipc/recording.ts.
- CAP-09/UI-06: getPopup().setState(state) per machine state. — Estado 2026-12-04: pendente, pacote C. Estado 2026-12-12: aplicado, modules/recording.ts.
- UI-08: getPopup().toggle({trayBounds}) on tray click. UI-09: hotkey/second-instance toggle()/show(). — Estado 2026-12-04: aplicado, src/main/tray e src/main/hotkeys.
- UI-10: setLoginItemSettings args ['--hidden'] on Windows. — Estado 2026-12-04: aplicado, src/main/modules/login-item.ts.
- TEST-*: __keyrecTestPopup; setHidesOnBlur(true) before blur tests; KEYREC_LOAD_TEST=1 nightly. — Estado 2026-12-04: aplicado (nota de referência), regras de teste da popup.
- UI-04/UI-11: native material OS corner (~8px) vs Surface 18px radius mismatch. — Estado 2026-12-04: pendente, pacote N. Estado 2026-12-12: aberto, correção feita e ainda não entregue. A conferência anterior não vale: foi num build de teste, que não usa acrylic. No app de verdade o Windows 11 desenhava uma linha de 1 px na cor de destaque, a cunha cinza no canto do painel e um retângulo cinza atrás da pílula. A janela passa a ser transparente, com fundo sólido e sem acrylic nem sombra externa (DESIGN_SPEC 2.9). Gabriel confirmou na tela em 2026-12-12 que a borda e o retângulo cinza sumiram. Falta o E2E completo.
- CAP-14: macOS SCK ignores setContentProtection → pill may appear in recording. — Estado 2026-12-04: pendente, pacote R. Estado 2026-12-12: fase 2 (macOS).
- macOS menu = appMenu+editMenu (deviation, for Cmd+C/V/Q). — Estado 2026-12-04: aplicado (nota de referência), desvio aceito, src/main/windows/platform.ts:178.

## From CAP-06
- ARCH-20: split src/shared/errors.ts (zod schema vs codes/KeyrecError/installRendererErrorForwarding) so renderers avoid zod; then remove src/capture-renderer/errors.ts copy. → post-W4 integration. — Estado 2026-12-04: aplicado, src/shared/errors-core.ts:1 (registro, KeyrecError e encaminhamento sem zod; errors.ts reexporta e guarda os schemas); a cópia do relatório e do encaminhamento saiu de src/capture-renderer/errors.ts (fica só CaptureError e os códigos da página); src/capture-renderer/boot.ts:40 e src/overlay/boot.ts:47 usam installRendererErrorForwarding de errors-core.
- Docs 02-capture line ~119: AbortError. — Estado 2026-12-04: pendente, docs 02-capture; pacote D. Estado 2026-12-12: aplicado, 02-capture.md §8 diz AbortError e isScreenRefusal.
- CAP-09: getCaptureWindow().warmUp(); armDisplayMedia with capture.webContentsId just before prepare; isScreenRefusal(error); stop() complete:false = 5s timeout; A/V file vs sidecar t0 offset 40-60ms unreported → transcript alignment needs it; consider lag detection / process priority. — Estado 2026-12-04: pendente, pacote C. Estado 2026-12-12: parcial, warmUp, arm e parada parcial feitos; o deslocamento t0 entre vídeo e áudio (40 a 60 ms) e a detecção de atraso não existem.
- TEST-02/CAP-09: trackEnded@ms/stopTimeout faults not wired (needs recorder fault command). — Estado 2026-12-04: aplicado, faults trackEnded e stopTimeout em src/main/testing/seams/faults.ts:11-13.
- disable-renderer-backgrounding set app-wide in capture-window init. — Estado 2026-12-04: aplicado, src/main/capture/capture-window-host.ts:46.
- FINDING: video pipeline can lag real time under CPU load (VP9 1564x742@30) → lost tail. Consider lower res/fps or detection (CAP-09/CAP-11). — Estado 2026-12-04: pendente, pacote D. Estado 2026-12-12: parcial, há fps e qualidade, mas nenhuma detecção de atraso do vídeo sob carga nem aviso.
