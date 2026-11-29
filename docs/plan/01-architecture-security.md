# KEYREC: Architecture, Security and Dependency Baseline

Status: plan, 2026-11-27. Scope: process model, IPC, hardening, packaging and signing, tooling, CI. Capture, transcription and export details live in sibling plan docs.

## 1. Dependency baseline (pinned, exact versions, no `^` or `~`)

Verification status:
- **Verified on the web on 2026-11-27:** Electron 45.4.1 is the latest stable release (Nov 19, 2026; Chromium 156, Node 24.22.x). Sources: [releases.electronjs.org](https://releases.electronjs.org/), [endoflife.date/electron](https://endoflife.date/electron).
- **Not verified:** every other version below is a placeholder that must be resolved and recorded by **ARCH-01**. In the same task, run `npm audit --audit-level=low`, check GitHub Security Advisories (`gh api /advisories?ecosystem=npm&affects=<pkg>`) and Snyk (`npx snyk test`), and commit the results to `docs/plan/deps-audit.md`. Any open advisory blocks the pin.

| Package | Pin | Role | Why |
|---|---|---|---|
| electron | 45.4.1 | runtime | Latest stable. Electron supports the latest 3 majors (45, 44, 43). Policy: stay on N or N-1 and take patch releases within 7 days. |
| electron-builder | resolve at ARCH-01 (latest 26.x) | packaging, signing, notarization, update metadata | One tool for NSIS, DMG, AppImage and deb, with built-in notarization and Azure Trusted Signing. Chosen over Forge for simpler cross-OS config and mature ASAR integrity. |
| @electron/fuses | latest 1.x | fuse flipping in an afterPack hook | Official tool |
| electron-vite | latest stable | Vite configs for main, preload and renderer | One config for all 3 targets |
| vite | latest 7.x stable | bundler | Exact version only |
| typescript | latest 5.x stable | `strict`, `noUncheckedIndexedAccess` | |
| svelte | latest 5.x | UI | **Svelte over React:** the UI is a small floating pop-up. Svelte has no runtime VDOM, ships a smaller bundle and starts faster, and runes handle state without an extra library. That means fewer deps and less attack surface. |
| @sveltejs/vite-plugin-svelte | matching | Svelte plugin for Vite | |
| zod | latest stable | runtime validation of every IPC payload | Only runtime dependency besides Electron |
| electron-updater | match electron-builder | updates (optional, phase 2) | Signed feeds only |
| vitest | latest stable | unit tests | |
| @playwright/test | latest 1.x | E2E via `_electron.launch` | |
| eslint + typescript-eslint + eslint-plugin-svelte | latest 9.x, flat config | lint | |
| prettier + prettier-plugin-svelte | latest 3.x | format | |

Supply-chain rules:
- Commit `package-lock.json` and install with `npm ci`. Set `save-exact=true` and `engine-strict=true` in `.npmrc`. Set `ignore-scripts=true` and allowlist only the `electron` and `electron-builder` postinstall scripts.
- Add Dependabot (npm and github-actions, weekly) and pin GitHub Actions by commit SHA.
- Run `npm audit signatures` in CI (provenance). Reject new deps unless they come with a written justification.
- whisper.cpp ships as a prebuilt native binary (see the transcription plan). Verify it by SHA-256, sign it with the app, and run it in a utility process.

## 2. Process model

```
Main (Node, privileged)          app lifecycle, windows, tray, global shortcut, permissions,
                                 file system writes, IPC router, spawns utility processes
 |- Preload (sandboxed)          contextBridge exposes only the typed window.keyrec API
 |   `- Renderer (Svelte)        UI only. No Node access, no remote content.
 |- UtilityProcess "transcriber" runs whisper.cpp, streams progress over a MessagePort
 `- UtilityProcess "muxer"       audio mixing and conversion, export writers
```
- Capture runs in the renderer (`getDisplayMedia` and `getUserMedia` with MediaRecorder). Main approves sources through `session.setDisplayMediaRequestHandler`. Chunks stream to main over a MessagePort and are written to the app temp folder.
- Heavy CPU work never runs in main. Utility processes run with `serviceName` set and talk to main through `MessageChannelMain`.
- Windows: a frameless, always-on-top pop-up and an optional settings window. Both get their `webPreferences` from the same hardened factory.

## 3. Typed IPC contract

- One source of truth, `src/shared/ipc/contract.ts`, maps each channel to `{ request: ZodSchema, response: ZodSchema }`. It also lists the event channels from main to renderer.
- Use only `ipcRenderer.invoke` and `ipcMain.handle`. Never use `send` for request/response, and never expose `ipcRenderer` itself.
- Main validates every payload with zod and checks `event.senderFrame.url` against the app origin (`app://keyrec`, or the dev URL in development).
- Preload builds `window.keyrec` from the contract through a generic helper. The renderer's types derive from the same contract.
- Namespaces: `recording.*`, `sources.*`, `transcribe.*`, `export.*`, `settings.*`, `permissions.*`, `app.*`.
- The renderer never sends arbitrary file paths. Main opens the file dialogs and returns opaque ids.

## 4. Security checklist (mapped to the official Electron checklist)

| # | Control | Decision |
|---|---|---|
| 1 | Load only secure, local content | Serve the renderer from a custom `app://` protocol via `protocol.handle`, with path-traversal checks. No `file://`, and no remote content in production. |
| 2-3 | nodeIntegration off, contextIsolation on | Hard-coded in the window factory and asserted by a test |
| 4 | Sandbox | `sandbox: true` on every renderer, plus `app.enableSandbox()` |
| 5 | Permission handlers | `setPermissionRequestHandler` and `setPermissionCheckHandler` allow only `media` and `display-capture` from the app origin and deny everything else. `setDevicePermissionHandler` denies everything. |
| 6 | webSecurity | Never disabled |
| 7 | CSP | Sent as a response header from the protocol handler: `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob: mediastream:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`. Development adds only the Vite websocket origin. |
| 8-10 | No `allowRunningInsecureContent`, experimental features or `enableBlinkFeatures` | Asserted in tests |
| 11 | `<webview>` | Not used. `will-attach-webview` calls preventDefault. |
| 12 | Navigation | `will-navigate` and `will-redirect` are denied unless the target is the app origin |
| 13 | New windows | `setWindowOpenHandler` returns `deny`. External links open through `shell.openExternal` after an https allowlist check. |
| 14 | `shell.openExternal` / `openPath` | `openExternal` only for vetted https URLs. `openPath` only for files KEYREC wrote itself. |
| 15 | Current Electron | Take patch releases within 7 days |
| 16 | Validate IPC senders | See section 3 |
| 17 | Custom protocol instead of file:// | Yes |
| 18 | Fuses | See below |
| 19 | Never expose ipcRenderer | Yes |

**Fuses:** flip these nine in the electron-builder `afterPack` hook (`build/afterPack-fuses.ts`, ARCH-16) with `@electron/fuses`, with `strictlyRequireAllFuses` so that a fuse a newer Electron adds fails the build instead of staying at its default, and read them back. CI checks every finished package with `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON build/afterPack-fuses.ts --check <app> --profile release` (`npx @electron/fuses read` lists the same states but compares nothing):
`RunAsNode=false`, `EnableCookieEncryption=true`, `EnableNodeOptionsEnvironmentVariable=false`, `EnableNodeCliInspectArguments=false`, `EnableEmbeddedAsarIntegrityValidation=true`, `OnlyLoadAppFromAsar=true`, `LoadBrowserProcessSpecificV8Snapshot=false`, `GrantFileProtocolExtraPrivileges=false`, and `WasmTrapHandlers=true`. The ninth is Electron's own default and came after this plan: it is about WebAssembly speed, and it is set so that every fuse has a stated value.

**Fuse profiles** (`KEYREC_FUSE_PROFILE`). `release` is the default, the list above, and the only profile a user may receive. `e2e` is the same list with one difference, `EnableNodeCliInspectArguments=true`: Playwright starts Electron with `--inspect=0` and waits for the debugger line, so with that fuse off the launch times out and the packaged E2E pipeline (ARCH-19) could not run. Every other fuse stays locked in it, the ASAR integrity pair included, so the tampered-asar test runs against a build that enforces it. The hook refuses `e2e` on a tag and with `forceCodeSigning`, which is how a release is built, and release pipelines run `--check --profile release` on every artifact, which fails if the inspector fuse is on. With `RunAsNode` off, a packaged KEYREC ignores `ELECTRON_RUN_AS_NODE` and `child_process.fork` from main cannot work: utility processes use `utilityProcess.fork` (ARCH-13), and the test stubs that run as `process.execPath` with `ELECTRON_RUN_AS_NODE` belong to unpackaged Electron only.

**ASAR integrity:** electron-builder writes the integrity hash, and the fuse enforces it on macOS and Windows. Use `asarUnpack` only for the whisper binary, and check its SHA-256 every time it loads.

**Privacy:** everything is processed locally. There is no telemetry by default, and crash reports go only to a local file. Recordings are saved in a folder the user chooses, and temp chunks are deleted on exit. Optional at-rest encryption is planned for phase 2.

## 5. OS permission model

- **macOS:**
  - Add `NSMicrophoneUsageDescription` and `NSCameraUsageDescription` to Info.plist.
  - Check access with `systemPreferences.getMediaAccessStatus` and request it with `askForMediaAccess('microphone')`.
  - Screen Recording (TCC) cannot be requested in code, so the app opens System Settings through a deep link.
  - System audio uses loopback through `getDisplayMedia` where the Electron and macOS versions support it, otherwise a documented virtual-device fallback.
  - Hardened runtime entitlements: `com.apple.security.device.audio-input`, plus `cs.allow-jit` only if V8 needs it. No `disable-library-validation` unless the whisper binary requires it, and then only with the same Team ID.
- **Windows:** check the microphone privacy setting. System audio comes from `getDisplayMedia` loopback.
- **Linux:** screen capture goes through the PipeWire portal, and system audio comes from PipeWire or PulseAudio monitor sources.
- **In the app:** a single `permissions.status()` IPC call drives an onboarding checklist.

## 6. Code signing and distribution

- **macOS:** Developer ID Application certificate and hardened runtime. Notarize with `notarytool` through electron-builder, with the API key held in CI secrets, then staple. Build arm64 and x64 DMGs, or one universal DMG.
- **Windows:** Azure Trusted Signing (preferred) or an EV certificate stored on an HSM. Sign the app, the installer and the whisper binary, all with timestamps.
- **Linux:** AppImage and deb, with a GPG-signed SHA256SUMS file.
- **Releases:** publish checksums and a provenance attestation created with `actions/attest-build-provenance`.

## 7. Project structure

```
keyrec/
  electron.vite.config.ts  electron-builder.yml  tsconfig.*.json  eslint.config.js  .prettierrc  .npmrc
  build/        icons, entitlements.mac.plist, afterPack-fuses.ts
  src/
    main/       index.ts, windows/ (factory.ts, popup.ts),
                security/ (protocol.ts, csp.ts, permissions.ts, navigation.ts),
                ipc/ (router.ts, handlers/*), services/ (recording, storage, settings, permissions),
                utility/spawn.ts
    preload/    index.ts, bridge.ts
    renderer/   index.html, main.ts, App.svelte, lib/, components/, stores/
    utility/    transcriber/index.ts, muxer/index.ts
    shared/     ipc/contract.ts, ipc/types.ts, constants.ts
  tests/        unit/ (Vitest), e2e/ (Playwright)
  .github/      workflows/ci.yml, workflows/release.yml, dependabot.yml
  docs/plan/
```

## 8. Tooling

- npm scripts:
  - `lint`: ESLint flat config with typescript-eslint `strictTypeChecked` and the svelte plugin
  - `format:check`: Prettier
  - `typecheck`: `tsc --noEmit` for each project, plus `svelte-check`
  - `test`: Vitest with v8 coverage, at least 70% on main and shared
  - `test:e2e`: Playwright `_electron`, run against the packaged app in CI
- A security test suite asserts the webPreferences, the CSP header, permission denials, rejection of foreign IPC senders and the fuse state.
- Optional: a one-off Electronegativity audit (run once, not added as a dependency).

## 9. CI (GitHub Actions)

- **`ci.yml`** runs on PRs and on main.
  - Matrix: `windows-latest`, `macos-latest` (arm64), `ubuntu-latest`. Node is pinned to Electron's Node major (24).
  - Steps: `npm ci`, `npm audit signatures`, `npm audit --audit-level=high`, lint, typecheck, unit tests, build, unsigned package, Playwright E2E (Linux under `xvfb-run`), fuse check.
- **`release.yml`** runs on `v*` tags. It signs and notarizes per OS, uploads the artifacts, attests provenance and drafts a release.
- **Hardening:**
  - Default to `permissions: contents: read`.
  - Pin all actions by commit SHA.
  - Keep secrets only in a protected `release` environment with required reviewers.
  - Optionally add `step-security/harden-runner`.

## 10. TASK BREAKDOWN

Sizes: S is up to half a day, M is 1 to 2 days. A task is done only when lint, typecheck and tests pass.

### Wave 0
| ID | Goal | Files | Deps | Acceptance | Size |
|---|---|---|---|---|---|
| ARCH-01 | Resolve and pin exact versions, then run the audit | package.json, package-lock.json, .npmrc, docs/plan/deps-audit.md | none | All deps pinned exact. npm audit, GHSA and Snyk report 0 issues, recorded with the date. | S |

### Wave 1 (parallel, after ARCH-01)
| ID | Goal | Files | Deps | Acceptance | Size |
|---|---|---|---|---|---|
| ARCH-02 | Scaffold electron-vite with Svelte and TS strict | electron.vite.config.ts, tsconfig.*, src/*/index.ts, src/renderer/App.svelte | 01 | `npm run dev` opens an empty window on all 3 OSes | S |
| ARCH-03 | Lint and format tooling | eslint.config.js, .prettierrc, .editorconfig | 01 | `lint` and `format:check` pass | S |
| ARCH-04 | Vitest setup | vitest.config.ts, tests/unit/smoke.test.ts | 01 | `npm test` runs and writes coverage | S |
| ARCH-05 | CI workflow (3-OS matrix) and Dependabot | .github/workflows/ci.yml, .github/dependabot.yml | 01 | Matrix green, actions SHA-pinned, least-privilege permissions | S |

### Wave 2 (parallel, after ARCH-02)
| ID | Goal | Files | Deps | Acceptance | Size |
|---|---|---|---|---|---|
| ARCH-06 | Typed IPC contract and router with zod and sender validation | src/shared/ipc/*, src/main/ipc/router.ts | 02 | Unit tests show invalid payloads and foreign senders rejected | M |
| ARCH-07 | Hardened window factory and pop-up window | src/main/windows/* | 02 | Tests assert every webPreference. Window is frameless and always on top. | S |
| ARCH-08 | `app://` protocol and CSP header | src/main/security/protocol.ts, csp.ts | 02 | Path traversal is blocked. The CSP header is present. The build has no inline scripts. | M |
| ARCH-09 | Navigation, window-open, webview and openExternal guards | src/main/security/navigation.ts | 02 | Tests show external navigation and pop-ups denied | S |
| ARCH-10 | Session permission and display-media handlers | src/main/security/permissions.ts | 02 | Only media and display-capture are allowed, and only from the app origin | S |
| ARCH-11 | Playwright Electron E2E harness | playwright.config.ts, tests/e2e/launch.spec.ts | 02 | The app launches, and the test checks the window and the shape of `window.keyrec` | S |

### Wave 3 (parallel)
| ID | Goal | Files | Deps | Acceptance | Size |
|---|---|---|---|---|---|
| ARCH-12 | Preload bridge generated from the contract | src/preload/*, src/renderer/types/keyrec.d.ts | 06 | The renderer is fully typed. A test confirms ipcRenderer is not exposed. | S |
| ARCH-13 | Utility process spawner with a MessagePort channel | src/main/utility/spawn.ts, src/utility/transcriber/index.ts (stub) | 06 | A ping/progress round-trip test passes. A crash is reported and the process restarts. | M |
| ARCH-14 | OS permission service and `permissions.*` IPC | src/main/services/permissions.ts, src/main/ipc/handlers/permissions.ts | 06, 10 | Correct status on each OS. The macOS deep link opens System Settings. | M |
| ARCH-15 | electron-builder config, entitlements, asarUnpack | electron-builder.yml, build/entitlements.mac.plist | 02 | Unsigned packages build on all 3 OSes | M |

### Wave 4 (parallel)
| ID | Goal | Files | Deps | Acceptance | Size |
|---|---|---|---|---|---|
| ARCH-16 | Fuses in afterPack, plus ASAR integrity | build/afterPack-fuses.ts | 15 | In CI, `fuses read` matches section 4. A tampered asar fails to launch on mac and win. | S |
| ARCH-17 | Release workflow: sign, notarize, attest | .github/workflows/release.yml | 05, 15 | A dry-run tag produces signed, notarized and attested artifacts | M |
| ARCH-18 | Security regression test suite | tests/unit/security/* | 07, 08, 09, 10, 12 | Tests cover checklist items 1-19 | S |
| ARCH-19 | Packaged-app E2E in CI | .github/workflows/ci.yml, tests/e2e/* | 05, 11, 15 | E2E runs against the packaged build on all 3 OSes | S |

**Notes:**
- Critical path: ARCH-01 -> 02 -> 06 -> 13.
- Before ARCH-17, a human must set up the signing secrets: the Apple notarization API key and Azure Trusted Signing.
- ARCH-05 and ARCH-19 both edit `ci.yml`, so they never run at the same time. ARCH-19 starts only after ARCH-05 is merged.
