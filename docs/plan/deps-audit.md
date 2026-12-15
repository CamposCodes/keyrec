# Dependency pin and audit report (ARCH-01)

Date: 2026-11-27 (audit run 23:13 UTC and the following half hour). Amended by DEP-AMEND batch 1 on 2026-11-28 UTC, which is the evening of 2026-11-27 local time (section 12; the audit runs of the amendment are dated in sections 7.1 to 7.4), and by DEP-AMEND batch 2 around noon on 2026-11-28 local time, the post-Wave-2 integration (section 12.4). Task: ARCH-01, the Wave 0 gate. Owner of: `package.json`, `package-lock.json`, `.npmrc`, `.gitignore`, `.gitattributes`, `resources/whisper/VERSION.json`, `resources/ffmpeg/VERSION.json`, this file.

## 1. Result

**Gate: PASS. 0 open advisories.** The table describes the files after DEP-AMEND batch 1; section 12.1 sets the first audit's numbers next to the new ones. DEP-AMEND batch 2 (section 12.4) added project metadata and three scripts and changed no dependency, so the table stands for it as well.

| Check | Command or source | Result |
|---|---|---|
| npm audit | `npm audit --package-lock-only --audit-level=low` on the committed lockfile, and `npm audit --audit-level=low` on a clean install of it (650 installed packages; 696 lockfile entries including other platforms' optional binaries) | found 0 vulnerabilities (exit 0, both) |
| GitHub Advisory Database, every pinned dependency | `gh api /advisories?ecosystem=npm&affects=<pkg>@<pinned>` for the 32 direct dependencies, the 2 override targets and the transitive `axe-core` (35 specs) | 0 advisories affect any pinned version, 0 malware advisories |
| GitHub Advisory Database, whole lockfile | same endpoint over all 673 distinct `name@version` entries | 3 matches, all withdrawn by GitHub (section 7.3), all dev-only; 0 open |
| Registry signatures and provenance | `npm audit signatures` | 650 verified registry signatures, 197 verified attestations |
| Exact pins | script over `package.json` | 34 of 34 version specs are exact: 32 direct dependencies and 2 override targets (the only caret in the file is the `engines` range) |
| Reproducible install | two independent clean `npm ci` runs | byte-identical `node_modules/.package-lock.json`, identical 650-package set (isolated directories; the project's own `node_modules` was re-installed after Wave 2 and gave the same hash, section 12.3) |
| Snyk | not used | Superseded by the 2026-11-27 decision in 00-decisions.md ("npm audit + GitHub Advisories, no Snyk"). The Snyk clause in the backlog row for ARCH-01 does not apply. |

Two transitive advisories (GHSA-3g3m-2fjr-6pw4 in glob, GHSA-g3hv-75wg-m249 in minimatch) were open in the first resolution and are fixed by scoped `overrides` (section 4). Open items that do not block the npm gate are in section 10.

## 2. Method and environment

- Versions came from the live registry (`https://registry.npmjs.org/<pkg>`, full packuments: dist-tags, per-version publish time, peer ranges, engines, provenance), cross-checked against releases.electronjs.org and the GitHub releases of electron, electron-builder, whisper.cpp and BtbN/FFmpeg-Builds, and ffmpeg.org. Nothing was taken from memory or from the planning documents.
- "Latest stable" means the highest non-prerelease version that satisfies every peer range. Exceptions are listed in section 3.
- Tools: node v26.13.0, npm 11.20.0, gh 2.92.0 (authenticated). The GHSA calls send only package names and versions.
- GHSA positive control: the same query for old versions (`electron@35.0.0`: 46 advisories, `vite@6.0.0`: 18, `happy-dom@19.0.0`: 7) returns results, so a zero is meaningful.
- Caveat on the audit machine: its user-level npm config has `strict-ssl=false`, so npm did not verify registry TLS during this run. Package signatures (`npm audit signatures`) are checked independently of TLS. Re-run the same commands on CI, which uses the default, to confirm.

## 3. Direct dependencies

Columns: GHSA is "advisories whose range includes the pinned version / all reviewed advisories ever filed for the package". No advisory ever filed for these packages affects the pinned version (a few historical ones were withdrawn rather than fixed). Role: `dependencies` are the only packages electron-vite externalizes and electron-builder ships in `app.asar` (40 packages including transitive ones, all permissive licences: MIT 32, ISC 2, BlueOak 2, BSD 2, MIT-or-CC0 1, Python-2.0 1). Everything in `devDependencies` is bundled by Vite or is build/test tooling.

### 3.1 Runtime (`dependencies`)

| Package | Pin | Published | Source URL checked | GHSA (affecting pin / all-time) | Status and notes |
|---|---|---|---|---|---|
| `better-sqlite3` | 13.2.0 | 2026-11-14 | [registry.npmjs.org/better-sqlite3](https://registry.npmjs.org/better-sqlite3) | 0 / 0 | Latest. 13.x ships Node-API prebuilds inside the package (win, mac, linux; x64 and arm64; glibc and musl) and bundles SQLite 3.54.1 (read at runtime). Its implicit node-gyp install is denied (section 5). |
| `electron-store` | 12.0.0 | 2026-10-12 | [registry.npmjs.org/electron-store](https://registry.npmjs.org/electron-store) | 0 / 0 | Latest. ESM-only; loads from the CommonJS main through require(esm) (verified in Electron 45.5.0, also packaged). |
| `electron-updater` | 6.8.12 | 2026-10-26 | [registry.npmjs.org/electron-updater](https://registry.npmjs.org/electron-updater) | 0 / 1 | Highest stable and the GitHub "Latest" release. The npm dist-tag `latest` lags at 6.8.11 (`v26` = 6.8.12). Paired with electron-builder 26.18.1. The one historical advisory (Windows signature bypass) was fixed in 6.3.0-alpha.6. |

### 3.2 Build, test and renderer (`devDependencies`)

| Package | Pin | Published | Source URL checked | GHSA (affecting pin / all-time) | Status and notes |
|---|---|---|---|---|---|
| `@axe-core/playwright` | 4.14.1 | 2026-11-24 | [registry.npmjs.org/@axe-core%2Fplaywright](https://registry.npmjs.org/@axe-core%2Fplaywright) | 0 / 0 | Added by DEP-AMEND batch 1 for TEST-08 (axe fixture, 05-test-strategy.md section 10). Latest: the dist-tag `latest` is also the highest stable (the other tags are pre-releases). MPL-2.0 (file-level copyleft; dev tooling that never reaches `app.asar`). Peer `playwright-core >= 1.0.0` is met by the installed 1.65.1 (one copy in the tree); `engines.node >=22.12.0`; ships CommonJS and ESM builds with types. Its one dependency is `axe-core` 4.14.1 (MPL-2.0, no dependencies, published 2026-11-16, 0 / 0 advisories), resolved from the range `~4.14.1` and fixed by the lockfile instead of being pinned in `package.json`. Both packages carry npm provenance (verified, section 7.2). The `prepare` script in its manifest (pnpm) belongs to the source repository and does not run for a registry install. Fresh: published 81 h before the amendment run. |
| `@electron/fuses` | 2.1.3 | 2026-06-29 | [registry.npmjs.org/@electron%2Ffuses](https://registry.npmjs.org/@electron%2Ffuses) | 0 / 0 | Latest. It is 2.x now; the "latest 1.x" in docs/plan/01 is superseded. |
| `@eslint/js` | 10.0.1 | 2026-02-06 | [registry.npmjs.org/@eslint%2Fjs](https://registry.npmjs.org/@eslint%2Fjs) | 0 / 0 | Implied addition (flat config import, ARCH-03). Latest. |
| `@playwright/test` | 1.65.1 | 2026-11-13 | [registry.npmjs.org/@playwright%2Ftest](https://registry.npmjs.org/@playwright%2Ftest) | 0 / 0 | Latest. Used instead of the bare `playwright` package (it re-exports `_electron`). Verified launching the built app on Electron 45.5.0. |
| `@testing-library/vue` | 8.1.0 | 2024-05-18 | [registry.npmjs.org/@testing-library%2Fvue](https://registry.npmjs.org/@testing-library%2Fvue) | 0 / 0 | Latest, though its last release is 2024-05-18. Depends on @testing-library/dom 9.x. |
| `@types/better-sqlite3` | 9.6.0 | 2026-08-01 | [registry.npmjs.org/@types%2Fbetter-sqlite3](https://registry.npmjs.org/@types%2Fbetter-sqlite3) | 0 / 0 | Implied addition (STO-02, strict TS): better-sqlite3 13 ships no types. Compile-tested for basic use only; DefinitelyTyped numbering does not track the library major. |
| `@types/node` | 24.19.4 | 2026-11-25 | [registry.npmjs.org/@types%2Fnode](https://registry.npmjs.org/@types%2Fnode) | 0 / 0 | Implied addition. Held on 24.x to match the Node 24.22.3 embedded in Electron 45.5.0 (latest overall is 26.6.11). Fresh: published 60 h before the audit (no npm provenance). |
| `@vitejs/plugin-vue` | 6.0.11 | 2026-11-12 | [registry.npmjs.org/@vitejs%2Fplugin-vue](https://registry.npmjs.org/@vitejs%2Fplugin-vue) | 0 / 0 | Latest. |
| `@vitest/coverage-v8` | 5.1.2 | 2026-11-25 | [registry.npmjs.org/@vitest%2Fcoverage-v8](https://registry.npmjs.org/@vitest%2Fcoverage-v8) | 0 / 0 | Implied addition (ARCH-04 coverage). Its peer requires exactly the vitest version. Fresh: published 59 h before the audit (npm provenance verified). |
| `@vue/test-utils` | 2.6.0 | 2026-11-15 | [registry.npmjs.org/@vue%2Ftest-utils](https://registry.npmjs.org/@vue%2Ftest-utils) | 0 / 0 | Latest. |
| `@vueuse/motion` | 3.0.3 | 2025-03-10 | [registry.npmjs.org/@vueuse%2Fmotion](https://registry.npmjs.org/@vueuse%2Fmotion) | 0 / 0 | Latest, but upstream is quiet: last release 2025-03-10, last commit 2025-03-11, 50 open issues. Works with Vue 3.5.46 in the smoke test (v-motion directive rendered). Pulls an optional @nuxt/kit. Fallback if it rots: CSS-only springs. |
| `@xstate/vue` | 5.0.2 | 2026-10-19 | [registry.npmjs.org/@xstate%2Fvue](https://registry.npmjs.org/@xstate%2Fvue) | 0 / 0 | Latest. |
| `electron` | 45.5.0 | 2026-11-24 | [registry.npmjs.org/electron](https://registry.npmjs.org/electron) | 0 / 79 | Latest stable (GitHub release v45.5.0, releases.electronjs.org: Chromium 156.0.8078.109, Node 24.22.3). Supersedes the 45.4.1 named in the backlog; docs/plan/01 says to take patch releases within 7 days. Fresh: published 75 h before the audit (no npm provenance). |
| `electron-builder` | 26.18.1 | 2026-10-26 | [registry.npmjs.org/electron-builder](https://registry.npmjs.org/electron-builder) | 0 / 0 | Highest stable. The npm dist-tag `latest` lags at 26.18.0 (`v26` = 26.18.1); GitHub release electron-builder@26.18.1 is not a pre-release. |
| `electron-vite` | 6.0.0 | 2026-10-14 | [registry.npmjs.org/electron-vite](https://registry.npmjs.org/electron-vite) | 0 / 0 | Latest. Peer `vite ^6 \|\| ^7 \|\| ^8`. Depends on rolldown ~1.2, while vite 8.4.0 uses rolldown 1.3, so two rolldown copies are installed (dev only). |
| `eslint` | 10.15.0 | 2026-11-13 | [registry.npmjs.org/eslint](https://registry.npmjs.org/eslint) | 0 / 2 | One release behind the latest (10.16.0, 2026-11-27). DEP-AMEND batch 1: moved from 10.16.0 to the fallback that the first audit named, on the reviewer's recommendation; ARCH-03 verified that it works. Published 14 days before the amendment run, no npm provenance (10.16.0 has none either). The two releases declare the same dependency ranges except `@eslint/config-array` (`^0.23.6` here, `^0.23.7` in 10.16.0). The lockfile keeps `@eslint/config-array` at 0.23.7 (published 2026-11-27 15:31 UTC, 10 h before the amendment audit, provenance verified), which satisfies 10.15.0's range and is also what a fresh install of 10.15.0 resolves. |
| `eslint-plugin-vue` | 10.12.1 | 2026-11-09 | [registry.npmjs.org/eslint-plugin-vue](https://registry.npmjs.org/eslint-plugin-vue) | 0 / 0 | Latest. |
| `jsdom` | 31.0.1 | 2026-11-13 | [registry.npmjs.org/jsdom](https://registry.npmjs.org/jsdom) | 0 / 1 | Implied addition (DOM for the mounted-component smoke test). Latest. Its engines (`^22.22.2 \|\| ^24.15.0 \|\| >=26`) set the root Node floor. Preferred over happy-dom (8 historical advisories). |
| `prettier` | 3.10.1 | 2026-11-12 | [registry.npmjs.org/prettier](https://registry.npmjs.org/prettier) | 0 / 0 | Latest 3.x (4.0 is alpha). |
| `typescript` | 6.0.3 | 2026-04-16 | [registry.npmjs.org/typescript](https://registry.npmjs.org/typescript) | 0 / 0 | HELD at 6.0.3, the latest 6.x. Latest overall is 7.0.2, but typescript-eslint 8.74.0 peers `typescript >=4.8.4 <6.1.0` and npm stops with ERESOLVE (reproduced). Revisit when typescript-eslint supports 7. |
| `typescript-eslint` | 8.74.0 | 2026-11-23 | [registry.npmjs.org/typescript-eslint](https://registry.npmjs.org/typescript-eslint) | 0 / 0 | Implied addition (type-aware lint with `strictTypeChecked`, docs/plan/01 section 8). Fresh: published 102 h before the audit (npm provenance verified). |
| `vite` | 8.4.0 | 2026-11-26 | [registry.npmjs.org/vite](https://registry.npmjs.org/vite) | 0 / 29 | Latest. Adds the optional win32-only addon napi-windows-process-start-time (Vite team, with provenance, no install script). 29 historical advisories, none affecting 8.x at this version. Fresh: published 36 h before the audit (npm provenance verified). |
| `vitest` | 5.1.2 | 2026-11-25 | [registry.npmjs.org/vitest](https://registry.npmjs.org/vitest) | 0 / 3 | Latest. GHSA-82fw-gwwq-j7x9 (path traversal in @vitest/mocker) is fixed from 5.0.0-rc.2. Fresh: published 59 h before the audit (npm provenance verified). |
| `vue` | 3.5.46 | 2026-11-20 | [registry.npmjs.org/vue](https://registry.npmjs.org/vue) | 0 / 1 | Latest. |
| `vue-eslint-parser` | 10.4.2 | 2026-11-06 | [registry.npmjs.org/vue-eslint-parser](https://registry.npmjs.org/vue-eslint-parser) | 0 / 0 | Implied addition: declared peer of eslint-plugin-vue, pinned explicitly instead of letting npm pick it. |
| `vue-i18n` | 11.4.24 | 2026-11-26 | [registry.npmjs.org/vue-i18n](https://registry.npmjs.org/vue-i18n) | 0 / 6 | Latest. GHSA-8rc2-428q-7ww3 is fixed from 11.4.14. Fresh: published 44 h before the audit (npm provenance verified). |
| `vue-tsc` | 3.3.14 | 2026-10-29 | [registry.npmjs.org/vue-tsc](https://registry.npmjs.org/vue-tsc) | 0 / 0 | Implied addition (`typecheck` script for .vue files). |
| `xstate` | 5.33.4 | 2026-11-07 | [registry.npmjs.org/xstate](https://registry.npmjs.org/xstate) | 0 / 0 | Latest. |
| `zod` | 4.6.7 | 2026-10-12 | [registry.npmjs.org/zod](https://registry.npmjs.org/zod) | 0 / 2 | Latest. GHSA-mrhx-c7xc-m3w5 (high, memory exhaustion) is fixed from 4.6.6, so the pin matters. |

### 3.3 Additions beyond the backlog's literal list

The ARCH-01 row names 23 packages (31 were pinned at the Wave 0 gate, 32 are now). The eight extra ones are pinned because a named script or an acceptance criterion in ARCH-02 to ARCH-04 cannot work without them, and the backlog forbids editing `package.json` inside those tasks: `typescript-eslint`, `vue-eslint-parser`, `@eslint/js` (ARCH-03, "eslint + eslint-plugin-vue + TS"), `jsdom`, `@vitest/coverage-v8` (ARCH-04, "mounted-component smoke test and writes coverage"), `vue-tsc`, `@types/node`, `@types/better-sqlite3` (strict TypeScript, ARCH-02 and STO-02). The `typecheck` script is the one script added to the predeclared ten. All are marked "Implied addition" above and can be dropped by editing one file. The 32nd package, `@axe-core/playwright`, is not an implied addition: the backlog names it as the DEP-AMEND of TEST-08 (section 12).

### 3.4 Pins that differ from the planning documents or from "latest"

| Item | Pin | Why |
|---|---|---|
| electron | 45.5.0, not 45.4.1 | 45.5.0 was released 2026-11-24 and is the current stable on both releases.electronjs.org and GitHub. docs/plan/01: take patch releases within 7 days. |
| typescript | 6.0.3, not 7.0.2 | typescript-eslint 8.74.0 peers `<6.1.0`. Reproduced: `npm install` with typescript 7.0.2 fails with ERESOLVE. |
| eslint | 10.15.0, not 10.16.0 | DEP-AMEND batch 1. 10.15.0 is the fallback that the first audit named (10.16.0 was 7 h old and has no provenance); the reviewer recommended it and ARCH-03 verified it. The latest stable is 10.16.0. |
| electron-builder, electron-updater | 26.18.1, 6.8.12 | Their npm `latest` tags are stale (26.18.0, 6.8.11). The newer versions are normal GitHub releases from 2026-10-26. |
| @types/node | 24.19.4, not 26.x | Types should match the runtime in Electron 45 (Node 24.22.3). |
| @fugood/whisper.node | not installed | Fallback only, and not adoptable (section 8.4). |
| `"type"` field | omitted (CommonJS) | In Electron 45.5.0 a sandboxed preload built as ESM fails ("Cannot use import statement outside a module", `window.keyrec` undefined). The CommonJS default works end to end. |

## 4. Transitive advisories fixed by `overrides`

The first resolution reported 10 moderate findings: two vulnerable packages (glob, minimatch) plus the eight packages that depend on them. Both advisories were published 2026-10-30 and are patched only in new majors, so no parent can satisfy them yet.

| Advisory | Vulnerable | Patched | Reached through |
|---|---|---|---|
| GHSA-3g3m-2fjr-6pw4 (glob, post-timeout traversal) | glob >= 9.0.0, <= 14.0.1 | 14.0.2 | @vue/test-utils > js-beautify@2.0.3 > glob@13.0.7 (CLI path only) |
| GHSA-g3hv-75wg-m249 (minimatch, DoS via globparts) | minimatch >= 7.0.0, < 11.0.1 | 11.0.1 | app-builder-lib@26.18.1 (^10.2.5), @electron/universal@2.0.3 (^9.0.3), editorconfig@3.0.2, js-beautify > glob |

`package.json` therefore carries:

```json
"overrides": {
  "glob@>=9.0.0 <=14.0.1": "14.0.6",
  "minimatch@>=7.0.0 <11.0.1": "11.0.9"
}
```

The keys are version selectors, so the old lines that have no advisory and a different, callable CommonJS API (minimatch 3.1.5 and 5.1.9, glob 7.2.3, used by @electron/asar, dir-compare, filelist) are left alone. Both targets are the latest release of their majors. Result: `npm audit` 0 vulnerabilities; `npm ls --all` exit 0.

Safety check for the override: electron-builder 26.18.1 packaged the smoke app with minimatch 11.0.9 (file matching, asar) and the packaged exe ran. `@electron/universal` (macOS universal builds) was not exercised on this Windows machine.

Remove both entries when electron-builder, @electron/universal and @vue/test-utils ship releases that depend on patched versions (Dependabot will surface them).

## 5. Install-script policy

`.npmrc`:

```
save-exact=true
engine-strict=true
ignore-scripts=true
```

`package.json` has `engines` `node ^24.15.0 || >=26.0.0` (jsdom 31's floor; Electron 45.5.0 embeds Node 24.22.3) and `npm >=11.18.0` (`allowScripts` first appears in the npm 11.16.0 release notes; 11.18.0 adds the enforcement-gap fix backport and the `npm install-scripts` command; Node 24.22.3 bundles npm 11.19.1), plus:

```json
"allowScripts": { "better-sqlite3": false, "electron-winstaller": false, "fsevents": false }
```

What was verified, because the documentation and the behaviour differ:

- Electron 45.5.0 has no `postinstall`; `electron/index.js` downloads the binary on first use (checksum-verified by @electron/get; took 38 s here). So docs/plan/01's "ignore-scripts with an allowlist for electron and electron-builder" reduces to "ignore all scripts".
- Without the `better-sqlite3` denial, `npm ci` ran `better-sqlite3@13.2.0 install: node-gyp rebuild` (npm debug log: `info run ... { code: 0 }`), compiling from source although the package ships prebuilds and sets `gypfile: false`. That would need a C++ toolchain on every machine. With the denial nothing runs (0 `info run` lines) and the module loads from `prebuilds/`.
- On npm 11.20.0, `strict-allow-scripts=true` did **not** make `npm ci` fail for an uncovered script (exit 0, warning only). It is therefore not used. The controls that work are the explicit denials and `ignore-scripts=true`.
- Only three packages in the lockfile have an install script: better-sqlite3 (implicit gyp), electron-winstaller (Squirrel.Windows helper, unused: the target is NSIS), fsevents (macOS only, ships a prebuilt binary).
- Side effect of `ignore-scripts=true`: `pre*`/`post*` hooks of `npm run` are skipped. None are defined; do not add any.
- npm 12 blocks dependency scripts unless allowed by `allowScripts`, so the policy is already in the form npm 12 expects.

## 6. Scripts

| Script | Command | Verified |
|---|---|---|
| `dev` | `electron-vite dev` | not run (needs the ARCH-02 scaffold; the build of the same config ran) |
| `build` | `electron-vite build` | built main, preload and renderer (vite 8.4.0, rolldown) for a throwaway Vue + TS app |
| `build:test` | `electron-vite build --mode test` | DEP-AMEND batch 1 (05-test-strategy.md section 5.1). `-m, --mode <mode>` is an option of the electron-vite 6.0.0 CLI (read from its `dist/cli.js`). Not run, because it would rebuild the shared `out/`. Test mode only has an effect where TEST-02 reads the mode (`import.meta.env.MODE === 'test'`). |
| `lint` | `eslint .` | ESLint 10 + typescript-eslint + eslint-plugin-vue load and lint `.vue` and `.ts` (config is ARCH-03's) |
| `lint:fix` | `eslint . --fix` | Optional, added by DEP-AMEND batch 1. Repo-wide: it rewrites every file ESLint can fix, including other tasks' files. While tasks run in parallel use `npx eslint --fix <your files>`. Not run. |
| `format` | `prettier --write .` | Optional, added by DEP-AMEND batch 1. Repo-wide, same caution: use `npx prettier --write <your files>` while tasks run in parallel. Not run. |
| `format:check` | `prettier --check .` | runs |
| `typecheck` | `tsc --noEmit -p tsconfig.node.json && vue-tsc --noEmit -p tsconfig.web.json` | passes under `strict` + `noUncheckedIndexedAccess` (assumes ARCH-02 names its tsconfigs like the electron-vite template) |
| `test` | `vitest run --coverage` | 3 tests pass (@vue/test-utils, @testing-library/vue, jsdom, vue-i18n, @vueuse/motion, @xstate/vue, zod); v8 coverage includes the .vue file |
| `test:integration` | `vitest run --project integration` | DEP-AMEND batch 1 (TEST-01). The `--project` filter was checked on vitest 5.1.2 with a probe config: a defined project runs (exit 0); an undefined one stops with "No projects were found ... The filter matched no projects: integration" (exit 1). That was the state of the repo until TEST-01 added the `integration` project (to `vitest.config.mts`); since then the script runs it (post-Wave-2: 3 files, 40 tests passed, 1 skipped). There is no `--coverage`: `npm test` stays the run with the thresholds. |
| `test:scripts` | `node --test scripts/whisper/build.test.mjs` | DEP-AMEND batch 2 (TRX-04's request). Plain `node:test`, no packages, no network, no compiler. Ran after the post-Wave-2 `npm ci` on Node 26.13.0: 55 tests in 10 suites pass in 1.1 s. The `verify` job of ci.yml runs it as `npm run test:scripts`. |
| `test:fixtures` | `node scripts/test-fixtures/gen-media.mjs` | DEP-AMEND batch 2 (TEST-01's request). Writes the generated fixtures that are missing (the 31 MB bars video is not committed) and checks every generated one against the SHA-256 in `tests/fixtures/catalog.json`: exit 1 on a mismatch. `npm run test:fixtures -- --update` rewrites them and records the new hashes, which is only for a changed generator. Ran: the first run wrote the bars video (31 MB, not committed) and reported the three other generated fixtures `ok`, the second run reported all four `ok`, exit 0 (the video was deleted again afterwards). |
| `e2e` | `npm run build:test && playwright test` | Playwright 1.65.1 launched the built app on Electron 45.5.0: window found, `window.keyrec` present, `window.require` absent (Wave 0, with the former `npm run build` step). DEP-AMEND batch 1 changed the script to build in test mode first (05-test-strategy.md section 5.1); the new text was not run, for the reason given under `build:test`. ARCH-11's `playwright.config.ts` defines the projects: `e2e` everywhere, `visual` on Linux only, `packaged` only when `KEYREC_E2E_EXECUTABLE` is set. |
| `e2e:visual` | `npm run build:test && playwright test --project=visual` | DEP-AMEND batch 1 (TEST-03, TEST-07). Probed with Playwright 1.65.1: an undefined project stops with `Project(s) "visual" not found` (exit 1). By ARCH-11's config the same happens on Windows and macOS, because the `visual` project exists on Linux only (baselines are Linux-only, 05-test-strategy.md section 8). |
| `dist` | `npm run build && electron-builder` | `electron-builder --dir --win` packaged the app; the exe ran (SQLite 3.54.1, electron-store, sandboxed preload, Vue renderer) |
| `verify:package` | `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/verify-package.ts` | DEP-AMEND batch 2 (ARCH-15's request). Checks the unpacked packages in `dist/` against electron-builder.yml and lists what it found; pass a folder to check one, and `-- --allow-missing ffmpeg,whisper` while those binaries are not fetched. Needs `npm run dist` or `electron-builder --dir` first, and exits 2 without a package. Ran on `electron-builder --dir --win --x64` output of this checkout (written to a scratch folder with `-c.directories.output`, after `npm run build`): all 15 checks `ok`, exit 0, with `--allow-missing ffmpeg,whisper`. Its listing shows `resources/licenses/fonts/OFL-dm-mono.txt` and `OFL-sora.txt`. |
| `check:i18n` | `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/check-i18n.ts` | Node's native type stripping runs a TypeScript ESM-style script on Node 26.13.0 and 24.22.3. The flag only silences the "typeless package.json" notice. PKG-03 must use erasable syntax (no enums). |
| `fetch:ffmpeg` | `node scripts/fetch-ffmpeg.mjs` | Written by CAP-02 (section 8.3). Installs the pinned ffmpeg and ffprobe of this machine into `resources/bin/<platform>-<arch>/`; `-- --all`, `-- --check`, `-- --smoke` and `-- --download-only <dir>` are in its `--help`. Ran on 2026-11-28: all four prebuilt targets from local archives, and win32-x64 from the pinned URL (178485301 bytes, 72 s); a wrong archive or file hash stops with exit code 1 and installs nothing. |
| `fetch:whisper` | `node scripts/fetch-whisper.mjs` | **no task owns this file** (TRX-04 builds the binaries but lists only `scripts/whisper/build.*`); the name mirrors the ffmpeg one and must be created by whoever closes that gap |

All verification used a throwaway project in a scratch directory built from these exact files; none of it is in the repository.

## 7. Audit evidence

Sections 7.1 to 7.4 describe the amended files (DEP-AMEND batch 1, section 12). Where a first-audit number differs, it is marked as such.

### 7.1 npm audit (2026-11-28 01:44 UTC, npm 11.20.0)

```
$ npm audit --package-lock-only --audit-level=low
found 0 vulnerabilities
exit code: 0
```

`npm audit --package-lock-only --json` metadata: vulnerabilities info 0, low 0, moderate 0, high 0, critical 0, total 0; dependencies prod 41, dev 656, optional 99, peer 13, total 696 (first audit: dev 654, total 694). The command reads only the lockfile. It ran on an isolated copy that has no `node_modules` (section 12.2); the project's `package-lock.json` is byte-identical to that copy (sha256 `c769115a2a255d898490ee55c65e535d27b28ab8a37813827676b7a47a0c043a`). `npm audit --audit-level=low` on the installed tree of a clean install of the same files (section 7.4) also found 0 vulnerabilities. The first audit (2026-11-27 23:13 UTC, before the amendment) found 0 as well.

### 7.2 npm audit signatures (clean install in an isolated directory, 2026-11-28 about 01:50 UTC)

```
$ npm audit signatures
audited 650 packages in 155s

650 packages have verified registry signatures

197 packages have verified attestations
(use --json --include-attestations to view attestation details)

exit code: 0
```

First audit: 648 signatures and 195 attestations. The two additional attestations belong to `@axe-core/playwright` and `axe-core` (both publish with provenance from GitHub Actions). eslint has registry signatures but no attestation, in 10.15.0 as in 10.16.0.

### 7.3 GitHub Advisory Database

Per pinned dependency, re-run on the amended files (2026-11-28 02:07 to 02:18 UTC; `gh api -X GET advisories -f ecosystem=npm -f affects=<pkg>@<pinned>`, with each returned advisory re-checked against its version range locally; the same call with `affects=<pkg>` gives the all-time count; `-f type=malware` gives the malware count, which is 0 everywhere). The 32 direct dependencies come in `package.json` order, followed by the 2 override targets; `axe-core` is the transitive package that `@axe-core/playwright` pulls in, and follows it. Against the first audit, three specs are new or changed (`@axe-core/playwright@4.14.1`, `axe-core@4.14.1`, `eslint@10.15.0`, which replaces `eslint@10.16.0`); the other 32 have identical counts. Positive controls: `electron@35.0.0` returns 46 advisories, and `@babel/traverse@7.20.0` (a scoped name, like the new package) returns GHSA-67hx-6x53-jw92, so a zero is meaningful for both name forms.

```
better-sqlite3@13.2.0                affecting-pinned=0  all-time=0  malware=0
electron-store@12.0.0                affecting-pinned=0  all-time=0  malware=0
electron-updater@6.8.12              affecting-pinned=0  all-time=1  malware=0
@axe-core/playwright@4.14.1          affecting-pinned=0  all-time=0  malware=0
axe-core@4.14.1                      affecting-pinned=0  all-time=0  malware=0
@electron/fuses@2.1.3                affecting-pinned=0  all-time=0  malware=0
@eslint/js@10.0.1                    affecting-pinned=0  all-time=0  malware=0
@playwright/test@1.65.1              affecting-pinned=0  all-time=0  malware=0
@testing-library/vue@8.1.0           affecting-pinned=0  all-time=0  malware=0
@types/better-sqlite3@9.6.0          affecting-pinned=0  all-time=0  malware=0
@types/node@24.19.4                  affecting-pinned=0  all-time=0  malware=0
@vitejs/plugin-vue@6.0.11            affecting-pinned=0  all-time=0  malware=0
@vitest/coverage-v8@5.1.2            affecting-pinned=0  all-time=0  malware=0
@vue/test-utils@2.6.0                affecting-pinned=0  all-time=0  malware=0
@vueuse/motion@3.0.3                 affecting-pinned=0  all-time=0  malware=0
@xstate/vue@5.0.2                    affecting-pinned=0  all-time=0  malware=0
electron@45.5.0                      affecting-pinned=0  all-time=79  malware=0
electron-builder@26.18.1             affecting-pinned=0  all-time=0  malware=0
electron-vite@6.0.0                  affecting-pinned=0  all-time=0  malware=0
eslint@10.15.0                       affecting-pinned=0  all-time=2  malware=0
eslint-plugin-vue@10.12.1            affecting-pinned=0  all-time=0  malware=0
jsdom@31.0.1                         affecting-pinned=0  all-time=1  malware=0
prettier@3.10.1                      affecting-pinned=0  all-time=0  malware=0
typescript@6.0.3                     affecting-pinned=0  all-time=0  malware=0
typescript-eslint@8.74.0             affecting-pinned=0  all-time=0  malware=0
vite@8.4.0                           affecting-pinned=0  all-time=29  malware=0
vitest@5.1.2                         affecting-pinned=0  all-time=3  malware=0
vue@3.5.46                           affecting-pinned=0  all-time=1  malware=0
vue-eslint-parser@10.4.2             affecting-pinned=0  all-time=0  malware=0
vue-i18n@11.4.24                     affecting-pinned=0  all-time=6  malware=0
vue-tsc@3.3.14                       affecting-pinned=0  all-time=0  malware=0
xstate@5.33.4                        affecting-pinned=0  all-time=0  malware=0
zod@4.6.7                            affecting-pinned=0  all-time=2  malware=0
glob@14.0.6                          affecting-pinned=0  all-time=2  malware=0
minimatch@11.0.9                     affecting-pinned=0  all-time=6  malware=0
```

Whole lockfile (673 distinct `name@version` entries, 34 requests of 20 entries each, 2026-11-28 02:03 to 02:07 UTC, ranges re-evaluated locally with a case-insensitive package-name match): 3 matches, the same three as in the first audit, all withdrawn by GitHub and all dev-only; 0 open. No advisory that the server returned was left unattributed to a lockfile entry (0 of them).

| Package | Advisory | Withdrawn |
|---|---|---|
| cacheable-request@7.0.4 | GHSA-8x6c-cv3v-vp6g (high) | 2023-02-14 |
| picomatch@4.0.7 | GHSA-fc5q-39xc-vjpf (high) | 2026-11-18 |
| sprintf-js@1.1.3 | GHSA-hp3w-g68c-fv3c (medium) | 2026-10-22 |

Only reviewed advisories are queried (the API default); unreviewed NVD imports have no npm package mapping. When re-running, match package names case-insensitively and report advisories that no entry was attributed to: GHSA-6h98-cf9g-vmg2 spells electron as `Electron`, which a case-sensitive match drops (an earlier pass of the scan on 2026-11-28, 01:53 to 02:00 UTC, was case-sensitive and had the same 3 matches).

### 7.4 Reproducibility

Two clean `npm ci` runs from the amended files, each in its own isolated directory (5 min each under network load, exit 0, "found 0 vulnerabilities"): `node_modules/.package-lock.json` sha256 `6d4da10f44965eca21c92eebfaa4615b4103fc92ecca3d63d35dc7cdd5b341dc` in both, 650 installed packages in both, and `package-lock.json` untouched. On the first of these installs, `npm ls --all` exits 0 (only "unmet optional" entries for other platforms' binaries and optional peers), `npm install-scripts ls` prints "No packages with unreviewed install scripts", and the installed versions are eslint 10.15.0, @axe-core/playwright 4.14.1, axe-core 4.14.1, @eslint/config-array 0.23.7 and one `playwright-core` 1.65.1. `npm ls --all --package-lock-only` also exits 0, with no invalid, missing or extraneous entry. `npm ci --dry-run` on an isolated copy exits 0 ("added 650 packages"); that command also verifies that `package.json` and the lockfile are in sync. For the first audit: sha256 `52ee35a339daf0ba6a8a1f0d23bf690f9a9595c43580cc1e9d089f1091c73eef`, 648 packages, 2 min per run.

The project's own `node_modules` was not touched by any of this. The real `npm ci` ran after Wave 2 and is described in section 12.3.

The lockfile (v3, 696 entries) covers all six desktop targets for the native optional packages: @rolldown/binding-* (30 packages), lightningcss (11), fsevents (macOS), napi-windows-process-start-time (Windows). Every `resolved` URL is on registry.npmjs.org and has an `integrity` hash. Only Windows x64 was installed here; macOS and Linux were checked statically.

Deprecation warnings during `npm ci` (not advisories, all transitive): inflight@1.0.6, glob@7.2.3, rimraf@2.6.3 (via @electron/asar and electron-winstaller), lodash.isequal@4.5.0 (via electron-updater), boolean@3.2.0 (via @electron/get > global-agent). The amended install prints the same five.

## 8. Components outside npm

### 8.1 whisper.cpp (details in `resources/whisper/VERSION.json`)

| Item | Value |
|---|---|
| Source | https://github.com/ggml-org/whisper.cpp, GitHub "Latest" release, no newer tag |
| Tag | v1.9.6 (annotated), tag object `00c1630c14fc8fc187aa4c5ae3975d81ac2e6517` |
| Commit | `96ec4d9823e9d0211944172da35f9f29134af990` (2026-11-23, signature verified by GitHub), tree `bf31a3c3535eea85fef3bb7e5b4fee55132dc1c3` |
| Source archive | sha256 `7ab15dc88022d2425ad94dcffd8abbf1b6d7018089b4e48d6b40780738e0b445` (GitHub-generated, convenience check only; the commit is the pin) |
| Binaries | none published for v1.9.6 (0 release assets; the rolling b5907 predates the tag). TRX-04 builds from the commit. |
| Advisories | 0 published repo advisories. NVD lists 5 low/medium local CVEs (status Deferred). The fix for CVE-2026-110810 is an ancestor of v1.9.6 (verified). The fixes for the other four are inferred from closed issues. Open issue #4093 (header fields can abort the loader) remains: load only models whose SHA-256 is pinned, inside a utilityProcess. |

### 8.2 Hugging Face models (pinned commit, also in `resources/whisper/VERSION.json`)

| Item | Value |
|---|---|
| Models repo | `ggerganov/whisper.cpp` at commit `5359861c739e955e79d9a303bcbc70fb988958b1` (2024-10-29, still HEAD of main; the repo has not changed since). `ggml-org/whisper.cpp` does not exist on HF. |
| Coverage | all 21 models listed in docs/plan/03 section 4 (tiny to large-v3-turbo plus the q5_1/q5_0/q8_0 variants) exist at this commit; 33 `ggml-*.bin` files in total |
| Hash source | HF tree API `lfs.oid` (sha256). `HEAD resolve/<commit>/<file>` returns the same value in `X-Linked-ETag` (checked for tiny and base; the files were not downloaded). |
| Spot check | tiny `be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21` (77691713 bytes); base `60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe` (147951465 bytes) |
| VAD repo | `ggml-org/whisper-vad` at commit `9ffd54a1e1ee413ddf265af9913beaf518d1639b` (2025-11-17): silero v5.1.2 and v6.2.0 |

### 8.3 ffmpeg, LGPL build (details in `resources/ffmpeg/VERSION.json`)

**Re-pin of 2026-12-05 (REL-WIN, option C of `docs/qa/ffmpeg-espelho.md`).** The pin is now release `autobuild-2026-11-30-12-45`, the last FFmpeg-Builds release of November 2026, which `util/prunetags.sh` keeps for 24 months (until about 2028-11), so no mirror is needed and `pin.mirrors` stays empty. FFmpeg commit `b19b76de5528db185d0887a931957afbb16d3194` (`n9.1-7-gb19b76de55`: the commit below plus `avcodec/libx265: set has_b_frames`, which this build does not contain, libx265 being disabled), the same build scripts commit, and configure lines that are identical apart from `--extra-version=20261130` (still `--enable-version3`, no `--enable-gpl`, no `--enable-nonfree`). The archive SHA-256 values are copied from the release's own `checksums.sha256` (5712 bytes, sha256 `12562bc1a450a00acd788df0968a0c7178925c2c55f96148fef061206a7a391b`, equal to its GitHub asset digest); the sizes are the GitHub asset sizes. `npm run fetch:ffmpeg` installed and checked all four targets (win32-x64 and win32-arm64 downloaded from the pinned URLs, the Linux ones from the same verified archives), and `--smoke` ran the win32-x64 binaries. The analysis that follows was done on the 2026-11-28 pin and still applies.

| Platform | Archive | Bytes | Archive sha256 | Extracted `ffmpeg` binary |
|---|---|---|---|---|
| win32-x64 | `ffmpeg-n9.1-7-gb19b76de55-win64-lgpl-9.1.zip` | 178485182 | `b6542fbb6d391bab3c52f77210e2403b3804b90241c3099f8497d8f4ca772536` | 138398208 bytes, `4924d3c588793824472614caa2f081bdf59c76bcec7fd9f2943b5a70858f6722` |
| win32-arm64 | `ffmpeg-n9.1-7-gb19b76de55-winarm64-lgpl-9.1.zip` | 126147325 | `9567d114632dff266a5a28af73f2a75aed3f363543f40c67b3286c37c436deb3` | 85872640 bytes, `82f268e3bb841520b57825e9938460883a7368e2825c9f77020e4395f5b2f5ea` |
| linux-x64 | `ffmpeg-n9.1-7-gb19b76de55-linux64-lgpl-9.1.tar.xz` | 58722972 | `bf268ec74d429d326b1aabcce78012d463f383ada0a2d1c438f9343a753cb1d6` | 145953296 bytes, `1d77103db4f2876f9016f76e2ed1a36e75655eefda8e8bcdf003898116b2e341` |
| linux-arm64 | `ffmpeg-n9.1-7-gb19b76de55-linuxarm64-lgpl-9.1.tar.xz` | 50407252 | `73e935cda863b75a3b6d7ff9e4ce69c6a07620de345f6bca4d4a1052ae011f34` | 121894384 bytes, `8e1d3e1433f87cd61afb4bc2c032031a8f229c79645c524eebffe1dfcf533b74` |

Status: **pinned to FFmpeg 9.1** (CAP-02, a DEP-AMEND of 2026-11-28, section 12.5). It replaces the interim 8.1.3 pin of the first audit, as `00-decisions.md` of 2026-11-28 asked ("re-pin to 9.1 in CAP-02 if LGPL builds exist"): FFmpeg 9.1 "Gauss" was released on 2026-11-20, and FFmpeg-Builds published its first LGPL 9.1 builds in `autobuild-2026-11-28-13-45`. The pinned tag is a daily one and is pruned (point 3): mirror it, or re-pin to the month-end snapshot.

Release `autobuild-2026-11-28-13-45` of FFmpeg-Builds/FFmpeg-Builds (BtbN/FFmpeg-Builds became a repository of that organisation in November 2026; GitHub redirects the old URLs), static `lgpl` variant, built by the scripts at commit `c749f2e6531ef8ff4b83c5babe7af739d5243aa6` from FFmpeg commit `b2efecda3dee39d2c66c6600ee2852961a103761` (`n9.1-6-gb2efecda3d`: tag n9.1 plus 6 commits; `release/9.1` still had that head on 2026-11-28). For each archive the locally computed SHA-256 equals both the project's `checksums.sha256` and GitHub's asset digest, and the byte sizes match. The files that ship were extracted twice, by `scripts/fetch-ffmpeg.mjs` and by the system `unzip` and `tar`, with the same SHA-256 each time.

| Platform | Archive | Bytes | Archive sha256 | Extracted `ffmpeg` binary |
|---|---|---|---|---|
| win32-x64 | `ffmpeg-n9.1-6-gb2efecda3d-win64-lgpl-9.1.zip` | 178485301 | `6c8da3e2eb3cd3f9260c54789a555292b69594e08c8198d0c73d8cbac1e75ee2` | 138398208 bytes, `6d90ca5d926ad3c1e9c7d86b40ce780ae771342a49d36ea8d3d1087b5ac9663d` |
| win32-arm64 | `ffmpeg-n9.1-6-gb2efecda3d-winarm64-lgpl-9.1.zip` | 126146632 | `be7ba34600bd1650f7e11fdb6749ce53f3b88350859a2d76b1c3851f6da41287` | 85872640 bytes, `e850a60c687e17f29cca7e8f6116016689b1e9bbab708daf0f5192d6eb1ee1d3` |
| linux-x64 | `ffmpeg-n9.1-6-gb2efecda3d-linux64-lgpl-9.1.tar.xz` | 58707904 | `7f91679d65b5443cf9f2944bebb19a2a386aee8244ee9f5a72d13c8e74508e80` | 145953296 bytes, `b98ec30cfc5035f29660de366cd0af913ca347e5f17acf0ebc2778de8ea01677` |
| linux-arm64 | `ffmpeg-n9.1-6-gb2efecda3d-linuxarm64-lgpl-9.1.tar.xz` | 50415052 | `8e9d939a9519e451495f83197a1c65ac7c374299fbe99849fb6a3bd8f27d9a55` | 121894384 bytes, `86d29c3a5c8b5c4526ad7938a94c77aed740e9f96726029468d90bcf22d407f9` |
| darwin-x64, darwin-arm64 | no prebuilt LGPL binary: build from the official source tarball in CI (the recipe is in the pin, `platforms.darwin-*.buildFromSource`) | | source: ffmpeg-9.1.tar.xz sha256 `1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433` | to be recorded after the first CI build |

The official source tarball ffmpeg-9.1.tar.xz (12557532 bytes, sha256 `1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433`) has a good gpg signature from the FFmpeg release signing key (fingerprint FCF986EA15E6E293A5644F10B4322F04D67658D8, which matches ffmpeg.org/download.html; checked again on 2026-11-28). The licence texts in `licenses/ffmpeg/` are its `COPYING.LGPLv3`, `COPYING.GPLv3` and `LICENSE.md`, byte for byte; `COPYING.LGPLv3` is also the `LICENSE.txt` inside every pinned archive.

Run on 2026-11-28: `ffmpeg -version`, `ffmpeg -L` and `ffprobe -version` of the win32-x64 build (on the Windows 11 audit machine), of the linux-x64 build (in WSL 2, Ubuntu) and of the linux-arm64 build (under QEMU in Docker, Ubuntu 22.04 arm64). All three print `n9.1-6-gb2efecda3d-20261128`, and `-L` prints the LGPL, "either version 3 of the License, or (at your option) any later version". The win32-arm64 build was not run (no such machine): its archive and file hashes, configure line and version string were checked statically. The macOS build does not exist yet. The win32-x64 build was also run from a package made by `electron-builder --dir` of this checkout (`resources/bin/win32-x64/ffmpeg.exe` -version, `npm run fetch:ffmpeg -- --smoke --out <package>/resources/bin`, and `scripts/verify-package.ts` with `--allow-missing whisper`: all checks ok).

Findings:

1. **Licence: LGPL v3 or later, accepted** (`00-decisions.md`, 2026-11-28). The configure line of all eight binaries (read statically from the files, nothing executed) contains `--enable-version3` (with opencore-amr, libaribb24 and gmp, which need it) and has no `--enable-gpl` and no `--enable-nonfree`; x264, x265, xvid, xavs2 and fdk-aac are explicitly disabled. `scripts/fetch-ffmpeg.mjs` enforces it: it refuses a pin that says otherwise, and a binary that contains either flag anywhere or lacks the pinned configure line and version. The licence texts and a source offer ship in `licenses/ffmpeg/` (`NOTICE.txt`). The static binaries link about 60 libraries under their own licences; collecting each library's own notice for the installer is a legal follow-up that has not been done.
2. libopenh264 is linked statically, while docs/plan/02 plans to download Cisco's own binary because Cisco's patent coverage applies only to that binary. CAP-07 should prefer `h264_mf`, `h264_videotoolbox` and `h264_vaapi` for MP4 export. Still open.
3. **Durability:** FFmpeg-Builds' `util/prunetags.sh` (read 2026-11-28) keeps the 14 newest `autobuild-*` tags and the newest tag of each of the last 24 months. The pinned daily tag is deleted once 14 newer tags exist, around 2026-12-12. The plan is in the pin (`durability`): before 2026-12-11 a maintainer runs `node scripts/fetch-ffmpeg.mjs --all --download-only <dir>` and publishes the four verified archives, unchanged, as a release of CamposCodes/keyrec; its download folder goes into `pin.mirrors`, which `fetch-ffmpeg.mjs` tries after the primary URL (any source needs the pinned SHA-256). A re-pin to the 2026-11-30 snapshot (kept for 24 months) is a data change of the same kind. FFmpeg 9.0.3 was released on 2026-11-28 and a 9.1.1 will follow, so this pin is to be renewed from the month-end snapshot.
4. **Security:** ffmpeg.org/security.html (read in full, 178769 bytes, on 2026-11-28) lists fixed vulnerabilities only and has no 9.1 section. All 39 master-side fix commits of its 32 CVEs of 2025 and 2026 are ancestors of the pinned commit (GitHub compare API; the two that are not are the release-branch copies that the page lists alone for CVE-2025-1594, whose master fix `bedfb6eca4` is in the history of the file at the pinned commit). That includes the five CVEs that the page lists under 9.0 and git master only (CVE-2026-12706, -30997, -66038, -70629, -70631), which the interim 8.1.3 pin was not known to have. NVD (CPE `cpe:2.3:a:ffmpeg:ffmpeg`, published 2026-01-01 to 2026-11-28): 154 CVEs; 82 have a fix commit in the pinned source, 18 state a fix in a release up to 9.1, 4 are on the ffmpeg.org page with a verified fix, and 50 are "through 9.0.2" (49) or "through 9.1" (1, the zmq filter) with no fix referenced. By their descriptions those 50 are in decoders, encoders, filters, hardware paths and protocols that KEYREC never runs, and none is in the Matroska/WebM demuxer, the Opus, Vorbis, VP8, VP9 and AV1 decoders, PCM/WAV, the MP4 muxer, the native AAC encoder or the H.264 encoders that CAP-07 uses. ffmpeg reads the files KEYREC wrote and, since the video import (section 8.3.1), one video file the person picks. CAP-07 forces the input format and allows no protocol but `file`.
5. **Archives:** the Windows archives are `.zip`, read by `fetch-ffmpeg.mjs` itself, and the Linux ones `.tar.xz`, which needs the `xz` program (on every Linux runner and in Git for Windows). The installed folder holds only `ffmpeg` and `ffprobe` (86 to 146 MB each; ffplay, docs and presets stay in the archive), so a Windows x64 install was 276 MB on disk. Since 2026-12-12 the package carries `ffmpeg` only (the app never runs `ffprobe`; `electron-builder.yml` filters it out and `verify-package` checks that it is absent), about 138 MB.

#### 8.3.1 Imported videos (the "Import video" feature, 2026-12-14)

The probe, wav16k and compressVp9 jobs of an imported file parse data KEYREC did not write (src/main/ffmpeg/jobs.ts, src/main/import). What bounds it:

1. The demuxer is chosen from the file's first 64 bytes, never from its name (`src/main/import/sniff.ts`: EBML for Matroska and WebM; a `ftyp`, `moov`, `mdat`, `wide`, `free` or `skip` box for ISO BMFF and QuickTime), and forced with `-f`. Anything else (text, an m3u8 playlist, an ffconcat list, a ZIP, an empty file) is refused with `IMP_E_FORMAT` before ffmpeg runs. Every job also passes `-format_whitelist` with that one demuxer (`mov,mp4,m4a,3gp,3g2,mj2` or `matroska,webm`), which refuses every other one, nested demuxers included (hls, concat, image2, dash). The mov demuxer keeps external data references off (`enable_drefs` 0, the default).
2. `-protocol_whitelist file`: no network, no pipe, no device.
3. `-codec_whitelist h264,hevc,vp8,vp9,libdav1d,aac,aac_fixed,mp3float,mp3,opus,vorbis,flac,alac,ac3,ac3_fixed,eac3,pcm_s16le,pcm_s16be,pcm_s24le,pcm_s24be,pcm_f32le,pcm_f32be` (decoder names of the pinned build, `tests/fixtures/ffmpeg/decoders.txt`). Checked against the pinned win32-x64 binary (n9.1-7-gb19b76de55-20261130) on 2026-12-14: a file whose video is mpeg4 prints "Codec (mpeg4) not on whitelist" while libavformat probes the streams, still prints the `Input #0` listing, and exits 127 (`tests/fixtures/ffmpeg/input-listing/mpeg4-not-allowed.txt`). The CLI applies the option where libavformat opens decoders; the decoders the CLI opens itself are bounded by main, which refuses before any decode a stream whose probed codec is not h264, hevc, vp8, vp9 or av1 (video) or aac, mp3, opus, vorbis, flac, alac, ac3, eac3 or PCM (audio), with `IMP_E_CODEC`.
4. The file is probed where it is (to refuse early, without copying it), copied into the library folder, and probed again: every decode after that reads the copy.
5. ffmpeg runs as a child process with the user's rights, no shell, a minimal environment and the 60 s stall watchdog of the service.

Exposure is now **medium**: the mov and matroska demuxers and the decoders above parse untrusted input. NVD was **not** re-checked for these components in this change: that is to be done before a release that ships the import. While imports exist, the pin is renewed from the FFmpeg-Builds month-end snapshot within 30 days of an FFmpeg point release. Not mitigated: ffmpeg is not sandboxed beyond the user's rights.

Speed of the compact copy, measured on 2026-12-14 on the development machine (8 threads, under load), pinned build, `-threads 7`: a synthetic 1080p30 testsrc2 clip of 20 s in H.264 at 6 Mbit/s compacted at 15 fps (0.51 x real time, 39 s). The VP9 copy of that synthetic, noisy clip came out larger than its input, which the 90 % rule of the import drops ("already compact"). A real screen recording is to be measured before the CRF table is tuned.

### 8.4 Fallback whisper Node binding (not a dependency)

`@fugood/whisper.node`: maintained (repo `mybigday/whisper.node`, last push 2026-11-21, MIT; the npm manifest points at a non-existent `whisper-node/whisper.node`). npm tags the pre-release 1.2.0-rc.2 as `latest`; the stable is 1.1.3. 0 GHSA advisories, `npm audit` of its 15-package tree: 0. It has a postinstall script and 15 optional platform packages. **Not adoptable as-is:** 1.1.3 vendors whisper.cpp at "v1.9.3 + 75 commits" (895 commits behind v1.9.6) and 1.2.0-rc.2 vendors 1.9.4, while the plan forbids anything older than v1.9.6.

## 9. Effects on later tasks

- **STO-02 / ARCH-15 (better-sqlite3 13):** the Node-vs-Electron ABI conflict feared in docs/plan/04 is gone. One Node-API binary loaded identically under system Node 26.13.0 (ABI 147) and under Electron 45.5.0's Node 24.22.3 (ABI 150), with FTS5 and WAL working, so Vitest can test the real DB. No postinstall and no electron-rebuild are needed; set `npmRebuild: false`. electron-builder's smart unpack currently ships the whole package (27 MB: prebuilds for all 8 targets plus SQLite sources), so ARCH-15 should unpack only the matching `prebuilds/<platform>-<arch>.node` and exclude `deps` and `src`.
- **ARCH-02:** keep the package CommonJS (section 3.4). With `electron-vite@6.0.0` and defaults, main builds to `out/main/index.js` and preload to `out/preload/index.js`, which matches `"main"`. Vite 8 prints a notice that ESM syntax in a CommonJS-loaded `vitest.config.ts` will stop working with the future native config loader; the cosmetic fix is `.mts` config files.
- **ARCH-05:** run `npm ci`, `npm audit --audit-level=low`, `npm audit signatures` and `npm install-scripts ls`. Use Node 24 (24.22.3 bundles npm 11.19.1). Dependabot `cooldown` or npm's `min-release-age` is advisable, because several pins were only hours or days old when pinned (see the last bullet).
- **ARCH-15:** `package.json` deliberately has no `author` or `license`; set `linux.maintainer` and `copyright` in `electron-builder.yml`, or supply them with a change to `package.json`.
- **ARCH-16:** app-builder-lib 26.18.1 loads hook modules with a plain `import()`/`require` (`out/util/resolve.js`, no ts-node or tsx), so `build/afterPack-fuses.ts` works only through Node's native type stripping, which means erasable TypeScript only. Otherwise a DEP-AMEND (tsx) is needed.
- **TEST-08 (`@axe-core/playwright` 4.14.1):** import it with `import { AxeBuilder } from '@axe-core/playwright'`. It ships CommonJS and ESM builds with types, takes `{ page }` (a Playwright `Page`, which includes an Electron window) and its `withTags` chain works as in 05-test-strategy.md section 10. axe-core 4.14.1 knows all five tags of that section; `wcag22aa` holds one rule (`target-size`). Checked by loading the package and calling the API on an isolated install: no page was scanned and no browser was started.
- **TEST-01, TEST-03 (scripts):** `test:integration` fails until TEST-01 adds the `integration` project to `vitest.config.ts`; `e2e:visual` works on Linux only, because ARCH-11's `playwright.config.ts` defines the `visual` project there only (section 6). `format` and `lint:fix` are repo-wide: while tasks run in parallel use `npx prettier --write <files>` and `npx eslint --fix <files>` on your own files.
- **Pins younger than 7 days at audit time** (re-check at the next audit): vite 8.4.0 (36 h); vue-i18n 11.4.24 (44 h); @vitest/coverage-v8 5.1.2 (59 h); vitest 5.1.2 (59 h); @types/node 24.19.4 (60 h, no provenance); electron 45.5.0 (75 h, no provenance); @axe-core/playwright 4.14.1 (81 h at the amendment run, provenance verified); typescript-eslint 8.74.0 (102 h). The hours are as of the first audit, except for @axe-core/playwright. eslint left this list when it moved to 10.15.0 (14 days old); the one young package left in its tree is the transitive `@eslint/config-array` 0.23.7 (10 h at the amendment audit, provenance verified).

## 10. Not verified, and open items

- macOS ffmpeg binaries are not built (section 8.3), and the ffmpeg pin is on a daily FFmpeg-Builds tag that is pruned around 2026-12-12 until the archives are mirrored or the pin is renewed from the month-end snapshot. The win32-arm64 ffmpeg build was checked statically, not run.
- ffmpeg.org/security.html was read in full on 2026-11-28 (section 8.3). It lists fixed vulnerabilities only, so "affects 9.1" comes from the fix-commit check and from NVD, which is not exact (its ranges end at the newest release tested).
- whisper.cpp: four of the five NVD CVEs are judged fixed from closed issues, not from code review.
- HF model files were not downloaded; their SHA-256 values come from the HF API and the `X-Linked-ETag` header.
- macOS and Linux installs were not run (Windows x64 only). The lockfile coverage of native optional packages was checked statically. `@electron/universal` was not exercised.
- Electron's binary checksum verification ran on Windows x64 only.
- The ESLint check of the first audit used a throwaway config. ESLint 10.15.0 against ARCH-03's real flat config was verified by ARCH-03, as stated in the DEP-AMEND request; it was not re-run here, because the project's `node_modules` held 10.16.0 at the time. The post-Wave-2 `npm ci` installed 10.15.0 and `npm run lint` passes on the whole repository with it (section 12.3).
- `@types/better-sqlite3@9.6.0` was compile-tested for basic use against better-sqlite3 13.2.0.
- The audit machine had `strict-ssl=false` (section 2).
- Pins that were very new when audited (section 9) have had little time for community scrutiny. ESLint was moved from 10.16.0 to the older 10.15.0 by DEP-AMEND batch 1.
- After DEP-AMEND batch 1 the project's `node_modules` held the tree of the first audit (eslint 10.16.0 installed, `@axe-core/playwright` and `axe-core` absent) until `npm ci` was re-run after Wave 2. All checks of the amended files ran on the lockfile or on isolated copies (section 12), so `npm ls` inside the project reported eslint as invalid and the two axe packages as missing. That is over: section 12.3 has the result of the `npm ci` in the project.
- `@axe-core/playwright` was checked for loading and API shape only: no browser was started and no page was scanned (TEST-08 owns that).
- The amendment ran on the same machine as the first audit, so `strict-ssl=false` (section 2) applied again. Package signatures and attestations are verified independently of TLS (section 7.2).
- Licensing decision for ffmpeg (LGPL-3.0+) and the open ffmpeg/whisper.cpp follow-ups are listed in their sections.

## 11. How to re-run

```
npm ci
npm audit --audit-level=low
npm audit signatures
npm install-scripts ls
# GHSA per pinned dependency (repeat for every name@version in package.json):
gh api -X GET advisories -f ecosystem=npm -f affects=electron@45.5.0 -f per_page=100
gh api -X GET advisories -f type=malware -f ecosystem=npm -f affects=electron -f per_page=100
# versions and publish dates:
curl -s https://registry.npmjs.org/electron | node -e "..."   # dist-tags and time[version]
```

Changing any dependency is a DEP-AMEND: edit `package.json`, regenerate the lockfile with `npm install --package-lock-only`, repeat sections 7.1 to 7.4, and update this file. While other tasks use the project's `node_modules`, do the regeneration, `npm audit --package-lock-only` and `npm ci --dry-run` on an isolated copy of `package.json`, `package-lock.json` and `.npmrc`, and copy the lockfile back: section 12.2 explains why `npm install --package-lock-only` must not run inside the project in that situation.

## 12. Amendment log

### 12.1 DEP-AMEND batch 1 (2026-11-28 UTC, the evening of 2026-11-27 local time)

Requested by the coordinator (the eslint change on the reviewer's recommendation) and applied by the ARCH-01 owner. The gate result is unchanged: **PASS, 0 open advisories** on the amended files (sections 7.1 to 7.4). Sections changed in this file: header, 1, 3.2 to 3.4, 6, 7, 9, 10, 11, 12. The electron-vite and jsdom rows of section 3.2 also had `||` inside code spans, which splits a table row into extra cells; the pipes are now escaped (no content change).

| # | Change | Files | Reason |
|---|---|---|---|
| 1 | `eslint` 10.16.0 to 10.15.0 | `package.json`, `package-lock.json` | Reviewer's recommendation; it is the fallback the first audit named (sections 3.2 and 3.4). |
| 2 | `@axe-core/playwright` 4.14.1 added as an exact-pinned devDependency; it brings `axe-core` 4.14.1 | `package.json`, `package-lock.json` | TEST-08, 05-test-strategy.md section 10. |
| 3 | Scripts `build:test`, `test:integration`, `e2e:visual` added; `e2e` is now `npm run build:test && playwright test`; the optional `format` and `lint:fix` added | `package.json` | TEST-01 and 05-test-strategy.md sections 5.1 and 8 (section 6 above). |
| 4 | `.gitignore` and `.gitattributes` created | repository root | Requested in the same batch; neither file existed. |

Lockfile delta (diff of the old and the new `package-lock.json`): `node_modules/@axe-core/playwright` 4.14.1 and `node_modules/axe-core` 4.14.1 are added (both dev, MPL-2.0); the eslint entry moves from 10.16.0 to 10.15.0 (its resolved URL and integrity equal the registry's); eslint's declared range for `@eslint/config-array` changes from `^0.23.7` to `^0.23.6` while the locked version stays 0.23.7; the root entry lists the two changed devDependencies. Nothing else changes. `playwright-core` stays one 1.65.1 copy, which satisfies the new peer. No entry gains an install script, every entry still has an integrity hash and a registry.npmjs.org URL, and `package.json` has no other change: 34 of 34 version specs are exact, and the only `^` is the `engines` range.

| | First audit | After the amendment |
|---|---|---|
| Direct dependencies / exact version specs (with the 2 override targets) | 31 / 33 | 32 / 34 |
| Lockfile entries | 694 | 696 |
| Installed packages after `npm ci` | 648 | 650 |
| Registry signatures / attestations verified | 648 / 195 | 650 / 197 |
| Specs in the per-dependency GHSA check / distinct `name@version` entries in the lockfile GHSA scan | 33 / 671 | 35 / 673 |
| Open advisories | 0 | 0 |

`.gitignore` ignores `node_modules/` at any depth, and `/out/`, `/dist/`, `/release/`, `/coverage/`, `/test-results/` and `/playwright-report/` at the repository root only, in step with `.prettierignore` and `globalIgnores()` in `eslint.config.js`, plus `*.log` and `.DS_Store`. The anchoring keeps a folder with one of those names deeper in the tree (for example `src/**/out`) trackable. `.gitattributes` has `* text=auto eol=lf` and an explicit `binary` for images, fonts, audio and video (including the `.y4m` and `.wav` test fixtures), archives and installers, native code, models and databases, and PDF. Both were tested in a throwaway repository (git 2.51.1, `core.autocrlf=true` globally): 13 build and log paths are ignored and 13 source, config and nested look-alike paths (`src/out`, `tests/e2e/dist`, `scripts/dist`) stay trackable; CRLF text is stored as LF; files matched by `binary` stay byte-identical; an unlisted extension holding ASCII data with CR LF pairs is rewritten, which is the case the explicit list guards against. Not added, because no plan asks for them: `.env*`, `.claude/settings.local.json`, `*.tsbuildinfo` (the scaffold uses `noEmit`).

### 12.2 How the lockfile was regenerated without touching `node_modules`

About 13 tasks were using the project's `node_modules` while this batch ran, so nothing here touched it: its directory and hidden-lockfile timestamps and size were identical before and after the lockfile was installed, and eslint 10.16.0 was still the installed version.

- `npm install --package-lock-only` ran on an isolated copy of `package.json`, `package-lock.json` and `.npmrc` with no `node_modules`. The new lockfile was copied into the project after a check that the project's three files had not changed in the meantime. The same command on a second copy with an empty `node_modules` produced a byte-identical lockfile.
- **Why it must not run inside the project while `node_modules` is shared:** npm 11.20.0 does not leave `node_modules` alone in lock-only mode. In `@npmcli/arborist`, `reify.js` saves `package-lock.json`, then points the tree's save target at `node_modules/.package-lock.json` and saves again; only `--dry-run` skips that second write. Reproduced on the copy with an empty `node_modules`: the command created a hidden lockfile that lists `@axe-core/playwright` and `axe-core` as installed. In the project that would misreport the installed tree. `npm ci --dry-run` is safe in principle (`npm ci` deletes `node_modules` only when `--dry-run` is absent), but it was run on the isolated copy as well.
- `npm audit --package-lock-only`, `npm ls --all --package-lock-only` and `npm ci --dry-run` ran on the same isolated copy, whose lockfile is byte-identical to the project's. Two clean `npm ci` runs, `npm audit signatures`, `npm install-scripts ls` and the load and API checks of the new package ran in two further isolated directories. The GHSA calls send only package names and versions.

### 12.3 What remains

- **Done: `npm ci` in the project after Wave 2** (2026-11-28, 11:58 local time, once, by the integration task, when the other Wave 1 and 2 tasks had finished). `npm ci --no-audit --no-fund` (npm 11.20.0, Node 26.13.0) took 3 min 43 s, exited 0 and added 650 packages. `node_modules/.package-lock.json` has the sha256 `6d4da10f44965eca21c92eebfaa4615b4103fc92ecca3d63d35dc7cdd5b341dc` of both isolated installs (the hidden lockfile has no entry for the root package, so the `license` line of batch 2 does not change it). `npm ls --all` exits 0 and `npm install-scripts ls` prints "No packages with unreviewed install scripts". Run on that tree: `npm audit --audit-level=low` found 0 vulnerabilities and `npm audit signatures` verified 650 registry signatures and 197 attestations. Installed: eslint 10.15.0, `@axe-core/playwright` 4.14.1, `axe-core` 4.14.1, `@eslint/config-array` 0.23.7, one `playwright-core` 1.65.1 and electron 45.5.0. The same five deprecation warnings as in section 7.4 were printed. Electron's package has no postinstall, so the binary was not installed by `npm ci`: the first `require('electron')` unpacked it from the local download cache in 6 s. With this tree `npm run typecheck`, `lint`, `format:check`, `test` (55 files, 1869 tests passed and 6 skipped, the coverage tiers of 05-test-strategy.md section 7 enforced on a local run), `check:i18n`, `test:scripts`, `test:integration`, `build:test` and the Playwright e2e suite (26 tests) pass. The ARCH-05 list in section 9 applies.
- `tests/unit/deps-pinned.test.ts`, the test named in the ARCH-01 row of BACKLOG.md, does not exist, and no backlog row lists it as a file. The pin check of section 1 was run as a script instead (34 of 34 exact).
- `test:integration` works since TEST-01 added the `integration` project to `vitest.config.mts` (section 6). `e2e:visual` still needs the Linux-only `visual` project of ARCH-11's `playwright.config.ts`, so on Windows and macOS it stops with `Project(s) "visual" not found` (section 6).

### 12.4 DEP-AMEND batch 2 (2026-11-28, about noon local time: the post-Wave-2 integration)

Requested by the coordinator and applied by the integration task, which owned `package.json`, `package-lock.json` and this file for the step. It carries the DEP-AMEND requests that Wave 1 and 2 collected (ARCH-15: project metadata and `verify:package`; TRX-04: `test:scripts`; TEST-01: `test:fixtures`) and the project decisions of 2026-11-28 in 00-decisions.md (licence MIT, public repository CamposCodes/keyrec). No dependency is added, removed or changed, and `overrides`, `engines`, `allowScripts` and `.npmrc` are untouched, so the gate result stands: **PASS, 0 open advisories**. The advisory database was asked again after the change (about 12:10 local time): `npm audit --audit-level=low` on the installed tree found 0 vulnerabilities.

| # | Change | Files | Reason |
|---|---|---|---|
| 1 | `license` `"MIT"`, `author` `"CamposCodes"` (a name, no email address), `homepage` `"https://github.com/CamposCodes/keyrec"` and `repository` `{ "type": "git", "url": "https://github.com/CamposCodes/keyrec.git" }` added, after `description` | `package.json` | The decisions of 2026-11-28. electron-builder reads them from here: `author.name` is the company in the Windows version resource and the installer's publisher (it reads the string as `{ name }`; checked with its own `readPackageJson`), `homepage` and `license` go to fpm for the deb and rpm (`--url`, `--license`), and `repository` names the GitHub project. `private: true` stays, so nothing can be published to npm by accident. |
| 2 | Scripts `test:scripts` (`node --test scripts/whisper/build.test.mjs`), `test:fixtures` (`node scripts/test-fixtures/gen-media.mjs`) and `verify:package` (`node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/verify-package.ts`) added | `package.json` | Section 6 has what each one does and how it was run. There are 19 scripts now, 16 before. |
| 3 | `extraMetadata.homepage` and `extraMetadata.author` removed; `extraMetadata.desktopName` stays | `electron-builder.yml` (ARCH-15's file) | They moved to `package.json`. electron-builder merges `extraMetadata` over `package.json`, so a copy left behind would win silently and hide a mistake in the real field. tests/unit/electron-builder-config.test.ts fails if either comes back. Checked on a real `electron-builder --dir` build: the `package.json` inside `app.asar` has the author, licence, homepage, repository and `desktopName`, and the version resource of `KEYREC.exe` has the company `CamposCodes` (it was the placeholder `KEYREC`). |
| 4 | `"license": "MIT"` added to the root entry (`packages[""]`) of the lockfile | `package-lock.json` | npm writes the root package's `license` into the lockfile. `npm install --package-lock-only` on an isolated copy of `package.json`, `package-lock.json` and `.npmrc` (no `node_modules`, so section 12.2 applies) changed that one line and nothing else, and the result was copied back. sha256 of `package-lock.json`: `c769115a2a255d898490ee55c65e535d27b28ab8a37813827676b7a47a0c043a` before, `08fac2f9fd0d04f929e28a5b580688641c7a11cdc743bc4a13eed18e0fe4389e` after. |

The pin check of ci.yml (the `audit` job), run locally on the amended files: 34 of 34 version specs exact, 696 lockfile entries from registry.npmjs.org with sha512 integrity, lockfile v3, and the only `^` in `package.json` is the `engines` range. The `npm ci` of section 12.3 ran on the amended files, which also shows that `package.json` and the lockfile are in step.

### 12.5 DEP-AMEND by CAP-02: ffmpeg re-pinned to 9.1 (2026-11-28)

Applied by the CAP-02 task, on the coordinator's authority ("treat it as a DEP-AMEND you are authorised to apply, with SHA-256 verification"). No npm dependency changed, `package.json`, the lockfile and `.npmrc` are untouched, so sections 1 and 7 stand: **PASS, 0 open advisories**. Section 8.3 has the evidence.

| # | Change | Files | Reason |
|---|---|---|---|
| 1 | The ffmpeg pin moves from 8.1.3 (`autobuild-2026-11-27-12-42`) to 9.1 (`autobuild-2026-11-28-13-45`, `n9.1-6-gb2efecda3d`); status `interim` becomes `pinned`. New in the file: `licenseFiles`, `pin.mirrors`, `pin.buildScripts`, `durability`, `platforms.darwin-*.buildFromSource`, and per platform `archiveLayout.licenseSha256`. | `resources/ffmpeg/VERSION.json` | `00-decisions.md` of 2026-11-28; LGPL 9.1 builds exist since the 13:45 UTC autobuild. |
| 2 | Created: `COPYING.LGPLv3`, `COPYING.GPLv3` and `LICENSE.md` (byte for byte from the official 9.1 tarball, kept byte-exact by a `.gitattributes` in the folder), and `NOTICE.txt` (what is bundled, the configure lines, the hashes, the source offer). | `licenses/ffmpeg/` | CAP-02: ship the licence text. |
| 3 | The capture of the pinned build is renewed: `ffmpeg -version` of the 9.1 win32-x64 build (LF line ends), its entry in the fixture catalog (2421 bytes and a new sha256), and the version banner that `ffprobe-stub.test.ts` spells out (two literals). | `tests/fixtures/ffmpeg/version.txt`, `tests/fixtures/catalog.json`, `tests/unit/stubs/ffprobe-stub.test.ts` | `tests/unit/stubs/ffmpeg-stub.test.ts` holds the capture to the pin ("a new pin means a new capture"). Not renewed, and still valid samples of 8.1.3: `encoders.txt`, `progress.txt`, `probe/*.json`, `media/sample.webm` and `sample.mp4`. |

Still to do outside this file: `.gitignore` needs `/resources/bin/*/` (the fetched binaries are 276 MB per Windows target, and GitHub refuses a file over 100 MB), and the pin has to be mirrored before 2026-12-11 (section 8.3, point 3).
