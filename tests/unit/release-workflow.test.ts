import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { detectPackage } from '../../scripts/verify-signatures.guards.ts'
import { FORBIDDEN_TRAILERS } from '../../scripts/verify-signatures.notes.ts'
import { PLAN_ENV, type Stage } from '../../scripts/verify-signatures.plan.ts'

// ARCH-17: .github/workflows/release.yml. The workflow only runs on GitHub (and releases unsigned since
// the decision of 2026-12-04, with the signing steps gated by secrets that may appear later), so what is
// tested here is what can be: that it is built the way docs/plan/01 section 9 and the change requests
// for ARCH-17 ask (pinned actions, least privilege, secrets only where they are needed, every signing
// step gated by the plan, forceCodeSigning, the update feed flags, the guards in the right order), and
// that the names it uses are the names that electron-builder 26.18.1 and whisper-build.yml really have.
// The workflow is also checked by actionlint (shellcheck included) when it is changed; that is not part
// of `npm test` because it needs a binary.
//
// The YAML is read with js-yaml, which electron-builder installs (a DEP-AMEND request would make it a
// direct devDependency, like the other packages that tests/unit/electron-builder-config.test.ts uses).

const root = fileURLToPath(new URL('../../', import.meta.url))
const nodeRequire = createRequire(import.meta.url)
const yaml = nodeRequire('js-yaml') as { load: (text: string) => unknown }

interface Step {
  name?: string
  id?: string
  if?: string
  uses?: string
  with?: Record<string, unknown>
  env?: Record<string, string>
  run?: string
}

interface Job {
  name?: string
  needs?: string | string[]
  if?: string
  uses?: string
  with?: Record<string, unknown>
  secrets?: Record<string, string>
  permissions?: Record<string, string>
  environment?: string
  'runs-on'?: string
  'timeout-minutes'?: number
  strategy?: { 'fail-fast'?: boolean; matrix?: { include?: Record<string, string>[] } }
  env?: Record<string, string>
  outputs?: Record<string, string>
  steps?: Step[]
}

interface Workflow {
  name?: string
  on?: Record<string, unknown>
  permissions?: Record<string, string>
  concurrency?: { group?: string; 'cancel-in-progress'?: boolean }
  env?: Record<string, string>
  defaults?: { run?: { shell?: string } }
  jobs: Record<string, Job>
}

const releaseText = readFileSync(join(root, '.github', 'workflows', 'release.yml'), 'utf8')
const release = yaml.load(releaseText) as Workflow
const whisperText = readFileSync(join(root, '.github', 'workflows', 'whisper-build.yml'), 'utf8')
const whisper = yaml.load(whisperText) as {
  on: { workflow_call: { inputs: Record<string, unknown>; secrets: Record<string, unknown> } }
}

function job(name: string): Job {
  const found = release.jobs[name]
  if (found === undefined) throw new Error(`release.yml has no job "${name}"`)
  return found
}

function stepsOf(name: string): Step[] {
  return job(name).steps ?? []
}

function step(jobName: string, name: RegExp): Step {
  const found = stepsOf(jobName).find((candidate) => name.test(candidate.name ?? ''))
  if (found === undefined) throw new Error(`${jobName} has no step named like ${String(name)}`)
  return found
}

const needs = (name: string): string[] => {
  const value = job(name).needs
  return value === undefined ? [] : Array.isArray(value) ? value : [value]
}

const allSteps = (): { jobName: string; step: Step }[] =>
  Object.keys(release.jobs).flatMap((jobName) =>
    stepsOf(jobName).map((item) => ({ jobName, step: item })),
  )

/** Lines of release.yml that are not comments. */
const codeLines = releaseText.split('\n').filter((line) => !/^\s*#/.test(line))

const SECRET_REF = /\$\{\{\s*secrets\.([A-Za-z0-9_]+)\s*\}\}/g
const VAR_REF = /\$\{\{\s*vars\.([A-Za-z0-9_]+)\s*\}\}/g
const refs = (pattern: RegExp, text: string): string[] =>
  [...text.matchAll(pattern)].map((m) => m[1] ?? '')

const OS_STEPS = ['windows', 'macos', 'linux'] as const

describe('release.yml: triggers', () => {
  it('runs for a version tag and by hand, and for nothing else', () => {
    expect(Object.keys(release.on ?? {}).sort()).toEqual(['push', 'workflow_dispatch'])
    expect((release.on?.push as { tags?: string[] }).tags).toEqual(['v*'])
    // No pull request (a fork must never reach the secrets), no schedule, no chained workflow.
    for (const trigger of ['pull_request', 'pull_request_target', 'schedule', 'workflow_run']) {
      expect(release.on).not.toHaveProperty(trigger)
    }
  })

  it('has a dry-run input that only lets the macOS build go on without ffmpeg', () => {
    const inputs = (
      release.on?.workflow_dispatch as {
        inputs: Record<string, { type: string; default: unknown }>
      }
    ).inputs
    expect(Object.keys(inputs)).toEqual(['allow_missing_ffmpeg'])
    expect(inputs.allow_missing_ffmpeg).toMatchObject({ type: 'boolean', default: false })
  })

  it('never cancels a release in flight, and one release per ref at a time', () => {
    expect(release.concurrency).toEqual({
      group: 'release-${{ github.ref }}',
      'cancel-in-progress': false,
    })
  })
})

describe('release.yml: least privilege', () => {
  it('has empty workflow permissions and a permissions block on every job', () => {
    expect(release.permissions).toEqual({})
    for (const [name, value] of Object.entries(release.jobs)) {
      expect(value.permissions, name).toBeDefined()
    }
  })

  it('asks each job for what it needs and for nothing more', () => {
    expect(job('preflight').permissions).toEqual({ contents: 'read', actions: 'read' })
    expect(job('build').permissions).toEqual({ contents: 'read' })
    expect(job('finalize').permissions).toEqual({
      contents: 'read',
      'id-token': 'write',
      attestations: 'write',
      'artifact-metadata': 'write',
    })
    expect(job('publish').permissions).toEqual({ contents: 'write' })
  })

  it('gives the whisper call exactly what the called workflow asks for anywhere in it', () => {
    // A called workflow cannot ask for more than its caller allows, even in a job that is skipped, so
    // the caller has to grant the permissions of whisper-build.yml's release job.
    const releaseJob = (
      yaml.load(whisperText) as { jobs: { release: { permissions: Record<string, string> } } }
    ).jobs.release
    expect(job('whisper').permissions).toEqual(releaseJob.permissions)
  })

  it('writes to the repository in two jobs only: the release, and the skipped one of the whisper call', () => {
    const writers = Object.entries(release.jobs)
      .filter(([, value]) => value.permissions?.contents === 'write')
      .map(([name]) => name)
    expect(writers.sort()).toEqual(['publish', 'whisper'])
  })

  it('keeps the signing environment out of the jobs that do not sign', () => {
    expect(job('build').environment).toBe('release')
    expect(job('finalize').environment).toBe('release')
    for (const name of ['preflight', 'whisper', 'publish'])
      expect(job(name).environment, name).toBeUndefined()
  })
})

describe('release.yml: supply chain (the rules at the top of ci.yml)', () => {
  it('pins every action by full commit SHA, with the version in a comment', () => {
    const uses = [...releaseText.matchAll(/^\s*(?:- )?uses:\s*(\S+)(.*)$/gm)]
    expect(uses.length).toBeGreaterThanOrEqual(10)
    for (const [, action = '', rest = ''] of uses) {
      if (action.startsWith('./')) {
        expect(action).toBe('./.github/workflows/whisper-build.yml')
        continue
      }
      expect(action, action).toMatch(/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/)
      expect(rest, action).toMatch(/#\s*v\d+\.\d+\.\d+/)
    }
  })

  it('uses the same pin for an action as ci.yml and whisper-build.yml do', () => {
    const others = [
      readFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'utf8'),
      whisperText,
    ].join('\n')
    const pinned = (text: string): Map<string, Set<string>> => {
      const map = new Map<string, Set<string>>()
      for (const [, action = '', sha = ''] of text.matchAll(
        /uses:\s*([\w.-]+\/[\w./-]+)@([0-9a-f]{40})/g,
      )) {
        map.set(action, (map.get(action) ?? new Set<string>()).add(sha))
      }
      return map
    }
    const known = pinned(others)
    for (const [action, shas] of pinned(releaseText)) {
      expect(
        known.get(action),
        `${action} is not pinned anywhere else yet: verify its SHA`,
      ).toBeDefined()
      for (const sha of shas) expect(known.get(action)?.has(sha), `${action}@${sha}`).toBe(true)
    }
  })

  it('has no cache of any kind, and checks out without persisted credentials', () => {
    expect(releaseText).not.toMatch(/actions\/cache/)
    for (const { step: item } of allSteps()) {
      if (item.uses?.startsWith('actions/setup-node@') === true) {
        expect(item.with).toMatchObject({ 'package-manager-cache': false })
        expect(item.with).not.toHaveProperty('cache')
      }
      if (item.uses?.startsWith('actions/checkout@') === true) {
        expect(item.with).toMatchObject({ 'persist-credentials': false })
      }
    }
  })

  it('has a timeout on every job that runs steps, and bash as its shell', () => {
    for (const [name, value] of Object.entries(release.jobs)) {
      if (value.uses !== undefined) continue
      expect(value['timeout-minutes'], name).toBeGreaterThan(0)
      expect(value['timeout-minutes'], name).toBeLessThanOrEqual(120)
    }
    expect(release.defaults?.run?.shell).toBe('bash')
  })

  it('uses the Node of ci.yml', () => {
    const ci = readFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'utf8')
    expect(/NODE_VERSION:\s*(\S+)/.exec(ci)?.[1]).toBe(release.env?.NODE_VERSION)
  })

  it('never puts an expression inside a script, which is how an input becomes a command', () => {
    for (const { jobName, step: item } of allSteps()) {
      expect(item.run ?? '', `${jobName}: ${item.name ?? ''}`).not.toContain('${{')
    }
  })

  it('never turns on the e2e fuse profile, which a release must not receive', () => {
    expect(codeLines.join('\n')).not.toContain('KEYREC_FUSE_PROFILE')
  })

  it('never publishes by itself: electron-builder runs with --publish never, the draft is made by gh', () => {
    for (const { step: item } of allSteps()) {
      if (/(?:^|\s)electron-builder(?:\s|$)/m.test(item.run ?? ''))
        expect(item.run).toContain('--publish never')
      expect(item.run ?? '').not.toMatch(/--publish\s+(always|onTag|onTagOrDraft)/)
    }
  })
})

describe('release.yml: secrets', () => {
  const secretNames = new Set(
    Object.values(PLAN_ENV)
      .flat()
      .filter((name) => !name.startsWith('AZURE_TS_') && name !== 'GPG_KEY_FINGERPRINT'),
  )
  const variableNames = new Set([
    'AZURE_TS_ENDPOINT',
    'AZURE_TS_ACCOUNT',
    'AZURE_TS_PROFILE',
    'AZURE_TS_PUBLISHER',
    'GPG_KEY_FINGERPRINT',
  ])

  it('uses only secrets and variables that the plan knows, with the name that it reads them under', () => {
    const used = new Set(refs(SECRET_REF, releaseText))
    for (const name of used) expect(secretNames.has(name), `secrets.${name}`).toBe(true)
    for (const name of new Set(refs(VAR_REF, releaseText))) {
      expect(variableNames.has(name), `vars.${name}`).toBe(true)
    }
    // Every secret that the plan reads is used somewhere, or the plan would wait for a secret for ever.
    for (const name of secretNames) expect(used.has(name), name).toBe(true)
    for (const { step: item } of allSteps()) {
      for (const [key, value] of Object.entries(item.env ?? {})) {
        for (const secret of refs(SECRET_REF, value)) expect(key).toBe(secret)
        for (const variable of refs(VAR_REF, value)) expect(key).toBe(variable)
      }
    }
  })

  it('puts a secret in the env of a step, never of a job, never in `with`', () => {
    for (const [name, value] of Object.entries(release.jobs)) {
      for (const text of Object.values(value.env ?? {})) {
        expect(refs(SECRET_REF, text), `${name}: job env`).toEqual([])
      }
    }
    for (const { jobName, step: item } of allSteps()) {
      expect(
        refs(SECRET_REF, JSON.stringify(item.with ?? {})),
        `${jobName}: ${item.name ?? ''}`,
      ).toEqual([])
    }
  })

  it('gives secrets to our own plan script, to electron-builder and to gpg, and to nothing that runs npm', () => {
    const holders = allSteps().filter(({ step: item }) =>
      Object.values(item.env ?? {}).some((value) => refs(SECRET_REF, value).length > 0),
    )
    expect(holders.length).toBeGreaterThanOrEqual(6)
    for (const { jobName, step: item } of holders) {
      const run = item.run ?? ''
      expect(
        /verify-signatures\.ts plan /.test(run) ||
          /npx --no-install electron-builder/.test(run) ||
          /gpg --batch --import/.test(run),
        `${jobName}: ${item.name ?? ''}`,
      ).toBe(true)
      expect(run, `${jobName}: ${item.name ?? ''}`).not.toMatch(/npm (ci|run|audit|install)/)
    }
  })

  it('runs the plan of every signing stage, with the environment that the plan reads', () => {
    const stages: [Stage, string, RegExp][] = [
      ['preflight', 'preflight', /^Plan the release/],
      ['windows', 'build', /^Plan the signing \(Windows\)/],
      ['macos', 'build', /^Plan the signing and notarization \(macOS\)/],
      ['finalize', 'finalize', /^Plan the GPG signing/],
    ]
    for (const [stage, jobName, name] of stages) {
      const item = step(jobName, name)
      expect(item.run, stage).toMatch(new RegExp(`verify-signatures\\.ts plan ${stage}$`))
      const mapped = Object.keys(item.env ?? {}).filter((key) => key !== 'REPO_PRIVATE')
      expect(mapped.sort(), stage).toEqual([...PLAN_ENV[stage]].sort())
    }
    expect(step('preflight', /^Plan the release/).env).toHaveProperty(
      'REPO_PRIVATE',
      '${{ github.event.repository.private }}',
    )
  })

  it('hands the later stages the mode that the preflight decided', () => {
    expect(job('build').env?.RELEASE_MODE).toBe('${{ needs.preflight.outputs.mode }}')
    expect(job('finalize').env?.RELEASE_MODE).toBe('${{ needs.preflight.outputs.mode }}')
  })

  it('puts the plan first in the build job, before anything is installed, so that a missing secret fails early', () => {
    const names = stepsOf('build').map((item) => item.name ?? '')
    const plan = names.findIndex((name) => name.startsWith('Plan the signing'))
    const install = names.findIndex((name) => name === 'Install dependencies')
    expect(plan).toBeGreaterThan(-1)
    expect(plan).toBeLessThan(install)
  })
})

describe('release.yml: the whisper-cli signing call (CHANGE-REQUESTS "From TRX-04" and "From TRX-07")', () => {
  it('calls whisper-build.yml, with sign decided by the preflight and no release of its own', () => {
    const call = job('whisper')
    expect(call.uses).toBe('./.github/workflows/whisper-build.yml')
    expect(needs('whisper')).toEqual(['preflight'])
    expect(call.with).toEqual({
      sign: "${{ needs.preflight.outputs.whisper_sign == 'true' }}",
      release_tag: '',
      attest: false,
    })
    // Only inputs that whisper-build.yml has.
    for (const key of Object.keys(call.with ?? {}))
      expect(whisper.on.workflow_call.inputs).toHaveProperty(key)
  })

  it('passes every secret of the called workflow, under its own name, and no other', () => {
    const wanted = Object.keys(whisper.on.workflow_call.secrets).sort()
    expect(Object.keys(job('whisper').secrets ?? {}).sort()).toEqual(wanted)
    for (const [name, value] of Object.entries(job('whisper').secrets ?? {})) {
      expect(value).toBe(`\${{ secrets.${name} }}`)
    }
    expect([...PLAN_ENV.preflight].sort()).toEqual(wanted)
  })

  it('installs what the whisper job of this run made, then checks the packaged copy (the post-pack guard)', () => {
    const download = step('build', /^Download whisper-cli/)
    expect(download.uses).toMatch(/^actions\/download-artifact@/)
    expect(download.with).toMatchObject({ name: 'whisper-cli-release' })
    // That is the artifact that whisper-build.yml uploads.
    expect(whisperText).toMatch(/name:\s*whisper-cli-release\b/)
    const install = step('build', /^Install whisper-cli/).run ?? ''
    expect(install).toContain(
      'node scripts/fetch-whisper.mjs --manifest resources/whisper/binaries.json --source',
    )
    const guard =
      step('build', /^Check whisper-cli against its checksums after packaging/).run ?? ''
    expect(guard).toContain('node scripts/fetch-whisper.mjs --check --target')
    expect(guard).toContain('/whisper"')
  })

  it('needs the whisper job to have finished before anything is built', () => {
    expect(needs('build').sort()).toEqual(['preflight', 'whisper'])
  })
})

describe('release.yml: the build job', () => {
  const matrix = job('build').strategy?.matrix?.include ?? []

  it('builds Windows, macOS and Linux on runners that are pinned to a version', () => {
    expect(matrix.map((entry) => entry.os)).toEqual([...OS_STEPS])
    for (const entry of matrix)
      expect(entry.runner).toMatch(/^(windows-\d+|macos-\d+|ubuntu-\d+\.\d+)$/)
    expect(job('build').strategy?.['fail-fast']).toBe(false)
  })

  it('names unpacked folders that electron-builder writes, and targets that the pins have', () => {
    const targets = [
      'win32-x64',
      'win32-arm64',
      'darwin-arm64',
      'darwin-x64',
      'linux-x64',
      'linux-arm64',
    ]
    for (const entry of matrix) {
      const lines = (entry.packages ?? '').split('\n').filter((line) => line !== '')
      expect(lines).toHaveLength(2)
      const keys: string[] = []
      for (const line of lines) {
        const [dir = '', executable = '', resources = '', target = ''] = line.split('|')
        expect(detectPackage(dir.replace(/^dist\//, '')), dir).toBeDefined()
        expect(executable).toMatch(/^(KEYREC\.exe|KEYREC\.app|keyrec)$/)
        expect(resources).toMatch(/^(resources|KEYREC\.app\/Contents\/Resources)$/)
        expect(targets).toContain(target)
        keys.push(target)
      }
      for (const argument of ['ffmpeg_args', 'whisper_args'] as const) {
        expect(
          [...(entry[argument] ?? '').matchAll(/--target (\S+)/g)].map((m) => m[1]).sort(),
          argument,
        ).toEqual([...keys].sort())
      }
      expect(
        entry.host_resources?.startsWith(lines[0]?.split('|')[0] ?? '#') === true ||
          entry.os === 'macos',
      ).toBe(true)
      // Linux writes one file per CPU: latest-linux.yml (x64) and latest-linux-arm64.yml.
      for (const name of (entry.update_info ?? '').split(' ')) {
        expect(name).toMatch(/^latest(-mac|-linux|-linux-arm64)?\.yml$/)
      }
      expect(entry.artifact_paths).toContain('dist/latest*.yml')
    }
  })

  it('keeps every step that belongs to one OS behind a condition on that OS', () => {
    for (const item of stepsOf('build')) {
      const name = item.name ?? ''
      if (/\((Windows|macOS|Linux)\)/.test(name)) {
        const os = /\((Windows|macOS|Linux)\)/.exec(name)?.[1]?.toLowerCase() ?? ''
        expect(item.if, name).toContain(`matrix.os == '${os}'`)
      }
    }
    expect(step('build', /^Verify the Windows signatures/).if).toContain(
      "steps.plan_windows.outputs.sign == 'true'",
    )
    expect(step('build', /^Verify the macOS signatures/).if).toContain(
      "steps.plan_macos.outputs.sign == 'true'",
    )
  })

  describe('electron-builder (CHANGE-REQUESTS "From ARCH-15" and "From ARCH-16")', () => {
    const packaging = [
      'Package and sign \\(Windows\\)',
      'Package, sign and notarize \\(macOS\\)',
      'Package \\(Linux\\)',
    ].map((name) => step('build', new RegExp(`^${name}`)))

    it('publishes to github CamposCodes/keyrec by -c flags, in every package step, with no publish block in the yml', () => {
      expect(release.env).toMatchObject({ RELEASE_OWNER: 'CamposCodes', RELEASE_REPO: 'keyrec' })
      for (const item of packaging) {
        expect(item.run, item.name).toContain('"-c.publish.provider=github"')
        expect(item.run, item.name).toContain('"-c.publish.owner=${RELEASE_OWNER}"')
        expect(item.run, item.name).toContain('"-c.publish.repo=${RELEASE_REPO}"')
      }
      const config = yaml.load(readFileSync(join(root, 'electron-builder.yml'), 'utf8')) as Record<
        string,
        unknown
      >
      expect(config).not.toHaveProperty('publish')
    })

    it('forces code signing, but only when the plan says that this OS is signed', () => {
      for (const item of packaging.slice(0, 2)) {
        expect(item.run, item.name).toMatch(
          /if \[ "\$\{KEYREC_SIGN\}" = "true" \]; then\n\s+args\+=\("-c\.forceCodeSigning=true"\)/,
        )
        expect(item.env?.KEYREC_SIGN, item.name).toMatch(
          /^\$\{\{ steps\.plan_(windows|macos)\.outputs\.sign \}\}$/,
        )
      }
      expect(packaging[2]?.run).not.toContain('forceCodeSigning')
    })

    it('does not look for a macOS identity or notarize when the plan says unsigned', () => {
      const run = step('build', /^Package, sign and notarize/).run ?? ''
      expect(run).toMatch(
        /else\n\s+# An unsigned dry run[^\n]*\n\s+export CSC_IDENTITY_AUTO_DISCOVERY=false/,
      )
    })

    it('gives notarytool the PATH of the .p8 key that it asks for, writes it readable by its owner only, and removes it', () => {
      const run = step('build', /^Package, sign and notarize/).run ?? ''
      expect(run).toContain('(umask 077 && printf \'%s\' "${APPLE_API_KEY_P8}" > "${key_file}")')
      expect(run).toContain('trap \'rm -f "${key_file}"\' EXIT')
      expect(run).toContain('export APPLE_API_KEY="${key_file}"')
      expect(run).toContain('unset APPLE_API_KEY_P8')
      // electron-builder reads the Apple ID set first, so the other method is unset.
      expect(run).toContain('unset APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_TEAM_ID')
    })

    it('passes the four Azure Trusted Signing options that electron-builder 26.18.1 requires, under their real names', () => {
      const scheme = JSON.parse(
        readFileSync(join(root, 'node_modules', 'app-builder-lib', 'scheme.json'), 'utf8'),
      ) as {
        properties: Record<string, unknown>
        definitions: Record<string, { required?: string[]; properties: Record<string, unknown> }>
      }
      const azure = scheme.definitions.WindowsAzureSigningConfiguration
      const run = step('build', /^Package and sign \(Windows\)/).run ?? ''
      const passed = [...run.matchAll(/"-c\.win\.azureSignOptions\.(\w+)=/g)].map((m) => m[1] ?? '')
      expect(azure).toBeDefined()
      for (const name of passed) expect(Object.keys(azure?.properties ?? {}), name).toContain(name)
      for (const name of azure?.required ?? []) expect(passed, name).toContain(name)
      // The other flags are properties of this version's configuration too.
      const github = scheme.definitions.GithubOptions
      for (const name of ['provider', 'owner', 'repo'])
        expect(Object.keys(github?.properties ?? {})).toContain(name)
      expect(Object.keys(scheme.properties)).toEqual(
        expect.arrayContaining(['forceCodeSigning', 'publish']),
      )
    })

    it('uses the variable names that electron-builder 26.18.1 reads for signing and notarizing', () => {
      const sources = [
        'out/mac/MacTargetHelper.js',
        'out/winPackager.js',
        'out/codeSign/windowsSignToolManager.js',
      ]
        .map((file) =>
          readFileSync(join(root, 'node_modules', 'app-builder-lib', ...file.split('/')), 'utf8'),
        )
        .join('\n')
      for (const name of [
        'APPLE_API_KEY',
        'APPLE_API_KEY_ID',
        'APPLE_API_ISSUER',
        'APPLE_ID',
        'APPLE_APP_SPECIFIC_PASSWORD',
        'APPLE_TEAM_ID',
        'WIN_CSC_KEY_PASSWORD',
        'WIN_CSC_LINK',
      ]) {
        expect(sources, name).toContain(name)
      }
    })
  })

  describe('the checks that follow, in order', () => {
    const names = stepsOf('build').map((item) => item.name ?? '')
    const at = (pattern: RegExp): number => {
      const index = names.findIndex((name) => pattern.test(name))
      expect(index, String(pattern)).toBeGreaterThan(-1)
      return index
    }

    it('fetches ffmpeg, installs whisper-cli, builds, scans the bundle, packages, then checks the package and signatures', () => {
      const sequence = [
        at(/^Install dependencies/),
        at(/^Fetch the pinned ffmpeg/),
        at(/^Install whisper-cli/),
        at(/^Build the application/),
        at(/^Guard the bundle/),
        at(/^Package/),
        at(/^Check the package contents/),
        at(/^Check the Electron fuses/),
        at(/^Check whisper-cli against its checksums after packaging/),
        at(/^Guard the packages/),
        at(/^Run the packaged ffmpeg/),
        at(/^Verify the Windows signatures/),
        at(/^Upload the release files/),
      ]
      expect(sequence).toEqual([...sequence].sort((a, b) => a - b))
      expect(at(/^Verify the macOS signatures/)).toBeGreaterThan(sequence[5] ?? 0)
      expect(at(/^Verify the macOS signatures/)).toBeLessThan(sequence[12] ?? 0)
    })

    it('fetches ffmpeg with the script of CAP-02, and lets only a dry run go without it', () => {
      const run = step('build', /^Fetch the pinned ffmpeg/).run ?? ''
      expect(run).toContain('npm run fetch:ffmpeg -- "${args[@]}"')
      expect(run).toContain(
        'if [ "${ALLOW_MISSING_FFMPEG}" = "true" ]; then args+=(--allow-missing); fi',
      )
      expect(job('build').env?.ALLOW_MISSING_FFMPEG).toBe(
        '${{ inputs.allow_missing_ffmpeg == true }}',
      )
    })

    it('reads the fuses of every unpacked app with the release profile, after signing', () => {
      const run = step('build', /^Check the Electron fuses/).run ?? ''
      expect(run).toContain(
        'build/afterPack-fuses.ts --check "${dir}/${executable}" --profile release',
      )
      expect(run).not.toContain('--profile e2e')
    })

    it('scans the bundle before it is packaged and the packages after, for the seam marker and placeholders', () => {
      expect(step('build', /^Guard the bundle/).run).toContain(
        'verify-signatures.ts guards --bundle out --config package.json --config electron-builder.yml',
      )
      const run = step('build', /^Guard the packages/).run ?? ''
      expect(run).toContain('--package "${dir}"')
      expect(run).toContain('--update-info "${name}"')
      expect(run).toContain('--dist dist --version "${RELEASE_VERSION}"')
      expect(run).toContain('--whisper-signed')
    })

    it('verifies the signatures of each OS with the script, only when the plan signed that OS', () => {
      expect(step('build', /^Verify the Windows signatures/).run).toContain(
        'verify-signatures.ts windows',
      )
      const mac = step('build', /^Verify the macOS signatures/).run ?? ''
      expect(mac).toContain('verify-signatures.ts macos')
      expect(mac).toContain('--zip')
      expect(mac).toContain('--dmg')
      expect(mac).toContain('--notarized')
    })

    it('keeps everything it uploads out of the unpacked apps and the electron-builder debug files', () => {
      for (const entry of matrix) {
        for (const path of (entry.artifact_paths ?? '').split('\n').filter((line) => line !== '')) {
          expect(path).toMatch(/^dist\/(KEYREC-\*|keyrec[_-]\*|latest\*)/)
        }
      }
    })
  })
})

describe('release.yml: finalize and publish', () => {
  it('writes SHA256SUMS before it signs, signs only when the plan found a key, and checks the signatures', () => {
    const names = stepsOf('finalize').map((item) => item.name ?? '')
    const index = (pattern: RegExp): number => names.findIndex((name) => pattern.test(name))
    expect(index(/^Write SHA256SUMS/)).toBeLessThan(index(/^Sign the Linux packages/))
    expect(index(/^Sign the Linux packages/)).toBeLessThan(
      index(/^Verify the checksums and the GPG signatures/),
    )
    const sign = step('finalize', /^Sign the Linux packages/)
    expect(sign.if).toBe("steps.plan.outputs.gpg == 'true'")
    expect(sign.id).toBe('gpg')
    expect(sign.run).toContain('--passphrase-fd 0')
    expect(sign.run).not.toContain('--passphrase ')
    expect(job('finalize').outputs).toEqual({ fingerprint: '${{ steps.gpg.outputs.fingerprint }}' })
  })

  it('attests provenance and the SBOM of every file, only for a public repository', () => {
    for (const name of [/^Attest the build provenance/, /^Attest the software bill of materials/]) {
      const attest = step('finalize', name)
      expect(attest.if).toBe("needs.preflight.outputs.attest == 'true'")
      expect(attest.uses).toMatch(/^actions\/attest@[0-9a-f]{40}$/)
      expect(attest.with).toHaveProperty('subject-checksums')
    }
    expect(step('finalize', /^Attest the software bill/).with).toHaveProperty('sbom-path')
  })

  it('makes the SBOM from the lockfile, with the native components added', () => {
    const run = step('finalize', /^Software bill of materials/).run ?? ''
    expect(run).toContain(
      'npm sbom --sbom-format cyclonedx --sbom-type application --package-lock-only',
    )
    expect(run).toContain('verify-signatures.ts sbom')
  })

  it('refuses two builds that made a file of the same name', () => {
    expect(step('finalize', /^Gather the release files/).run).toContain('comes from two builds')
  })

  it('publishes the release for a tag only, never touches a published one, and writes notes without trailers', () => {
    expect(job('publish').if).toBe("needs.preflight.outputs.mode == 'release'")
    expect(needs('publish').sort()).toEqual(['finalize', 'preflight'])
    const create = step('publish', /^Upload the release as a draft/).run ?? ''
    expect(create).toContain('gh release create')
    expect(create).toContain('--draft --verify-tag')
    expect(create).toContain('A published release is never changed.')
    expect(create).not.toMatch(/--draft=false|--latest/)
    expect(step('publish', /^Write the release notes/).run).toContain('verify-signatures.ts notes')
  })

  // PKG-06, manual updates (2026-12-04): the collaborators download the installers from the release
  // page, where a draft does not show. It is published last, once every file is uploaded. The
  // latest*.yml files still go in, but nothing requires them: the app's updater is off.
  it('publishes the draft, last, after checking that an installer of every OS is in it', () => {
    const steps = stepsOf('publish')
    const names = steps.map((item) => item.name ?? '')
    const installers = names.findIndex((n) => n.startsWith('The installers are in the release'))
    const upload = names.findIndex((n) => n.startsWith('Upload the release as a draft'))
    const publish = names.findIndex((n) => n.startsWith('Publish the release'))
    expect(installers).toBeGreaterThan(-1)
    expect(installers).toBeLessThan(upload)
    expect(upload).toBeLessThan(publish)
    expect(publish).toBe(names.length - 1)
    const check = steps[installers]?.run ?? ''
    for (const pattern of [
      'KEYREC-*-win-*-setup.exe',
      'KEYREC-*-mac-*.dmg',
      'KEYREC-*-linux-*.AppImage',
    ])
      expect(check).toContain(pattern)
    expect(check).not.toMatch(/latest[\w-]*\.yml/)
    const run = steps[publish]?.run ?? ''
    expect(run).toContain(
      'gh release edit "${GITHUB_REF_NAME}" --repo "${GITHUB_REPOSITORY}" --draft=false',
    )
    expect(run).toContain('--json isDraft --jq .isDraft)" != "false"')
    expect(run).not.toContain('--prerelease=false')
  })

  it('publishes with the automatic GITHUB_TOKEN only: no personal token, none for electron-builder', () => {
    expect(job('publish').env?.GH_TOKEN).toBe('${{ github.token }}')
    expect(codeLines.join('\n')).not.toMatch(/secrets\.(GH_TOKEN|GITHUB_TOKEN|[A-Z_]*PAT[A-Z_]*)\b/)
    for (const { step: item } of allSteps()) {
      if (!/npx --no-install electron-builder/.test(item.run ?? '')) continue
      expect(Object.keys(item.env ?? {})).not.toContain('GH_TOKEN')
      expect(Object.keys(item.env ?? {})).not.toContain('GITHUB_TOKEN')
      expect(item.run).toContain('--publish never')
    }
  })

  it('never fails a tag for a missing certificate (no code signing, decision of 2026-12-04)', () => {
    expect(releaseText).toContain('NO CODE SIGNING (docs/plan/00-decisions.md, 2026-12-04)')
    // forceCodeSigning only ever follows the plan, which says sign=false when no certificate exists.
    const forcing = codeLines.filter((line) => line.includes('forceCodeSigning'))
    expect(forcing.length).toBeGreaterThan(0)
    for (const line of forcing) expect(line.trim()).toBe('args+=("-c.forceCodeSigning=true")')
  })

  it('is the last link of the chain: preflight, whisper, build, finalize, publish', () => {
    expect(needs('preflight')).toEqual([])
    expect(needs('whisper')).toEqual(['preflight'])
    expect(needs('build').sort()).toEqual(['preflight', 'whisper'])
    expect(needs('finalize').sort()).toEqual(['build', 'preflight'])
    expect(needs('publish').sort()).toEqual(['finalize', 'preflight'])
  })
})

describe('release.yml: the preflight', () => {
  it('releases only a tagged commit that is on main and has a green ci.yml, and checks the commits for trailers', () => {
    const names = stepsOf('preflight').map((item) => item.name ?? '')
    expect(names).toEqual([
      'Check out (the whole history)',
      'Set up Node.js',
      'Plan the release (mode, version, whisper-cli signing)',
      'The tagged commit is on main',
      'ci.yml passed for this commit',
      'No Claude co-author trailer in the commits to release',
    ])
    expect(step('preflight', /^The tagged commit is on main/).run).toContain(
      'git merge-base --is-ancestor "${GITHUB_SHA}" origin/main',
    )
    expect(step('preflight', /^ci\.yml passed/).run).toContain(
      '--workflow ci.yml --commit "${GITHUB_SHA}" --status success',
    )
    expect(step('preflight', /^No Claude co-author trailer/).run).toContain(
      'verify-signatures.ts trailers',
    )
    for (const name of [/^The tagged commit/, /^ci\.yml passed/]) {
      expect(step('preflight', name).if).toBe("steps.plan.outputs.mode == 'release'")
    }
    expect(step('preflight', /^Check out/).with).toMatchObject({ 'fetch-depth': 0 })
  })

  it('exports what the later jobs read', () => {
    expect(Object.keys(job('preflight').outputs ?? {}).sort()).toEqual(
      ['attest', 'mode', 'prerelease', 'version', 'whisper_sign'].sort(),
    )
  })
})

describe('release.yml: the decisions are written down', () => {
  it('documents the macOS whisper-cli signing decision next to what it relies on', () => {
    expect(releaseText).toContain('DECISION: macOS whisper-cli signing')
    expect(releaseText).toContain('`mac.signIgnore`')
    expect(releaseText).toContain('TRX_E_BINARY_CHECKSUM')
    expect(releaseText).toContain('CHANGE REQUEST to TRX-04')
    // The decision stands on these two lines of electron-builder.yml (ARCH-15), and on ffmpeg staying
    // outside of them: electron-builder signs it, and Apple notarizes it with the app.
    const config = yaml.load(readFileSync(join(root, 'electron-builder.yml'), 'utf8')) as {
      mac: { signIgnore: string[] }
      forceCodeSigning: boolean
    }
    expect(config.mac.signIgnore).toEqual(['/Contents/Resources/whisper/'])
    expect(
      config.mac.signIgnore.some((pattern) =>
        new RegExp(pattern).test('/Contents/Resources/bin/darwin-arm64/ffmpeg'),
      ),
    ).toBe(false)
    expect(config.forceCodeSigning).toBe(false)
  })

  it('carries no Claude co-author trailer, session trailer or generated-with line', () => {
    for (const { rule, pattern } of FORBIDDEN_TRAILERS) {
      expect(pattern.test(releaseText), rule).toBe(false)
    }
  })
})
