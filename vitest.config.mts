import vue from '@vitejs/plugin-vue'
import { configDefaults, defineConfig } from 'vitest/config'
import { parseCLI } from 'vitest/node'

// Vitest configuration. ARCH-04 created it, TEST-01 owns it (docs/plan/05-test-strategy.md, sections
// 3 and 7). It is an .mts file so that Vite loads it as ESM without the "ESM syntax in a file loaded
// as CommonJS" notice: package.json has no "type" on purpose (a sandboxed preload must be CommonJS).
//
// Projects. Run one with `vitest run --project <name>`:
//   node         src/**, scripts/** and tests/unit/** in plain Node. A test that needs a DOM opts in
//                with a `// @vitest-environment jsdom` docblock (see tests/unit/smoke.test.ts).
//   renderer     code that runs in a Chromium window (src/renderer, src/capture-renderer,
//                src/overlay) and the shared component tests in tests/component/**, under jsdom.
//   integration  tests/integration/** and tests/contract/**: real files, child processes and SQLite
//                in Node, one forked process per test file, 30 s timeout (`npm run test:integration`).
// Playwright specs (tests/e2e, tests/visual) match none of the include patterns on purpose.
//
// Tag. A test tagged `real-binary` needs the real pinned ffmpeg or whisper-cli (`npm run
// fetch:ffmpeg`, `fetch:whisper`). It is skipped unless KEYREC_REAL_BINARY=1 or the command line
// names the tag (`--tags-filter real-binary`), which is how the nightly workflow runs them:
//   it('remuxes a truncated file', { tags: ['real-binary'] }, async () => { ... })
// A tag has to be declared here (`tags` below): Vitest fails a file that uses an unknown one.
const rendererDirs = 'src/{renderer,capture-renderer,overlay}'

type Tier = { lines: number; branches: number; functions: number }

function tier(lines: number, branches: number, functions: number): Tier {
  return { lines, branches, functions }
}

// Coverage thresholds of docs/plan/05-test-strategy.md section 7, in percent. Vitest counts a file
// once for every glob that matches it, and the top-level numbers (the "global" row) cover all files.
// The strict tiers therefore also count toward the looser ones above them. 'src/shared/!(machine|ipc)/**'
// is the "rest of shared" row: it leaves out the two big strict trees, which would otherwise hide a
// weak remainder. (One glob cannot also leave out src/shared/transcription/export, whose few
// files are strict as well.) A glob that matches no file is skipped, so a tier switches on with its
// first file.
export const COVERAGE_THRESHOLDS = {
  lines: 80,
  branches: 75,
  functions: 80,
  'src/shared/machine/**': tier(100, 100, 100),
  'src/shared/ipc/**': tier(95, 90, 95),
  'src/shared/transcription/export/**': tier(95, 90, 95),
  'src/main/security/**': tier(95, 90, 95),
  'src/shared/!(machine|ipc)/**': tier(90, 85, 90),
  'src/main/**': tier(80, 75, 80),
  'src/renderer/**': tier(75, 70, 75),
  'src/capture-renderer/**': tier(75, 70, 75),
  'src/overlay/**': tier(75, 70, 75),
}

// Files that no test may be asked to cover (section 7): test seams, the two entry points and the
// generated preload bridge. Declaration files, the tests themselves and the support code that only
// tests import (`*.testkit.ts`, a stub or a helper that sits next to the code it serves) are never
// measured either.
const NOT_MEASURED = [
  '**/*.d.ts',
  '**/*.{test,spec}.ts',
  '**/*.testkit.ts',
  'src/main/testing/**',
  'src/main/index.ts',
  'src/renderer/main.ts',
  'src/preload/**',
]

// Placeholders from the scaffold (ARCH-02) that a later task replaces and that have no test. They
// are left out so that the gate measures real code from the start. tests/unit/vitest-config.test.ts
// fails once a file stops being a placeholder (the marker comment is gone), which is the cue to
// delete its entry here so that the real code is measured. Delete the entry too when the file goes.
export const PLACEHOLDER_EXCLUDES: Readonly<
  Record<string, { marker: string; replacedBy: string }>
> = {
  'src/main/modules/scaffold-window.ts': {
    marker: 'Placeholder window (ARCH-02)',
    replacedBy: 'the pop-up module (UI-05)',
  },
  'src/renderer/App.vue': {
    marker: 'Empty shell (ARCH-02)',
    replacedBy: 'the view host (UI-02)',
  },
}

/**
 * Whether the gate is enforced on a local `npm test`. It is, since the post-Wave-2 integration: the
 * tree is expected to meet the tiers on every full run, so a developer sees what CI sees. A partial
 * run is never held to them, and KEYREC_COVERAGE_THRESHOLDS=off drops them for one run. While
 * several tasks work in parallel a full run is red whenever one of them has code that its tests do
 * not cover yet, which blocks the others; set this back to false for such a wave. CI enforces the
 * tiers either way.
 */
export const GATE_LOCAL_RUNS: boolean = true

type Env = Readonly<Record<string, string | undefined>>

function isCi(env: Env): boolean {
  const value = env.CI
  return value !== undefined && value !== '' && value !== '0' && value.toLowerCase() !== 'false'
}

function isSet(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0
  return value !== undefined && value !== false && value !== ''
}

/**
 * Whether `args` (what follows `vitest` on the command line) start every test of every project. A
 * run that narrows the set leaves the other files uncovered, and an uncovered file counts as 0%,
 * so such a run cannot be held to the thresholds. A watch run is never a full run either.
 */
export function isFullRun(args: readonly string[], env: Env = process.env): boolean {
  let parsed: ReturnType<typeof parseCLI>
  try {
    // Vitest's own parser, so that `--reporter verbose` is not mistaken for a file filter. An
    // unknown flag is tolerated, and anything that does not parse is not treated as a full run.
    parsed = parseCLI(['vitest', ...args], { allowUnknownOptions: true })
  } catch {
    return false
  }
  const { filter, options } = parsed
  if (filter.length > 0 || options.watch === true) return false
  if (options.run !== true && !isCi(env)) return false
  const narrowing: unknown[] = [
    options.project,
    options.testNamePattern,
    options.changed,
    options.related,
    options.shard,
    options.dir,
    options.exclude,
    options.include,
    options.tagsFilter,
    options.lastFailed,
    options.sinceLastRun,
  ]
  return !narrowing.some(isSet)
}

/**
 * Whether the command line selects tests by the `real-binary` tag, as in `--tags-filter real-binary`.
 * Then the tag must not skip them: a run that asked for them and silently skipped every one would
 * look like a pass.
 */
export function asksForRealBinary(args: readonly string[]): boolean {
  try {
    const { options } = parseCLI(['vitest', ...args], { allowUnknownOptions: true })
    return (options.tagsFilter ?? []).some((expression) => expression.includes('real-binary'))
  } catch {
    return false
  }
}

/**
 * Whether the coverage thresholds apply to this run. KEYREC_COVERAGE_THRESHOLDS=on forces them
 * (to see them on a partial run), =off drops them everywhere. Otherwise a full run enforces them on
 * CI, and locally when GATE_LOCAL_RUNS says so.
 */
export function thresholdsEnabled(args: readonly string[], env: Env = process.env): boolean {
  const override = env.KEYREC_COVERAGE_THRESHOLDS
  if (override === 'on') return true
  if (override === 'off') return false
  return isFullRun(args, env) && (GATE_LOCAL_RUNS || isCi(env))
}

const args = process.argv.slice(2)
const gate = thresholdsEnabled(args)

// Without a note, a run that is not held to the thresholds looks like one that passed them.
if (!gate && process.env.KEYREC_COVERAGE_THRESHOLDS !== 'off') {
  try {
    if (parseCLI(['vitest', ...args], { allowUnknownOptions: true }).options.coverage?.enabled) {
      process.stderr.write(
        '[keyrec] Coverage thresholds (docs/plan/05 section 7) are not checked in this run. ' +
          'CI checks them on a full run; KEYREC_COVERAGE_THRESHOLDS=on checks them here.\n',
      )
    }
  } catch {
    // Not a command line Vitest understands: nothing to say.
  }
}

export default defineConfig({
  plugins: [vue()],
  test: {
    // Required by @testing-library/vue to register its automatic DOM cleanup after each test.
    globals: true,
    tags: [
      {
        name: 'real-binary',
        description:
          'Needs the real pinned ffmpeg or whisper-cli. Runs with KEYREC_REAL_BINARY=1 or --tags-filter real-binary.',
        skip: process.env.KEYREC_REAL_BINARY !== '1' && !asksForRealBinary(args),
      },
    ],
    // Projects inherit the plugins, globals and tags above (`extends` is on by default).
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          include: [
            'src/**/*.{test,spec}.ts',
            'scripts/**/*.{test,spec}.ts',
            'tests/unit/**/*.{test,spec}.ts',
          ],
          exclude: [...configDefaults.exclude, `${rendererDirs}/**`],
        },
      },
      {
        test: {
          name: 'renderer',
          environment: 'jsdom',
          include: [`${rendererDirs}/**/*.{test,spec}.ts`, 'tests/component/**/*.{test,spec}.ts'],
        },
      },
      {
        test: {
          name: 'integration',
          environment: 'node',
          pool: 'forks',
          testTimeout: 30_000,
          hookTimeout: 30_000,
          include: ['tests/integration/**/*.{test,spec}.ts', 'tests/contract/**/*.{test,spec}.ts'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      // Listing src/ makes files that no test imports show up as 0% instead of staying invisible.
      include: ['src/**/*.{ts,vue}'],
      exclude: [...NOT_MEASURED, ...Object.keys(PLACEHOLDER_EXCLUDES)],
      // text for the console, html to browse (coverage/index.html), lcovonly for tools (the coverage
      // drop check of CI reads coverage/lcov.info). The coverage/ folder is ignored by eslint and
      // prettier. Vitest 5 refuses to run two coverage runs on one folder at the same time ("already
      // in use by another Vitest process"): give the second one
      // `--coverage.reportsDirectory=coverage/<name>`.
      reporter: ['text', 'html', 'lcovonly'],
      thresholds: gate ? COVERAGE_THRESHOLDS : undefined,
    },
  },
})
