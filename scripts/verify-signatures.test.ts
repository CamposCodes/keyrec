import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type Context, main } from './verify-signatures.ts'
import type { Run, RunResult } from './verify-signatures.shared.ts'

// ARCH-17: the command line of scripts/verify-signatures.ts, which release.yml runs at every stage. The
// parts have their own tests (verify-signatures.*.test.ts); these check that the commands are wired to
// them, the exit codes and the workflow outputs, and run the real file once as a subprocess.

const temp: string[] = []
afterEach(() => {
  for (const dir of temp.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'keyrec-cli-'))
  temp.push(dir)
  return dir
}

function put(file: string, content: string | Buffer = 'x'): string {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
  return file
}

interface Session {
  ctx: Context
  lines: string[]
  output: string
  summary: string
}

/** A context that records what is printed, with the GitHub output and summary files in a temp folder. */
function session(
  env: Record<string, string> = {},
  extra: { run?: Run; cwd?: string; stdin?: string } = {},
): Session {
  const dir = tempDir()
  const output = join(dir, 'github-output')
  const summary = join(dir, 'github-summary')
  const lines: string[] = []
  const ctx: Context = {
    env: { GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, ...env },
    run:
      extra.run ??
      ((command): RunResult => {
        throw new Error(`unexpected ${command}`)
      }),
    log: (line) => lines.push(line),
    cwd: extra.cwd ?? dir,
    readStdin: () => extra.stdin ?? '',
  }
  return {
    ctx,
    lines,
    get output() {
      return readIfThere(output)
    },
    get summary() {
      return readIfThere(summary)
    },
  }
}

function readIfThere(file: string): string {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

const text = (lines: readonly string[]): string => lines.join('\n')

describe('usage', () => {
  it.each([
    [[], /no command/],
    [['frobnicate'], /unknown command "frobnicate"/],
    [['plan'], /plan needs a stage/],
    [['plan', 'upload'], /plan needs a stage/],
    [['notes'], /notes needs --dir, --version, --repository and --out/],
    [['guards'], /guards needs at least one of/],
    [['linux'], /linux needs --dir and --key/],
    [['checksums'], /checksums needs --dir/],
    [['sbom'], /sbom needs --in and --out/],
    [['windows', '--not-an-option'], /Unknown option/],
  ])('exits 2 with the usage text for %j', (args, message) => {
    const { ctx, lines } = session()
    expect(main(args, ctx)).toBe(2)
    expect(text(lines)).toMatch(message)
    expect(text(lines)).toContain('Usage: node scripts/verify-signatures.ts')
  })

  it('exits 2 for a plan stage that needs RELEASE_MODE, when the workflow forgot it', () => {
    const { ctx, lines } = session()
    expect(main(['plan', 'windows'], ctx)).toBe(2)
    expect(text(lines)).toContain('RELEASE_MODE must be')
  })
})

describe('plan', () => {
  it('writes the decision to GITHUB_OUTPUT and the summary, and exits 0', () => {
    const s = session({
      RELEASE_MODE: 'release',
      CSC_LINK: 'x',
      CSC_KEY_PASSWORD: 'x',
      APPLE_API_KEY_P8: 'x',
      APPLE_API_KEY_ID: 'x',
      APPLE_API_ISSUER: 'x',
    })
    expect(main(['plan', 'macos'], s.ctx)).toBe(0)
    expect(s.output).toBe('sign=true\nnotary=api-key\n')
    expect(s.summary).toContain('#### Release plan: macos')
    expect(s.summary).toContain('| notary | api-key |')
  })

  it('exits 1 and prints an error annotation when a release has a half-set secret, and still writes the outputs', () => {
    const s = session({ RELEASE_MODE: 'release', WIN_CSC_LINK: 'x' })
    expect(main(['plan', 'windows'], s.ctx)).toBe(1)
    expect(text(s.lines)).toMatch(/::error::The Windows certificate is half configured/)
    expect(s.output).toBe('sign=false\nmethod=none\n')
    expect(s.summary).toContain('**Problem:**')
  })

  it('exits 0 for a release without secrets, with a warning: releases are unsigned (2026-12-04)', () => {
    const s = session({ RELEASE_MODE: 'release' })
    expect(main(['plan', 'windows'], s.ctx)).toBe(0)
    expect(text(s.lines)).toMatch(
      /::warning::Windows code signing is not configured: this release goes out unsigned/,
    )
    expect(s.output).toBe('sign=false\nmethod=none\n')
  })

  it('exits 0 for a dry run without secrets, with a notice, and an unsigned plan', () => {
    const s = session({ RELEASE_MODE: 'dry-run' })
    expect(main(['plan', 'finalize'], s.ctx)).toBe(0)
    expect(text(s.lines)).toMatch(
      /::notice::The GPG signing key is not configured: this dry run goes on unsigned/,
    )
    expect(s.output).toBe('gpg=false\nexpected_fingerprint=\n')
  })

  it('runs the preflight against the package.json of the checkout', () => {
    const root = tempDir()
    put(join(root, 'package.json'), '{"name":"keyrec","version":"0.3.0"}')
    const s = session(
      {
        GITHUB_EVENT_NAME: 'push',
        GITHUB_REF_TYPE: 'tag',
        GITHUB_REF: 'refs/tags/v0.3.0',
        GITHUB_REF_NAME: 'v0.3.0',
        GITHUB_REPOSITORY: 'CamposCodes/keyrec',
        REPO_PRIVATE: 'false',
        WHISPER_SIGN_PFX_BASE64: 'x',
        WHISPER_SIGN_PFX_PASSWORD: 'x',
        WHISPER_SIGN_IDENTITY: 'x',
        WHISPER_SIGN_P12_BASE64: 'x',
        WHISPER_SIGN_P12_PASSWORD: 'x',
      },
      { cwd: root },
    )
    expect(main(['plan', 'preflight'], s.ctx)).toBe(0)
    expect(s.output).toBe(
      'mode=release\nversion=0.3.0\nprerelease=false\nattest=true\nwhisper_sign=true\n',
    )
    // The same run with a tag that is not the version.
    const wrong = session(
      {
        GITHUB_EVENT_NAME: 'push',
        GITHUB_REF_TYPE: 'tag',
        GITHUB_REF_NAME: 'v0.4.0',
        GITHUB_REPOSITORY: 'CamposCodes/keyrec',
      },
      { cwd: root },
    )
    expect(main(['plan', 'preflight'], wrong.ctx)).toBe(1)
    expect(text(wrong.lines)).toContain('does not match version 0.3.0')
  })

  it('escapes what a workflow command cannot hold on one line', () => {
    const s = session({ RELEASE_MODE: 'release', GPG_KEY_FINGERPRINT: 'ABCD' })
    expect(main(['plan', 'finalize'], s.ctx)).toBe(1)
    const annotation = s.lines.find((line) => line.startsWith('::error::'))
    expect(annotation).toBeDefined()
    expect(annotation).not.toContain('\n')
  })
})

describe('trailers', () => {
  const log = (messages: readonly string[]): string =>
    messages
      .map((message, index) => `${String(index).padStart(40, '0')}\u001f${message}\n\u001e`)
      .join('\n')

  it('passes a history without Claude trailers', () => {
    const s = session(
      {},
      { stdin: log(['feat: a', 'fix: b\n\nCo-authored-by: Ana <ana@example.org>']) },
    )
    expect(main(['trailers', '--stdin'], s.ctx)).toBe(0)
    expect(text(s.lines)).toContain(
      'ok   no commit to release carries a Claude co-author trailer (2 checked)',
    )
  })

  it('fails a history that has one, and annotates it', () => {
    const s = session(
      {},
      { stdin: log(['feat: a', 'fix: b\n\nClaude-Session: https://claude.ai/code/session_01x']) },
    )
    expect(main(['trailers', '--stdin'], s.ctx)).toBe(1)
    expect(text(s.lines)).toMatch(/FAIL no commit to release carries a Claude co-author trailer/)
    expect(text(s.lines)).toMatch(/::error::/)
  })

  it('reads the commits since the previous tag from git when it is not given a range', () => {
    const calls: string[] = []
    const run: Run = (command, args) => {
      calls.push(`${command} ${args.join(' ')}`)
      return args[0] === 'describe'
        ? { status: 0, stdout: 'v0.1.0\n', stderr: '' }
        : { status: 0, stdout: log(['feat: new']), stderr: '' }
    }
    expect(main(['trailers'], session({}, { run }).ctx)).toBe(0)
    expect(calls.at(-1)).toMatch(/^git log --no-merges --format=\S+ v0\.1\.0\.\.HEAD$/)
  })
})

describe('notes', () => {
  function release(): string {
    const dir = tempDir()
    for (const name of ['KEYREC-0.1.0-win-x64-setup.exe', 'keyrec_0.1.0_amd64.deb', 'SHA256SUMS'])
      put(join(dir, name))
    return dir
  }
  const gitWith =
    (subjects: readonly string[]): Run =>
    (_command, args) =>
      args[0] === 'describe'
        ? { status: 0, stdout: 'v0.0.9\n', stderr: '' }
        : {
            status: 0,
            stdout: subjects
              .map(
                (subject, index) =>
                  `${String(index + 1).padStart(40, 'a')}\u001f${subject}\n\u001e`,
              )
              .join('\n'),
            stderr: '',
          }

  it('writes the notes with the files, the fingerprint and the commit subjects', () => {
    const dir = release()
    const out = join(tempDir(), 'notes.md')
    const s = session({}, { run: gitWith(['feat: record the screen', 'fix: pause']) })
    const code = main(
      [
        'notes',
        '--dir',
        dir,
        '--version',
        '0.1.0',
        '--repository',
        'CamposCodes/keyrec',
        '--fingerprint',
        'ABCDEF',
        '--out',
        out,
      ],
      s.ctx,
    )
    expect(code).toBe(0)
    const notes = readFileSync(out, 'utf8')
    expect(notes).toContain('## KEYREC 0.1.0')
    expect(notes).toContain('`KEYREC-0.1.0-win-x64-setup.exe`')
    expect(notes).toContain('- feat: record the screen (aaaaaaa)')
    expect(notes).toContain('ABCDEF')
  })

  it('writes nothing, and fails, when a commit subject carries a Claude trailer line', () => {
    const dir = release()
    const out = join(tempDir(), 'notes.md')
    const s = session({}, { run: gitWith(['Generated with Claude Code']) })
    const code = main(
      ['notes', '--dir', dir, '--version', '0.1.0', '--repository', 'a/b', '--out', out],
      s.ctx,
    )
    expect(code).toBe(1)
    expect(text(s.lines)).toContain('the release notes carry no Claude co-author trailer')
    expect(readIfThere(out)).toBe('')
  })
})

describe('guards', () => {
  it('scans a bundle and a configuration file, and exits 1 on the seam marker', () => {
    const dir = tempDir()
    put(join(dir, 'out', 'main', 'index.js'), 'ok')
    const config = put(
      join(dir, 'package.json'),
      '{"homepage":"https://github.com/CamposCodes/keyrec"}',
    )
    expect(main(['guards', '--bundle', join(dir, 'out'), '--config', config], session().ctx)).toBe(
      0,
    )
    put(join(dir, 'out', 'main', 'index.js'), 'x __KEYREC_TEST_SEAM__ x')
    const s = session()
    expect(main(['guards', '--bundle', join(dir, 'out')], s.ctx)).toBe(1)
    expect(text(s.lines)).toMatch(/FAIL .*holds no test seam, bridge, marker or stub contract/)
  })

  it('checks update metadata for the version it is given', () => {
    const dir = tempDir()
    put(join(dir, 'latest.yml'), 'version: 0.1.0\n')
    expect(
      main(
        ['guards', '--dist', dir, '--update-info', 'latest.yml', '--version', '0.1.0'],
        session().ctx,
      ),
    ).toBe(0)
    expect(
      main(
        ['guards', '--dist', dir, '--update-info', 'latest.yml', '--version', '0.2.0'],
        session().ctx,
      ),
    ).toBe(1)
  })
})

describe('checksums', () => {
  it('writes SHA256SUMS and verifies it, and fails once a file changes', () => {
    const dir = tempDir()
    put(join(dir, 'a.exe'), 'one')
    put(join(dir, 'b.dmg'), 'two')
    const s = session()
    expect(main(['checksums', '--dir', dir, '--write'], s.ctx)).toBe(0)
    expect(text(s.lines)).toContain('wrote SHA256SUMS for 2 files')
    expect(readFileSync(join(dir, 'SHA256SUMS'), 'utf8').split('\n').filter(Boolean)).toHaveLength(
      2,
    )
    expect(main(['checksums', '--dir', dir], session().ctx)).toBe(0)
    writeFileSync(join(dir, 'b.dmg'), 'changed')
    expect(main(['checksums', '--dir', dir], session().ctx)).toBe(1)
  })
})

describe('the signature commands', () => {
  it('run the programs of their OS through the context and exit 1 when a check fails', () => {
    const calls: string[] = []
    const run: Run = (command, args) => {
      calls.push([command, ...args].join(' '))
      return { status: 1, stdout: '', stderr: 'SignTool Error: nothing is signed' }
    }
    const installer = put(join(tempDir(), 'a-setup.exe'))
    const windows = session({}, { run })
    expect(
      main(['windows', '--installer', installer, '--signtool', 'signtool-x'], windows.ctx),
    ).toBe(1)
    expect(calls).toEqual([`signtool-x verify /pa /v ${installer}`])
    expect(windows.summary).toContain('**FAIL**')
  })

  it('refuses a macOS run with nothing to verify, and a Linux run with no key file', () => {
    expect(main(['macos', '--notarized'], session().ctx)).toBe(1)
    expect(
      main(['linux', '--dir', tempDir(), '--key', join(tempDir(), 'missing.asc')], session().ctx),
    ).toBe(1)
  })
})

describe('sbom', () => {
  it('adds ffmpeg and whisper-cli from the pins of the checkout to the npm SBOM', () => {
    const root = tempDir()
    put(
      join(root, 'resources', 'whisper', 'VERSION.json'),
      JSON.stringify({ whisperCpp: { tag: 'v1.9.6', commit: 'a'.repeat(40) } }),
    )
    put(
      join(root, 'resources', 'ffmpeg', 'VERSION.json'),
      JSON.stringify({ pin: { ffmpegVersion: '9.1' } }),
    )
    const npm = put(
      join(root, 'npm.cdx.json'),
      JSON.stringify({ bomFormat: 'CycloneDX', components: [{ name: 'electron' }] }),
    )
    const out = join(root, 'KEYREC-0.1.0-sbom.cdx.json')
    const s = session({}, { cwd: root })
    expect(main(['sbom', '--in', npm, '--out', out], s.ctx)).toBe(0)
    const bom = JSON.parse(readFileSync(out, 'utf8')) as { components: { name: string }[] }
    expect(bom.components.map((component) => component.name)).toEqual([
      'electron',
      'whisper.cpp (whisper-cli)',
      'FFmpeg (ffmpeg)',
    ])
  })

  it('fails when a pin has nothing to add, so that an SBOM without them is not attached quietly', () => {
    const root = tempDir()
    put(join(root, 'resources', 'whisper', 'VERSION.json'), '{}')
    put(join(root, 'resources', 'ffmpeg', 'VERSION.json'), '{}')
    const npm = put(join(root, 'npm.cdx.json'), '{"components":[]}')
    expect(
      main(['sbom', '--in', npm, '--out', join(root, 'out.json')], session({}, { cwd: root }).ctx),
    ).toBe(1)
  })
})

describe('the file itself, run by Node as release.yml runs it', () => {
  const script = resolve(import.meta.dirname, 'verify-signatures.ts')

  // A clean environment: on a CI runner the real GITHUB_OUTPUT and GITHUB_STEP_SUMMARY would receive what
  // the subprocess writes, and the secrets of the job must not leak into it either.
  const base = Object.fromEntries(
    [
      'PATH',
      'Path',
      'SystemRoot',
      'SYSTEMROOT',
      'windir',
      'TEMP',
      'TMP',
      'HOME',
      'USERPROFILE',
    ].flatMap((key) => {
      const value = process.env[key]
      return value === undefined ? [] : [[key, value]]
    }),
  )

  function node(
    args: readonly string[],
    env: Record<string, string>,
  ): { status: number | null; stdout: string; stderr: string } {
    const result = spawnSync(
      process.execPath,
      ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', script, ...args],
      { encoding: 'utf8', env: { ...base, ...env } },
    )
    return { status: result.status, stdout: result.stdout, stderr: result.stderr }
  }

  it('prints the plan and exits 0 for a dry run', () => {
    const result = node(['plan', 'macos'], { RELEASE_MODE: 'dry-run' })
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('plan macos')
    expect(result.stdout).toContain('sign=false')
    expect(result.stdout).toContain('::notice::macOS code signing is not configured')
  })

  it('exits 1 for a half-set secret, 0 for an unsigned release, 2 for an unknown command', () => {
    expect(node(['plan', 'windows'], { RELEASE_MODE: 'release', WIN_CSC_LINK: 'x' }).status).toBe(1)
    expect(node(['plan', 'windows'], { RELEASE_MODE: 'release' }).status).toBe(0)
    const unknown = node(['nothing'], {})
    expect(unknown.status).toBe(2)
    expect(unknown.stdout).toContain('unknown command "nothing"')
  })
})
