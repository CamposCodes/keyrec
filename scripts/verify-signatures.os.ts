// The signature checks of each OS, on the files that a release ships (task ARCH-17):
//   Windows  signtool verify /pa on the installers, the app, ffmpeg and (signed upstream) whisper-cli.
//   macOS    codesign --verify --deep --strict, spctl, stapler validate, and every Mach-O file of the
//            bundle, which is where whisper-cli is checked (the decision is in release.yml).
//   Linux    gpg --verify of every package and of SHA256SUMS, against the public key alone.
// A check takes the program runner as an argument, so that the tests feed it recorded output.
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import {
  type Check,
  type Env,
  PRODUCT_NAME,
  type Run,
  check,
  slash,
  succeeded,
  tail,
  walk,
} from './verify-signatures.shared.ts'

// ---------------------------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------------------------

/** The last certificate of the signing chain in `signtool verify /pa /v` output: the signer. */
export function parseSigntoolSigner(output: string): string | undefined {
  const signature = output.split(/The signature is timestamped/i)[0] ?? ''
  const issued = [...signature.matchAll(/^\s*Issued to:\s*(.+?)\s*$/gm)]
  return issued.at(-1)?.[1]
}

export function findSigntool(env: Env): string {
  const configured = env.SIGNTOOL_PATH
  if (configured !== undefined && configured !== '') return configured
  const kits = join(
    env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
    'Windows Kits',
    '10',
    'bin',
  )
  if (existsSync(kits)) {
    const versions = readdirSync(kits)
      .filter((name) => /^\d/.test(name))
      .sort()
      .reverse()
    for (const version of versions) {
      const candidate = join(kits, version, 'x64', 'signtool.exe')
      if (existsSync(candidate)) return candidate
    }
  }
  return 'signtool'
}

export interface WindowsOptions {
  installers: readonly string[]
  /** Unpacked app folders: dist/win-unpacked and dist/win-arm64-unpacked. */
  apps: readonly string[]
  /** whisper-cli and its libraries were signed by the whisper build, so they must verify too. */
  whisperSigned: boolean
  /** The publisher that the signer certificate must name, when known. */
  publisher?: string
  signtool: string
}

/** What a Windows release signs: installers, the app, ffmpeg and, when signed upstream, whisper-cli. */
export function windowsTargets(
  options: Pick<WindowsOptions, 'installers' | 'apps' | 'whisperSigned'>,
): string[] {
  const files = [...options.installers]
  for (const dir of options.apps) {
    files.push(join(dir, `${PRODUCT_NAME}.exe`))
    files.push(...walk(join(dir, 'resources', 'bin')).filter((file) => /\.exe$/i.test(file)))
    if (options.whisperSigned) {
      files.push(
        ...walk(join(dir, 'resources', 'whisper')).filter((file) => /\.(exe|dll)$/i.test(file)),
      )
    }
  }
  return files
}

export function verifyWindows(options: WindowsOptions, run: Run): Check[] {
  const files = windowsTargets(options)
  if (files.length === 0) return [check('there are Windows files to verify', false)]
  const checks: Check[] = []
  for (const file of files) {
    const label = slash(file)
    if (!existsSync(file)) {
      checks.push(check(`${label} exists`, false))
      continue
    }
    const result = run(options.signtool, ['verify', '/pa', '/v', file])
    const verified = succeeded(result)
    checks.push(
      check(`${label}: signtool verify /pa`, verified, verified ? undefined : tail(result)),
    )
    if (!verified) continue
    const output = `${result.stdout}\n${result.stderr}`
    checks.push(
      check(
        `${label}: the signature has a timestamp`,
        /The signature is timestamped/i.test(output),
      ),
    )
    if (options.publisher !== undefined && options.publisher !== '') {
      const signer = parseSigntoolSigner(output)
      checks.push(
        check(
          `${label}: signed by ${options.publisher}`,
          signer?.includes(options.publisher) === true,
          `signer: ${signer ?? 'not found in the signtool output'}`,
        ),
      )
    }
  }
  return checks
}

// ---------------------------------------------------------------------------------------------
// macOS
// ---------------------------------------------------------------------------------------------

export interface CodesignInfo {
  teamId?: string
  authorities: string[]
  hardenedRuntime: boolean
  timestamp: boolean
  adhoc: boolean
}

/** `codesign -dvv` writes its report to stderr. */
export function parseCodesign(output: string): CodesignInfo {
  const flags = (/flags=0x[0-9a-f]+\(([^)]*)\)/i.exec(output)?.[1] ?? '').split(',')
  const teamId = /^TeamIdentifier=(\S+)\s*$/m.exec(output)?.[1]
  return {
    // "TeamIdentifier=not set" is what an ad hoc signature reports.
    ...(teamId === undefined || teamId === 'not' ? {} : { teamId }),
    authorities: [...output.matchAll(/^Authority=(.+)$/gm)].map((match) => (match[1] ?? '').trim()),
    hardenedRuntime: flags.includes('runtime'),
    timestamp: /^Timestamp=/m.test(output),
    adhoc: /^Signature=adhoc/m.test(output) || flags.includes('adhoc'),
  }
}

const MACH_O_MAGIC = new Set([
  0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca,
])

/** Whether a file starts with a Mach-O or universal binary magic number. */
export function isMachO(file: string): boolean {
  let fd: number | undefined
  try {
    fd = openSync(file, 'r')
    const head = Buffer.alloc(4)
    return readSync(fd, head, 0, 4, 0) === 4 && MACH_O_MAGIC.has(head.readUInt32BE(0))
  } catch {
    return false
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

export interface MacosOptions {
  apps: readonly string[]
  zips: readonly string[]
  dmgs: readonly string[]
  /** The app must be notarized and stapled (a release). */
  notarized: boolean
  /** The Team ID that every signature must carry. Read from the app itself when left out. */
  teamId?: string
}

/** What a Developer ID signature that Apple notarizes needs, as a list of what is wrong. */
export function signatureProblems(info: CodesignInfo, teamId: string | undefined): string[] {
  const problems: string[] = []
  if (info.adhoc) problems.push('ad hoc signature')
  if (!info.authorities.some((name) => name.startsWith('Developer ID Application:'))) {
    problems.push('not a Developer ID Application certificate')
  }
  if (!info.hardenedRuntime) problems.push('no hardened runtime')
  if (!info.timestamp) problems.push('no secure timestamp')
  if (info.teamId === undefined) problems.push('no Team ID')
  else if (teamId !== undefined && info.teamId !== teamId) {
    problems.push(`Team ID ${info.teamId} is not ${teamId}`)
  }
  return problems
}

/**
 * The checks of one .app, which may sit in a temporary folder (a zip, a disk image).
 *
 * whisper-cli and ffmpeg are Mach-O files in Contents/Resources. codesign --deep treats only
 * bundles and the usual folders as nested code, so it seals them as resources without looking at
 * their signature, and Apple's notary service looks at every Mach-O file. So each one is checked on
 * its own, against the Team ID of the app.
 */
export function verifyMacApp(
  app: string,
  label: string,
  options: Pick<MacosOptions, 'notarized' | 'teamId'>,
  run: Run,
): Check[] {
  const checks: Check[] = []
  const verify = run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app])
  checks.push(
    check(
      `${label}: codesign --verify --deep --strict`,
      succeeded(verify),
      succeeded(verify) ? undefined : tail(verify),
    ),
  )
  const display = run('codesign', ['-dvv', app])
  if (!succeeded(display)) {
    checks.push(check(`${label}: codesign -dvv reads the signature`, false, tail(display)))
    return checks
  }
  const info = parseCodesign(`${display.stdout}\n${display.stderr}`)
  const teamId = options.teamId ?? info.teamId
  const problems = signatureProblems(info, teamId)
  checks.push(
    check(
      `${label}: Developer ID Application, hardened runtime, secure timestamp (team ${info.teamId ?? 'none'})`,
      problems.length === 0,
      problems.join(', '),
    ),
  )

  if (options.notarized) {
    const assess = run('spctl', ['-a', '-t', 'exec', '-vv', app])
    const accepted =
      succeeded(assess) && /source=Notarized Developer ID/.test(assess.stdout + assess.stderr)
    checks.push(
      check(
        `${label}: spctl -a -t exec accepts it as a notarized Developer ID app`,
        accepted,
        accepted ? undefined : tail(assess),
      ),
    )
    const staple = run('xcrun', ['stapler', 'validate', app])
    checks.push(
      check(
        `${label}: stapler validate (the notarization ticket is attached)`,
        succeeded(staple),
        succeeded(staple) ? undefined : tail(staple),
      ),
    )
  }

  const resources = join(app, 'Contents', 'Resources')
  const nested = walk(resources).filter(isMachO)
  for (const file of nested) {
    const name = `${label}: ${slash(relative(app, file))}`
    const strict = run('codesign', ['--verify', '--strict', '--verbose=2', file])
    if (!succeeded(strict)) {
      checks.push(check(`${name} is signed (codesign --verify --strict)`, false, tail(strict)))
      continue
    }
    const shown = run('codesign', ['-dvv', file])
    const problemsOfFile = signatureProblems(
      parseCodesign(`${shown.stdout}\n${shown.stderr}`),
      teamId,
    )
    checks.push(
      check(
        `${name} has the Team ID of the app, the hardened runtime and a secure timestamp`,
        problemsOfFile.length === 0,
        problemsOfFile.join(', '),
      ),
    )
  }
  const hasWhisper = nested.some((file) => /[\\/]whisper[\\/]/.test(file))
  checks.push(
    check(
      `${label}: whisper-cli is in the bundle among the ${String(nested.length)} Mach-O files of Resources`,
      hasWhisper,
      hasWhisper ? undefined : 'no Mach-O file under Resources/whisper',
    ),
  )
  return checks
}

export function verifyMacos(options: MacosOptions, run: Run): Check[] {
  const checks: Check[] = []
  for (const app of options.apps) {
    checks.push(
      ...(existsSync(app)
        ? verifyMacApp(app, slash(app), options, run)
        : [check(`${slash(app)} exists`, false)]),
    )
  }
  // The zip that the updater downloads and the disk image that people download, as a user gets them.
  for (const zip of options.zips) {
    const scratch = mkdtempSync(join(tmpdir(), 'keyrec-zip-'))
    try {
      const unpack = run('ditto', ['-x', '-k', zip, scratch])
      const app = join(scratch, `${PRODUCT_NAME}.app`)
      checks.push(
        ...(succeeded(unpack) && existsSync(app)
          ? verifyMacApp(app, slash(zip), options, run)
          : [check(`${slash(zip)} unpacks to ${PRODUCT_NAME}.app`, false, tail(unpack))]),
      )
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  }
  for (const dmg of options.dmgs) {
    const mount = mkdtempSync(join(tmpdir(), 'keyrec-dmg-'))
    const attach = run('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, dmg])
    try {
      const app = join(mount, `${PRODUCT_NAME}.app`)
      checks.push(
        ...(succeeded(attach) && existsSync(app)
          ? verifyMacApp(app, slash(dmg), options, run)
          : [check(`${slash(dmg)} mounts and holds ${PRODUCT_NAME}.app`, false, tail(attach))]),
      )
    } finally {
      if (succeeded(attach)) run('hdiutil', ['detach', '-force', mount])
      rmSync(mount, { recursive: true, force: true })
    }
  }
  if (options.apps.length + options.zips.length + options.dmgs.length === 0) {
    checks.push(check('there are macOS files to verify', false))
  }
  return checks
}

// ---------------------------------------------------------------------------------------------
// Linux
// ---------------------------------------------------------------------------------------------

export interface GpgStatus {
  good: boolean
  /** The primary key fingerprint of the signer. */
  fingerprint?: string
  problems: string[]
}

/** Reads `gpg --status-fd 1 --verify`. A signature counts only with GOODSIG and VALIDSIG together. */
export function parseGpgStatus(output: string): GpgStatus {
  const lines = output
    .split('\n')
    .filter((line) => line.startsWith('[GNUPG:] '))
    .map((line) => line.slice('[GNUPG:] '.length).trim().split(' '))
  const problems = lines
    .map(([name = '']) => name)
    .filter((name) =>
      ['BADSIG', 'ERRSIG', 'EXPSIG', 'EXPKEYSIG', 'REVKEYSIG', 'NO_PUBKEY'].includes(name),
    )
  const valid = lines.find(([name]) => name === 'VALIDSIG')
  // VALIDSIG <fpr> <date> <timestamp> <expire> <version> <reserved> <pubkey algo> <hash algo>
  // <class> <primary key fpr>
  const fingerprint = valid?.[10] ?? valid?.[1]
  return {
    good:
      lines.some(([name]) => name === 'GOODSIG') && valid !== undefined && problems.length === 0,
    ...(fingerprint === undefined ? {} : { fingerprint: fingerprint.toUpperCase() }),
    problems,
  }
}

/**
 * What the GPG key signs: the checksums of the whole release, and every Linux package once there are
 * some again (v1 is Windows only, docs/plan/00-decisions.md 2026-12-04, so a release has none).
 */
export function linuxSigned(name: string): boolean {
  return /\.(appimage|deb|rpm)$/i.test(name) || name === 'SHA256SUMS'
}

export interface LinuxOptions {
  dir: string
  /** The armored public key of the release (an asset of the release too). */
  key: string
  /** The fingerprint that the signatures must come from, when it is known. */
  fingerprint?: string
}

export function verifyLinux(options: LinuxOptions, run: Run): Check[] {
  if (!existsSync(options.key))
    return [check(`${slash(options.key)} exists (the public key)`, false)]
  const files = existsSync(options.dir)
    ? readdirSync(options.dir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && linuxSigned(entry.name))
        .map((entry) => entry.name)
        .sort()
    : []
  if (!files.includes('SHA256SUMS')) {
    return [check('the release has SHA256SUMS to verify', false, files.join(', '))]
  }
  const checks: Check[] = []
  // A key ring with the public key and nothing else: what a person who downloads the release has.
  const home = mkdtempSync(join(tmpdir(), 'kr-gpg-'))
  try {
    const imported = run('gpg', ['--homedir', home, '--batch', '--import', options.key])
    checks.push(
      check(
        'gpg imports the public key of the release',
        succeeded(imported),
        succeeded(imported) ? undefined : tail(imported),
      ),
    )
    if (!succeeded(imported)) return checks
    for (const name of files) {
      const signature = join(options.dir, `${name}.asc`)
      if (!existsSync(signature)) {
        checks.push(check(`${name}.asc exists`, false))
        continue
      }
      const result = run('gpg', [
        '--homedir',
        home,
        '--batch',
        '--status-fd',
        '1',
        '--verify',
        signature,
        join(options.dir, name),
      ])
      const status = parseGpgStatus(result.stdout)
      checks.push(
        check(
          `${name}: gpg --verify`,
          result.status === 0 && status.good,
          status.problems.join(', ') || tail(result),
        ),
      )
      if (options.fingerprint !== undefined) {
        checks.push(
          check(
            `${name}: signed by the key ${options.fingerprint}`,
            status.fingerprint === options.fingerprint.toUpperCase(),
            `signer: ${status.fingerprint ?? 'unknown'}`,
          ),
        )
      }
    }
  } finally {
    run('gpgconf', ['--homedir', home, '--kill', 'all'])
    rmSync(home, { recursive: true, force: true })
  }
  return checks
}
