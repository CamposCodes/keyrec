import { describe, expect, it } from 'vitest'
import {
  PLAN_ENV,
  modeFromEnv,
  planFinalize,
  planMacos,
  planPreflight,
  planWindows,
  releaseMode,
  type Plan,
} from './verify-signatures.plan.ts'
import { UsageError } from './verify-signatures.shared.ts'

// ARCH-17: what each stage of the release signs, decided from the secrets that exist. "Every signing
// step is gated cleanly" is this file: no secret at all is a notice in a dry run and a warning in a
// release (no code signing, docs/plan/00-decisions.md 2026-12-04: a release goes out unsigned), a
// half-set group of secrets is a failure in both, and a complete group switches the step on.

/** An environment in which exactly these variables are set. */
function setEnv(
  names: readonly string[],
  extra: Readonly<Record<string, string>> = {},
): Record<string, string> {
  return { ...Object.fromEntries(names.map((name) => [name, 'value'])), ...extra }
}

const without = (names: readonly string[], drop: string): string[] =>
  names.filter((name) => name !== drop)

function problems(plan: Plan): string {
  return plan.problems.join(' ')
}

const AZURE = ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET'] as const
const AZURE_VARS = [
  'AZURE_TS_ENDPOINT',
  'AZURE_TS_ACCOUNT',
  'AZURE_TS_PROFILE',
  'AZURE_TS_PUBLISHER',
] as const
const PFX = ['WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD'] as const
const MAC_CERT = ['CSC_LINK', 'CSC_KEY_PASSWORD'] as const
const API_KEY = ['APPLE_API_KEY_P8', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER'] as const
const APPLE_ID = ['APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID'] as const
const WHISPER_WIN = ['WHISPER_SIGN_PFX_BASE64', 'WHISPER_SIGN_PFX_PASSWORD'] as const
const WHISPER_MAC = [
  'WHISPER_SIGN_IDENTITY',
  'WHISPER_SIGN_P12_BASE64',
  'WHISPER_SIGN_P12_PASSWORD',
] as const

describe('the mode of a run', () => {
  it('is a release only for a tag: a pushed one, or a manual run started from one', () => {
    expect(releaseMode({ GITHUB_EVENT_NAME: 'push', GITHUB_REF_TYPE: 'tag' })).toBe('release')
    expect(releaseMode({ GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF_TYPE: 'tag' })).toBe(
      'release',
    )
    // A branch never releases, whatever started the run.
    expect(releaseMode({ GITHUB_EVENT_NAME: 'push', GITHUB_REF_TYPE: 'branch' })).toBe('dry-run')
    expect(releaseMode({ GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF_TYPE: 'branch' })).toBe(
      'dry-run',
    )
    expect(releaseMode({ GITHUB_EVENT_NAME: 'schedule', GITHUB_REF_TYPE: 'tag' })).toBe('dry-run')
    expect(releaseMode({})).toBe('dry-run')
  })

  it('is read back from the preflight output by the later stages, and refuses anything else', () => {
    expect(modeFromEnv({ RELEASE_MODE: 'release' })).toBe('release')
    expect(modeFromEnv({ RELEASE_MODE: 'dry-run' })).toBe('dry-run')
    expect(() => modeFromEnv({})).toThrow(UsageError)
    expect(() => modeFromEnv({ RELEASE_MODE: 'publish' })).toThrow(UsageError)
  })
})

describe('plan preflight', () => {
  const tagRun = {
    GITHUB_EVENT_NAME: 'push',
    GITHUB_REF_TYPE: 'tag',
    GITHUB_REF: 'refs/tags/v0.1.0',
    GITHUB_REF_NAME: 'v0.1.0',
    GITHUB_REPOSITORY: 'CamposCodes/keyrec',
    REPO_PRIVATE: 'false',
  }
  const signing = setEnv([...WHISPER_WIN, ...WHISPER_MAC])

  it('accepts a tag that names the version of package.json, in the official repository', () => {
    const plan = planPreflight({ ...tagRun, ...signing }, '0.1.0')
    expect(plan.problems).toEqual([])
    expect(plan.outputs).toEqual({
      mode: 'release',
      version: '0.1.0',
      prerelease: 'false',
      attest: 'true',
      whisper_sign: 'true',
    })
  })

  it.each([
    ['a tag that is not a version', { GITHUB_REF_NAME: 'release-1' }, /not a version tag/],
    ['a tag without the v', { GITHUB_REF_NAME: '0.1.0' }, /not a version tag/],
    ['a tag of another version', { GITHUB_REF_NAME: 'v0.2.0' }, /does not match version 0\.1\.0/],
    ['a fork', { GITHUB_REPOSITORY: 'someone/keyrec' }, /only in CamposCodes\/keyrec/],
  ])('fails a release from %s', (_name, change, message) => {
    const plan = planPreflight({ ...tagRun, ...signing, ...change }, '0.1.0')
    expect(problems(plan)).toMatch(message)
  })

  it('marks a pre-release version, and attests only for a public repository', () => {
    const plan = planPreflight(
      { ...tagRun, ...signing, GITHUB_REF_NAME: 'v0.2.0-beta.1', REPO_PRIVATE: 'true' },
      '0.2.0-beta.1',
    )
    expect(plan.problems).toEqual([])
    expect(plan.outputs).toMatchObject({ prerelease: 'true', attest: 'false' })
    expect(planPreflight({ ...tagRun, ...signing }, '0.1.0').outputs.attest).toBe('true')
    expect(
      planPreflight({ ...tagRun, ...signing, REPO_PRIVATE: undefined }, '0.1.0').outputs.attest,
    ).toBe('false')
  })

  describe('a manual run (workflow_dispatch)', () => {
    const manualRun = { ...tagRun, GITHUB_EVENT_NAME: 'workflow_dispatch', RELEASE_TAG: 'v0.1.0' }

    it('releases the tag it was started from, when its tag input names the same tag', () => {
      const plan = planPreflight({ ...manualRun, ...signing }, '0.1.0')
      expect(plan.problems).toEqual([])
      expect(plan.outputs).toMatchObject({ mode: 'release', version: '0.1.0' })
    })

    it.each([
      ['another tag as input', { RELEASE_TAG: 'v0.0.9' }],
      ['no tag input', { RELEASE_TAG: undefined }],
    ])('refuses %s', (_name, change) => {
      const plan = planPreflight({ ...manualRun, ...signing, ...change }, '0.1.0')
      expect(problems(plan)).toMatch(/releases the tag it was started from/)
    })

    it('never builds a branch, not even main, and has no dry run', () => {
      for (const ref of ['main', 'feature']) {
        const plan = planPreflight(
          {
            ...manualRun,
            ...signing,
            GITHUB_REF_TYPE: 'branch',
            GITHUB_REF: `refs/heads/${ref}`,
            GITHUB_REF_NAME: ref,
          },
          '0.1.0',
        )
        expect(problems(plan), ref).toMatch(/runs only for an existing version tag/)
        expect(plan.outputs.mode).toBe('dry-run')
      }
      expect(problems(planPreflight({ ...tagRun, GITHUB_REF_TYPE: 'branch' }, '0.1.0'))).toMatch(
        /no dry run of release\.yml/,
      )
    })
  })

  describe('the whisper-cli signing switch (whisper-build.yml has one for Windows and macOS)', () => {
    it('is on only when both platforms have their certificate', () => {
      expect(planPreflight({ ...tagRun, ...signing }, '0.1.0').outputs.whisper_sign).toBe('true')
    })

    it('is off with one platform only, which is a warning', () => {
      const windowsOnly = setEnv(WHISPER_WIN)
      const macOnly = setEnv(WHISPER_MAC)
      for (const secrets of [windowsOnly, macOnly]) {
        const release = planPreflight({ ...tagRun, ...secrets }, '0.1.0')
        expect(release.warnings.join(' ')).toMatch(/all four Windows and macOS targets or none/)
        expect(release.problems).toEqual([])
        expect(release.outputs.whisper_sign).toBe('false')
        expect(release.warnings.join(' ')).toMatch(/this release ships it unsigned/)
      }
    })

    it('lets a release go on without any whisper secret, and says where they would live', () => {
      const plan = planPreflight(tagRun, '0.1.0')
      expect(plan.problems).toEqual([])
      expect(plan.warnings.join(' ')).toMatch(
        /repository secrets, because a reusable workflow cannot read environment secrets/,
      )
    })

    it.each([
      ['WHISPER_SIGN_PFX_BASE64', without(WHISPER_WIN, 'WHISPER_SIGN_PFX_PASSWORD')],
      ['WHISPER_SIGN_IDENTITY', without(WHISPER_MAC, 'WHISPER_SIGN_P12_PASSWORD')],
    ])('fails a half-set group (%s without its partner)', (_name, names) => {
      const plan = planPreflight({ ...tagRun, ...setEnv(names) }, '0.1.0')
      expect(problems(plan)).toMatch(/half configured/)
    })
  })
})

describe('plan windows', () => {
  it('uses Azure Trusted Signing when its three secrets and four variables exist', () => {
    const plan = planWindows(setEnv([...AZURE, ...AZURE_VARS]), 'release')
    expect(plan.problems).toEqual([])
    expect(plan.outputs).toEqual({ sign: 'true', method: 'azure' })
  })

  it('uses the certificate file when that is all there is', () => {
    const plan = planWindows(setEnv(PFX), 'release')
    expect(plan.problems).toEqual([])
    expect(plan.outputs).toEqual({ sign: 'true', method: 'pfx' })
  })

  it('prefers Azure when both are configured, which is what electron-builder does', () => {
    const plan = planWindows(setEnv([...AZURE, ...AZURE_VARS, ...PFX]), 'release')
    expect(plan.outputs.method).toBe('azure')
    expect(plan.notices.join(' ')).toMatch(/both configured/)
  })

  it('goes on unsigned in a dry run and in a release, when there is nothing', () => {
    const dry = planWindows({}, 'dry-run')
    expect(dry.problems).toEqual([])
    expect(dry.outputs).toEqual({ sign: 'false', method: 'none' })
    expect(dry.notices.join(' ')).toMatch(/goes on unsigned/)
    const release = planWindows({}, 'release')
    expect(release.problems).toEqual([])
    expect(release.warnings.join(' ')).toMatch(/this release goes out unsigned/)
    expect(release.outputs.sign).toBe('false')
  })

  it.each([
    ['one Azure secret', ['AZURE_TENANT_ID']],
    ['the Azure secrets without the variables', [...AZURE]],
    ['the Azure variables without the secrets', [...AZURE_VARS]],
    ['Azure without its publisher name', without([...AZURE, ...AZURE_VARS], 'AZURE_TS_PUBLISHER')],
    ['a certificate link without its password', ['WIN_CSC_LINK']],
  ])('fails %s in both modes, because that is a mistake and not a choice', (_name, names) => {
    for (const mode of ['dry-run', 'release'] as const) {
      const plan = planWindows(setEnv(names), mode)
      expect(problems(plan)).toMatch(/half configured/)
    }
  })

  it('names what is missing', () => {
    const plan = planWindows(
      setEnv(without([...AZURE, ...AZURE_VARS], 'AZURE_TS_PUBLISHER')),
      'release',
    )
    expect(problems(plan)).toContain('AZURE_TS_PUBLISHER')
  })

  it('counts a blank secret as missing', () => {
    const plan = planWindows({ ...setEnv(PFX), WIN_CSC_KEY_PASSWORD: '   ' }, 'release')
    expect(problems(plan)).toMatch(/half configured/)
  })
})

describe('plan macos', () => {
  it('signs and notarizes with an API key', () => {
    const plan = planMacos(setEnv([...MAC_CERT, ...API_KEY]), 'release')
    expect(plan.problems).toEqual([])
    expect(plan.outputs).toEqual({ sign: 'true', notary: 'api-key' })
  })

  it('signs and notarizes with an Apple ID', () => {
    const plan = planMacos(setEnv([...MAC_CERT, ...APPLE_ID]), 'release')
    expect(plan.problems).toEqual([])
    expect(plan.outputs).toEqual({ sign: 'true', notary: 'apple-id' })
  })

  it('prefers the API key when both are complete', () => {
    expect(
      planMacos(setEnv([...MAC_CERT, ...API_KEY, ...APPLE_ID]), 'release').outputs.notary,
    ).toBe('api-key')
  })

  it('goes on unsigned in a dry run and in a release, when there is nothing', () => {
    const dry = planMacos({}, 'dry-run')
    expect(dry.problems).toEqual([])
    expect(dry.outputs).toEqual({ sign: 'false', notary: 'none' })
    const release = planMacos({}, 'release')
    expect(release.problems).toEqual([])
    expect(release.outputs).toEqual({ sign: 'false', notary: 'none' })
    expect(release.warnings.join(' ')).toMatch(/this release goes out unsigned/)
  })

  it('warns about a signed dry run without notarization, and fails a release without it', () => {
    const dry = planMacos(setEnv(MAC_CERT), 'dry-run')
    expect(dry.problems).toEqual([])
    expect(dry.outputs).toEqual({ sign: 'true', notary: 'none' })
    expect(dry.warnings.join(' ')).toMatch(/signed only/)
    expect(problems(planMacos(setEnv(MAC_CERT), 'release'))).toMatch(/must be notarized/)
  })

  it('refuses notarization credentials without a certificate', () => {
    for (const names of [API_KEY, APPLE_ID]) {
      for (const mode of ['dry-run', 'release'] as const) {
        expect(problems(planMacos(setEnv(names), mode))).toMatch(
          /notarizes only an app that it signed/,
        )
      }
    }
  })

  it.each([
    ['a certificate link without its password', ['CSC_LINK']],
    ['an API key without its issuer', [...MAC_CERT, 'APPLE_API_KEY_P8', 'APPLE_API_KEY_ID']],
    ['an Apple ID without its team', [...MAC_CERT, 'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD']],
  ])('fails %s in both modes', (_name, names) => {
    for (const mode of ['dry-run', 'release'] as const) {
      expect(problems(planMacos(setEnv(names), mode))).toMatch(/half configured/)
    }
  })
})

describe('plan finalize', () => {
  const FINGERPRINT = '0123456789ABCDEF0123456789ABCDEF01234567'

  it('signs with GPG when the key exists, and carries the expected fingerprint on', () => {
    const plan = planFinalize(
      {
        GPG_PRIVATE_KEY: 'key',
        GPG_PASSPHRASE: 'pass',
        GPG_KEY_FINGERPRINT: FINGERPRINT.toLowerCase(),
      },
      'release',
    )
    expect(plan.problems).toEqual([])
    expect(plan.outputs).toEqual({ gpg: 'true', expected_fingerprint: FINGERPRINT })
  })

  it('accepts a fingerprint written in groups, and a key without a passphrase', () => {
    const plan = planFinalize(
      {
        GPG_PRIVATE_KEY: 'key',
        GPG_KEY_FINGERPRINT: '0123 4567 89AB CDEF 0123 4567 89AB CDEF 0123 4567',
      },
      'release',
    )
    expect(plan.problems).toEqual([])
    expect(plan.outputs.expected_fingerprint).toBe(FINGERPRINT)
    expect(plan.notices.join(' ')).toMatch(/without a passphrase/)
  })

  it('skips GPG in a dry run and, with a warning, in a release, when there is no key', () => {
    const dry = planFinalize({}, 'dry-run')
    expect(dry.problems).toEqual([])
    expect(dry.outputs.gpg).toBe('false')
    const release = planFinalize({}, 'release')
    expect(release.problems).toEqual([])
    expect(release.outputs.gpg).toBe('false')
    expect(release.warnings.join(' ')).toMatch(/this release goes out unsigned/)
  })

  it('refuses a fingerprint that is not one, and a fingerprint without a key', () => {
    expect(
      problems(planFinalize({ GPG_PRIVATE_KEY: 'key', GPG_KEY_FINGERPRINT: 'ABCD' }, 'dry-run')),
    ).toMatch(/not a full fingerprint/)
    expect(problems(planFinalize({ GPG_KEY_FINGERPRINT: FINGERPRINT }, 'dry-run'))).toMatch(
      /GPG_PRIVATE_KEY is not/,
    )
  })
})

describe('PLAN_ENV (the variables that release.yml maps for each stage)', () => {
  it('lists every secret once', () => {
    const all = Object.values(PLAN_ENV).flat()
    expect(new Set(all).size).toBe(all.length)
  })

  it('is what each plan reads: a plan that has all of them set finds nothing missing', () => {
    expect(planWindows(setEnv(PLAN_ENV.windows), 'release').problems).toEqual([])
    expect(planMacos(setEnv(PLAN_ENV.macos), 'release').problems).toEqual([])
    expect(
      planFinalize(
        setEnv(PLAN_ENV.finalize, {
          GPG_KEY_FINGERPRINT: '0123456789ABCDEF0123456789ABCDEF01234567',
        }),
        'release',
      ).problems,
    ).toEqual([])
    const preflight = planPreflight(
      {
        ...setEnv(PLAN_ENV.preflight),
        GITHUB_EVENT_NAME: 'push',
        GITHUB_REF_TYPE: 'tag',
        GITHUB_REF_NAME: 'v1.0.0',
        GITHUB_REPOSITORY: 'CamposCodes/keyrec',
      },
      '1.0.0',
    )
    expect(preflight.problems).toEqual([])
    expect(preflight.outputs.whisper_sign).toBe('true')
  })
})
