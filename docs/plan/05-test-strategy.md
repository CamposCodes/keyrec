# KEYREC: Test Strategy

Status: plan, 2026-11-27. Sources: 00-decisions, BACKLOG.md, 01 to 04, deps-audit.md, ../design/prototype/index.html.
Precedence: 00-decisions > BACKLOG.md > this file > 01 to 04. This file builds on **ARCH-04** as it is being implemented (`vitest.config.ts` with the `node` and `renderer` projects, jsdom opt-in by docblock, v8 coverage over `src/**/*.{ts,vue}`, no thresholds yet) and on **ARCH-11** (Playwright `_electron` launch spec). It does not change those tasks' scope. It adds to them.

## 1. Audit findings

### 1.1 What the plans already have

- Pinned tools: vitest 5.1.2, @vitest/coverage-v8 5.1.2, @vue/test-utils 2.6.0, @testing-library/vue 8.1.0, jsdom 31.0.1, @playwright/test 1.65.1 (deps-audit.md).
- Scripts: `test` (`vitest run --coverage`), `e2e` (`npm run build && playwright test`).
- ARCH-04: two Vitest projects (node, renderer/jsdom), colocated tests, coverage without gates. ARCH-11: one launch spec. ARCH-19: launch spec against the packaged build. 01 §8 mentions a 70% target on main and shared. No other numbers exist.
- Good criteria already present: ARCH-06, ARCH-07, ARCH-09, ARCH-12, STO-01, STO-02, STO-03, TRX-05, TRX-08, CAP-03, CAP-09 (100% state coverage), UI-02, UI-03.

### 1.2 Gaps (no comprehensive suite exists)

1. **No suite design.** There is no folder layout beyond `tests/unit` and `tests/e2e`, no fixture corpus, no test data policy, and no owner for shared test helpers.
2. **No fakes for the OS or the binaries.** Nothing defines how E2E gets a media stream, how whisper-cli or ffmpeg are stubbed, how OS permissions are faked, or how disk-full and crashes are injected. Without these, UI-06's "Playwright with mocked capture" cannot be built.
3. **No test seams in main**, and no rule that keeps them out of the production bundle.
4. **No IPC contract suite.** ARCH-06 tests the core, but nothing checks that every domain contract has a schema, a handler and a preload entry.
5. **No coverage gates** and no CI job for E2E on 3 OSes (ARCH-05 runs lint/test/build; ARCH-19 runs only the packaged launch).
6. **Visual regression and accessibility are one late line in UI-11** (W9), compared against Figma only. The HTML prototype is not used as a reference. `@axe-core/playwright` is **not pinned**.
7. **TRX-13 (E2E + perf tests from 03) was dropped** in consolidation without being merged anywhere.
8. **No flake policy.**

### 1.3 Tasks with no required automated test, or only vague or manual ones

| Task | Problem in current AC |
|---|---|
| ARCH-02 | "opens an empty Vue window": manual |
| ARCH-03 | Lint only (acceptable; tooling task) |
| ARCH-05 | "Matrix green" (acceptable; it is CI itself) |
| DES-01 | External Figma artifact (no automated test possible; exempt) |
| TRX-04 | `--help` smoke only; no output-format check |
| ARCH-08 | "CSP present", "no inline scripts": no named test |
| ARCH-10 | No test named |
| ARCH-15 | Build succeeds only |
| ARCH-20 | "Log rotates", "redaction": no test named |
| UI-01 | "No hard-coded colors", "switch with OS": no test named |
| PKG-03 | "Runtime switching works": vague |
| CAP-01 | "Manual check on Win, mac, X11, Wayland" |
| CAP-02 | CI-level only (acceptable) |
| CAP-05 | "yield a stream": no test kind |
| CAP-06 | Measured on a real 10-min run; no automated test |
| CAP-07 | ffprobe checks with no named test file |
| CAP-08 | "Correct on mixed-DPI": manual |
| CAP-10 | CPU % on a reference machine only |
| CAP-11, CAP-12 | Behaviour stated, test kind not |
| CAP-13, CAP-14 | Manual matrix (acceptable as QA, but no automated counterpart) |
| UI-04 | "Drag works", "without jank": manual |
| UI-05 | "Manual matrix" |
| UI-08 | "Icon reflects state": no test |
| UI-09 | No test named |
| UI-10, UI-07, TRX-11 | Behaviour stated, test kind not |
| TRX-07 | No test named |
| TRX-10 | "Queue and cancel tests" (fine), progress latency has no harness |
| TRX-12 | No test named |
| PKG-06 | No test named for "no install while recording" |
| PKG-07 | Manual |
| ARCH-16, ARCH-17, PKG-08 | CI/packaged (acceptable) |

Section 15 describes the amendments. BACKLOG.md now carries them.

## 2. Test pyramid

| Layer | Runner | Env | What | Target share of tests | Where |
|---|---|---|---|---|---|
| Unit | Vitest `node` project | Node | pure logic: machine, parsers, schemas, sanitizers, exporters, manifest, downloader with fake HTTP | ~60% | colocated `src/**/x.test.ts` (ARCH-04 rule), cross-cutting in `tests/unit/**` |
| Component | Vitest `renderer` project | jsdom | `.vue` components and composables with mocked `window.keyrec` | ~20% | colocated `src/renderer/**/x.test.ts`, shared in `tests/component/**` |
| Integration | Vitest `integration` project (new) | Node, real fs in tmp dirs, real child processes against stub binaries, real better-sqlite3 | services wired together: CaptureService + ChunkWriter + FfmpegService(stub), TranscriptionService + worker(stub), Library + reconcile, IPC router + handlers | ~12% | `tests/integration/**` |
| IPC contract | Vitest `node` | Node | every domain in `src/shared/ipc/*.ts` (section 6) | auto | `tests/contract/**` |
| E2E | Playwright `_electron` | built app in test mode | user flows, scenario matrix (section 4) | ~6% | `tests/e2e/**` |
| Visual | Playwright `_electron` + Chromium | built app + prototype | per state × theme screenshots | per state | `tests/visual/**` |
| Accessibility | Playwright + @axe-core/playwright | built app | per state × theme | per state | `tests/e2e/a11y/**` |
| Packaged | Playwright `_electron` with `executablePath` | installed build | launch, record mock, update | few | `tests/e2e/packaged/**` (ARCH-19, PKG-08) |
| Perf | Vitest bench + Playwright | reference HW / nightly | RTF, meter fps, crop CPU, pop-up resize time | nightly | `tests/perf/**` |

## 3. Folder layout

```
tests/
  unit/                      ARCH-04 (exists): smoke + cross-cutting units (security/, ARCH-18)
  component/                 shared component tests and helpers
    helpers/mountWithApp.ts  mounts with i18n (en|pt-BR), theme, mocked keyrec bridge
    helpers/fakeKeyrec.ts    typed fake of window.keyrec generated from the contract
  integration/               service-level tests (real fs/sqlite/child processes)
    helpers/tmpdir.ts        per-test temp root, auto-removed
  contract/                  IPC contract suite (globs src/shared/ipc/*.ts)
  e2e/
    fixtures/                Playwright fixtures (section 5)
      app.ts                 launchApp, userData, env, test-mode handle
      media.ts               fake-device flags + fixture files
      stubs.ts               whisper/ffmpeg stub selection and modes
      permissions.ts         fake permission states
      faults.ts              fault injection (ENOSPC, crash, track ended)
      axe.ts                 axe builder with KEYREC rules
    launch.spec.ts           ARCH-11 (exists in plan)
    recording/*.spec.ts      TEST-10
    transcription/*.spec.ts  TEST-09
    app/*.spec.ts            settings, hotkeys, tray, i18n, updates (TEST-11)
    a11y/*.spec.ts           UI-11 per-state checks using fixtures/axe.ts
    packaged/*.spec.ts       ARCH-19, PKG-08
  visual/
    prototype.spec.ts        captures reference images from the prototype (TEST-07)
    app-states.spec.ts       app screenshots per state × theme (UI-11)
    __screenshots__/         committed baselines, linux only
  fixtures/                  test data corpus (section 10)
    media/  whisper/  ffmpeg/  settings/  library/  models/  i18n/
    bin/whisper-cli-stub.mjs, bin/ffmpeg-stub.mjs
  perf/
scripts/test-fixtures/       generators for the media corpus (deterministic)
src/main/testing/            test seams, compiled only in test mode (section 5.2)
```

**Vitest config.** ARCH-04 owns `vitest.config.ts` until W1 closes. TEST-01 then extends it: adds an `integration` project (`tests/integration/**`, `tests/contract/**`, node env, `pool: 'forks'`, `testTimeout: 30000`), adds `tests/component/**` to the `renderer` include, and adds thresholds (section 7). It does not change the existing two projects' semantics.

## 4. Scenario matrix

Columns: **L** = layer where the scenario is asserted (U unit, C component, I integration, E E2E, V visual, A axe). Every E row runs in light and dark unless marked. IDs are referenced by TEST tasks.

### 4.1 Recording state machine (CAP-09): every transition

Unit tests cover 100% of states **and transitions**: they walk the machine definition and fail if a declared transition has no test. E2E covers the user-visible path of each row.

| ID | From → To (event) | L | Assertions |
|---|---|---|---|
| SM-01 | boot → permissions (first run, missing perms) | U E | Permissions view 360×440 |
| SM-02 | boot → idle (perms ok) | U E | Idle 360×220 |
| SM-03 | permissions → idle (granted via polling) | U E | Polling stops (fake clock) |
| SM-04 | permissions → error (denied, user continues) | U E | Error copy, deep link IPC called (mac) |
| SM-05 | idle → sourceSelect | U E | 360×428, thumbnails from fake sources |
| SM-06 | sourceSelect → idle (Esc / back) | U E | |
| SM-07 | sourceSelect → regionSelect | U E | overlay windows = display count, pop-up hidden |
| SM-08 | regionSelect → sourceSelect (Enter, `regionConfirmed`); the start from sourceSelect records the kept region | U E | region stored in physical px, even dims; nothing starts on Enter |
| SM-09 | regionSelect → sourceSelect (Esc) | U E | overlays closed |
| SM-10 | idle/sourceSelect → countdown (start, hotkey or button) | U E | streams acquired **before** countdown |
| SM-11 | countdown → idle (Esc cancel) | U E | streams released, no files left |
| SM-12 | countdown → recording | U E | pill 248×48 top-center, REC pulse, timer |
| SM-13 | countdown → error (stream acquisition fails) | U E | `CAP_E_*` shown, back to idle offered |
| SM-14 | recording → paused | U E | pause interval recorded, timer frozen |
| SM-15 | paused → recording | U E | timer resumes, pause map has 1 entry |
| SM-16 | recording/paused → stopping (stop) | U E | flush |
| SM-17 | stopping → finalizing | U I | remux + wav16k jobs queued |
| SM-18 | stopping → finalizing after 5 s timeout | U I | timeout path, partial flagged |
| SM-19 | finalizing → transcribing | U I E | event carries video + WAV paths |
| SM-20 | finalizing → done (transcription disabled) | U E | |
| SM-21 | transcribing → done | U I E | canned segments rendered in TranscriptView |
| SM-22 | transcribing → done (cancelled by user) | U I E | tree killed < 3 s, recording kept |
| SM-23 | transcribing → error (whisper crash / bad JSON / model missing) | U I E | `TRX_E_*` code, retry offered |
| SM-24 | recording → stopping (track ended / OS stop sharing) | U E | clean end, file playable |
| SM-25 | recording → paused (system suspend) | U | auto-pause |
| SM-26 | recording → error (ENOSPC) | U I E | `error_disk`, recoverable, partial kept |
| SM-27 | recording → stopping (low disk graceful stop) | U I E | warning toast first, then stop |
| SM-28 | finalizing → error (ffmpeg fails) | U I E | `CAP_E_*`, recover job offered |
| SM-29 | error → idle (dismiss) | U E | |
| SM-30 | any idle-like → settings → back (history) | U E | returns to previous state |
| SM-31 | recording/paused + settings event | U E | **blocked**, no transition |
| SM-32 | done → idle (new recording) | U E | |
| SM-33 | hotkey events in every state (start/stop, pause, marker, show/hide) | U E | ignored where not valid |
| SM-34 | renderer reload in any state | E | renderer re-mirrors main snapshot (UI-02) |

### 4.2 Failure and recovery

| ID | Scenario | L | How |
|---|---|---|---|
| FR-01 | Permission denied: screen (mac), mic (all) | U E | `permissions` fixture: `screen=denied` |
| FR-02 | Permission revoked mid-recording | E | fault `trackEnded` |
| FR-03 | Disk full at chunk N | I E | fault `enospc@chunk:N` |
| FR-04 | Low disk preflight refuses start | U E | fault `statfs:free=50MB` |
| FR-05 | Crash mid-recording, relaunch, recover prompt | E | `electronApp.process().kill('SIGKILL')`, relaunch same userData; recovered duration ≥ elapsed − 2 s (ffprobe stub reports from manifest) |
| FR-06 | Crash recovery declined / discard | E | partial moved to trash |
| FR-07 | Corrupt settings file | I E | fixture `settings/corrupt.json`, backup created, defaults load |
| FR-08 | Corrupt / missing library DB file entry | I | reconcile marks missing |
| FR-09 | utilityProcess crash during transcription | I E | stub mode `crash` |
| FR-10 | Quit during transcription | E | cancel-all, no orphan process (pid check) |
| FR-11 | Second instance launched | E | focuses first, no second window |
| FR-12 | Renderer error forwarded to log | I | ARCH-20 |
| FR-13 | Microphone disconnected mid-recording: warning toast under the pill (Jornada 12), recording goes on with the system audio | U E | fault `micEnded` |

### 4.3 Pop-up states × themes (visual + axe + i18n)

Every state below gets: a visual baseline in light and dark (V), an axe scan in light and dark (A), and a pt-BR render with an overflow check (no element's scrollWidth > clientWidth for text nodes; the one exception is a value of any length, a device name or a path, which is cut with an ellipsis and marked `data-overflow="ellipsis"`) (E).

idle · sourceSelect (screen tab, window tab, audio rows) · regionSelect overlay · countdown (3, 2, 1) · recording pill · paused pill · processing (determinate, indeterminate) · done (with transcript, empty transcript, search active) · settings (each section scrolled into view) · permissions (mac rows, Win/Linux model pick) · error (disk, permission, transcription) · toast (info, error) · recovery prompt · model manager (not downloaded, downloading, resumable, checksum failed, installed). Reduced-motion and forced-colors variants are taken for idle, recording pill and done.

### 4.4 Other functional areas

| ID | Area | Scenarios | L |
|---|---|---|---|
| HK-01..06 | Hotkeys | defaults registered; work while window hidden; conflict surfaced in settings; rebinding persists; unregistered on quit; invalid combo rejected | U I E (OS-level global shortcut press is not synthesizable from Playwright; E2E drives the HotkeyManager through the test seam `hotkeys.trigger(id)`, unit tests cover registration with a mocked `globalShortcut`) |
| TR-01..05 | Tray | icon per state (idle/recording/transcribing), menu items enabled per state, menu click sends machine event, recent 5 from library, rebuild on language change | U (mocked `Tray`/`Menu`) + E via seam `tray.snapshot()` |
| ST-01..05 | Settings persistence | every field survives restart (relaunch same userData); invalid value rejected by IPC; migration v0→v1; output dir change; theme override | U I E |
| MD-01..07 | Models | list; download progress ≤ 4 Hz; kill and resume; ETag change restarts; **checksum mismatch deletes file and shows error**; disk-full during download; delete model | U I E (local HTTP fixture server serving `tests/fixtures/models/fake-tiny.bin` with Range/ETag) |
| EX-01..05 | Exporters | SRT, VTT, TXT, MD golden files incl. pt-BR diacritics and long lines; export dialog writes file to chosen dir (dialog stubbed via seam) | U E |
| I18N-01..04 | i18n | runtime switch en↔pt-BR updates pop-up, tray and native menus; missing key fails `check:i18n`; no raw keys rendered (E2E scans DOM for `/^[a-z]+(\.[a-zA-Z]+)+$/` text); date/duration formatting per locale | U E |
| UPD-01..03 | Updater | no install while recording (machine state); tampered yml rejected; channel switch | U I (packaged part is PKG-08) |
| SEC-01..19 | Security | 01 §4 items (ARCH-18) + E2E: `window.require` absent, navigation denied, `window.open` denied | U E |
| LIB-01..03 | Library | FTS search returns hit; reveal/open restricted to roots; trash | I E |
| IMP-01..10 | Video import | from the Library and the tray; dialog closed; not a video; long video compacted; cancel while compacting; compact copy failed; disk too small; open, reveal and trash; already in the library; axe while importing and compacting | U I E (`tests/e2e/import`, `tests/integration/import`) |

## 5. Playwright `_electron` harness

### 5.1 Test-mode build

E2E runs against `out/` built with `electron-vite build --mode test` (new script `build:test`, **DEP-AMEND** of package.json scripts). `e2e` becomes `npm run build:test && playwright test`. The compile-time guard is `import.meta.env.MODE === 'test'`: Vite replaces `MODE` with the mode of the build, so a production build reads `"production" === "test"` and the bundler drops what the condition guards. (There is no `KEYREC_TEST` variable, at compile time or at run time.) Production builds dead-code-eliminate everything under `src/main/testing/`, which is only ever imported inside such a condition (`src/main/modules/testing.ts`). A unit test (TEST-02) greps the production `out/main/**/*.js` and fails if any seam marker string (`__KEYREC_TEST_SEAM__`) is present. Packaged E2E (ARCH-19, PKG-08) runs the real production build with no seams, so it covers only what needs no fakes.

### 5.2 Test seams (`src/main/testing/*`, TEST-02)

Activated only when compiled in test mode **and** `KEYREC_TEST_CONFIG` env points to a JSON file. Each seam is a thin injection point owned by TEST-02. Feature tasks expose an interface (for example the binary resolver accepts an override) and do not import test code.

| Seam | Effect |
|---|---|
| `binaries` | whisper-cli and ffmpeg/ffprobe resolve to `{ command: process.execPath, args: [stubPath], env: { ELECTRON_RUN_AS_NODE: '1', STUB_MODE } }`. This works on all 3 OSes without `.cmd` shims or a shell. |
| `permissions` | `systemPreferences.getMediaAccessStatus` and the screen check return configured values; transitions over time (`denied` then `granted` after N polls) |
| `sources` | `desktopCapturer.getSources` returns 2 fake screens + 3 windows with fixture thumbnails; the display-media handler answers with the fake video capture device |
| `faults` | `enospc@chunk:N`, `statfs:free=<bytes>`, `trackEnded@ms`, `ffmpegFail:<job>`, `stopTimeout` |
| `clock` | fake timers for countdown and polling (`speed` multiplier) |
| `dialogs` | `dialog.showSaveDialog`/`showOpenDialog` return a path inside the test tmp dir |
| `shell` | `shell.openExternal`/`openPath`/`showItemInFolder` are recorded, not executed |
| `hotkeys`, `tray` | `trigger(id)` and `snapshot()` exposed through `electronApp.evaluate` on a `globalThis.__keyrecTest` object |
| `network` | model download base URL points at the fixture HTTP server; all other egress denied |

### 5.3 Fixtures (`tests/e2e/fixtures/*`, TEST-03)

```ts
// shape only; implementation is TEST-03
type KeyrecFixtures = {
  userDataDir: string            // fresh mkdtemp per test; kept on failure as an artifact
  testConfig: TestConfig         // overridable per test via test.use({ testConfig: {...} })
  app: ElectronApplication       // _electron.launch({ args: ['out/main/index.js', `--user-data-dir=${userDataDir}`, ...mediaFlags], env })
  popup: Page                    // first window, waits for `data-state` attribute on <body>
  relaunch: () => Promise<{ app, popup }>  // same userDataDir (crash recovery, persistence)
  machine: { state(): Promise<string>; waitFor(s: string): Promise<void> } // reads main actor via evaluate
  stubs: { whisper(mode), ffmpeg(mode), calls(): Promise<StubCall[]> }
  checkAccessibility: (page: Page) => Promise<void> // extend fixtures/app via fixtures/axe
}
```

- **App launch:** `--user-data-dir` per test (also sets `app.setPath('userData')` in test mode so electron-store, SQLite and logs are isolated). `env: { KEYREC_TEST_CONFIG, LANG/LC_ALL per locale, ELECTRON_ENABLE_LOGGING: '1' }`. Main console and stderr are attached to the report.
- **Fake media:** Chromium switches are appended **by main in test mode** (Playwright `args` reach Electron's command line, but `app.commandLine.appendSwitch` before `ready` is more reliable): `use-fake-device-for-media-stream`, `use-fake-ui-for-media-stream`, `use-file-for-fake-audio-capture=tests/fixtures/media/tone-1k-minus20dbfs-48k.wav`, `use-file-for-fake-video-capture=tests/fixtures/media/bars-640x360-30.y4m`. The meter can be asserted (−20 dBFS ± 1 dB) and the video is deterministic. System-audio loopback is not fakeable; the loopback branch is unit-tested with mocked capabilities and left to CAP-14 manual cells.
- **Stubbed whisper-cli** (`tests/fixtures/bin/whisper-cli-stub.mjs`): parses the real arg list from 03 §3, writes the canned JSON from `tests/fixtures/whisper/<lang>.json` to the `-oj` path, prints progress lines in the exact pinned v1.9.6 format (captured fixture), exits 0. Modes: `ok`, `slow` (progress over 5 s, for cancel), `crash` (exit 139 mid-way), `badjson`, `hang` (ignores SIGTERM; tests tree kill), `noModel`. It records argv to `calls.jsonl` so tests assert the args.
- **Stubbed ffmpeg/ffprobe** (`ffmpeg-stub.mjs`): modes `ok` (copies the fixture output for the job: remux → `fixtures/media/sample.webm`, wav16k → `fixtures/media/speech-16k-mono.wav`, exportMp4 → `sample.mp4`), `fail:<job>`, `slow`, `progress`. It prints the real `-progress pipe:1` key=value format. For the video import it also has the `probe` job (it prints the `Input #0` listing of the pinned build from `fixtures/ffmpeg/input-listing/`, chosen by `STUB_PROBE_LISTING` or the input's extension, with `STUB_PROBE_DURATION_US` and `STUB_PROBE_BITRATE_KBPS` rewriting its duration and bitrate) and the `compressVp9` job (a WebM of `STUB_COMPRESS_RATIO` times the input's size, 0.25 by default). Integration tests for CAP-07 also run the **real** pinned ffmpeg (fetched by `fetch:ffmpeg`) in a separate `@real-binary` tag, nightly and on CAP-07 changes.
- **Mocked permissions:** `test.use({ testConfig: { permissions: { screen: 'denied', mic: 'granted' } } })`.

### 5.4 Selectors and waits

- Views expose `data-testid` and the body carries `data-state=<machine state>` and `data-theme`. Roles and accessible names come first (`getByRole`), `data-testid` second, CSS never.
- No `waitForTimeout`. Use `expect.poll`, `machine.waitFor`, and auto-waiting assertions. Animations: test mode sets `prefers-reduced-motion: reduce` by default (`page.emulateMedia`), except in the motion-specific specs.
- Window bounds assertions use `BrowserWindow.getBounds()` via `app.evaluate` against the size table, ±1 px.

### 5.5 Playwright config

`playwright.config.ts` (ARCH-11 owns; TEST-03 amends): projects `e2e` (tests/e2e excluding packaged), `visual` (tests/visual, linux only), `packaged`. `workers: 1` on mac (window focus), `2` elsewhere; `fullyParallel: false` inside a file. `retries: process.env.CI ? 2 : 0`. `trace: 'retain-on-failure'`, `video: 'retain-on-failure'`, `screenshot: 'only-on-failure'`. `timeout: 60_000`, `expect.timeout: 10_000`.

## 6. IPC contract tests (TEST-05)

`tests/contract/ipc.contract.test.ts` globs `src/shared/ipc/*.ts` (same glob as ARCH-06), so a new domain is tested automatically. Each domain file exports, next to its contract, a `samples` object: `{ [channel]: { valid: unknown[], invalid: unknown[] } }`. For every channel the suite asserts:

1. request and response schemas exist and are zod schemas;
2. every `valid` sample parses and every `invalid` sample fails (a channel with no invalid sample fails the suite);
3. a handler exists in `src/main/ipc/handlers/<domain>.ts` for every invoke channel, and no handler exists without a contract;
4. the generated preload (ARCH-12) exposes exactly the contract channels under `window.keyrec`, nothing more (snapshot of the key tree);
5. the router rejects a call from a foreign sender frame and logs `IPC_E_SENDER`;
6. the response the handler returns for a valid sample parses against the response schema (handlers run with their services faked).

Event channels (main → renderer, such as the machine snapshot and progress) are checked the same way against their payload schemas. The E2E launch spec also asserts the `window.keyrec` key tree in the real app.

## 7. Coverage thresholds

Vitest v8 coverage with per-glob thresholds (`coverage.thresholds` with glob keys). They are enabled by TEST-01 once the matching code exists; a glob with no files is skipped rather than failing.

| Glob | Lines | Branches | Functions |
|---|---|---|---|
| `src/shared/machine/**` | 100 | 100 | 100 |
| `src/shared/ipc/**`, `src/shared/transcription/export/**`, `src/main/security/**` | 95 | 90 | 95 |
| `src/shared/**` (rest) | 90 | 85 | 90 |
| `src/main/**` | 80 | 75 | 80 |
| `src/renderer/**`, `src/capture-renderer/**`, `src/overlay/**` | 75 | 70 | 75 |
| global | 80 | 75 | 80 |

Excluded: `src/main/testing/**`, `src/main/index.ts`, `src/renderer/main.ts`, generated preload, `*.d.ts`. Coverage never decreases on a PR by more than 0.5 percentage points (CI compares lcov against the base branch artifact). E2E coverage is not merged into these numbers; the scenario matrix IDs are the E2E coverage measure (each spec is tagged with its IDs, and `scripts/test/scenario-coverage.ts` fails if a matrix ID has no spec).

## 8. CI

- **ci.yml (ARCH-05, unchanged owner):** lint, typecheck, `npm test` (unit + component + integration + contract, with thresholds), build, `check:i18n`, audit, on windows-latest, macos-latest, ubuntu-latest.
- **e2e.yml (TEST-06, new file):** after build in test mode. Matrix `windows-latest`, `macos-latest` (arm64), `ubuntu-latest` (`xvfb-run -a --server-args="-screen 0 1920x1080x24"`). Runs project `e2e`. Ubuntu also runs `visual` (baselines are linux-only for determinism; fonts are bundled locally per UI-01, so rendering does not depend on system fonts) and the a11y specs. Uploads `playwright-report/`, traces, kept `userData` dirs and main logs on failure. Actions pinned by SHA, `permissions: contents: read`.
- **nightly.yml (TEST-06):** `@real-binary` integration (real ffmpeg, real whisper-cli tiny model on CPU, model download from HF with checksum), perf suite, repeat-each=5 flake hunt on the E2E suite.
- **Required checks for merge:** ci (3 OS) and e2e (3 OS). Visual diffs on PRs post the diff image as an artifact; updating baselines needs `npx playwright test --project=visual --update-snapshots` run in the linux CI job (workflow_dispatch input `update-snapshots`) so baselines are never produced on a dev machine.

## 9. Visual regression

Two layers:

1. **Prototype reference (TEST-07).** `tests/visual/prototype.spec.ts` opens `docs/design/prototype/index.html` in Playwright Chromium (`file://`), sets the theme through its `[data-theme]` buttons, and clones each `[data-screen]` (idle, sources, countdown, recording, paused, processing, done, settings, permissions) at the DESIGN_SPEC sizes. It saves them as reference PNGs under `tests/visual/reference/<theme>/<screen>.png` (committed). Rendering the prototype is the source of truth until DES-01 Figma frames exist; the Figma comparison in UI-11 stays.
2. **App states (UI-11, uses TEST-07 helpers).** For each state × theme from 4.3, the app is driven into the state with fixtures and the pop-up page is captured with `expect(page).toHaveScreenshot(\`${state}-${theme}.png\`, { animations: 'disabled', caret: 'hide', mask: [timer, thumbnails] , maxDiffPixelRatio: 0.002 })`. This is the regression baseline. A second, looser assertion compares the app capture against the prototype reference with `maxDiffPixelRatio: 0.03` (parity check; vibrancy is off in test mode, so the solid fallback is compared). Parity failures are reviewed by a human; regression failures block.

Determinism rules: `deviceScaleFactor` fixed (`--force-device-scale-factor=1`), vibrancy/acrylic disabled in test mode, fake clock frozen at 00:42 for timers, fixture thumbnails, fonts bundled, `--disable-gpu-compositing` off but `--font-render-hinting=none` set on linux.

## 10. Accessibility (TEST-08, DEP-AMEND)

**DEP-AMEND:** add `@axe-core/playwright` (exact version, audited with npm audit + GHSA per 00-decisions) as a devDependency, via ARCH-01's files. `tests/e2e/fixtures/axe.ts` builds `new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa'])`, excludes nothing by default, and fails on `serious` and `critical` impacts. Every state × theme from 4.3 is scanned (UI-11 owns the specs; each view task adds its own view's scan). Keyboard-only flows (Tab order, focus ring visible, Esc behaviour, arrow keys in keycap groups and menus) are asserted with Playwright keyboard input. Screen-reader runs (VoiceOver/NVDA) stay manual in UI-11.

## 11. Performance tests

`tests/perf/` (TEST-09 and nightly): meter emits ≤ 20 Hz and the LevelMeter renders ≥ 28 fps (Performance API in the renderer); pop-up resize animation completes in 360 ms ± 60; IPC progress latency < 1 s; whisper RTF on reference hardware (tiny, base) recorded as an artifact and compared to 03 §6 targets with a 20% tolerance. Perf results are trend-tracked, not required checks, except the < 1 s progress latency.

## 12. Flake policy

- A test that passes only on retry is marked **flaky** in the report. The e2e job posts the list. Any flaky test opens (or updates) an issue labelled `flaky` automatically.
- Quarantine: tag `@quarantine` + issue link in the title; quarantined tests run but do not gate. Maximum 14 days, after which the test is fixed or deleted (owner of the task that wrote it). At most 3 quarantined tests at a time; a fourth blocks merges until one is resolved.
- Banned: `waitForTimeout`, real network outside the fixture server, real OS global shortcuts, wall-clock assertions without the fake clock, shared userData between tests.
- Nightly `--repeat-each=5` on the E2E suite; a test failing ≥ 1/15 runs across the 3 OSes is treated as flaky.

## 13. Test data

| Fixture | Content | Source |
|---|---|---|
| `media/tone-1k-minus20dbfs-48k.wav` | 10 s, 1 kHz sine at −20 dBFS, 48 kHz mono | generated by `scripts/test-fixtures/gen-media.mjs` (pure JS, deterministic) |
| `media/speech-16k-mono.wav` | 5 s of public-domain or self-recorded speech (en), 16 kHz s16le | committed, license noted in `tests/fixtures/README` (the only README allowed) |
| `media/bars-640x360-30.y4m` | 3 s colour bars + frame counter, y4m | generated |
| `media/sample.webm`, `sample.mp4`, `truncated.webm` | 3 s, and a webm cut mid-cluster | generated once with the pinned ffmpeg, committed with SHA-256 |
| `whisper/en.json`, `pt-BR.json`, `empty.json`, `long.json` | canned whisper JSON in the pinned v1.9.6 output shape (incl. diacritics, 300 segments) | captured from a real run, committed |
| `whisper/progress-v1.9.6.txt` | real stderr progress lines | captured from TRX-04 artifacts |
| `ffmpeg/progress.txt` | `-progress` output | captured |
| `media/import-speech.mp4`, `.mov` (rotated 90), `.mkv` (VP9 10 bit, two Opus tracks), `import-video-only.mp4` | the videos of the import, 11 s with the speech of `speech-16k-mono.wav` | generated with the pinned ffmpeg, commands in `catalog.json` |
| `media/not-a-video.mp4`, `playlist-trap.mp4`, `concat-trap.mkv` | a text file, an m3u8 playlist and an ffconcat list named as videos | handwritten |
| `ffmpeg/input-listing/*.txt`, `ffmpeg/decoders.txt` | the `Input #0` listings and `ffmpeg -decoders` of the pinned build, also for a codec refused by `-codec_whitelist` | captured |
| `settings/v0.json`, `corrupt.json`, `full.json` | migration and corruption cases | handwritten |
| `library/seed.sql` | 20 recordings + transcripts for FTS | handwritten |
| `models/fake-tiny.bin` + manifest | 1 MiB random bytes with known SHA-256; a `bad-sha` manifest variant | generated |

Total committed fixtures stay under 5 MB. Large inputs are generated in CI. No personal data and no real user recordings.

## 14. Rules for feature tasks

1. Every task's AC names at least one automated test of a concrete kind (section 15 lists the amendments).
2. Colocated unit/component tests are owned by the feature task. Shared helpers under `tests/` belong to TEST tasks; feature tasks add fixtures under `tests/fixtures/<feature>/` they own.
3. Every new IPC domain ships `samples` for the contract suite.
4. Every new view ships its `data-state` hook, its E2E path, an axe scan and visual baselines in both themes.
5. Every error code in `src/shared/errors.ts` must be raised by at least one test (`scripts/test/error-code-coverage.ts`, TEST-06).

## 15. Amendments made to BACKLOG.md

BACKLOG.md acceptance criteria were extended (the original criteria are kept; the test requirement is appended in a **Test:** clause). In-flight W1 tasks (ARCH-02, 03, 04, 05, TRX-04) received appended test criteria only. New tasks TEST-01 to TEST-11 were added and placed in waves.
