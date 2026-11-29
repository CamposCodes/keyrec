import { execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// TEST-02, docs/plan/05-test-strategy.md section 5.1: the test seams exist only in a build made in
// test mode. This test builds the app both ways, the way `npm run build` and `npm run build:test` do,
// into temp folders (a parallel build must not touch out/, which E2E runs use), and
//   - fails if the PRODUCTION bundle holds the seam marker `__KEYREC_TEST_SEAM__`, the bridge
//     `__keyrecTest`, the variable `KEYREC_TEST_CONFIG`, the stub contract, the fake-device switch or
//     any code of src/main/testing (a bundle names the file each piece comes from in a comment),
//   - fails if the TEST build does not hold them, because a scan of a bundle that never had them
//     would be green for the wrong reason,
//   - fails if a production build has the chunk that the test build loads the seams from.
// The scanner is tested on its own first, so that a green scan means something.

interface Finding {
  readonly file: string
  readonly rule: string
  readonly excerpt: string
}

/** What may never be in a production bundle. Each is a thing that only the seams write. */
const FORBIDDEN: readonly { readonly rule: string; readonly pattern: RegExp }[] = [
  { rule: 'the seam marker', pattern: /__KEYREC_TEST_SEAM__/ },
  { rule: 'the bridge on globalThis', pattern: /__keyrecTest/ },
  { rule: 'the variable that turns the seams on', pattern: /KEYREC_TEST_CONFIG/ },
  { rule: 'a file of src/main/testing', pattern: /src[\\/]main[\\/]testing[\\/]/ },
  // As a key or as a string, not in a comment: TRX-07's own comments describe this contract.
  {
    rule: 'the stub contract',
    pattern: /\bSTUB_(?:MODE|CALLS_FILE)\s*:|["'`]STUB_(?:MODE|CALLS_FILE)["'`]/,
  },
  { rule: 'the fake media device switch', pattern: /use-fake-device-for-media-stream/ },
  { rule: 'the fake permission prompt switch', pattern: /use-fake-ui-for-media-stream/ },
]

function excerptAround(text: string, index: number): string {
  return text
    .slice(Math.max(0, index - 30), index + 60)
    .replace(/\s+/gu, ' ')
    .trim()
}

function scanBundle(file: string, source: string): Finding[] {
  return FORBIDDEN.flatMap(({ rule, pattern }) => {
    const match = pattern.exec(source)
    return match === null ? [] : [{ file, rule, excerpt: excerptAround(source, match.index) }]
  })
}

function describeFindings(findings: readonly Finding[]): string {
  return findings.map((f) => `${f.file}: ${f.rule}: ${f.excerpt}`).join('\n')
}

describe('the scanner', () => {
  it.each([
    ['the seam marker', "const tag = '__KEYREC_TEST_SEAM__'"],
    ['the bridge on globalThis', "Object.defineProperty(globalThis, '__keyrecTest', {})"],
    ['the variable that turns the seams on', 'process.env.KEYREC_TEST_CONFIG'],
    ['a file of src/main/testing', '// src/main/testing/seams/shell.ts'],
    ['a file of src/main/testing', '// src\\main\\testing\\early.ts'],
    ['the stub contract', "env: { STUB_MODE: 'ok' }"],
    ['the stub contract', "const name = 'STUB_CALLS_FILE'"],
    ['the stub contract', 'env = { STUB_CALLS_FILE: file }'],
    ['the fake media device switch', "appendSwitch('use-fake-device-for-media-stream')"],
    ['the fake permission prompt switch', "appendSwitch('use-fake-ui-for-media-stream')"],
  ])('flags %s: %s', (rule, source) => {
    expect(scanBundle('bundle.js', source).map((finding) => finding.rule)).toContain(rule)
  })

  it('accepts the code that a production bundle does have', () => {
    const innocent = [
      '// src/main/modules/testing.ts',
      'var testing_default = defineModule({ name: "testing", order: -2e3, init() {}, async ready() {} });',
      '// src/main/transcription/binary.ts',
      'function setWhisperBinaryOverride(override) { activeOverride = override }',
      '// src/main/security/permissions.ts',
      'const mode = "test"; const stub = "STUBBORN"; const config = "KEYREC_CONFIG"',
      "// `{ command: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1', STUB_MODE } }`",
    ].join('\n')
    expect(scanBundle('bundle.js', innocent)).toEqual([])
  })
})

const run = promisify(execFile)
const projectRoot = resolve(import.meta.dirname, '..', '..', '..')
const electronVite = join(projectRoot, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')

async function filesBelow(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
}

/** The same command as `npm run build` (or `build:test`, with `--mode test`), aimed at a folder. */
async function build(outDir: string, mode: 'production' | 'test'): Promise<void> {
  try {
    await run(
      process.execPath,
      [
        electronVite,
        'build',
        ...(mode === 'test' ? ['--mode', 'test'] : []),
        '--outDir',
        outDir,
        '--logLevel',
        'error',
      ],
      // The Vitest worker sets NODE_ENV=test, which would turn a build into a development build.
      { cwd: projectRoot, env: { ...process.env, NODE_ENV: 'production' }, maxBuffer: 1 << 24 },
    )
  } catch (error) {
    const output =
      error instanceof Error ? (error as Error & { stdout?: string; stderr?: string }) : undefined
    throw new Error(
      `electron-vite build (${mode}) failed:\n${output?.stdout ?? ''}${output?.stderr ?? ''}${output?.message ?? String(error)}`,
      { cause: error },
    )
  }
}

interface Bundle {
  readonly dir: string
  /** Every script of main, preload and renderer, by path relative to the folder. */
  readonly scripts: ReadonlyMap<string, string>
}

async function readBundle(dir: string): Promise<Bundle> {
  const scripts = new Map<string, string>()
  for (const file of await filesBelow(dir)) {
    if (['.js', '.cjs', '.mjs'].includes(extname(file))) {
      scripts.set(relative(dir, file).split('\\').join('/'), await readFile(file, 'utf8'))
    }
  }
  return { dir, scripts }
}

describe('the production and the test build', () => {
  let work: string
  let production: Bundle
  let test: Bundle

  beforeAll(async () => {
    work = await mkdtemp(join(tmpdir(), 'keyrec-test02-build-'))
    const prodDir = join(work, 'production')
    const testDir = join(work, 'test')
    // Two builds side by side: each is a few seconds of its own, and they share nothing.
    await Promise.all([build(prodDir, 'production'), build(testDir, 'test')])
    production = await readBundle(prodDir)
    test = await readBundle(testDir)
  }, 300_000)

  afterAll(async () => {
    // Windows can hold a just-written file for a moment (antivirus, the build's last handles).
    await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  })

  it('built the main process, the preload and the renderer both ways', () => {
    for (const bundle of [production, test]) {
      const names = [...bundle.scripts.keys()]
      expect(names).toContain('main/index.js')
      expect(names.some((name) => name.startsWith('preload/'))).toBe(true)
      expect(names.some((name) => name.startsWith('renderer/'))).toBe(true)
    }
  })

  it('has no test seam, bridge, marker or stub contract anywhere in the PRODUCTION bundle', () => {
    const findings: Finding[] = []
    for (const [file, source] of production.scripts) findings.push(...scanBundle(file, source))
    expect(findings, describeFindings(findings)).toEqual([])
  })

  it('has no chunk of the seams in a production build, and keeps only the inert module', () => {
    const mainFiles = [...production.scripts.keys()].filter((name) => name.startsWith('main/'))
    expect(mainFiles.filter((name) => /install|seam|testing/i.test(name))).toEqual([])

    const main = production.scripts.get('main/index.js') ?? ''
    // The module is a main module like the others, so it is in the bundle. Everything it guards is not.
    expect(main).toContain('// src/main/modules/testing.ts')
    expect(main).toMatch(/name: "testing"/)
    expect(main).not.toMatch(/prepareTestRun|installOnElectron|installTestSeams/)
  })

  it('does have all of it in the TEST build, so that the scan above can fail', () => {
    const all = [...test.scripts.values()].join('\n')
    for (const { rule, pattern } of FORBIDDEN) {
      // The fake permission prompt is the one thing the seams must never switch on.
      if (rule === 'the fake permission prompt switch') {
        expect(pattern.test(all), rule).toBe(false)
      } else {
        expect(pattern.test(all), rule).toBe(true)
      }
    }
    expect(all).toContain('// src/main/testing/early.ts')
    expect(all).toContain('// src/main/testing/install.ts')
    for (const seam of [
      'binaries',
      'permissions',
      'sources',
      'capabilities',
      'faults',
      'clock',
      'dialogs',
      'shell',
      'hotkeys',
      'tray',
      'network',
    ]) {
      expect(all, seam).toContain(`// src/main/testing/seams/${seam}.ts`)
    }
  })

  it('loads the seams from a chunk of their own in the test build, not from the entry', () => {
    const chunk = [...test.scripts].find(([name]) => /^main\/install-.*\.js$/.test(name))
    expect(chunk, 'a chunk main/install-*.js').toBeDefined()
    expect(chunk?.[1]).toContain('__keyrecTest')
    const entry = test.scripts.get('main/index.js') ?? ''
    expect(entry).not.toContain('__keyrecTest')
    expect(entry).toMatch(/require\("\.\/install-[\w-]+\.js"\)/)
  })

  it('keeps every use of the seams behind the mode of the build', () => {
    // In the test build the guard is the literal "test", in the production build it is gone.
    const testEntry = test.scripts.get('main/index.js') ?? ''
    expect(testEntry).toContain('prepareTestRun')
    const productionEntry = production.scripts.get('main/index.js') ?? ''
    expect(productionEntry).not.toContain('prepareTestRun')
  })
})
