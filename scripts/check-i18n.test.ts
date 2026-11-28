import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

// `npm run check:i18n` is a CI gate, so these tests run the script itself, as a separate Node
// process with the flag package.json gives it. That also proves that Node's native type stripping
// can run it and everything it imports. The rules are unit-tested in src/shared/i18n/check.test.ts.
// Starting Node and the type stripper takes a second or two on a busy machine: the cases run side
// by side, and the timeout is generous.

const root = resolve(import.meta.dirname, '..')
const script = join(root, 'scripts', 'check-i18n.ts')
const fixtures = 'tests/fixtures/i18n'
const execFileAsync = promisify(execFile)

interface Run {
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
}

async function run(args: readonly string[], env: Record<string, string> = {}): Promise<Run> {
  try {
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', script, ...args],
      { cwd: root, encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: '', ...env } },
    )
    return { code: 0, stdout, stderr }
  } catch (error) {
    // execFile rejects on a non-zero exit code, and attaches the code and the output.
    const failure = error as { code?: unknown; stdout?: string; stderr?: string }
    return {
      code: typeof failure.code === 'number' ? failure.code : null,
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? '',
    }
  }
}

/** Writes `{ 'pt-BR/common.json': '{...}' }` under a fresh temporary folder, runs `body`, cleans up. */
async function withLocales(
  files: Record<string, string>,
  body: (folder: string) => Promise<void>,
): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), 'keyrec-i18n-'))
  try {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(folder, path)), { recursive: true })
      writeFileSync(join(folder, path), content)
    }
    await body(folder)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

describe.concurrent('npm run check:i18n', { timeout: 60_000 }, () => {
  it('is what the npm script runs', () => {
    const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>
    }
    expect(packageJson.scripts['check:i18n']).toMatch(/^node .*scripts\/check-i18n\.ts$/)
  })

  it('passes on the catalogs that ship with the app', async () => {
    const result = await run([])
    // Node itself may print a warning of its own to stderr; the tool must not print anything.
    expect(result.stderr).not.toContain('check:i18n')
    expect(result.stdout).toMatch(
      /^check:i18n: OK, en, pt-BR are in step \(\d+ messages in en\)\n$/,
    )
    expect(result.code).toBe(0)
  })

  it('passes on locales that are in step', async () => {
    const result = await run(['--locales', `${fixtures}/in-step`])
    expect(result.stdout).toBe('check:i18n: OK, en, pt-BR are in step (3 messages in en)\n')
    expect(result.code).toBe(0)
  })

  describe('a missing pt-BR key', () => {
    const missing = `${fixtures}/missing-key`
    const line = `${missing}/pt-BR/common.json: common.actions.save: missing translation (en: "Save") [missing-key]`

    it('fails the check and names the file, the key and the English text', async () => {
      const result = await run(['--locales', missing])
      expect(result.code).toBe(1)
      expect(result.stderr).toContain(`${line}\ncheck:i18n: 1 problem found\n`)
      expect(result.stdout).toBe('')
    })

    it('adds a workflow annotation under GitHub Actions, and takes --locales=<folder> too', async () => {
      const result = await run([`--locales=${missing}`], { GITHUB_ACTIONS: 'true' })
      expect(result.code).toBe(1)
      expect(result.stdout).toBe(
        `::error file=${missing}/pt-BR/common.json,title=check%3Ai18n (missing-key)::common.actions.save: missing translation (en: "Save")\n`,
      )
    })
  })

  it('reports every kind of problem it finds, then fails', async () => {
    await withLocales(
      {
        'en/common.json': '{ "a": "A" }',
        'en/tray.json': '{ "start": "Start" }',
        'pt-BR/common.json': '{ "a": "A", "extra": "x" }',
        'fr/common.json': '{ "a": "A" }',
      },
      async (folder) => {
        const result = await run(['--locales', folder])
        expect(result.code).toBe(1)
        expect(result.stderr).toContain('[missing-namespace]')
        expect(result.stderr).toContain('[unknown-key]')
        expect(result.stderr).toContain('[unknown-locale]')
        expect(result.stderr).toContain('3 problems found')
      },
    )
  })

  it('reports a file that is not valid JSON, without piling on', async () => {
    await withLocales(
      { 'en/common.json': '{ "a": "A" }', 'pt-BR/common.json': '{ "a": "A", }' },
      async (folder) => {
        const result = await run(['--locales', folder])
        expect(result.code).toBe(1)
        expect(result.stderr).toContain('pt-BR/common.json')
        expect(result.stderr).toContain('not valid JSON')
        expect(result.stderr).toContain('[invalid-json]')
        expect(result.stderr).toContain('1 problem found')
      },
    )
  })

  it('ignores dot files, other file types and loose files', async () => {
    await withLocales(
      {
        'en/common.json': '{ "a": "A" }',
        'en/notes.md': 'not a catalog',
        'en/.DS_Store': '',
        'pt-BR/common.json': '{ "a": "A" }',
        'pt-BR/common.json.bak': '{ "gone": "x" }',
        '.hidden/common.json': '{ }',
        'README.md': 'locales',
      },
      async (folder) => {
        expect((await run(['--locales', folder])).code).toBe(0)
      },
    )
  })

  describe('when it cannot run', () => {
    it('exits with 2 for a folder that does not exist', async () => {
      const result = await run(['--locales', join(tmpdir(), 'keyrec-i18n-does-not-exist')])
      expect(result.code).toBe(2)
      expect(result.stderr).toContain('cannot read')
    })

    it('exits with 2 for an argument it does not know, and prints the usage', async () => {
      const result = await run(['--nope'])
      expect(result.code).toBe(2)
      expect(result.stderr).toContain('unexpected argument "--nope"')
      expect(result.stderr).toContain('usage: node scripts/check-i18n.ts')
    })

    it('prints the usage for --help and exits with 0', async () => {
      const result = await run(['--help'])
      expect(result.code).toBe(0)
      expect(result.stdout).toContain('usage: node scripts/check-i18n.ts [--locales <folder>]')
    })
  })
})
