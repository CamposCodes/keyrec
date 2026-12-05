// What goes into the commit history and the release page (task ARCH-17): no Claude co-author
// trailers anywhere, the release notes, and the software bill of materials.
import { type Check, type Run, check, sample } from './verify-signatures.shared.ts'

// ---------------------------------------------------------------------------------------------
// Claude co-author trailers
// ---------------------------------------------------------------------------------------------

/** docs/plan/00-decisions.md, 2026-11-28: commits and pull requests carry no Claude attribution. */
export const FORBIDDEN_TRAILERS: readonly { readonly rule: string; readonly pattern: RegExp }[] = [
  {
    rule: 'a co-author trailer that names Claude or Anthropic',
    pattern: /^\s*co-authored-by:.*(?:claude|anthropic)/im,
  },
  { rule: 'a Claude session trailer', pattern: /^\s*claude-session\s*:/im },
  { rule: 'the "Generated with Claude Code" line', pattern: /generated with\s+\[?claude code\]?/i },
  { rule: 'a link to a Claude Code session', pattern: /claude\.ai\/code\/session_/i },
]

export function findForbiddenTrailers(text: string): string[] {
  return FORBIDDEN_TRAILERS.filter(({ pattern }) => pattern.test(text)).map(({ rule }) => rule)
}

// `git log` ends a field and a record with these control characters, so that a message may hold any text.
const FIELD_END = '\u001f'
const RECORD_END = '\u001e'
export const GIT_LOG_FORMAT = `--format=%H${FIELD_END}%B${RECORD_END}`

export interface Commit {
  hash: string
  subject: string
  message: string
}

export function parseGitLog(output: string): Commit[] {
  return output
    .split(RECORD_END)
    .map((record) => record.replace(/^\n+/, ''))
    .filter((record) => record.trim() !== '')
    .map((record) => {
      const [hash = '', ...rest] = record.split(FIELD_END)
      const message = rest.join(FIELD_END).trim()
      return { hash: hash.trim(), subject: message.split('\n')[0] ?? '', message }
    })
}

/** The newest `v*` tag before the commit `ref`, or undefined when there is none. */
export function previousTag(run: Run, ref = 'HEAD'): string | undefined {
  const result = run('git', ['describe', '--tags', '--abbrev=0', '--match', 'v*', `${ref}^`])
  const tag = result.stdout.trim()
  return result.status === 0 && tag !== '' ? tag : undefined
}

/** The commits of a release: those since the previous tag, or the whole history for the first. */
export function commitsToRelease(run: Run, range?: string): Commit[] {
  const previous = range === undefined ? previousTag(run) : undefined
  const spec = range ?? (previous === undefined ? 'HEAD' : `${previous}..HEAD`)
  const result = run('git', ['log', '--no-merges', GIT_LOG_FORMAT, spec])
  if (result.status !== 0) {
    throw new Error(`git log ${spec} failed: ${result.stderr.trim() || (result.error ?? '')}`)
  }
  return parseGitLog(result.stdout)
}

export function checkTrailers(commits: readonly Commit[]): Check[] {
  const offenders = commits.flatMap((commit) =>
    findForbiddenTrailers(commit.message).map((rule) => `${commit.hash.slice(0, 9)}: ${rule}`),
  )
  return [
    check(
      `no commit to release carries a Claude co-author trailer (${String(commits.length)} checked)`,
      offenders.length === 0,
      sample(offenders),
    ),
  ]
}

// ---------------------------------------------------------------------------------------------
// Release notes
// ---------------------------------------------------------------------------------------------

export interface NotesInput {
  version: string
  repository: string
  /** Names of the files in the release. */
  files: readonly string[]
  /** Fingerprint of the GPG key that signed the release, when there is one. */
  fingerprint?: string
  /** Commit subjects since the last release. */
  changes: readonly string[]
}

function platformOf(file: string): 'Windows' | 'macOS' | 'Linux' | undefined {
  if (/\.exe$/i.test(file)) return 'Windows'
  if (/\.(dmg|zip)$/i.test(file)) return 'macOS'
  if (/\.(appimage|deb|rpm)$/i.test(file)) return 'Linux'
  return undefined
}

export function buildReleaseNotes(input: NotesInput): string {
  const files = [...input.files].sort()
  const downloads = (['Windows', 'macOS', 'Linux'] as const).flatMap((platform) => {
    const names = files.filter((file) => platformOf(file) === platform)
    return names.length === 0
      ? []
      : [`- **${platform}:** ${names.map((n) => `\`${n}\``).join(', ')}`]
  })
  const fingerprint = input.fingerprint ?? ''
  return [
    `## KEYREC ${input.version}`,
    '',
    '### Downloads',
    '',
    ...downloads,
    '',
    '### Verify your download',
    '',
    'Every file is listed in `SHA256SUMS` and has a build provenance attestation.',
    '',
    '1. Checksums. Linux: `sha256sum --check --ignore-missing SHA256SUMS`. macOS: `shasum -a 256 --check --ignore-missing SHA256SUMS`. Windows (PowerShell): `Get-FileHash <file> -Algorithm SHA256`.',
    `2. Provenance, for any file: \`gh attestation verify <file> --repo ${input.repository}\`.`,
    ...(fingerprint === ''
      ? []
      : [
          `3. Linux packages and \`SHA256SUMS\` are signed with the GPG key \`${fingerprint}\`. Check that fingerprint, then \`gpg --import keyrec-release-key.asc\` and \`gpg --verify SHA256SUMS.asc SHA256SUMS\` (or \`<package>.asc <package>\`).`,
        ]),
    '',
    `The software bill of materials is \`KEYREC-${input.version}-sbom.cdx.json\` (CycloneDX).`,
    '',
    '### Unsigned builds',
    '',
    // docs/plan/00-decisions.md, 2026-12-04: no Apple or Windows code signing, warnings accepted.
    'KEYREC is not code signed for Windows or macOS, so the system warns the first time it opens. Check the checksum above first.',
    '',
    '- **Windows:** SmartScreen says "Windows protected your PC". Choose **More info**, then **Run anyway**.',
    '- **macOS:** the app is not notarized and macOS refuses to open it. Open **System Settings > Privacy & Security** and choose **Open Anyway** for KEYREC.',
    '',
    '### Updating',
    '',
    // docs/plan/00-decisions.md, 2026-12-04: updates are manual, by release; auto-update comes later.
    'KEYREC does not update itself yet. Download the installer for your system from this page and install it over the version you have: your recordings and settings stay.',
    '',
    '### What changed',
    '',
    ...(input.changes.length > 0
      ? input.changes.map((subject) => `- ${subject}`)
      : ['- First release.']),
    '',
  ].join('\n')
}

// ---------------------------------------------------------------------------------------------
// Software bill of materials
// ---------------------------------------------------------------------------------------------

export interface CycloneDx {
  components?: Record<string, unknown>[]
  [key: string]: unknown
}

export interface FfmpegPin {
  pin?: { ffmpegVersion?: string; describe?: string }
}

export interface WhisperPin {
  whisperCpp?: { tag?: string; commit?: string; repository?: string; license?: string }
}

/**
 * `npm sbom` lists npm packages, which includes the electron package (so the Chromium and Node of
 * the release) and everything that Vite bundles. It cannot know about the two programs that ship
 * beside the app. This adds them from the pins that the build installs them from.
 */
export function addNativeComponents(
  bom: CycloneDx,
  whisper: WhisperPin,
  ffmpeg: FfmpegPin,
): CycloneDx {
  const components = [...(bom.components ?? [])]
  const cpp = whisper.whisperCpp
  if (cpp?.tag !== undefined && cpp.commit !== undefined) {
    components.push({
      'bom-ref': `whisper.cpp@${cpp.commit}`,
      type: 'application',
      name: 'whisper.cpp (whisper-cli)',
      version: cpp.tag,
      description: 'Speech recognition engine, built from the pinned commit by whisper-build.yml.',
      licenses: [{ license: { id: cpp.license ?? 'MIT' } }],
      purl: `pkg:github/ggml-org/whisper.cpp@${cpp.commit}`,
      externalReferences: [
        { type: 'vcs', url: cpp.repository ?? 'https://github.com/ggml-org/whisper.cpp' },
      ],
    })
  }
  const version = ffmpeg.pin?.ffmpegVersion
  if (version !== undefined) {
    components.push({
      'bom-ref': `ffmpeg@${version}`,
      type: 'application',
      name: 'FFmpeg (ffmpeg)',
      version,
      description: `LGPL build ${ffmpeg.pin?.describe ?? ''} (--disable-gpl --disable-nonfree), run as a separate process.`,
      licenses: [{ license: { id: 'LGPL-3.0-or-later' } }],
      purl: `pkg:generic/ffmpeg@${version}`,
      externalReferences: [{ type: 'website', url: 'https://ffmpeg.org/' }],
    })
  }
  return { ...bom, components }
}
