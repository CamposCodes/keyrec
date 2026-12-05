// What each stage of the release signs, decided from the secrets that exist (task ARCH-17).
//
// release.yml maps its secrets to environment variables and runs `verify-signatures.ts plan <stage>`;
// the decision comes back as step outputs. KEYREC is released WITHOUT Apple and Windows code signing
// (docs/plan/00-decisions.md, 2026-12-04: the SmartScreen and Gatekeeper warnings are accepted), so a
// missing group of secrets is never fatal: a tag build (RELEASE_MODE=release) goes out unsigned and
// says so with a warning, a dry run (RELEASE_MODE=dry-run, a local run of a stage) with a notice. Whatever
// secrets exist are still used. A half-set group of secrets fails in both modes: that is a mistake,
// and a run that quietly skipped the signing would hide it.
import { type Env, OFFICIAL_REPOSITORY, UsageError } from './verify-signatures.shared.ts'

export type ReleaseMode = 'release' | 'dry-run'
export type Stage = 'preflight' | 'windows' | 'macos' | 'finalize'

const WHISPER_WINDOWS = ['WHISPER_SIGN_PFX_BASE64', 'WHISPER_SIGN_PFX_PASSWORD'] as const
const WHISPER_MACOS = [
  'WHISPER_SIGN_IDENTITY',
  'WHISPER_SIGN_P12_BASE64',
  'WHISPER_SIGN_P12_PASSWORD',
] as const
const AZURE_CREDENTIALS = ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET'] as const
const AZURE_CONFIG = [
  'AZURE_TS_ENDPOINT',
  'AZURE_TS_ACCOUNT',
  'AZURE_TS_PROFILE',
  'AZURE_TS_PUBLISHER',
] as const
const WINDOWS_CERTIFICATE = ['WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD'] as const
const MACOS_CERTIFICATE = ['CSC_LINK', 'CSC_KEY_PASSWORD'] as const
const NOTARY_API_KEY = ['APPLE_API_KEY_P8', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER'] as const
const NOTARY_APPLE_ID = ['APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID'] as const

/**
 * The environment variables that the workflow step of each stage maps. The release workflow test
 * (tests/unit/release-workflow.test.ts) compares release.yml with this table, so a name that is
 * added here and not mapped in YAML (or the other way round) fails a test and not a release.
 */
export const PLAN_ENV: Readonly<Record<Stage, readonly string[]>> = {
  preflight: [...WHISPER_WINDOWS, ...WHISPER_MACOS],
  windows: [...AZURE_CREDENTIALS, ...AZURE_CONFIG, ...WINDOWS_CERTIFICATE],
  macos: [...MACOS_CERTIFICATE, ...NOTARY_API_KEY, ...NOTARY_APPLE_ID],
  finalize: ['GPG_PRIVATE_KEY', 'GPG_PASSPHRASE', 'GPG_KEY_FINGERPRINT'],
}

export interface Plan {
  /** Written to GITHUB_OUTPUT. */
  outputs: Record<string, string>
  /** Make the stage fail. */
  problems: string[]
  /** Visible in the log, never fatal. */
  warnings: string[]
  notices: string[]
}

function emptyPlan(): Plan {
  return { outputs: {}, problems: [], warnings: [], notices: [] }
}

function isSet(env: Env, name: string): boolean {
  return (env[name] ?? '').trim() !== ''
}

interface Group {
  missing: string[]
  full: boolean
  /** Some of the names are set and some are not. */
  partial: boolean
}

function group(env: Env, names: readonly string[]): Group {
  const missing = names.filter((name) => !isSet(env, name))
  return {
    missing,
    full: missing.length === 0,
    partial: missing.length > 0 && missing.length < names.length,
  }
}

/**
 * `release` for a run of a tag: a pushed tag, or a manual run (workflow_dispatch) started from a tag,
 * which planPreflight then holds to its tag input. Anything else, a branch above all, is `dry-run`,
 * and planPreflight refuses it: release.yml only ever releases a tag (REL-WIN, 2026-12-05).
 */
export function releaseMode(env: Env): ReleaseMode {
  if (env.GITHUB_REF_TYPE !== 'tag') return 'dry-run'
  return env.GITHUB_EVENT_NAME === 'push' || env.GITHUB_EVENT_NAME === 'workflow_dispatch'
    ? 'release'
    : 'dry-run'
}

/** The mode that the preflight job decided, passed on to the later stages. */
export function modeFromEnv(env: Env): ReleaseMode {
  const mode = env.RELEASE_MODE
  if (mode === 'release' || mode === 'dry-run') return mode
  throw new UsageError(
    'RELEASE_MODE must be "release" or "dry-run" (the output of the preflight job)',
  )
}

const SEMVER_TAG =
  /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

/**
 * What "nothing to sign with" means. Code signing is not required (decision of 2026-12-04), so a tag
 * build goes on unsigned with a warning in its log, and a dry run with a notice.
 */
function absent(plan: Plan, mode: ReleaseMode, what: string, how: string): void {
  if (mode === 'release') {
    plan.warnings.push(
      `${what} is not configured: this release goes out unsigned (docs/plan/00-decisions.md, 2026-12-04). ${how}`,
    )
  } else {
    plan.notices.push(`${what} is not configured: this dry run goes on unsigned. ${how}`)
  }
}

function halfConfigured(plan: Plan, what: string, g: Group): void {
  if (g.partial) plan.problems.push(`${what} is half configured. Missing: ${g.missing.join(', ')}.`)
}

export function planWindows(env: Env, mode: ReleaseMode): Plan {
  const plan = emptyPlan()
  const secrets = group(env, AZURE_CREDENTIALS)
  const config = group(env, AZURE_CONFIG)
  const certificate = group(env, WINDOWS_CERTIFICATE)
  const azureFull = secrets.full && config.full
  // Azure counts as one group: its secrets and its four variables belong together.
  if (!azureFull && (secrets.missing.length < 3 || config.missing.length < 4)) {
    plan.problems.push(
      `Azure Trusted Signing is half configured. Missing: ${[...secrets.missing, ...config.missing].join(', ')}.`,
    )
  }
  halfConfigured(plan, 'The Windows certificate', certificate)
  const method = azureFull ? 'azure' : certificate.full ? 'pfx' : 'none'
  if (azureFull && certificate.full) {
    plan.notices.push(
      'Azure Trusted Signing and a certificate are both configured: electron-builder uses Azure.',
    )
  }
  if (method === 'none' && plan.problems.length === 0) {
    absent(
      plan,
      mode,
      'Windows code signing',
      'Set the AZURE_* secrets and variables of Azure Trusted Signing, or WIN_CSC_LINK and WIN_CSC_KEY_PASSWORD.',
    )
  }
  plan.outputs = { sign: String(method !== 'none'), method }
  return plan
}

export function planMacos(env: Env, mode: ReleaseMode): Plan {
  const plan = emptyPlan()
  const certificate = group(env, MACOS_CERTIFICATE)
  const apiKey = group(env, NOTARY_API_KEY)
  const appleId = group(env, NOTARY_APPLE_ID)
  halfConfigured(plan, 'The Developer ID certificate', certificate)
  halfConfigured(plan, 'The notarytool API key', apiKey)
  halfConfigured(plan, 'The notarytool Apple ID login', appleId)
  const notary = apiKey.full ? 'api-key' : appleId.full ? 'apple-id' : 'none'
  if (!certificate.full && notary !== 'none') {
    plan.problems.push(
      'Notarization credentials are set but the Developer ID certificate is not. electron-builder notarizes only an app that it signed.',
    )
  }
  if (plan.problems.length === 0) {
    if (!certificate.full) {
      absent(
        plan,
        mode,
        'macOS code signing',
        'Set CSC_LINK (a base64 .p12 of a Developer ID Application certificate) and CSC_KEY_PASSWORD.',
      )
    } else if (notary === 'none') {
      const how =
        'Set APPLE_API_KEY_P8, APPLE_API_KEY_ID and APPLE_API_ISSUER, or APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID.'
      if (mode === 'release') {
        plan.problems.push(
          `macOS notarization is not configured, and a release must be notarized. ${how}`,
        )
      } else {
        plan.warnings.push(
          `macOS notarization is not configured: this dry run is signed only. ${how}`,
        )
      }
    }
  }
  plan.outputs = { sign: String(certificate.full), notary }
  return plan
}

export function planFinalize(env: Env, mode: ReleaseMode): Plan {
  const plan = emptyPlan()
  const hasKey = isSet(env, 'GPG_PRIVATE_KEY')
  const fingerprint = (env.GPG_KEY_FINGERPRINT ?? '').replace(/\s+/g, '').toUpperCase()
  if (fingerprint !== '' && !/^(?:[0-9A-F]{40}|[0-9A-F]{64})$/.test(fingerprint)) {
    plan.problems.push(
      'GPG_KEY_FINGERPRINT is not a full fingerprint (40 or 64 hexadecimal digits).',
    )
  }
  if (fingerprint !== '' && !hasKey) {
    plan.problems.push('GPG_KEY_FINGERPRINT is set but GPG_PRIVATE_KEY is not.')
  }
  if (!hasKey && plan.problems.length === 0) {
    absent(
      plan,
      mode,
      'The GPG signing key',
      'Set GPG_PRIVATE_KEY (an armored private key), GPG_PASSPHRASE if it has one, and optionally GPG_KEY_FINGERPRINT.',
    )
  }
  if (hasKey && !isSet(env, 'GPG_PASSPHRASE')) {
    plan.notices.push('GPG_PASSPHRASE is empty: fine for a key without a passphrase.')
  }
  plan.outputs = { gpg: String(hasKey), expected_fingerprint: fingerprint }
  return plan
}

/**
 * The first stage: the mode of the run, the version, and whether whisper-build.yml can sign.
 * `packageVersion` is the version in package.json, which electron-builder puts in every file name.
 */
export function planPreflight(env: Env, packageVersion: string): Plan {
  const plan = emptyPlan()
  const mode = releaseMode(env)
  if (mode === 'release') {
    const tag = env.GITHUB_REF_NAME ?? ''
    // A manual run names the tag twice, as the ref it was started from and as its input, so that a
    // run of the wrong ref cannot pass for the release of a tag.
    if (env.GITHUB_EVENT_NAME === 'workflow_dispatch' && (env.RELEASE_TAG ?? '') !== tag) {
      plan.problems.push(
        `A manual run releases the tag it was started from: its tag input "${env.RELEASE_TAG ?? ''}" is not "${tag}". Start it from the tag ("Use workflow from" > Tags) and give the same tag.`,
      )
    }
    if (!SEMVER_TAG.test(tag)) {
      plan.problems.push(`The tag "${tag}" is not a version tag such as v1.2.3 or v1.2.3-beta.1.`)
    } else if (tag !== `v${packageVersion}`) {
      plan.problems.push(
        `The tag ${tag} does not match version ${packageVersion} in package.json. Change the version in a commit first (electron-builder names every file after it), then tag that commit.`,
      )
    }
    if (env.GITHUB_REPOSITORY !== OFFICIAL_REPOSITORY) {
      plan.problems.push(
        `A release is built only in ${OFFICIAL_REPOSITORY}, not in "${env.GITHUB_REPOSITORY ?? ''}": the app updates from there.`,
      )
    }
  } else {
    plan.problems.push(
      `A release runs only for an existing version tag (a pushed v* tag, or a manual run started from that tag), not for "${env.GITHUB_REF ?? ''}" (${env.GITHUB_EVENT_NAME ?? 'no event'}). There is no dry run of release.yml.`,
    )
  }

  // whisper-build.yml has ONE sign switch for its four Windows and macOS targets, and signs with a
  // PFX (Windows) and a P12 (macOS) only.
  const windows = group(env, WHISPER_WINDOWS)
  const macos = group(env, WHISPER_MACOS)
  halfConfigured(plan, 'The whisper-cli Windows certificate', windows)
  halfConfigured(plan, 'The whisper-cli macOS certificate', macos)
  const whisperSign = windows.full && macos.full
  if (plan.problems.length === 0 && !whisperSign) {
    const how =
      'whisper-build.yml signs all four Windows and macOS targets or none: WHISPER_SIGN_PFX_BASE64 and WHISPER_SIGN_PFX_PASSWORD for Windows, WHISPER_SIGN_IDENTITY, WHISPER_SIGN_P12_BASE64 and WHISPER_SIGN_P12_PASSWORD for macOS (repository secrets, because a reusable workflow cannot read environment secrets). Without them whisper-cli is unsigned and Apple refuses to notarize the app.'
    // Unsigned releases are the decision of 2026-12-04, so a release goes on with whisper-cli unsigned.
    if (mode === 'release') {
      plan.warnings.push(
        `whisper-cli signing is not configured: this release ships it unsigned. ${how}`,
      )
    } else {
      plan.warnings.push(
        `whisper-cli signing is not configured: this dry run builds it unsigned. ${how}`,
      )
    }
  }

  plan.outputs = {
    mode,
    version: packageVersion,
    prerelease: String(packageVersion.includes('-')),
    // Attestations need a public repository (or GitHub Enterprise Cloud).
    attest: String(env.REPO_PRIVATE === 'false'),
    whisper_sign: String(whisperSign),
  }
  return plan
}
