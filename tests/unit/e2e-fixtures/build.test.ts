import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  TEST_SEAM_MARKER,
  assertBuilt,
  hasTestSeams,
  launchEnv,
  localeEnv,
  repoRoot,
} from '../../e2e/fixtures/build'

// TEST-03: what every E2E spec needs to find and start the app. These helpers used to be copied into
// each spec (`assertBuilt`, `launchEnv`); this is the one place that is tested.

let work: string
beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), 'keyrec-test03-build-'))
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

/** An app folder with a package.json and, if `files` says so, a build in out/main. */
async function appFolder(files: Record<string, string> = {}): Promise<string> {
  await writeFile(join(work, 'package.json'), JSON.stringify({ main: './out/main/index.js' }))
  for (const [name, content] of Object.entries(files)) {
    await mkdir(join(work, name, '..'), { recursive: true })
    await writeFile(join(work, name), content)
  }
  return work
}

describe('the folders', () => {
  it('finds the checkout from the fixtures folder', () => {
    expect(repoRoot).toBe(resolve(import.meta.dirname, '..', '..', '..'))
  })

  it('takes the app from the checkout, or from KEYREC_E2E_APP_DIR', async () => {
    vi.stubEnv('KEYREC_E2E_APP_DIR', '')
    vi.resetModules()
    expect((await import('../../e2e/fixtures/build')).appDir).toBe(repoRoot)

    vi.stubEnv('KEYREC_E2E_APP_DIR', work)
    vi.resetModules()
    expect((await import('../../e2e/fixtures/build')).appDir).toBe(work)
  })
})

describe('hasTestSeams', () => {
  it('finds the marker in any script of the main bundle, in a folder below it too', async () => {
    const folder = await appFolder({
      'out/main/index.js': 'console.log("main")',
      'out/main/chunks/install-1.js': `const tag = '${TEST_SEAM_MARKER}'`,
    })

    expect(hasTestSeams(join(folder, 'out', 'main'))).toBe(true)
  })

  it('does not find it in a production bundle, or in a file that is not a script', async () => {
    const folder = await appFolder({
      'out/main/index.js': 'console.log("main")',
      'out/main/notes.txt': TEST_SEAM_MARKER,
    })

    expect(hasTestSeams(join(folder, 'out', 'main'))).toBe(false)
  })
})

describe('assertBuilt', () => {
  it('says to build when there is no main script, and what to run', async () => {
    const folder = await appFolder()

    expect(() => {
      assertBuilt({ folder })
    }).toThrow(/does not exist.*npm run build:test/su)
  })

  it('refuses a production build when the run needs the seams, and says why', async () => {
    const folder = await appFolder({ 'out/main/index.js': 'console.log("a production build")' })

    expect(() => {
      assertBuilt({ folder })
    }).toThrow(/built without the test seams.*npm run build:test/su)
  })

  it('accepts a test build, and a production build when no seam is needed', async () => {
    const test = await appFolder({ 'out/main/index.js': `const m = '${TEST_SEAM_MARKER}'` })
    expect(() => {
      assertBuilt({ folder: test })
    }).not.toThrow()

    await writeFile(join(test, 'out', 'main', 'index.js'), 'console.log("production")')
    expect(() => {
      assertBuilt({ folder: test, seams: false })
    }).not.toThrow()
  })
})

describe('launchEnv', () => {
  it('drops ELECTRON_RUN_AS_NODE, in any case, and a KEYREC_TEST_CONFIG of the parent', () => {
    vi.stubEnv('ELECTRON_RUN_AS_NODE', '1')
    vi.stubEnv('electron_run_as_node', '1')
    vi.stubEnv('KEYREC_TEST_CONFIG', '/somewhere/else.json')
    vi.stubEnv('KEYREC_TEST03_KEEP', 'yes')

    const env = launchEnv()

    expect(Object.keys(env).map((name) => name.toUpperCase())).not.toContain('ELECTRON_RUN_AS_NODE')
    expect(env.KEYREC_TEST_CONFIG).toBeUndefined()
    expect(env.KEYREC_TEST03_KEEP).toBe('yes')
  })

  it('sends the logging of Electron to stderr, and lets the caller add and override', () => {
    vi.stubEnv('ELECTRON_ENABLE_LOGGING', '0')

    const env = launchEnv({ KEYREC_TEST_CONFIG: '/cfg.json', ELECTRON_ENABLE_LOGGING: '2' })

    expect(env.KEYREC_TEST_CONFIG).toBe('/cfg.json')
    expect(env.ELECTRON_ENABLE_LOGGING).toBe('2')
    expect(launchEnv().ELECTRON_ENABLE_LOGGING).toBe('1')
  })
})

describe('localeEnv', () => {
  it('writes a language tag the way POSIX does', () => {
    expect(localeEnv('pt-BR')).toEqual({
      LANG: 'pt_BR.UTF-8',
      LC_ALL: 'pt_BR.UTF-8',
      LANGUAGE: 'pt_BR',
    })
    expect(localeEnv('en-US').LANG).toBe('en_US.UTF-8')
  })
})
