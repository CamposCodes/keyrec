import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// ARCH-19: .github/workflows/e2e-packaged.yml, the pipeline that packages the app with the e2e fuse
// profile and runs tests/e2e/packaged against it on the three operating systems.
//
// The workflow itself can only run on GitHub. What can be pinned here is what must not drift: the
// executables of the matrix against what electron-builder writes, the one profile and the one
// output folder, the rules that keep an e2e build away from a release (no tag, nothing uploaded
// but test results, no secrets), and the order of the steps. The text is read, not parsed: the repo
// has no YAML parser as a direct dependency, and scripts/whisper/build.test.mjs checks its
// workflow the same way.

const root = fileURLToPath(new URL('../../', import.meta.url))
const read = (...parts: string[]): string => readFileSync(join(root, ...parts), 'utf8')

const builder = read('electron-builder.yml')

/** The workflow as written, comments included: the phase-2 macOS entry waits in a comment. */
const raw = read('.github', 'workflows', 'e2e-packaged.yml')

/** The workflow without its comment lines, so that a rule written in prose is not taken for code. */
const code = raw
  .split('\n')
  .filter((line) => !/^\s*#/u.test(line))
  .join('\n')

const PACKAGE_STEP = 'Package the e2e build (unsigned, fuse profile e2e)'

/** The text of the step that is called `name`, up to the next step. */
function step(name: string): string {
  const start = code.indexOf(`- name: ${name}`)
  expect(start, `a step called "${name}"`).toBeGreaterThanOrEqual(0)
  const next = code.indexOf('\n      - name:', start + 1)
  return code.slice(start, next < 0 ? undefined : next)
}

/** The entries of the matrix, by `os`: `executable`, `build_flags` and `adhoc_sign`. */
function matrix(): Record<string, Record<string, string>> {
  const entries: Record<string, Record<string, string>> = {}
  for (const block of code.split(/^\s+- os: /mu).slice(1)) {
    const [os = '', ...lines] = block.split('\n')
    const fields: Record<string, string> = {}
    for (const line of lines) {
      const match = /^\s+(\w+): (.*)$/u.exec(line)
      if (match?.[1] === undefined || match[2] === undefined) break
      fields[match[1]] = match[2].replace(/^"(.*)"$/u, '$1')
    }
    entries[os.trim()] = fields
  }
  return entries
}

describe('e2e-packaged.yml', () => {
  it('pins every action by commit SHA with a version comment', () => {
    const uses = [...code.matchAll(/^\s*(?:- )?uses:\s*(\S+)(.*)$/gmu)]
    expect(uses.length).toBeGreaterThanOrEqual(3)
    for (const [, action = '', rest = ''] of uses) {
      expect(action).toMatch(/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/u)
      expect(rest, action).toMatch(/#\s*v\d+\.\d+\.\d+/u)
    }
  })

  it('has empty workflow permissions and gives its one job read access to the contents', () => {
    expect(code).toMatch(/^permissions: \{\}$/mu)
    expect(code.slice(code.indexOf('\njobs:'))).toMatch(
      /^\s{4}permissions:\n\s{6}contents: read$/mu,
    )
    expect(code).not.toMatch(/\bwrite\b/u)
  })

  it('has no secrets, no pull_request_target and nothing that runs for a tag', () => {
    expect(code).not.toMatch(/secrets\./u)
    expect(code).not.toMatch(/pull_request_target/u)
    // A push to main, pull requests and a manual run, and no `tags:` filter.
    const triggers = code.slice(code.indexOf('\non:'), code.indexOf('\npermissions:'))
    expect(triggers).toMatch(/push:\n\s+branches: \[main\]/u)
    expect(triggers).not.toMatch(/tags/u)
    // A manual run on a tag is skipped, and build/afterPack-fuses.ts refuses that build as well.
    expect(code).toMatch(/^\s+if: \$\{\{ github\.ref_type != 'tag' \}\}$/mu)
  })

  it('runs on Windows and Linux, each with the executable that electron-builder writes', () => {
    const entries = matrix()
    // v1 is Windows only; macOS comes back in phase 2, with its entry kept as a comment in the workflow.
    expect(Object.keys(entries).sort()).toEqual(['ubuntu-latest', 'windows-latest'])
    // productName is the name of the .exe and of the .app, linux.executableName that of the binary.
    const productName = /^productName:\s*(\S+)\s*$/mu.exec(builder)?.[1]
    const executableName = /^\s+executableName:\s*(\S+)\s*$/mu.exec(builder)?.[1]
    expect(productName).toBe('KEYREC')
    expect(executableName).toBe('keyrec')
    expect(
      Object.fromEntries(Object.entries(entries).map(([os, fields]) => [os, fields.executable])),
    ).toEqual({
      'ubuntu-latest': 'dist-e2e/linux-unpacked/keyrec',
      'windows-latest': 'dist-e2e/win-unpacked/KEYREC.exe',
    })
    // The macOS entry waits in a comment, with the folder electron-builder names after the CPU.
    expect(raw).toContain('#     executable: dist-e2e/mac*/KEYREC.app/Contents/MacOS/KEYREC')
    // `directories.output` stays dist: the e2e build goes to dist-e2e by the command line only, so it
    // can never overwrite what a plain `npm run dist` writes.
    expect(builder).toMatch(/^directories:\n(?:\s+.*\n)*?\s+output: dist\s*$/mu)
  })

  it('packages with the e2e fuse profile into dist-e2e, unsigned and unpublished', () => {
    const packaging = step(PACKAGE_STEP)
    expect(packaging).toMatch(/^\s+KEYREC_FUSE_PROFILE: e2e$/mu)
    expect(packaging).toContain(
      'npm run dist -- --dir -c.directories.output=dist-e2e --publish never',
    )
    // The e2e profile is refused with forceCodeSigning (build/afterPack-fuses.ts), so never ask for it.
    expect(code).not.toMatch(/forceCodeSigning/u)
    // It is the only place that names a profile, and the name is e2e.
    expect(
      [...code.matchAll(/KEYREC_FUSE_PROFILE[:=]\s*(\S+)/gu)].map((match) => match[1]),
    ).toEqual(['e2e'])
  })

  it('signs nothing on Windows and Linux; the ad hoc macOS signature waits for phase 2', () => {
    const entries = matrix()
    expect(raw).toContain('#     build_flags: "-c.mac.identity=- -c.mac.hardenedRuntime=false"')
    expect(raw).toContain('#     adhoc_sign: "true"')
    for (const os of ['ubuntu-latest', 'windows-latest']) {
      expect(entries[os], os).toMatchObject({ build_flags: '', adhoc_sign: 'false' })
    }
    const packaging = step(PACKAGE_STEP)
    expect(packaging).toMatch(/^\s+CSC_FOR_PULL_REQUEST: \$\{\{ matrix\.adhoc_sign \}\}$/mu)
    expect(packaging).toMatch(/^\s+CSC_IDENTITY_AUTO_DISCOVERY: "false"$/mu)
  })

  it('checks the fuses with the e2e profile, then runs the packaged project on the executable', () => {
    const names = [...code.matchAll(/^\s+- name: (.*)$/gmu)].map((match) => match[1])
    const order = [
      PACKAGE_STEP,
      'Locate the executable',
      'Check the fuses of the build (profile e2e)',
      'Run the packaged specs',
    ].map((name) => names.indexOf(name))
    expect(
      order.every((index) => index >= 0),
      'every step is there',
    ).toBe(true)
    expect(order, 'and they come in this order').toEqual([...order].sort((a, b) => a - b))

    // The path is made absolute (the fixtures start the app from another working directory) and
    // handed on through the environment file, which is what makes the `packaged` project exist.
    const locate = step('Locate the executable')
    expect(locate).toContain("require('node:path').resolve(process.argv[1])")
    expect(locate).toContain('KEYREC_E2E_EXECUTABLE=${executable}')
    expect(locate).toContain('>> "${GITHUB_ENV}"')
    expect(locate).toContain('-ne 1')

    expect(step('Check the fuses of the build (profile e2e)')).toContain(
      'build/afterPack-fuses.ts --check "${KEYREC_E2E_EXECUTABLE}" --profile e2e',
    )

    // A display for the packaged Electron on Linux. The sandbox variable stays unset.
    const run = step('Run the packaged specs')
    expect(run).toContain('npx playwright test --project=packaged')
    expect(run).toContain('xvfb-run --auto-servernum')
    expect(code).not.toMatch(/KEYREC_E2E_SANDBOX/u)
  })

  it('uploads the results of a failed run and never the build', () => {
    const upload = code.slice(code.indexOf('uses: actions/upload-artifact'))
    const paths = /path: \|\n((?:\s+\S+\n)+)/u
      .exec(upload)?.[1]
      ?.split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
    expect(paths).toEqual(['test-results/', 'playwright-report/', 'e2e-app-logs/'])
    expect(upload).not.toContain('dist-e2e')
    expect(code).toMatch(/^\s+if: \$\{\{ failure\(\) \}\}$/mu)
  })

  it('runs the spec that exists, in the project that playwright.config.ts defines', () => {
    expect(existsSync(join(root, 'tests', 'e2e', 'packaged', 'launch.spec.ts'))).toBe(true)
    const config = read('playwright.config.ts')
    expect(config).toContain("name: 'packaged'")
    expect(config).toContain('process.env.KEYREC_E2E_EXECUTABLE')
  })
})
