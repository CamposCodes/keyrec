import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import config, {
  COVERAGE_THRESHOLDS,
  GATE_LOCAL_RUNS,
  PLACEHOLDER_EXCLUDES,
  asksForRealBinary,
  isFullRun,
  thresholdsEnabled,
} from '../../vitest.config.mts'

// vitest.config.mts decides what runs where and what the coverage gate holds the code to
// (docs/plan/05-test-strategy.md sections 3 and 7). These tests pin the decisions that other tasks
// build on: the project names (`npm run test:integration` selects one), the threshold tiers, and
// when the gate applies.

const root = resolve(import.meta.dirname, '..', '..')

interface ProjectConfig {
  test: {
    name: string
    environment: string
    pool?: string
    testTimeout?: number
    include: string[]
    exclude?: string[]
  }
}

const projects = config.test?.projects as unknown as ProjectConfig[]

function project(name: string): ProjectConfig['test'] {
  const found = projects.find((candidate) => candidate.test.name === name)
  if (found === undefined) throw new Error(`no project called "${name}"`)
  return found.test
}

describe('projects', () => {
  it('are node, renderer and integration: `--project integration` is in package.json', () => {
    expect(projects.map((candidate) => candidate.test.name)).toEqual([
      'node',
      'renderer',
      'integration',
    ])
  })

  it('runs unit tests in Node, next to the code and in tests/unit', () => {
    const node = project('node')

    expect(node.environment).toBe('node')
    expect(node.include).toEqual([
      'src/**/*.{test,spec}.ts',
      'scripts/**/*.{test,spec}.ts',
      'tests/unit/**/*.{test,spec}.ts',
    ])
    expect(node.exclude).toContain('src/{renderer,capture-renderer,overlay}/**')
  })

  it('runs renderer code and the shared component tests in jsdom', () => {
    const renderer = project('renderer')

    expect(renderer.environment).toBe('jsdom')
    expect(renderer.include).toEqual([
      'src/{renderer,capture-renderer,overlay}/**/*.{test,spec}.ts',
      'tests/component/**/*.{test,spec}.ts',
    ])
  })

  it('runs integration and contract tests in Node, a forked process per file, 30 s a test', () => {
    const integration = project('integration')

    expect(integration.environment).toBe('node')
    expect(integration.pool).toBe('forks')
    expect(integration.testTimeout).toBe(30_000)
    expect(integration.include).toEqual([
      'tests/integration/**/*.{test,spec}.ts',
      'tests/contract/**/*.{test,spec}.ts',
    ])
  })

  it('leave the Playwright specs alone: nothing outside the Vitest folders is included', () => {
    const roots = ['src/', 'scripts/', 'tests/unit/', 'tests/component/', 'tests/integration/']
    for (const { test } of projects) {
      for (const pattern of test.include) {
        expect(
          [...roots, 'tests/contract/'].some((prefix) => pattern.startsWith(prefix)),
          pattern,
        ).toBe(true)
      }
    }
  })

  it('has one config file: a vitest.config.ts next to it would silently win', () => {
    expect(existsSync(resolve(root, 'vitest.config.mts'))).toBe(true)
    expect(existsSync(resolve(root, 'vitest.config.ts'))).toBe(false)
  })

  it('declares the real-binary tag, skipped unless KEYREC_REAL_BINARY=1 or the command asks for it', () => {
    // This process was not started with --tags-filter, so only the variable decides here.
    expect(config.test?.tags).toEqual([
      expect.objectContaining({
        name: 'real-binary',
        skip: process.env.KEYREC_REAL_BINARY !== '1',
      }),
    ])
  })
})

describe('asksForRealBinary', () => {
  it.each([
    [['run', '--tags-filter', 'real-binary']],
    [['run', '--tags-filter=real-binary and not slow']],
    [['run', '--project', 'integration', '--tags-filter', 'a', '--tags-filter', 'real-binary']],
  ])('does when the command names the tag: vitest %j', (args) => {
    expect(asksForRealBinary(args)).toBe(true)
  })

  it.each([
    [['run']],
    [['run', '--coverage']],
    [['run', '--tags-filter', 'slow']],
    [['run', 'real-binary']],
    [[]],
  ])('does not otherwise: vitest %j', (args) => {
    expect(asksForRealBinary(args)).toBe(false)
  })
})

describe('coverage thresholds', () => {
  it('are the tiers of docs/plan/05-test-strategy.md section 7', () => {
    const tier = (lines: number, branches: number, functions: number) => ({
      lines,
      branches,
      functions,
    })

    expect(COVERAGE_THRESHOLDS).toEqual({
      // global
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
    })
  })

  describe('globs, as Vitest matches them (picomatch, relative to the root)', () => {
    // Vitest's own matcher. It is a dependency of Vitest, not of the project.
    const picomatch = createRequire(import.meta.url)('picomatch') as (
      glob: string,
    ) => (path: string) => boolean
    const tiersOf = (path: string): string[] =>
      Object.keys(COVERAGE_THRESHOLDS)
        .filter((key) => key.includes('/') && picomatch(key)(path))
        .sort()

    it('hold the state machine to the strictest tier and keep it out of "the rest of shared"', () => {
      expect(tiersOf('src/shared/machine/recordingMachine.ts')).toEqual(['src/shared/machine/**'])
    })

    it('count ipc files in the ipc tier only, also in nested folders', () => {
      expect(tiersOf('src/shared/ipc/core.ts')).toEqual(['src/shared/ipc/**'])
      expect(tiersOf('src/shared/ipc/handlers/deep/x.ts')).toEqual(['src/shared/ipc/**'])
    })

    it('count every other file of shared, even one at the top, as "the rest of shared"', () => {
      expect(tiersOf('src/shared/errors.ts')).toEqual(['src/shared/!(machine|ipc)/**'])
      expect(tiersOf('src/shared/i18n/index.ts')).toEqual(['src/shared/!(machine|ipc)/**'])
      expect(tiersOf('src/shared/transcription/types.ts')).toEqual(['src/shared/!(machine|ipc)/**'])
    })

    it('count the exporters in both their strict tier and the rest of shared', () => {
      expect(tiersOf('src/shared/transcription/export/srt.ts')).toEqual([
        'src/shared/!(machine|ipc)/**',
        'src/shared/transcription/export/**',
      ])
    })

    it('count security code in its strict tier and in main', () => {
      expect(tiersOf('src/main/security/csp.ts')).toEqual(['src/main/**', 'src/main/security/**'])
      expect(tiersOf('src/main/lifecycle.ts')).toEqual(['src/main/**'])
    })

    it('give each window process its own tier', () => {
      expect(tiersOf('src/renderer/App.vue')).toEqual(['src/renderer/**'])
      expect(tiersOf('src/capture-renderer/audio/meter.ts')).toEqual(['src/capture-renderer/**'])
      expect(tiersOf('src/overlay/Overlay.vue')).toEqual(['src/overlay/**'])
    })

    it('leave the preload and the other source folders to the global numbers', () => {
      expect(tiersOf('src/preload/index.ts')).toEqual([])
      expect(tiersOf('src/utility/transcriber/index.ts')).toEqual([])
    })
  })

  it('leave out what 05 section 7 says is not measured, and nothing else of src/', () => {
    const exclude = config.test?.coverage?.exclude ?? []

    expect(exclude).toEqual(
      expect.arrayContaining([
        '**/*.d.ts',
        '**/*.{test,spec}.ts',
        '**/*.testkit.ts',
        'src/main/testing/**',
        'src/main/index.ts',
        'src/renderer/main.ts',
        'src/preload/**',
      ]),
    )
    expect(config.test?.coverage?.include).toEqual(['src/**/*.{ts,vue}'])
  })

  it('are kept out of a run that does not start every test, and are checked on a full run', () => {
    const thresholds = config.test?.coverage?.thresholds
    // What this very process was started with decides it; the functions below decide for others.
    expect(thresholds === undefined || thresholds === COVERAGE_THRESHOLDS).toBe(true)
  })
})

describe('placeholders left out of the coverage numbers', () => {
  it.each(Object.entries(PLACEHOLDER_EXCLUDES))(
    '%s is still a placeholder (or gone)',
    (path, { marker, replacedBy }) => {
      const file = resolve(root, path)
      if (!existsSync(file)) return

      expect(
        readFileSync(file, 'utf8'),
        `${path} no longer says "${marker}", so ${replacedBy} has replaced it. ` +
          'Delete its entry from PLACEHOLDER_EXCLUDES in vitest.config.mts so that the real code counts.',
      ).toContain(marker)
    },
  )

  it('are excluded from coverage', () => {
    expect(config.test?.coverage?.exclude).toEqual(
      expect.arrayContaining(Object.keys(PLACEHOLDER_EXCLUDES)),
    )
  })
})

describe('isFullRun', () => {
  const none = {}

  it.each([
    [['run', '--coverage']],
    [['run']],
    [['--run', '--coverage']],
    [['run', '--coverage', '--reporter', 'verbose']],
    [['run', '--coverage', '--no-such-flag']],
    [['run', '--coverage.reportsDirectory=coverage/agent-1']],
  ])('starts every test: vitest %j', (args) => {
    expect(isFullRun(args, none)).toBe(true)
  })

  it.each([
    [['run', '--coverage', 'src/main/lifecycle.test.ts'], 'a file filter'],
    [['run', 'lifecycle'], 'a name filter'],
    [['run', '--project', 'integration'], '--project'],
    [['run', '--project=node', '--coverage'], '--project='],
    [['run', '-t', 'drains the queue'], '-t'],
    [['run', '--changed'], '--changed'],
    [['run', '--changed', 'origin/main'], '--changed <ref>'],
    [['related', 'src/main/lifecycle.ts', '--run'], 'related'],
    [['run', '--shard', '1/3'], '--shard'],
    [['run', '--dir', 'src'], '--dir'],
    [['run', '--exclude', 'tests/integration/**'], '--exclude'],
    [['run', '--tags-filter', 'real-binary'], '--tags-filter'],
    [['run', '--watch'], '--watch'],
    [['watch', '--coverage'], 'watch'],
    [['--coverage'], 'no run command and no CI'],
    [[], 'nothing at all'],
    [['/ide/worker.js', '--ide-flag'], 'an IDE launching its own worker'],
  ])('does not: vitest %j (%s)', (args) => {
    expect(isFullRun(args, none)).toBe(false)
  })

  it('treats a command without `run` as a full run on CI, where Vitest does not watch', () => {
    expect(isFullRun(['--coverage'], { CI: 'true' })).toBe(true)
    expect(isFullRun(['--coverage', 'src/x.test.ts'], { CI: 'true' })).toBe(false)
    expect(isFullRun(['--coverage'], { CI: '0' })).toBe(false)
    expect(isFullRun(['--coverage'], { CI: 'false' })).toBe(false)
    expect(isFullRun(['--coverage'], { CI: '' })).toBe(false)
  })
})

describe('thresholdsEnabled', () => {
  const full = ['run', '--coverage']
  const partial = ['run', '--coverage', 'src/main/lifecycle.test.ts']

  it('checks a full run on CI', () => {
    expect(thresholdsEnabled(full, { CI: 'true' })).toBe(true)
  })

  it('checks a full run on a developer machine only when GATE_LOCAL_RUNS says so', () => {
    expect(thresholdsEnabled(full, {})).toBe(GATE_LOCAL_RUNS)
  })

  it('never checks a partial run, on CI or off it: untouched files count as 0%', () => {
    expect(thresholdsEnabled(partial, { CI: 'true' })).toBe(false)
    expect(thresholdsEnabled(partial, {})).toBe(false)
    expect(thresholdsEnabled(['run', '--project', 'node'], { CI: 'true' })).toBe(false)
  })

  it('obeys KEYREC_COVERAGE_THRESHOLDS: on forces the check, off drops it', () => {
    expect(thresholdsEnabled(partial, { KEYREC_COVERAGE_THRESHOLDS: 'on' })).toBe(true)
    expect(thresholdsEnabled(full, { KEYREC_COVERAGE_THRESHOLDS: 'on' })).toBe(true)
    expect(thresholdsEnabled(full, { CI: 'true', KEYREC_COVERAGE_THRESHOLDS: 'off' })).toBe(false)
  })

  it('ignores any other value of KEYREC_COVERAGE_THRESHOLDS', () => {
    expect(thresholdsEnabled(full, { CI: 'true', KEYREC_COVERAGE_THRESHOLDS: 'yes' })).toBe(true)
    expect(thresholdsEnabled(partial, { KEYREC_COVERAGE_THRESHOLDS: '1' })).toBe(false)
  })
})
