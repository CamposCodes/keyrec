import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  findSigntool,
  isMachO,
  linuxSigned,
  parseCodesign,
  parseGpgStatus,
  parseSigntoolSigner,
  signatureProblems,
  verifyLinux,
  verifyMacApp,
  verifyMacos,
  verifyWindows,
  windowsTargets,
} from './verify-signatures.os.ts'
import type { Check, Run, RunResult } from './verify-signatures.shared.ts'

// ARCH-17: the signature checks of each OS. The programs themselves (signtool, codesign, spctl, stapler,
// gpg) only exist on their own OS, so these tests feed the checks the output that those programs print
// and test what the checks make of it. The first real run on each OS is the first dry run of release.yml.

const temp: string[] = []
afterEach(() => {
  for (const dir of temp.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'keyrec-os-'))
  temp.push(dir)
  return dir
}

function put(file: string, content: string | Buffer = 'x'): string {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
  return file
}

const ok = (stdout = '', stderr = ''): RunResult => ({ status: 0, stdout, stderr })
const fail = (stderr: string, stdout = ''): RunResult => ({ status: 1, stdout, stderr })

function failed(checks: readonly Check[]): string[] {
  return checks.filter((item) => !item.ok).map((item) => item.name)
}

/** A fake program runner: `answer` sees the command line and returns what that program would print. */
function fakeRun(answer: (command: string, args: readonly string[]) => RunResult): {
  run: Run
  calls: string[]
} {
  const calls: string[] = []
  const run: Run = (command, args) => {
    calls.push([command, ...args].join(' '))
    return answer(command, args)
  }
  return { run, calls }
}

// ---------------------------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------------------------

const SIGNTOOL_OUTPUT = `Verifying: C:\\work\\dist\\KEYREC-0.1.0-win-x64-setup.exe

Signature Index: 0 (Primary Signature)
Hash of file (sha256): 1A2B3C

Signing Certificate Chain:
    Issued to: Microsoft Identity Verification Root Certificate Authority 2020
    Issued by: Microsoft Identity Verification Root Certificate Authority 2020
    Expires:   Mon Apr 16 18:36:16 2045
    SHA1 hash: F40042E2E5F7E8EF8189FED15519AECE42C3BFA2

        Issued to: Microsoft ID Verified Code Signing PCA 2021
        Issued by: Microsoft Identity Verification Root Certificate Authority 2020

            Issued to: Microsoft ID Verified CS EOC CA 01
            Issued by: Microsoft ID Verified Code Signing PCA 2021

                Issued to: Example Publisher
                Issued by: Microsoft ID Verified CS EOC CA 01
                Expires:   Sat Dec 05 14:00:00 2026

The signature is timestamped: Sun Nov 29 10:00:00 2026
Timestamp Verified by:
    Issued to: Microsoft Identity Verification Root Certificate Authority 2020
    Issued by: Microsoft Identity Verification Root Certificate Authority 2020

Successfully verified: C:\\work\\dist\\KEYREC-0.1.0-win-x64-setup.exe

Number of signatures successfully Verified: 1
Number of warnings: 0
Number of errors: 0
`

describe('parseSigntoolSigner', () => {
  it('reads the last certificate of the signing chain, which is the signer', () => {
    expect(parseSigntoolSigner(SIGNTOOL_OUTPUT)).toBe('Example Publisher')
  })

  it('does not take the certificate of the timestamp server for the signer', () => {
    const noChain =
      'The signature is timestamped: x\nTimestamp Verified by:\n    Issued to: Some Timestamp CA\n'
    expect(parseSigntoolSigner(noChain)).toBeUndefined()
  })

  it('finds nothing in output that is not a verification', () => {
    expect(parseSigntoolSigner('SignTool Error: No signature found.')).toBeUndefined()
  })
})

describe('findSigntool', () => {
  it('takes SIGNTOOL_PATH when it is set', () => {
    expect(findSigntool({ SIGNTOOL_PATH: 'C:\\tools\\signtool.exe' })).toBe(
      'C:\\tools\\signtool.exe',
    )
  })

  it('takes the newest Windows SDK that has an x64 signtool, and falls back to the PATH', () => {
    const programFiles = tempDir()
    const kits = join(programFiles, 'Windows Kits', '10', 'bin')
    put(join(kits, '10.0.19041.0', 'x64', 'signtool.exe'))
    put(join(kits, '10.0.22621.0', 'x64', 'signtool.exe'))
    put(join(kits, '10.0.26100.0', 'arm64', 'signtool.exe'))
    expect(findSigntool({ 'ProgramFiles(x86)': programFiles })).toBe(
      join(kits, '10.0.22621.0', 'x64', 'signtool.exe'),
    )
    expect(findSigntool({ 'ProgramFiles(x86)': tempDir() })).toBe('signtool')
  })
})

describe('windowsTargets', () => {
  function unpackedApp(): string {
    const app = join(tempDir(), 'win-unpacked')
    put(join(app, 'KEYREC.exe'))
    put(join(app, 'resources', 'bin', 'win32-x64', 'ffmpeg.exe'))
    put(join(app, 'resources', 'whisper', 'win32-x64', 'whisper-cli.exe'))
    put(join(app, 'resources', 'whisper', 'win32-x64', 'ggml-base.dll'))
    put(join(app, 'resources', 'whisper', 'win32-x64', 'MANIFEST.json'))
    return app
  }
  const relative = (app: string, files: readonly string[]): string[] =>
    files.map((file) =>
      file
        .slice(app.length + 1)
        .split('\\')
        .join('/'),
    )

  it('is the installers, the app and ffmpeg, plus whisper-cli once the whisper build has signed it', () => {
    const app = unpackedApp()
    expect(
      relative(app, windowsTargets({ installers: [], apps: [app], whisperSigned: false })),
    ).toEqual(['KEYREC.exe', 'resources/bin/win32-x64/ffmpeg.exe'])
    expect(
      relative(app, windowsTargets({ installers: [], apps: [app], whisperSigned: true })),
    ).toEqual([
      'KEYREC.exe',
      'resources/bin/win32-x64/ffmpeg.exe',
      'resources/whisper/win32-x64/ggml-base.dll',
      'resources/whisper/win32-x64/whisper-cli.exe',
    ])
    expect(windowsTargets({ installers: ['a-setup.exe'], apps: [], whisperSigned: true })).toEqual([
      'a-setup.exe',
    ])
  })
})

describe('verifyWindows', () => {
  const options = (
    files: readonly string[],
    extra: Partial<Parameters<typeof verifyWindows>[0]> = {},
  ) => ({
    installers: files,
    apps: [],
    whisperSigned: false,
    signtool: 'signtool',
    ...extra,
  })

  it('runs signtool verify /pa on every installer and passes what verifies', () => {
    const installer = put(join(tempDir(), 'KEYREC-0.1.0-win-x64-setup.exe'))
    const { run, calls } = fakeRun(() => ok(SIGNTOOL_OUTPUT))
    expect(failed(verifyWindows(options([installer]), run))).toEqual([])
    expect(calls).toEqual([`signtool verify /pa /v ${installer}`])
  })

  it('fails a file that does not verify, and says what signtool said', () => {
    const installer = put(join(tempDir(), 'a-setup.exe'))
    const checks = verifyWindows(
      options([installer]),
      fakeRun(() =>
        fail('SignTool Error: A certificate chain could not be built to a trusted root authority.'),
      ).run,
    )
    expect(failed(checks)).toHaveLength(1)
    expect(checks[0]?.detail).toContain('certificate chain could not be built')
  })

  it('fails a signature without a timestamp, which stops being valid when the certificate expires', () => {
    const installer = put(join(tempDir(), 'a-setup.exe'))
    const noTimestamp = SIGNTOOL_OUTPUT.replace(
      /The signature is timestamped[\s\S]*?Successfully/,
      'Successfully',
    )
    expect(failed(verifyWindows(options([installer]), fakeRun(() => ok(noTimestamp)).run))).toEqual(
      [expect.stringContaining('the signature has a timestamp')],
    )
  })

  it('checks the publisher when it is given one', () => {
    const installer = put(join(tempDir(), 'a-setup.exe'))
    const run = fakeRun(() => ok(SIGNTOOL_OUTPUT)).run
    expect(
      failed(verifyWindows(options([installer], { publisher: 'Example Publisher' }), run)),
    ).toEqual([])
    expect(failed(verifyWindows(options([installer], { publisher: 'Someone Else' }), run))).toEqual(
      [expect.stringContaining('signed by Someone Else')],
    )
  })

  it('fails a file that is not there and a run with nothing to verify, and a signtool that is not there', () => {
    const run = fakeRun(() => ok(SIGNTOOL_OUTPUT)).run
    expect(failed(verifyWindows(options([join(tempDir(), 'gone.exe')]), run))).toHaveLength(1)
    expect(failed(verifyWindows(options([]), run))).toEqual(['there are Windows files to verify'])
    const installer = put(join(tempDir(), 'a-setup.exe'))
    const missing = fakeRun(() => ({
      status: null,
      stdout: '',
      stderr: '',
      error: 'spawn signtool ENOENT',
    })).run
    const [result] = verifyWindows(options([installer]), missing)
    expect(result?.ok).toBe(false)
    expect(result?.detail).toBe('spawn signtool ENOENT')
  })
})

// ---------------------------------------------------------------------------------------------
// macOS
// ---------------------------------------------------------------------------------------------

const TEAM = 'ABCDE12345'
const CODESIGN_APP = `Executable=/work/dist/mac-arm64/KEYREC.app/Contents/MacOS/KEYREC
Identifier=com.keyrec.app
Format=app bundle with Mach-O thin (arm64)
CodeDirectory v=20500 size=1120 flags=0x10000(runtime) hashes=26+7 location=embedded
Signature size=8976
Authority=Developer ID Application: Example Publisher (${TEAM})
Authority=Developer ID Certification Authority
Authority=Apple Root CA
Timestamp=Nov 29, 2026 at 10:15:00
Info.plist entries=22
TeamIdentifier=${TEAM}
Runtime Version=26.1.0
Sealed Resources version=2 rules=13 files=210
Internal requirements count=1 size=180
`
const CODESIGN_ADHOC = `Executable=/work/KEYREC.app/Contents/MacOS/KEYREC
Identifier=KEYREC
Format=app bundle with Mach-O thin (arm64)
CodeDirectory v=20400 size=600 flags=0x20002(adhoc,linker-signed) hashes=5+3 location=embedded
Signature=adhoc
Info.plist entries=22
TeamIdentifier=not set
Sealed Resources version=2 rules=13 files=210
`
const SPCTL_NOTARIZED = `/work/dist/mac-arm64/KEYREC.app: accepted
source=Notarized Developer ID
origin=Developer ID Application: Example Publisher (${TEAM})
`

describe('parseCodesign', () => {
  it('reads a Developer ID signature with the hardened runtime and a secure timestamp', () => {
    expect(parseCodesign(CODESIGN_APP)).toEqual({
      teamId: TEAM,
      authorities: [
        `Developer ID Application: Example Publisher (${TEAM})`,
        'Developer ID Certification Authority',
        'Apple Root CA',
      ],
      hardenedRuntime: true,
      timestamp: true,
      adhoc: false,
    })
  })

  it('reads an ad hoc signature, which has no team, no timestamp and no runtime', () => {
    const info = parseCodesign(CODESIGN_ADHOC)
    expect(info).toMatchObject({
      authorities: [],
      hardenedRuntime: false,
      timestamp: false,
      adhoc: true,
    })
    expect(info.teamId).toBeUndefined()
  })

  it('reads a signature without the runtime flag', () => {
    const noRuntime = CODESIGN_APP.replace('flags=0x10000(runtime)', 'flags=0x0(none)')
    expect(parseCodesign(noRuntime).hardenedRuntime).toBe(false)
  })
})

describe('signatureProblems', () => {
  it('has nothing to say about what Apple notarizes', () => {
    expect(signatureProblems(parseCodesign(CODESIGN_APP), TEAM)).toEqual([])
  })

  it('lists everything that is wrong', () => {
    expect(signatureProblems(parseCodesign(CODESIGN_ADHOC), TEAM)).toEqual([
      'ad hoc signature',
      'not a Developer ID Application certificate',
      'no hardened runtime',
      'no secure timestamp',
      'no Team ID',
    ])
    expect(signatureProblems(parseCodesign(CODESIGN_APP), 'ZZZZZ99999')).toEqual([
      `Team ID ${TEAM} is not ZZZZZ99999`,
    ])
  })
})

describe('isMachO', () => {
  it.each([
    ['a 64-bit Mach-O', Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0, 0])],
    ['a universal binary', Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0])],
  ])('knows %s', (_name, bytes) => {
    expect(isMachO(put(join(tempDir(), 'file'), bytes))).toBe(true)
  })

  it.each([
    ['a text file', Buffer.from('MANIFEST')],
    ['an empty file', Buffer.alloc(0)],
    ['an ELF binary', Buffer.from([0x7f, 0x45, 0x4c, 0x46])],
  ])('does not take %s for one', (_name, bytes) => {
    expect(isMachO(put(join(tempDir(), 'file'), bytes))).toBe(false)
  })

  it('does not take a file that is not there for one', () => {
    expect(isMachO(join(tempDir(), 'missing'))).toBe(false)
  })
})

const MACH_O = Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0x0c, 0x00, 0x00, 0x01])

/** An app bundle with whisper-cli, ffmpeg and a native module, the three kinds of Mach-O file in Resources. */
function macApp(options: { whisper?: boolean } = {}): string {
  const app = join(tempDir(), 'KEYREC.app')
  const resources = join(app, 'Contents', 'Resources')
  put(join(resources, 'app.asar'), 'archive')
  put(join(resources, 'bin', 'darwin-arm64', 'ffmpeg'), MACH_O)
  put(
    join(
      resources,
      'app.asar.unpacked',
      'node_modules',
      'better-sqlite3',
      'prebuilds',
      'darwin-arm64.node',
    ),
    MACH_O,
  )
  if (options.whisper !== false) {
    put(join(resources, 'whisper', 'darwin-arm64', 'whisper-cli'), MACH_O)
    put(join(resources, 'whisper', 'darwin-arm64', 'libggml.dylib'), MACH_O)
    put(join(resources, 'whisper', 'darwin-arm64', 'MANIFEST.json'), '{}')
  }
  return app
}

/** What codesign, spctl and stapler print for a bundle that is signed and notarized, with `overrides`. */
function macPrograms(
  overrides: (command: string, args: readonly string[]) => RunResult | undefined = () => undefined,
): (command: string, args: readonly string[]) => RunResult {
  return (command, args) => {
    const custom = overrides(command, args)
    if (custom !== undefined) return custom
    if (command === 'codesign' && args[0] === '--verify') return ok('', 'valid on disk')
    if (command === 'codesign' && args[0] === '-dvv') return ok('', CODESIGN_APP)
    if (command === 'spctl') return ok('', SPCTL_NOTARIZED)
    if (command === 'xcrun') return ok('The validate action worked!')
    throw new Error(`unexpected ${command} ${args.join(' ')}`)
  }
}

describe('verifyMacApp', () => {
  it('passes a signed and notarized app, and checks every Mach-O file of Resources one by one', () => {
    const app = macApp()
    const { run, calls } = fakeRun(macPrograms())
    expect(failed(verifyMacApp(app, 'KEYREC.app', { notarized: true }, run))).toEqual([])
    expect(calls).toContain(`codesign --verify --deep --strict --verbose=2 ${app}`)
    expect(calls).toContain(`spctl -a -t exec -vv ${app}`)
    expect(calls).toContain(`xcrun stapler validate ${app}`)
    const nested = calls.filter((call) =>
      call.startsWith('codesign --verify --strict --verbose=2 '),
    )
    expect(nested.map((call) => call.split(/[\\/]/).at(-1)).sort()).toEqual([
      'darwin-arm64.node',
      'ffmpeg',
      'libggml.dylib',
      'whisper-cli',
    ])
  })

  it('does not ask for notarization of a dry run that is signed only', () => {
    const { run, calls } = fakeRun(macPrograms())
    expect(failed(verifyMacApp(macApp(), 'KEYREC.app', { notarized: false }, run))).toEqual([])
    expect(calls.some((call) => call.startsWith('spctl') || call.startsWith('xcrun'))).toBe(false)
  })

  it('fails an app that Gatekeeper accepts but not as a notarized one', () => {
    const run = fakeRun(
      macPrograms((command) =>
        command === 'spctl' ? ok('', 'accepted\nsource=Developer ID') : undefined,
      ),
    ).run
    expect(failed(verifyMacApp(macApp(), 'KEYREC.app', { notarized: true }, run))).toEqual([
      expect.stringContaining('spctl -a -t exec accepts it as a notarized'),
    ])
  })

  it('fails an app that spctl rejects and one whose ticket is not stapled', () => {
    const rejected = fakeRun(
      macPrograms((command) =>
        command === 'spctl' ? fail('rejected\nsource=Unnotarized Developer ID') : undefined,
      ),
    ).run
    expect(failed(verifyMacApp(macApp(), 'a', { notarized: true }, rejected))).toHaveLength(1)
    const noTicket = fakeRun(
      macPrograms((command) =>
        command === 'xcrun' ? fail('does not have a ticket stapled to it') : undefined,
      ),
    ).run
    expect(failed(verifyMacApp(macApp(), 'a', { notarized: true }, noTicket))).toEqual([
      expect.stringContaining('stapler validate'),
    ])
  })

  it('fails a seal that codesign does not accept', () => {
    const run = fakeRun(
      macPrograms((command, args) =>
        command === 'codesign' && args[0] === '--verify' && args[1] === '--deep'
          ? fail('a sealed resource is missing or invalid')
          : undefined,
      ),
    ).run
    const checks = verifyMacApp(macApp(), 'a', { notarized: true }, run)
    expect(failed(checks)).toEqual([expect.stringContaining('codesign --verify --deep --strict')])
    expect(checks[0]?.detail).toContain('sealed resource is missing')
  })

  it('fails an app signed ad hoc, which is what electron-builder 26 makes without a certificate', () => {
    const run = fakeRun(
      macPrograms((command, args) =>
        command === 'codesign' && args[0] === '-dvv' ? ok('', CODESIGN_ADHOC) : undefined,
      ),
    ).run
    const [, signature] = verifyMacApp(macApp(), 'a', { notarized: false }, run)
    expect(signature?.ok).toBe(false)
    expect(signature?.detail).toContain('ad hoc signature')
  })

  describe('the Mach-O files of Resources (whisper-cli is signed by the whisper build, not by electron-builder)', () => {
    const whisperAs = (fileInfo: string): Run =>
      fakeRun(
        macPrograms((command, args) =>
          command === 'codesign' && args[0] === '-dvv' && args[1]?.includes('whisper-cli') === true
            ? ok('', fileInfo)
            : undefined,
        ),
      ).run

    it('fails whisper-cli signed with another Team ID than the app, which library validation would refuse', () => {
      const other = CODESIGN_APP.split(TEAM).join('QRSTU67890')
      const checks = verifyMacApp(macApp(), 'a', { notarized: true }, whisperAs(other))
      const [problem] = checks.filter((item) => !item.ok)
      expect(problem?.name).toContain('whisper-cli has the Team ID of the app')
      expect(problem?.detail).toBe(`Team ID QRSTU67890 is not ${TEAM}`)
    })

    it('fails whisper-cli that was signed without the hardened runtime or a timestamp', () => {
      const weak = CODESIGN_APP.replace('flags=0x10000(runtime)', 'flags=0x0(none)').replace(
        /^Timestamp=.*\n/m,
        '',
      )
      const [problem] = verifyMacApp(macApp(), 'a', { notarized: true }, whisperAs(weak)).filter(
        (item) => !item.ok,
      )
      expect(problem?.detail).toBe('no hardened runtime, no secure timestamp')
    })

    it('fails whisper-cli that is not signed at all, which is what notarization refuses', () => {
      const run = fakeRun(
        macPrograms((command, args) =>
          command === 'codesign' &&
          args[0] === '--verify' &&
          args[1] === '--strict' &&
          args[2] === '--verbose=2' &&
          args[3]?.includes('whisper-cli') === true
            ? fail('code object is not signed at all')
            : undefined,
        ),
      ).run
      const [problem] = verifyMacApp(macApp(), 'a', { notarized: true }, run).filter(
        (item) => !item.ok,
      )
      expect(problem?.name).toContain('whisper-cli is signed')
      expect(problem?.detail).toContain('not signed at all')
    })

    it('fails a bundle that has no whisper-cli at all', () => {
      const [problem] = verifyMacApp(
        macApp({ whisper: false }),
        'a',
        { notarized: false },
        fakeRun(macPrograms()).run,
      ).filter((item) => !item.ok)
      expect(problem?.name).toContain('whisper-cli is in the bundle')
    })

    it('uses the Team ID that it is given instead of the one of the app', () => {
      expect(
        failed(
          verifyMacApp(
            macApp(),
            'a',
            { notarized: false, teamId: 'ZZZZZ99999' },
            fakeRun(macPrograms()).run,
          ),
        ).length,
      ).toBeGreaterThan(0)
      expect(
        failed(
          verifyMacApp(
            macApp(),
            'a',
            { notarized: false, teamId: TEAM },
            fakeRun(macPrograms()).run,
          ),
        ),
      ).toEqual([])
    })
  })
})

describe('verifyMacos (the app, the zip that the updater downloads, the disk image that people download)', () => {
  it('checks a folder, unpacks a zip with ditto, and mounts a dmg with hdiutil and detaches it again', () => {
    const app = macApp()
    const programs = macPrograms()
    const { run, calls } = fakeRun((command, args) => {
      if (command === 'ditto') {
        const destination = args.at(-1) ?? ''
        put(
          join(
            destination,
            'KEYREC.app',
            'Contents',
            'Resources',
            'whisper',
            'darwin-arm64',
            'whisper-cli',
          ),
          MACH_O,
        )
        return ok()
      }
      if (command === 'hdiutil' && args[0] === 'attach') {
        const mountpoint = args[args.indexOf('-mountpoint') + 1] ?? ''
        put(
          join(
            mountpoint,
            'KEYREC.app',
            'Contents',
            'Resources',
            'whisper',
            'darwin-arm64',
            'whisper-cli',
          ),
          MACH_O,
        )
        return ok()
      }
      if (command === 'hdiutil') return ok()
      return programs(command, args)
    })
    const checks = verifyMacos(
      {
        apps: [app],
        zips: ['KEYREC-0.1.0-mac-arm64.zip'],
        dmgs: ['KEYREC-0.1.0-mac-arm64.dmg'],
        notarized: true,
      },
      run,
    )
    expect(failed(checks)).toEqual([])
    expect(
      calls.filter((call) => call.startsWith('ditto -x -k KEYREC-0.1.0-mac-arm64.zip ')),
    ).toHaveLength(1)
    expect(
      calls.filter((call) => call.startsWith('hdiutil attach -nobrowse -readonly -mountpoint ')),
    ).toHaveLength(1)
    expect(calls.filter((call) => call.startsWith('hdiutil detach -force '))).toHaveLength(1)
    // Checks of each container say which one they are about.
    expect(checks.some((item) => item.name.startsWith('KEYREC-0.1.0-mac-arm64.zip: '))).toBe(true)
    expect(checks.some((item) => item.name.startsWith('KEYREC-0.1.0-mac-arm64.dmg: '))).toBe(true)
  })

  it('fails a zip that does not hold the app, a dmg that does not mount, and a folder that is not there', () => {
    const { run, calls } = fakeRun((command, args) => {
      if (command === 'ditto') return ok()
      if (command === 'hdiutil' && args[0] === 'attach')
        return fail('hdiutil: attach failed - image not recognized')
      throw new Error(`unexpected ${command}`)
    })
    const checks = verifyMacos(
      { apps: [join(tempDir(), 'KEYREC.app')], zips: ['a.zip'], dmgs: ['a.dmg'], notarized: true },
      run,
    )
    expect(failed(checks)).toHaveLength(3)
    // A dmg that never mounted is not detached.
    expect(calls.some((call) => call.startsWith('hdiutil detach'))).toBe(false)
  })

  it('fails a run with nothing to verify', () => {
    expect(
      failed(
        verifyMacos({ apps: [], zips: [], dmgs: [], notarized: true }, fakeRun(macPrograms()).run),
      ),
    ).toEqual(['there are macOS files to verify'])
  })
})

// ---------------------------------------------------------------------------------------------
// Linux
// ---------------------------------------------------------------------------------------------

const FINGERPRINT = '0123456789ABCDEF0123456789ABCDEF01234567'
const gpgGood = (fingerprint = FINGERPRINT): string =>
  [
    '[GNUPG:] NEWSIG',
    '[GNUPG:] KEY_CONSIDERED 0123456789ABCDEF0123456789ABCDEF01234567 0',
    '[GNUPG:] SIG_ID abc 2026-11-29 1764412800',
    '[GNUPG:] GOODSIG 89ABCDEF01234567 Example Release Key <release@example.org>',
    `[GNUPG:] VALIDSIG ${fingerprint} 2026-11-29 1764412800 0 4 0 22 10 00 ${fingerprint}`,
    '[GNUPG:] TRUST_UNDEFINED 0 pgp',
  ].join('\n')

describe('parseGpgStatus', () => {
  it('accepts a good signature and reads the fingerprint of the primary key', () => {
    expect(parseGpgStatus(gpgGood())).toEqual({
      good: true,
      fingerprint: FINGERPRINT,
      problems: [],
    })
  })

  it('reads the primary key rather than the subkey that signed', () => {
    const subkey = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
    const status = gpgGood().replace(/VALIDSIG \S+/, `VALIDSIG ${subkey}`)
    expect(parseGpgStatus(status).fingerprint).toBe(FINGERPRINT)
  })

  it.each([
    ['a bad signature', '[GNUPG:] BADSIG 89ABCDEF01234567 Example'],
    ['an expired key', '[GNUPG:] EXPKEYSIG 89ABCDEF01234567 Example'],
    ['a revoked key', '[GNUPG:] REVKEYSIG 89ABCDEF01234567 Example'],
    ['an expired signature', '[GNUPG:] EXPSIG 89ABCDEF01234567 Example'],
    [
      'an unknown key',
      '[GNUPG:] ERRSIG 89ABCDEF01234567 22 10 00 1764412800 9 -\n[GNUPG:] NO_PUBKEY 89ABCDEF01234567',
    ],
  ])('refuses %s, even next to a good-looking line', (_name, line) => {
    const status = parseGpgStatus(`${gpgGood()}\n${line}`)
    expect(status.good).toBe(false)
    expect(status.problems.length).toBeGreaterThan(0)
  })

  it('needs both GOODSIG and VALIDSIG', () => {
    expect(parseGpgStatus('[GNUPG:] GOODSIG 89ABCDEF01234567 Example').good).toBe(false)
    expect(parseGpgStatus('[GNUPG:] VALIDSIG ' + FINGERPRINT).good).toBe(false)
    expect(parseGpgStatus('gpg: some prose').good).toBe(false)
  })
})

describe('linuxSigned', () => {
  it('covers the Linux packages and SHA256SUMS, and nothing else', () => {
    for (const name of [
      'KEYREC-0.1.0-linux-x86_64.AppImage',
      'keyrec_0.1.0_amd64.deb',
      'keyrec-0.1.0.x86_64.rpm',
      'SHA256SUMS',
    ]) {
      expect(linuxSigned(name), name).toBe(true)
    }
    for (const name of [
      'KEYREC-0.1.0-win-x64-setup.exe',
      'latest-linux.yml',
      'SHA256SUMS.asc',
      'keyrec.deb.asc',
    ]) {
      expect(linuxSigned(name), name).toBe(false)
    }
  })
})

describe('verifyLinux', () => {
  function release(missingSignature?: string): { dir: string; key: string } {
    const dir = tempDir()
    for (const name of [
      'KEYREC-0.1.0-linux-x86_64.AppImage',
      'keyrec_0.1.0_amd64.deb',
      'SHA256SUMS',
    ]) {
      put(join(dir, name), name)
      if (name !== missingSignature) put(join(dir, `${name}.asc`), 'signature')
    }
    put(join(dir, 'KEYREC-0.1.0-win-x64-setup.exe'), 'not signed by gpg')
    return { dir, key: put(join(dir, 'keyrec-release-key.asc'), 'public key') }
  }

  const gpg = (verify: (file: string) => RunResult) =>
    fakeRun((command, args) => {
      if (command === 'gpgconf') return ok()
      if (command === 'gpg' && args.includes('--import')) return ok()
      if (command === 'gpg' && args.includes('--verify')) return verify(args.at(-1) ?? '')
      throw new Error(`unexpected ${command} ${args.join(' ')}`)
    })

  it('verifies every package and SHA256SUMS against a key ring that holds the public key only', () => {
    const { dir, key } = release()
    const { run, calls } = gpg(() => ok(gpgGood()))
    expect(failed(verifyLinux({ dir, key, fingerprint: FINGERPRINT }, run))).toEqual([])
    const verified = calls.filter((call) => call.includes('--verify'))
    expect(verified).toHaveLength(3)
    for (const call of verified) expect(call).toContain('--status-fd 1')
    // One throw-away home for the key ring, used for the import and every verification, then killed.
    const homes = new Set(calls.flatMap((call) => /--homedir (\S+)/.exec(call)?.[1] ?? []))
    expect(homes.size).toBe(1)
    expect(calls.at(-1)).toMatch(/^gpgconf --homedir \S+ --kill all$/)
    expect(verified.some((call) => call.includes('KEYREC-0.1.0-win-x64-setup.exe'))).toBe(false)
  })

  it('fails a package whose signature is bad', () => {
    const { dir, key } = release()
    const run = gpg((file) =>
      file.endsWith('.deb') ? ok('[GNUPG:] BADSIG 89ABCDEF01234567 x', '') : ok(gpgGood()),
    ).run
    expect(failed(verifyLinux({ dir, key }, run))).toEqual(['keyrec_0.1.0_amd64.deb: gpg --verify'])
  })

  it('fails a package without a .asc file', () => {
    const { dir, key } = release('KEYREC-0.1.0-linux-x86_64.AppImage')
    expect(failed(verifyLinux({ dir, key }, gpg(() => ok(gpgGood())).run))).toEqual([
      'KEYREC-0.1.0-linux-x86_64.AppImage.asc exists',
    ])
  })

  it('fails a signature from another key than the one that is expected', () => {
    const { dir, key } = release()
    const other = 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'
    const checks = verifyLinux(
      { dir, key, fingerprint: FINGERPRINT.toLowerCase() },
      gpg(() => ok(gpgGood(other))).run,
    )
    expect(failed(checks)).toHaveLength(3)
    expect(checks.find((item) => !item.ok)?.detail).toBe(`signer: ${other}`)
  })

  it('stops at a public key that gpg cannot import', () => {
    const { dir, key } = release()
    const run = fakeRun((command, args) => {
      if (command === 'gpgconf') return ok()
      if (args.includes('--import')) return fail('gpg: no valid OpenPGP data found.')
      throw new Error('must not verify')
    }).run
    expect(failed(verifyLinux({ dir, key }, run))).toEqual([
      'gpg imports the public key of the release',
    ])
  })

  it('fails a release with no key file and with no SHA256SUMS', () => {
    const run = gpg(() => ok(gpgGood())).run
    const { dir } = release()
    expect(failed(verifyLinux({ dir, key: join(dir, 'missing.asc') }, run))).toHaveLength(1)
    const bare = tempDir()
    const key = put(join(bare, 'key.asc'))
    put(join(bare, 'KEYREC-1.0.0-win-x64-setup.exe'))
    expect(failed(verifyLinux({ dir: bare, key }, run))).toEqual([
      'the release has SHA256SUMS to verify',
    ])
  })

  it('verifies SHA256SUMS alone when the release has no Linux package (v1 is Windows only)', () => {
    const run = gpg(() => ok(gpgGood())).run
    const bare = tempDir()
    const key = put(join(bare, 'key.asc'))
    put(join(bare, 'KEYREC-1.0.0-win-x64-setup.exe'))
    put(join(bare, 'SHA256SUMS'))
    put(join(bare, 'SHA256SUMS.asc'))
    const checks = verifyLinux({ dir: bare, key, fingerprint: FINGERPRINT }, run)
    expect(failed(checks)).toEqual([])
    expect(checks.some((item) => item.name.includes('SHA256SUMS'))).toBe(true)
  })
})
