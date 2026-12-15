> Arquivo: AGENT-BRIEF em inglês antes da limpeza de 2026-12-15 (inclui regras de ondas paralelas já encerradas). Vigente: `../AGENT-BRIEF.md`.

# KEYREC agent brief (read first)

Project root: E:\CAMPOS-DEV\06-PRO-IDEIAS\REC. Electron 45.5.0 + Vue 3.5 + TypeScript strict. Tooling: electron-vite 6, Vitest 5, Playwright 1.65.

Read, in order:
1. docs/plan/00-decisions.md (the user's decisions override everything else)
2. docs/plan/BACKLOG.md: your task's row (files, dependencies, acceptance criteria incl. the "Test:" clause) and the file-ownership rules
3. docs/plan/ANDAMENTO.md: current state, execution plan and which terminal owns which files
4. docs/plan/CHANGE-REQUESTS.md: notes addressed to your task ID
5. docs/plan/05-test-strategy.md: the test conventions
6. docs/plan/deps-audit.md: the pinned versions
7. docs/plan/01-04 and docs/design/DESIGN_SPEC.md for detail, as relevant

## Product scope (decisions of 2026-12-04)
- v1 ships for Windows only. macOS and Linux are a second phase; manual QA on Mac and Linux is out of v1.
- Linux has no system audio capture in v1 (option disabled and explained in the UI).
- No code signing (Apple or Windows, including the macOS whisper binaries) and no Ed25519 key. SmartScreen and Gatekeeper warnings are accepted; release notes explain how to open the app. Do not add signing or key work.
- The repository `CamposCodes/keyrec` stays private. Updates are manual: collaborators download the GitHub Release. Auto-update (PKG-06) is future work, not current; do not build or wire an updater.
- External links open only `github.com`.
- FFmpeg is LGPL-3.0+ only: never `--enable-gpl` or `--enable-nonfree`.
- whisper binaries: only the user triggers the `whisper-build` workflow, and only the user commits `resources/whisper/binaries.json`. Never generate or hand-edit it.
- Design lives only in `docs/design/` (see CLAUDE.md for the change order). No Figma.

## Hard rules
- Touch ONLY the files your task owns. Many agents run in parallel.
- NEVER edit package.json, package-lock.json or .npmrc. Report any change you need there as a "DEP-AMEND request".
- To change another task's file, report a "CHANGE REQUEST" instead of editing it.
- Verify APIs against the CURRENT official docs for the pinned versions.
- Your files must pass `npm run typecheck`, `npm run lint`, `npm run format:check` and `npm test`. Run them.
- Every acceptance criterion needs evidence: command output or tests.
- Git: no commits, pushes, branches or stashes unless your brief explicitly allows a local commit of named files. Leave changes in the working tree.
- Do not run `npm ci` or `npm install`: node_modules is already installed. If something is missing, report it as a DEP-AMEND request.
- Do NOT run `npm run format` or `npm run lint:fix` (they are repo-wide). Use `npx prettier --write <your files>` and `npx eslint --fix <your files>`.
- Scratch files: use ONLY `<scratchpad>/<YOUR-TASK-ID>/`. Never write or delete generic names in the shared scratchpad root. Clean up temporary probe files.
- Private coverage dir: `--coverage.reportsDirectory=coverage-<TASK-ID>` (delete it after).
- Running Playwright locally: pass `--output=<scratch>/<TASK-ID>/pw` and set `PLAYWRIGHT_HTML_REPORT=<scratch>/<TASK-ID>/report`.

## Electron probes
- Scratch Electron probes MUST NOT pop dialogs on the user desktop: make sure node_modules resolve (junction) before launching, and run probes headless-ish (show:false), killing them when done. An uncaught main error shows a modal "JavaScript error" dialog to the user.
- Never launch Electron with inline `-e`/`node -e` scripts (quoting breaks on Windows and pops a modal SyntaxError dialog). Write the probe to a .cjs file in your scratch folder and run that.

## Code conventions
- Main modules: `src/main/modules/<x>.ts` default-exports `defineModule({ name, order?, init?, ready?, start?, dispose? })`, defined in src/main/lifecycle.ts. Modules are auto-loaded, so tasks add files instead of editing a central one. A hook that throws exits the app with code 1.
- Dispose runs once and then calls app.exit(0). Do not rely on will-quit running more than once.
- Renderer: `src/renderer/plugins/*.ts` default-exports `(app)=>void|Promise<void>`. `src/renderer/styles/*.css` is auto-loaded. Each `src/renderer/<name>.html` is a page; put a thin `<name>.ts` next to it that imports the real entry.
- Renderer: never use static `style=""` attributes (CSP style-src self; Vue static hoisting drops them). Use classes or bound :style.
- Do not write the words `eval` or `new Function` even in comments in renderer code (ARCH-08 build scan greps the bundle).
- UI text: use the i18n rules in CHANGE-REQUESTS.md ("From PKG-03"): own locales/{en,pt-BR}/<ns>.json, useT().
- Utility processes: `import p from '../utility/x/index?modulePath'` then `utilityProcess.fork(p)`.
- No path aliases; use relative imports. Type projects: tsconfig.node.json (main, preload, utility, shared, scripts, tests) and tsconfig.web.json (renderer, capture-renderer, overlay, shared). A test that imports .vue must live next to renderer code.
- New top-level source folders must be added to a tsconfig include first, otherwise ESLint fails to parse them.
- src/shared is in both tsconfigs, so it cannot use Node types.
- A sandboxed preload can require only `electron`: there are no events/timers/url shims and no Buffer.
- Electron 45 reports screen capture as the `display-capture` permission.
- Always mock electron in unit tests: `vi.mock('electron', factory)`. An unmocked import tries to download the Electron binary.
- jsdom has no matchMedia or ResizeObserver; stub them per test.
- Under strictTypeChecked, avoid `async` EventEmitter listeners, unused `async`, and `any` from `...args`.

## Return
Files created or changed; each criterion with its evidence; deviations; DEP-AMEND and CHANGE requests; anything not verified.
