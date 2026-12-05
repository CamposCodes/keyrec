// Release gates and signature checks (task ARCH-17, which absorbs PKG-05).
//
// .github/workflows/release.yml calls this file at every stage of a release. Plain Node, erasable
// TypeScript only and no packages, the same as scripts/verify-package.ts:
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/verify-signatures.ts <command> [options]
//
// Every command prints one line per check ("ok" or "FAIL"), adds the same list to the step summary
// of the workflow run, and exits 0 when everything passed, 1 when a check failed and 2 on bad usage.
//
//   plan <stage>   What a stage of the release signs, decided from the secrets that exist. Stages:
//                  preflight, windows, macos, finalize. The workflow maps its secrets to environment
//                  variables (PLAN_ENV in verify-signatures.plan.ts) and reads the decision back from
//                  the step outputs. Both modes sign what they can and fail on a half-set secret; a
//                  missing one is a warning on a tag (releases are unsigned, decision of 2026-12-04)
//                  and a notice in a dry run.
//   trailers       Fails when a commit of the release carries a Claude co-author trailer
//                  (docs/plan/00-decisions.md, 2026-11-28).
//   notes          Writes the release notes from the file names, the key fingerprint and the commit
//                  subjects, and runs the same trailer check over the finished text.
//   guards         What must never ship: the test seams of TEST-02 in the bundle and in app.asar,
//                  placeholder values such as `.invalid` hosts, a package without its update feed
//                  (publish github CamposCodes/keyrec), update metadata of another version, and
//                  whisper-cli that the whisper build did not sign.
//   windows        signtool verify /pa on the installers, the app, ffmpeg and whisper-cli.
//   macos          codesign --verify --deep --strict, spctl, stapler validate, and every Mach-O file
//                  of the bundle (whisper-cli, ffmpeg) against the Team ID of the app; on the .app,
//                  the .zip and the .dmg.
//   linux          gpg --verify of every Linux package and of SHA256SUMS, against the public key alone.
//   checksums      SHA256SUMS: --write makes it, then it is checked against the files, both ways.
//   sbom           Adds the programs that npm cannot see (ffmpeg, whisper-cli) to `npm sbom` output.
//
// The macOS whisper-cli decision, which is documented in .github/workflows/release.yml: the binaries
// are signed once, by whisper-build.yml with sign=true, and electron-builder leaves them alone
// (`mac.signIgnore`), so the checksums of MANIFEST.json stay true. `macos` proves, on the finished
// bundle, that they carry the Team ID of the app, which is what notarization needs.
import { appendFileSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { argv, env as processEnv, exit } from 'node:process'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import {
  type Check,
  type Env,
  type Run,
  UsageError,
  check,
  runProgram,
} from './verify-signatures.shared.ts'
import {
  type Plan,
  type Stage,
  modeFromEnv,
  planFinalize,
  planMacos,
  planPreflight,
  planWindows,
} from './verify-signatures.plan.ts'
import {
  type CycloneDx,
  type FfmpegPin,
  type WhisperPin,
  addNativeComponents,
  buildReleaseNotes,
  checkTrailers,
  commitsToRelease,
  findForbiddenTrailers,
  parseGitLog,
} from './verify-signatures.notes.ts'
import {
  guardBundle,
  guardConfigFiles,
  guardDist,
  guardPackage,
  verifyChecksums,
  writeChecksums,
} from './verify-signatures.guards.ts'
import { findSigntool, verifyLinux, verifyMacos, verifyWindows } from './verify-signatures.os.ts'

export interface Context {
  readonly env: Env
  readonly run: Run
  readonly log: (line: string) => void
  readonly cwd: string
  readonly readStdin: () => string
}

const USAGE = `Usage: node scripts/verify-signatures.ts <command> [options]

  plan <preflight|windows|macos|finalize>
  trailers [--range <rev-range>] [--stdin]
  notes --dir <dir> --version <v> --repository <owner/repo> --out <file> [--fingerprint <fpr>] [--range <rev-range>]
  guards [--bundle <out>] [--config <file>]... [--package <unpacked dir>]... [--whisper-signed]
         [--dist <dir> --update-info <name>... [--version <v>]]
  windows [--installer <file>]... [--app <unpacked dir>]... [--whisper-signed] [--publisher <name>] [--signtool <path>]
  macos [--app <dir>]... [--zip <file>]... [--dmg <file>]... [--notarized] [--team-id <id>]
  linux --dir <release dir> --key <public key> [--fingerprint <fpr>]
  checksums --dir <dir> [--write] [--file SHA256SUMS]
  sbom --in <npm sbom json> --out <file>
`

/** Workflow commands need `%`, CR and LF escaped (GitHub Actions, workflow commands). */
function escapeCommand(text: string): string {
  return text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
}

function appendToFile(file: string | undefined, text: string): void {
  if (file !== undefined && file !== '') appendFileSync(file, text)
}

function emitPlan(stage: string, plan: Plan, ctx: Context): void {
  const outputs = Object.entries(plan.outputs)
  ctx.log(`plan ${stage}`)
  for (const [key, value] of outputs) ctx.log(`  ${key}=${value}`)
  for (const text of plan.notices) ctx.log(`::notice::${escapeCommand(text)}`)
  for (const text of plan.warnings) ctx.log(`::warning::${escapeCommand(text)}`)
  for (const text of plan.problems) ctx.log(`::error::${escapeCommand(text)}`)
  appendToFile(ctx.env.GITHUB_OUTPUT, outputs.map(([key, value]) => `${key}=${value}\n`).join(''))
  appendToFile(
    ctx.env.GITHUB_STEP_SUMMARY,
    [
      `#### Release plan: ${stage}`,
      '',
      '| setting | value |',
      '|---|---|',
      ...outputs.map(([key, value]) => `| ${key} | ${value === '' ? '(none)' : value} |`),
      '',
      ...plan.problems.map((text) => `- **Problem:** ${text}`),
      ...plan.warnings.map((text) => `- Warning: ${text}`),
      ...plan.notices.map((text) => `- ${text}`),
      '',
      '',
    ].join('\n'),
  )
}

/** Prints the checks, adds them to the step summary, and says whether all of them passed. */
function report(title: string, checks: readonly Check[], ctx: Context): boolean {
  ctx.log(title)
  for (const item of checks) {
    const detail = item.detail === undefined ? '' : ` (${item.detail})`
    ctx.log(`${item.ok ? 'ok  ' : 'FAIL'} ${item.name}${detail}`)
    if (!item.ok) ctx.log(`::error::${escapeCommand(`${item.name}${detail}`)}`)
  }
  appendToFile(
    ctx.env.GITHUB_STEP_SUMMARY,
    [
      `#### ${title}`,
      '',
      '| result | check |',
      '|---|---|',
      ...checks.map(
        (item) => `| ${item.ok ? 'ok' : '**FAIL**'} | ${item.name.replace(/\|/g, '\\|')} |`,
      ),
      '',
      '',
    ].join('\n'),
  )
  return checks.every((item) => item.ok)
}

function packageVersion(cwd: string): string {
  const parsed = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')) as {
    version?: unknown
  }
  if (typeof parsed.version !== 'string') throw new UsageError('package.json has no version')
  return parsed.version
}

function commandPlan(args: readonly string[], ctx: Context): number {
  const stage = args[0]
  const plans: Record<Stage, () => Plan> = {
    preflight: () => planPreflight(ctx.env, packageVersion(ctx.cwd)),
    windows: () => planWindows(ctx.env, modeFromEnv(ctx.env)),
    macos: () => planMacos(ctx.env, modeFromEnv(ctx.env)),
    finalize: () => planFinalize(ctx.env, modeFromEnv(ctx.env)),
  }
  if (stage === undefined || !Object.hasOwn(plans, stage)) {
    throw new UsageError('plan needs a stage: preflight, windows, macos or finalize')
  }
  const plan = plans[stage as Stage]()
  emitPlan(stage, plan, ctx)
  return plan.problems.length === 0 ? 0 : 1
}

function commandTrailers(args: readonly string[], ctx: Context): number {
  const { values } = parseArgs({
    args: [...args],
    options: { range: { type: 'string' }, stdin: { type: 'boolean', default: false } },
  })
  const commits = values.stdin
    ? parseGitLog(ctx.readStdin())
    : commitsToRelease(ctx.run, values.range)
  return report('Commit messages', checkTrailers(commits), ctx) ? 0 : 1
}

function commandNotes(args: readonly string[], ctx: Context): number {
  const { values } = parseArgs({
    args: [...args],
    options: {
      dir: { type: 'string' },
      version: { type: 'string' },
      repository: { type: 'string' },
      out: { type: 'string' },
      fingerprint: { type: 'string' },
      range: { type: 'string' },
    },
  })
  const { dir, version, repository, out } = values
  if (dir === undefined || version === undefined || repository === undefined || out === undefined) {
    throw new UsageError('notes needs --dir, --version, --repository and --out')
  }
  const files = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
  const changes = commitsToRelease(ctx.run, values.range)
    .slice(0, 200)
    .map((commit) => `${commit.subject} (${commit.hash.slice(0, 7)})`)
  const text = buildReleaseNotes({
    version,
    repository,
    files,
    ...(values.fingerprint === undefined ? {} : { fingerprint: values.fingerprint }),
    changes,
  })
  const found = findForbiddenTrailers(text)
  const passed = report(
    'Release notes',
    [
      check(
        'the release notes carry no Claude co-author trailer',
        found.length === 0,
        found.join('; '),
      ),
    ],
    ctx,
  )
  if (passed) writeFileSync(out, text)
  return passed ? 0 : 1
}

function commandGuards(args: readonly string[], ctx: Context): number {
  const { values } = parseArgs({
    args: [...args],
    options: {
      bundle: { type: 'string' },
      config: { type: 'string', multiple: true },
      package: { type: 'string', multiple: true },
      dist: { type: 'string' },
      'update-info': { type: 'string', multiple: true },
      version: { type: 'string' },
      'whisper-signed': { type: 'boolean', default: false },
    },
  })
  const checks: Check[] = []
  if (values.bundle !== undefined) checks.push(...guardBundle(values.bundle))
  if (values.config !== undefined) checks.push(...guardConfigFiles(values.config))
  for (const dir of values.package ?? []) {
    checks.push(...guardPackage(dir, { whisperSigned: values['whisper-signed'] }))
  }
  if (values.dist !== undefined) {
    checks.push(
      ...guardDist(values.dist, {
        updateInfo: values['update-info'] ?? [],
        ...(values.version === undefined ? {} : { version: values.version }),
      }),
    )
  }
  if (checks.length === 0) {
    throw new UsageError('guards needs at least one of --bundle, --config, --package or --dist')
  }
  return report('Release guards', checks, ctx) ? 0 : 1
}

function commandWindows(args: readonly string[], ctx: Context): number {
  const { values } = parseArgs({
    args: [...args],
    options: {
      installer: { type: 'string', multiple: true },
      app: { type: 'string', multiple: true },
      'whisper-signed': { type: 'boolean', default: false },
      publisher: { type: 'string' },
      signtool: { type: 'string' },
    },
  })
  const checks = verifyWindows(
    {
      installers: values.installer ?? [],
      apps: values.app ?? [],
      whisperSigned: values['whisper-signed'],
      ...(values.publisher === undefined ? {} : { publisher: values.publisher }),
      signtool: values.signtool ?? findSigntool(ctx.env),
    },
    ctx.run,
  )
  return report('Windows signatures (signtool verify /pa)', checks, ctx) ? 0 : 1
}

function commandMacos(args: readonly string[], ctx: Context): number {
  const { values } = parseArgs({
    args: [...args],
    options: {
      app: { type: 'string', multiple: true },
      zip: { type: 'string', multiple: true },
      dmg: { type: 'string', multiple: true },
      notarized: { type: 'boolean', default: false },
      'team-id': { type: 'string' },
    },
  })
  const checks = verifyMacos(
    {
      apps: values.app ?? [],
      zips: values.zip ?? [],
      dmgs: values.dmg ?? [],
      notarized: values.notarized,
      ...(values['team-id'] === undefined ? {} : { teamId: values['team-id'] }),
    },
    ctx.run,
  )
  return report('macOS signatures and notarization', checks, ctx) ? 0 : 1
}

function commandLinux(args: readonly string[], ctx: Context): number {
  const { values } = parseArgs({
    args: [...args],
    options: { dir: { type: 'string' }, key: { type: 'string' }, fingerprint: { type: 'string' } },
  })
  if (values.dir === undefined || values.key === undefined) {
    throw new UsageError('linux needs --dir and --key')
  }
  const fingerprint = (values.fingerprint ?? '').replace(/\s+/g, '')
  const checks = verifyLinux(
    { dir: values.dir, key: values.key, ...(fingerprint === '' ? {} : { fingerprint }) },
    ctx.run,
  )
  return report('Linux GPG signatures', checks, ctx) ? 0 : 1
}

function commandChecksums(args: readonly string[], ctx: Context): number {
  const { values } = parseArgs({
    args: [...args],
    options: {
      dir: { type: 'string' },
      file: { type: 'string' },
      write: { type: 'boolean', default: false },
    },
  })
  if (values.dir === undefined) throw new UsageError('checksums needs --dir')
  const name = values.file ?? 'SHA256SUMS'
  if (values.write) ctx.log(`wrote ${name} for ${String(writeChecksums(values.dir, name))} files`)
  return report('Checksums', verifyChecksums(values.dir, name), ctx) ? 0 : 1
}

function commandSbom(args: readonly string[], ctx: Context): number {
  const { values } = parseArgs({
    args: [...args],
    options: { in: { type: 'string' }, out: { type: 'string' } },
  })
  if (values.in === undefined || values.out === undefined) {
    throw new UsageError('sbom needs --in and --out')
  }
  const pin = (name: string): unknown =>
    JSON.parse(readFileSync(join(ctx.cwd, 'resources', name, 'VERSION.json'), 'utf8')) as unknown
  const bom = JSON.parse(readFileSync(values.in, 'utf8')) as CycloneDx
  const merged = addNativeComponents(bom, pin('whisper') as WhisperPin, pin('ffmpeg') as FfmpegPin)
  const added = (merged.components?.length ?? 0) - (bom.components?.length ?? 0)
  writeFileSync(values.out, `${JSON.stringify(merged, null, 2)}\n`)
  const passed = report(
    'Software bill of materials',
    [
      check(
        `ffmpeg and whisper-cli are in the SBOM (${String(added)} components added)`,
        added === 2,
      ),
    ],
    ctx,
  )
  return passed ? 0 : 1
}

/** Returns the exit code: 0 passed, 1 a check failed, 2 bad usage. */
export function main(args: readonly string[], ctx: Context): number {
  const [command, ...rest] = args
  try {
    switch (command) {
      case 'plan':
        return commandPlan(rest, ctx)
      case 'trailers':
        return commandTrailers(rest, ctx)
      case 'notes':
        return commandNotes(rest, ctx)
      case 'guards':
        return commandGuards(rest, ctx)
      case 'windows':
        return commandWindows(rest, ctx)
      case 'macos':
        return commandMacos(rest, ctx)
      case 'linux':
        return commandLinux(rest, ctx)
      case 'checksums':
        return commandChecksums(rest, ctx)
      case 'sbom':
        return commandSbom(rest, ctx)
      default:
        throw new UsageError(command === undefined ? 'no command' : `unknown command "${command}"`)
    }
  } catch (error) {
    const code = (error as { code?: unknown }).code
    if (error instanceof UsageError || code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
      ctx.log(`verify-signatures: ${(error as Error).message}\n\n${USAGE}`)
      return 2
    }
    throw error
  }
}

if (argv[1] !== undefined && import.meta.url === pathToFileURL(argv[1]).href) {
  exit(
    main(argv.slice(2), {
      env: processEnv,
      run: runProgram,
      log: (line) => {
        console.log(line)
      },
      cwd: process.cwd(),
      readStdin: () => readFileSync(0, 'utf8'),
    }),
  )
}
