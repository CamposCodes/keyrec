# KEYREC agent brief (read first)

Project root: E:\CAMPOS-DEV\06-PRO-IDEIAS\REC. Electron 45.5.0 + Vue 3.5 + TypeScript strict. Tooling: electron-vite 6, Vitest 5, Playwright 1.65.

Read, in order:
1. docs/plan/00-decisions.md (the user's decisions override everything else)
2. docs/plan/BACKLOG.md: your task's row (files, dependencies, acceptance criteria incl. the "Test:" clause) and the file-ownership rules
3. docs/plan/05-test-strategy.md: the test conventions
4. docs/plan/deps-audit.md: the pinned versions
5. docs/plan/01-04 and docs/design/DESIGN_SPEC.md for detail, as relevant

## Hard rules
- Touch ONLY the files your task owns. Many agents run in parallel.
- NEVER edit package.json, package-lock.json or .npmrc. Report any change you need there as a "DEP-AMEND request".
- To change another task's file, report a "CHANGE REQUEST" instead of editing it.
- Verify APIs against the CURRENT official docs for the pinned versions.
- Your files must pass `npm run typecheck`, `npm run lint`, `npm run format:check` and `npm test`. Run them.
- Every acceptance criterion needs evidence: command output or tests.
- No git commits and no pushes. Do not run `npm ci` or `npm install`: node_modules is already installed. If something is missing, report it as a DEP-AMEND request.
- Clean up temporary probe files.

## Scaffold conventions (from ARCH-02, verified)
- Main modules: `src/main/modules/<x>.ts` default-exports `defineModule({ name, order?, init?, ready?, start?, dispose? })`, defined in src/main/lifecycle.ts. Modules are auto-loaded, so tasks add files instead of editing a central one. A hook that throws exits the app with code 1.
- Renderer: `src/renderer/plugins/*.ts` default-exports `(app)=>void|Promise<void>`. `src/renderer/styles/*.css` is auto-loaded. Each `src/renderer/<name>.html` is a page; put a thin `<name>.ts` next to it that imports the real entry.
- Utility processes: `import p from '../utility/x/index?modulePath'` then `utilityProcess.fork(p)`.
- No path aliases; use relative imports. Type projects: tsconfig.node.json (main, preload, utility, shared, scripts, tests) and tsconfig.web.json (renderer, capture-renderer, overlay, shared). A test that imports .vue must live next to renderer code.
- A sandboxed preload can require only `electron`: there are no events/timers/url shims and no Buffer.
- Electron 45 reports screen capture as the `display-capture` permission.
- Always mock electron in unit tests: `vi.mock('electron', factory)`. An unmocked import tries to download the Electron binary.
- jsdom has no matchMedia or ResizeObserver; stub them per test.
- Under strictTypeChecked, avoid `async` EventEmitter listeners, unused `async`, and `any` from `...args`.

## Return
Files created or changed; each criterion with its evidence; deviations; DEP-AMEND and CHANGE requests; anything not verified.

## Wave 1 review notes
- New top-level source folders must be added to a tsconfig include first, otherwise ESLint fails to parse them.
- src/shared is in both tsconfigs, so it cannot use Node types.
- UI-05 must delete src/main/modules/scaffold-window.ts. It has its own `activate` handler and would open a second window.
- Dispose runs once and then calls app.exit(0). Do not rely on will-quit running more than once.
- Do NOT run `npm run format` or `npm run lint:fix` (they are repo-wide). Use `npx prettier --write <your files>` and `npx eslint --fix <your files>`.
- node_modules is stale until the post-wave `npm ci` (eslint 10.16 still installed; no axe yet). Ignore `npm ls` complaints about that.
- Scratch files: use ONLY `<scratchpad>/<YOUR-TASK-ID>/`. Never write or delete generic names in the shared scratchpad root.
- Use a private coverage dir: `--coverage.reportsDirectory=coverage-<TASK-ID>` (delete it after).
- Renderer: never use static `style=""` attributes (CSP style-src self; Vue static hoisting drops them). Use classes or bound :style.
- Running Playwright locally: pass `--output=<scratch>/<TASK-ID>/pw` and set `PLAYWRIGHT_HTML_REPORT=<scratch>/<TASK-ID>/report`.
- Do not write the words `eval` or `new Function` even in comments in renderer code (ARCH-08 build scan greps the bundle).
- UI text: use the i18n rules in CHANGE-REQUESTS.md ("From PKG-03"): own locales/{en,pt-BR}/<ns>.json, useT().
- The repo is now a git repo (main). Do NOT commit, push, branch or stash. Leave changes in the working tree.
- Read docs/plan/CHANGE-REQUESTS.md for notes addressed to your task ID before starting.
- Scratch Electron probes MUST NOT pop dialogs on the user desktop: make sure node_modules resolve (junction) before launching, and run probes headless-ish (show:false), killing them when done. An uncaught main error shows a modal "JavaScript error" dialog to the user.
- Never launch Electron with inline `-e`/`node -e` scripts (quoting breaks on Windows and pops a modal SyntaxError dialog). Write the probe to a .cjs file in your scratch folder and run that.
