import { describe, expect, it } from 'vitest'
import {
  FORBIDDEN_TRAILERS,
  GIT_LOG_FORMAT,
  addNativeComponents,
  buildReleaseNotes,
  checkTrailers,
  commitsToRelease,
  findForbiddenTrailers,
  parseGitLog,
  previousTag,
} from './verify-signatures.notes.ts'
import type { Run, RunResult } from './verify-signatures.shared.ts'

// ARCH-17: "Commit messages and release notes must never contain Claude co-author trailers"
// (docs/plan/00-decisions.md, 2026-11-28), and the release notes and the SBOM themselves.

const ok = (stdout: string): RunResult => ({ status: 0, stdout, stderr: '' })
const fail = (stderr: string): RunResult => ({ status: 128, stdout: '', stderr })

/** A fake git: the first matching handler answers, anything else fails the test. */
function fakeGit(handlers: Record<string, RunResult>): { run: Run; calls: string[][] } {
  const calls: string[][] = []
  const run: Run = (command, args) => {
    calls.push([command, ...args])
    const key = args[0] ?? ''
    const answer = handlers[key]
    if (command !== 'git' || answer === undefined)
      throw new Error(`unexpected ${command} ${args.join(' ')}`)
    return answer
  }
  return { run, calls }
}

/** What `git log` prints for these commits, in the format that commitsToRelease asks for. */
function gitLog(commits: readonly { hash: string; message: string }[]): string {
  return commits.map(({ hash, message }) => `${hash}\u001f${message}\n\u001e`).join('\n')
}

const CLAUDE_TRAILER = 'Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>'

describe('findForbiddenTrailers', () => {
  it.each([
    ['a co-author trailer naming Claude', `Add a thing\n\n${CLAUDE_TRAILER}`],
    ['a lower-case trailer', 'fix\n\nco-authored-by: claude <noreply@anthropic.com>'],
    ['a trailer naming Anthropic', 'fix\n\nCo-authored-by: Some Bot <bot@anthropic.com>'],
    ['a session trailer', 'fix\n\nClaude-Session: https://claude.ai/code/session_01AbC'],
    [
      'a generated-with line',
      'fix\n\nGenerated with [Claude Code](https://claude.com/claude-code)',
    ],
    ['a plain generated-with line', 'fix\n\nGenerated with Claude Code'],
    ['a link to a session', 'see https://claude.ai/code/session_01AbC for details'],
  ])('flags %s', (_name, message) => {
    expect(findForbiddenTrailers(message).length).toBeGreaterThan(0)
  })

  it.each([
    ['an ordinary message', 'fix: handle a missing manifest\n\nThe loader threw.'],
    ['a human co-author', 'feat: x\n\nCo-authored-by: Ana Souza <ana@example.org>'],
    ['the word Claude in a sentence', 'docs: explain how to ask Claude for a review'],
    ['an empty message', ''],
  ])('accepts %s', (_name, message) => {
    expect(findForbiddenTrailers(message)).toEqual([])
  })

  it('names the rule that matched', () => {
    expect(findForbiddenTrailers(CLAUDE_TRAILER)).toEqual([
      'a co-author trailer that names Claude or Anthropic',
    ])
    expect(FORBIDDEN_TRAILERS.map(({ rule }) => rule)).toHaveLength(4)
  })
})

describe('parseGitLog', () => {
  it('splits the records of git log, whatever the messages hold', () => {
    const commits = parseGitLog(
      gitLog([
        {
          hash: 'a'.repeat(40),
          message: 'feat: one\n\nBody line.\n\nCo-authored-by: Ana <a@example.org>',
        },
        { hash: 'b'.repeat(40), message: 'fix: two' },
      ]),
    )
    expect(commits.map(({ hash }) => hash.slice(0, 3))).toEqual(['aaa', 'bbb'])
    expect(commits.map(({ subject }) => subject)).toEqual(['feat: one', 'fix: two'])
    expect(commits[0]?.message).toContain('Body line.')
  })

  it('reads an empty log as no commits', () => {
    expect(parseGitLog('')).toEqual([])
    expect(parseGitLog('\n')).toEqual([])
  })
})

describe('checkTrailers', () => {
  it('passes a history without trailers and counts what it checked', () => {
    const [result] = checkTrailers(
      parseGitLog(gitLog([{ hash: 'c'.repeat(40), message: 'feat: ok' }])),
    )
    expect(result?.ok).toBe(true)
    expect(result?.name).toContain('1 checked')
  })

  it('fails on the commit that has one, and names it', () => {
    const [result] = checkTrailers(
      parseGitLog(
        gitLog([
          { hash: 'd'.repeat(40), message: 'feat: ok' },
          { hash: 'e'.repeat(40), message: `feat: bad\n\n${CLAUDE_TRAILER}` },
        ]),
      ),
    )
    expect(result?.ok).toBe(false)
    expect(result?.detail).toContain('eeeeeeeee')
    expect(result?.detail).not.toContain('ddddddddd')
  })
})

describe('commitsToRelease', () => {
  it('reads the commits since the previous tag', () => {
    const { run, calls } = fakeGit({
      describe: ok('v0.1.0\n'),
      log: ok(gitLog([{ hash: 'f'.repeat(40), message: 'feat: new' }])),
    })
    expect(commitsToRelease(run).map(({ subject }) => subject)).toEqual(['feat: new'])
    expect(calls.find((call) => call[1] === 'describe')).toEqual([
      'git',
      'describe',
      '--tags',
      '--abbrev=0',
      '--match',
      'v*',
      'HEAD^',
    ])
    expect(calls.find((call) => call[1] === 'log')).toEqual([
      'git',
      'log',
      '--no-merges',
      GIT_LOG_FORMAT,
      'v0.1.0..HEAD',
    ])
  })

  it('reads the whole history for the first release', () => {
    const { run, calls } = fakeGit({ describe: fail('fatal: No names found'), log: ok('') })
    expect(commitsToRelease(run)).toEqual([])
    expect(calls.find((call) => call[1] === 'log')?.at(-1)).toBe('HEAD')
  })

  it('takes a range as it is, without looking for a tag', () => {
    const { run, calls } = fakeGit({ log: ok('') })
    commitsToRelease(run, 'v0.2.0..HEAD')
    expect(calls.map((call) => call[1])).toEqual(['log'])
    expect(calls[0]?.at(-1)).toBe('v0.2.0..HEAD')
  })

  it('fails loudly when git does, instead of passing an unchecked history', () => {
    const { run } = fakeGit({ describe: ok('v0.1.0'), log: fail('fatal: bad revision') })
    expect(() => commitsToRelease(run)).toThrow(
      /git log v0\.1\.0\.\.HEAD failed: fatal: bad revision/,
    )
  })

  it('asks git for the tag before the commit it is given', () => {
    const { run } = fakeGit({ describe: ok('v1.0.0\n') })
    expect(previousTag(run, 'abc123')).toBe('v1.0.0')
    expect(previousTag(fakeGit({ describe: ok('') }).run)).toBeUndefined()
  })
})

describe('buildReleaseNotes', () => {
  const files = [
    'KEYREC-0.1.0-win-x64-setup.exe',
    'KEYREC-0.1.0-win-arm64-setup.exe',
    'KEYREC-0.1.0-mac-arm64.dmg',
    'KEYREC-0.1.0-mac-arm64.zip',
    'KEYREC-0.1.0-linux-x86_64.AppImage',
    'keyrec_0.1.0_amd64.deb',
    'keyrec-0.1.0.x86_64.rpm',
    'latest.yml',
    'SHA256SUMS',
    'KEYREC-0.1.0-sbom.cdx.json',
  ]
  const notes = buildReleaseNotes({
    version: '0.1.0',
    repository: 'CamposCodes/keyrec',
    files,
    fingerprint: '0123456789ABCDEF0123456789ABCDEF01234567',
    changes: ['feat: record the screen (abc1234)', 'fix: pause the timer (def5678)'],
  })

  it('lists the downloads by platform and leaves the metadata out of that list', () => {
    expect(notes).toContain(
      '- **Windows:** `KEYREC-0.1.0-win-arm64-setup.exe`, `KEYREC-0.1.0-win-x64-setup.exe`',
    )
    expect(notes).toContain(
      '- **macOS:** `KEYREC-0.1.0-mac-arm64.dmg`, `KEYREC-0.1.0-mac-arm64.zip`',
    )
    expect(notes).toContain(
      '- **Linux:** `KEYREC-0.1.0-linux-x86_64.AppImage`, `keyrec-0.1.0.x86_64.rpm`, `keyrec_0.1.0_amd64.deb`',
    )
    expect(notes).not.toContain('`latest.yml`')
  })

  it('says how to verify the download, with the repository and the key fingerprint', () => {
    expect(notes).toContain('gh attestation verify <file> --repo CamposCodes/keyrec')
    expect(notes).toContain('sha256sum --check --ignore-missing SHA256SUMS')
    expect(notes).toContain('0123456789ABCDEF0123456789ABCDEF01234567')
    expect(notes).toContain('KEYREC-0.1.0-sbom.cdx.json')
  })

  it('says the builds are not code signed and how to open them (decision of 2026-12-04)', () => {
    expect(notes).toContain('### Unsigned builds')
    expect(notes).toContain('**More info**, then **Run anyway**')
    expect(notes).toContain('**Open Anyway**')
    expect(notes).toContain('### Updating')
    expect(notes).toMatch(/does not update itself yet\. Download the installer/)
    expect(notes).not.toMatch(/Authenticode signed|Notarized Developer ID/)
  })

  it('lists the changes', () => {
    expect(notes).toContain('- feat: record the screen (abc1234)')
    expect(notes).toContain('- fix: pause the timer (def5678)')
  })

  it('leaves out the GPG step when nothing was signed with GPG, and says so for a first release', () => {
    const plain = buildReleaseNotes({ version: '0.1.0', repository: 'a/b', files: [], changes: [] })
    expect(plain).not.toContain('gpg --verify')
    expect(plain).toContain('- First release.')
  })

  it('never carries a Claude trailer, which is what the notes command checks again', () => {
    expect(findForbiddenTrailers(notes)).toEqual([])
  })
})

describe('addNativeComponents', () => {
  const bom = { bomFormat: 'CycloneDX', components: [{ name: 'electron', type: 'library' }] }
  const whisper = {
    whisperCpp: {
      tag: 'v1.9.6',
      commit: '96ec4d9823e9d0211944172da35f9f29134af990',
      repository: 'https://github.com/ggml-org/whisper.cpp',
      license: 'MIT',
    },
  }
  const ffmpeg = { pin: { ffmpegVersion: '9.1', describe: 'n9.1-6-gb2efecda3d' } }

  it('adds whisper-cli and ffmpeg, from the pins, to what npm listed', () => {
    const merged = addNativeComponents(bom, whisper, ffmpeg)
    expect(merged.bomFormat).toBe('CycloneDX')
    expect(merged.components?.map((component) => component.name)).toEqual([
      'electron',
      'whisper.cpp (whisper-cli)',
      'FFmpeg (ffmpeg)',
    ])
    expect(merged.components?.[1]).toMatchObject({
      version: 'v1.9.6',
      purl: 'pkg:github/ggml-org/whisper.cpp@96ec4d9823e9d0211944172da35f9f29134af990',
      licenses: [{ license: { id: 'MIT' } }],
    })
    expect(merged.components?.[2]).toMatchObject({
      version: '9.1',
      licenses: [{ license: { id: 'LGPL-3.0-or-later' } }],
    })
  })

  it('gives every added component a unique bom-ref, a type and a name, as CycloneDX requires', () => {
    const added = (addNativeComponents(bom, whisper, ffmpeg).components ?? []).slice(1)
    expect(new Set(added.map((component) => component['bom-ref'])).size).toBe(2)
    for (const component of added) {
      expect(component.type).toBe('application')
      expect(typeof component.name).toBe('string')
    }
  })

  it('does not change what it was given, and adds nothing for a pin it cannot read', () => {
    const merged = addNativeComponents(bom, {}, {})
    expect(merged.components).toEqual(bom.components)
    expect(bom.components).toHaveLength(1)
  })
})
