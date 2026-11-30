import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { FuseV1Options } from '@electron/fuses'
import { describe, expect, it } from 'vitest'
import {
  assertProfileAllowed,
  FUSE_PROFILE_ENV,
  FUSE_PROFILES,
  profileFromEnv,
} from '../../../build/afterPack-fuses.ts'
import { ELECTRON_BASELINE_MAJOR, EXPECTED_RELEASE_FUSES } from './policy'
import { ROOT } from './scan'

// ARCH-18, items 15 and 18 of the Electron security checklist (docs/plan/01-architecture-security.md,
// section 4): the Electron that ships, and the fuses it ships with. Both are decided before the app
// runs, in package.json and in the electron-builder hook, so what a unit test can check is that the
// decision is written down as the plan says, and that the pipelines cannot build the other way.
// ARCH-16's own test (tests/unit/afterPack-fuses.test.ts) flips real fuse wires; this file holds the
// result to the plan. That the packaged files carry no test seam is the build test of TEST-02 and the
// package check of CI (see the change request filed with ARCH-18).

function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8')
}

/** The lines of a YAML file that are not comments. */
function code(path: string): string[] {
  return read(path)
    .split(/\r?\n/u)
    .filter((line) => !line.trimStart().startsWith('#'))
}

function fusesByName(profile: Readonly<Record<string, boolean>>): Record<string, boolean> {
  return Object.fromEntries(
    Object.entries(profile).map(([key, enabled]) => [FuseV1Options[Number(key)] ?? key, enabled]),
  )
}

describe('SEC-15 a current Electron', () => {
  interface PackageJson {
    devDependencies: Record<string, string>
  }
  const pin = (JSON.parse(read('package.json')) as PackageJson).devDependencies['electron'] ?? ''

  it('is pinned to one exact version, so that a release is taken on purpose and every machine runs the same', () => {
    expect(pin).toMatch(/^\d+\.\d+\.\d+$/u)
  })

  it(`is no older than the Electron ${String(ELECTRON_BASELINE_MAJOR)} of the plan`, () => {
    expect(Number(pin.split('.')[0])).toBeGreaterThanOrEqual(ELECTRON_BASELINE_MAJOR)
  })

  it('is the version that package-lock.json installs', () => {
    interface Lock {
      packages: Record<string, { version?: string }>
    }
    const lock = JSON.parse(read('package-lock.json')) as Lock
    expect(lock.packages['node_modules/electron']?.version).toBe(pin)
  })

  it('has a bot that proposes new releases at least weekly, and that is not told to ignore Electron', () => {
    // docs/plan/01 asks for patch releases within 7 days. A person has to merge the pull request, so
    // the part that a test can hold is that the proposal comes, often enough, and is not switched off.
    const dependabot = read('.github/dependabot.yml')
    const npm = /-\s*package-ecosystem:\s*npm\b[\s\S]*?(?=\n\s*-\s*package-ecosystem:|$)/u.exec(
      dependabot,
    )?.[0]
    expect(npm, 'an npm entry in .github/dependabot.yml').toBeDefined()
    expect(npm).toMatch(/interval:\s*(?:daily|weekly)\b/u)
    expect(npm).not.toMatch(/dependency-name:\s*["']?electron["']?\s*$/mu)
    // A cooldown longer than the policy would hold a release back past it.
    const cooldown = /default-days:\s*(\d+)/u.exec(npm ?? '')?.[1]
    expect(Number(cooldown ?? 0)).toBeLessThanOrEqual(7)
  })
})

describe('SEC-18 the fuses', () => {
  it('locks the nine fuses of the plan in the release profile, and nothing else is on by default', () => {
    expect(fusesByName(FUSE_PROFILES.release)).toEqual(EXPECTED_RELEASE_FUSES)
  })

  it('has RunAsNode off, so a packaged app ignores ELECTRON_RUN_AS_NODE and cannot be turned into plain Node', () => {
    expect(fusesByName(FUSE_PROFILES.release)['RunAsNode']).toBe(false)
    expect(fusesByName(FUSE_PROFILES.e2e)['RunAsNode']).toBe(false)
  })

  it('has the ASAR integrity check and OnlyLoadAppFromAsar on, together: either alone leaves a hole', () => {
    for (const profile of [FUSE_PROFILES.release, FUSE_PROFILES.e2e]) {
      const fuses = fusesByName(profile)
      expect(fuses['EnableEmbeddedAsarIntegrityValidation']).toBe(true)
      expect(fuses['OnlyLoadAppFromAsar']).toBe(true)
    }
  })

  it('has the file protocol without extra privileges, since the app uses app:// and never file://', () => {
    expect(fusesByName(FUSE_PROFILES.release)['GrantFileProtocolExtraPrivileges']).toBe(false)
  })

  it('makes the e2e profile the release profile with the Node inspector on, and with nothing else different', () => {
    const release = fusesByName(FUSE_PROFILES.release)
    const e2e = fusesByName(FUSE_PROFILES.e2e)
    const different = Object.keys(release).filter((name) => release[name] !== e2e[name])
    expect(different).toEqual(['EnableNodeCliInspectArguments'])
    expect(release['EnableNodeCliInspectArguments']).toBe(false)
    expect(e2e['EnableNodeCliInspectArguments']).toBe(true)
  })

  it('builds the release profile unless the environment says e2e, and refuses a name it does not know', () => {
    expect(profileFromEnv({})).toBe('release')
    expect(profileFromEnv({ [FUSE_PROFILE_ENV]: '' })).toBe('release')
    expect(profileFromEnv({ [FUSE_PROFILE_ENV]: 'release' })).toBe('release')
    expect(profileFromEnv({ [FUSE_PROFILE_ENV]: 'e2e' })).toBe('e2e')
    for (const name of ['Release', 'E2E', 'debug', 'none', 'release,e2e', '0', 'false']) {
      expect(() => profileFromEnv({ [FUSE_PROFILE_ENV]: name }), name).toThrow()
    }
  })

  it('refuses the e2e profile for a tag and for a release build, so that no user can receive it', () => {
    const allow = (
      profile: 'release' | 'e2e',
      env: Record<string, string>,
      config: { forceCodeSigning?: boolean },
    ): (() => void) => {
      return () => {
        assertProfileAllowed(profile, env, config)
      }
    }
    expect(allow('e2e', { GITHUB_REF_TYPE: 'tag' }, {})).toThrow(/tag/u)
    expect(allow('e2e', { GITHUB_REF: 'refs/tags/v1.0.0' }, {})).toThrow(/tag/u)
    expect(allow('e2e', {}, { forceCodeSigning: true })).toThrow(/forceCodeSigning/u)
    expect(allow('release', { GITHUB_REF_TYPE: 'tag' }, { forceCodeSigning: true })).not.toThrow()
  })

  describe('electron-builder.yml and the pipelines', () => {
    const builder = code('electron-builder.yml').join('\n')

    it('runs the hook that flips them, and sets no fuses of its own, which would be applied after the hook', () => {
      expect(builder).toMatch(/^afterPack:\s*\.\/build\/afterPack-fuses\.ts\s*$/mu)
      expect(existsSync(join(ROOT, 'build', 'afterPack-fuses.ts'))).toBe(true)
      expect(builder).not.toMatch(/^electronFuses:/mu)
    })

    it('keeps the ASAR archive and its integrity digest', () => {
      expect(builder).toMatch(/^asar:/mu)
      expect(builder).not.toMatch(/^asar:\s*false\b/mu)
      expect(builder).not.toMatch(/^disableAsarIntegrity:\s*true\b/mu)
      expect(builder).not.toMatch(/^disableSanityCheckAsar:\s*true\b/mu)
    })

    it('checks every unpacked app of the package job against the release profile', () => {
      const ci = code('.github/workflows/ci.yml').join('\n')
      expect(ci).toMatch(/afterPack-fuses\.ts\s+--check\s+"\$\{app\}"\s+--profile\s+release/u)
    })

    it.each(['.github/workflows/ci.yml', '.github/workflows/release.yml'])(
      'does not build or check the e2e profile in %s: it is for the packaged E2E pipeline only',
      (path) => {
        if (!existsSync(join(ROOT, path))) return
        const lines = code(path)
        expect(lines.filter((line) => /KEYREC_FUSE_PROFILE\s*[:=]\s*["']?e2e/u.test(line))).toEqual(
          [],
        )
        expect(lines.filter((line) => /--profile\s+e2e/u.test(line))).toEqual([])
      },
    )
  })
})
