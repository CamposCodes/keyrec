import { DebugLogger } from 'builder-util'
import { Platform, type Configuration } from 'app-builder-lib'
import { removeUnusedLanguagesIfNeeded } from 'app-builder-lib/out/electron/ElectronFramework'
import { getConfig, validateConfiguration } from 'app-builder-lib/out/util/config/config'
import { WinPackager } from 'app-builder-lib/out/winPackager'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, matchesGlob, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

// ARCH-15: electron-builder.yml, build/entitlements.mac.plist and build/icons/*.
//
// The configuration is loaded and validated by electron-builder's own code, the same calls its CLI
// makes, so a key that this version does not know fails here and not on the first `npm run dist`.
// That is why the test imports app-builder-lib from its `out/` folder, which electron-builder 26.18.1
// (pinned in package.json) keeps stable. A Dependabot bump of electron-builder that moves it shows up
// as a failure of this file, and the fix is to update the import.
//
// What a built package actually contains is checked by scripts/verify-package.ts (run in CI on the
// output of electron-builder), because only a real build proves the file patterns.

const root = fileURLToPath(new URL('../../', import.meta.url))
const abs = (...parts: string[]): string => join(root, ...parts)

/** package.json, where the identity of the project lives and where electron-builder reads it. */
function readPackageJson(): Record<string, unknown> {
  return JSON.parse(readFileSync(abs('package.json'), 'utf8')) as Record<string, unknown>
}

interface WhisperTarget {
  platform: string
  entry: string
  modules: string[]
  gpuModules: string[]
}

/**
 * The files of resources/whisper/<platform>-<arch>/ that the whisper-build workflow produces and
 * signs: the executable, the ggml modules and whisper itself, named as that platform names them.
 * Read from scripts/whisper/build.targets.mjs, so a module added there fails these tests until
 * electron-builder.yml knows about it.
 */
async function whisperFiles(
  platform: 'win32' | 'darwin',
): Promise<{ key: string; file: string }[]> {
  const url = pathToFileURL(abs('scripts', 'whisper', 'build.targets.mjs')).href
  const { TARGETS } = (await import(url)) as { TARGETS: Record<string, WhisperTarget> }
  return Object.entries(TARGETS)
    .filter(([, target]) => target.platform === platform)
    .flatMap(([key, target]) => [
      { key, file: target.entry },
      ...[...target.modules, ...target.gpuModules].map((stem) => ({
        key,
        file: platform === 'win32' ? `${stem}.dll` : `lib${stem}.dylib`,
      })),
    ])
}

type Section = 'win' | 'mac' | 'linux'
const PLATFORM_KEY: Record<Section, string> = { win: 'win32', mac: 'darwin', linux: 'linux' }
const ARCHS = ['x64', 'arm64'] as const

let config: Configuration
let yamlText: string

// Loading app-builder-lib takes several seconds on a cold machine.
beforeAll(async () => {
  config = await getConfig(root, null, null)
  yamlText = readFileSync(abs('electron-builder.yml'), 'utf8')
}, 120_000)

const scratch: string[] = []
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function section<K extends Section>(name: K): NonNullable<Configuration[K]> {
  const value = config[name]
  if (value == null) throw new Error(`electron-builder.yml has no "${name}" block`)
  return value
}

/** Every glob of a `files`-style option, whether written as strings or as { filter } sets. */
function globs(value: unknown): string[] {
  const list: unknown[] = Array.isArray(value) ? (value as unknown[]) : value == null ? [] : [value]
  return list.flatMap((item): string[] => {
    if (typeof item === 'string') return [item]
    if (typeof item === 'object' && item !== null && 'filter' in item) {
      const filter = item.filter
      if (typeof filter === 'string') return [filter]
      if (Array.isArray(filter))
        return filter.filter((entry): entry is string => typeof entry === 'string')
    }
    return []
  })
}

/** The two macros electron-builder expands in file patterns, for one target CPU. */
function expand(pattern: string, arch: string): string {
  return pattern.replaceAll('${arch}', arch).replaceAll('${/*}', '{,/**/*}')
}

function filesBelow(dir: string, base = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    return entry.isDirectory()
      ? filesBelow(full, base)
      : [relative(base, full).replaceAll('\\', '/')]
  })
}

function pngSize(file: string): [number, number] {
  const data = readFileSync(file)
  expect(data.subarray(0, 8).toString('hex'), `${file} is a PNG`).toBe('89504e470d0a1a0a')
  return [data.readUInt32BE(16), data.readUInt32BE(20)]
}

function entitlementKeys(file: string): string[] {
  return [...readFileSync(file, 'utf8').matchAll(/<key>([^<]+)<\/key>/g)].map(
    (match) => match[1] ?? '',
  )
}

describe('electron-builder.yml', () => {
  it('is valid for the pinned electron-builder (schema of app-builder-lib)', async () => {
    await expect(validateConfiguration(config, new DebugLogger(false))).resolves.toBeUndefined()
  }, 120_000)

  it('names the product and the application', () => {
    expect(config.productName).toBe('KEYREC')
    // Permanent (docs/plan/00-decisions.md, 2026-11-28): it is the macOS bundle identifier and the
    // Windows AppUserModelID, so changing it after a release loses permissions and updates.
    expect(config.appId).toBe('com.keyrec.app')
    expect(config.appId).toMatch(/^[a-z][a-z0-9-]*(\.[a-z0-9-]+){2,}$/i)
    expect(config.directories).toMatchObject({ buildResources: 'build', output: 'dist' })
  })

  describe('project identity (docs/plan/00-decisions.md, 2026-11-28)', () => {
    it('lives in package.json, where electron-builder reads author, homepage, license and repository', () => {
      expect(readPackageJson()).toMatchObject({
        license: 'MIT',
        author: 'CamposCodes',
        homepage: 'https://github.com/CamposCodes/keyrec',
        repository: { type: 'git', url: 'https://github.com/CamposCodes/keyrec.git' },
      })
    })

    it('names the author without an email address', () => {
      expect(String(readPackageJson().author)).not.toMatch(/[<>@]/)
      expect(String(section('linux').maintainer)).not.toMatch(/[<>@]/)
    })

    it('is not repeated in extraMetadata, which would override package.json and hide a mistake', () => {
      expect(config.extraMetadata).toEqual({ desktopName: `${config.appId ?? ''}.desktop` })
    })

    it('has no placeholder left in the file', () => {
      expect(yamlText).not.toMatch(/\.invalid|TODO\(human\)/)
    })
  })

  describe('native code (better-sqlite3 13 ships Node-API prebuilds)', () => {
    it('rebuilds nothing', () => {
      expect(config.npmRebuild).toBe(false)
      expect(config.nodeGypRebuild).not.toBe(true)
      expect(config.buildDependenciesFromSource).not.toBe(true)
    })

    it('unpacks the prebuilt .node file only, and not through smart unpack', () => {
      expect(config.asar).toEqual({ smartUnpack: false })
      expect(config.asarUnpack).toEqual(['node_modules/better-sqlite3/prebuilds/*.node'])
    })

    it('packs package.json and the folders that main may read from disk', () => {
      const included = globs(config.files).filter((pattern) => !pattern.startsWith('!'))
      expect(included).toEqual(
        expect.arrayContaining(['out/**', 'migrations/**', 'build/tray/**', 'package.json']),
      )
      expect(included).not.toContain('**/*')
      expect(JSON.parse(readFileSync(abs('package.json'), 'utf8'))).toMatchObject({
        main: './out/main/index.js',
      })
    })

    it('leaves out source maps, the SQLite sources and the node-addon-api headers', () => {
      expect(globs(config.files)).toEqual(
        expect.arrayContaining([
          '!**/*.map',
          '!node_modules/better-sqlite3/{deps,src}${/*}',
          '!node_modules/node-addon-api${/*}',
        ]),
      )
    })

    it.each(['win', 'mac', 'linux'] as const)(
      'gives the %s files list a pattern that is not an exclusion',
      (name) => {
        // A list that only excludes makes electron-builder add "**/*" to it, which puts src/ and
        // resources/ (the downloaded binaries) into app.asar. Seen in a real build; see the yml.
        const patterns = globs(section(name).files)
        expect(patterns.some((pattern) => !pattern.startsWith('!'))).toBe(true)
      },
    )

    const prebuilds = readdirSync(abs('node_modules', 'better-sqlite3', 'prebuilds')).sort()

    it('knows every prebuild that the installed better-sqlite3 ships', () => {
      expect(prebuilds).toEqual([
        'darwin-arm64.node',
        'darwin-x64.node',
        'linux-arm64.node',
        'linux-x64.node',
        'linuxmusl-arm64.node',
        'linuxmusl-x64.node',
        'win32-arm64.node',
        'win32-x64.node',
      ])
    })

    describe.each(['win', 'mac', 'linux'] as const)('%s package', (name) => {
      it.each(ARCHS)('keeps the loader and %s prebuild only, and none of the C sources', (arch) => {
        const negations = [...globs(config.files), ...globs(section(name).files)]
          .filter((pattern) => pattern.startsWith('!'))
          .map((pattern) => expand(pattern.slice(1), arch))
        const packageFiles = filesBelow(abs('node_modules', 'better-sqlite3')).map(
          (file) => `node_modules/better-sqlite3/${file}`,
        )
        const kept = packageFiles.filter(
          (file) => !negations.some((pattern) => matchesGlob(file, pattern)),
        )

        expect(kept.filter((file) => file.includes('/prebuilds/'))).toEqual([
          `node_modules/better-sqlite3/prebuilds/${PLATFORM_KEY[name]}-${arch}.node`,
        ])
        expect(kept.some((file) => /\/(deps|src)\//.test(file))).toBe(false)
        expect(kept).toContain('node_modules/better-sqlite3/lib/index.js')
        expect(kept).toContain('node_modules/better-sqlite3/package.json')
      })
    })
  })

  describe('resources that ship outside the asar', () => {
    it('copies the version pins, the manifest and the licences for every platform', () => {
      const entries = (config.extraResources ?? []) as {
        from?: string
        to?: string
        filter?: string[]
      }[]
      expect(entries).toEqual(
        expect.arrayContaining([
          { from: 'resources/whisper', to: 'whisper', filter: ['*.json'] },
          { from: 'resources/ffmpeg', to: 'ffmpeg', filter: ['*.json'] },
          { from: 'resources/models', to: 'models', filter: ['models.json'] },
          { from: 'licenses', to: 'licenses' },
        ]),
      )
    })

    it('ships the licence text of every bundled font under licenses/fonts', () => {
      const entries = (config.extraResources ?? []) as {
        from?: string
        to?: string
        filter?: string[]
      }[]
      expect(entries).toContainEqual({
        from: 'src/renderer/assets/fonts',
        to: 'licenses/fonts',
        filter: ['OFL-*.txt'],
      })
      // The SIL Open Font License asks that its text travel with the font files. Applied to the
      // folder it names, the filter finds the licence of every family that is bundled there.
      const files = readdirSync(abs('src', 'renderer', 'assets', 'fonts'))
      const shipped = files.filter((file) => matchesGlob(file, 'OFL-*.txt'))
      const families = new Set(
        files.flatMap((file) => /^(.+)-latin-.+\.woff2$/.exec(file)?.[1] ?? []),
      )
      expect([...families].sort()).toEqual(['dm-mono', 'sora'])
      for (const family of families) expect(shipped).toContain(`OFL-${family}.txt`)
    })

    it.each(['win', 'mac', 'linux'] as const)(
      'copies ffmpeg (without ffprobe) and whisper-cli of the target CPU only (%s)',
      (name) => {
        const key = `${PLATFORM_KEY[name]}-\${arch}`
        const entries = section(name).extraResources as { from?: string; to?: string }[]
        expect(entries).toEqual(
          expect.arrayContaining([
            { from: `resources/bin/${key}`, to: `bin/${key}`, filter: ['**/*', '!ffprobe*'] },
            { from: `resources/whisper/${key}`, to: `whisper/${key}` },
          ]),
        )
      },
    )

    it('uses the platform names that fetch:whisper installs under', async () => {
      // scripts/fetch-whisper.mjs is guarded, so importing it only reads its exports.
      const fetchWhisper = (await import(
        pathToFileURL(abs('scripts', 'fetch-whisper.mjs')).href
      )) as {
        TARGET_KEYS: string[]
      }
      const mapped = (['win', 'mac', 'linux'] as const).flatMap((name) =>
        ARCHS.map((arch) => `${PLATFORM_KEY[name]}-${arch}`),
      )
      expect([...fetchWhisper.TARGET_KEYS].sort()).toEqual(mapped.sort())
    })
  })

  describe('signing is left to the environment', () => {
    it('hard-wires no identity, certificate, secret or signing block', () => {
      const forbidden = [
        'identity',
        'cscLink',
        'cscKeyPassword',
        'cscInstallerLink',
        'signtoolOptions',
        'azureSignOptions',
        'certificateFile',
        'certificatePassword',
        'certificateSha1',
        'certificateSubjectName',
        'provisioningProfile',
        'notarize',
        'sign',
      ]
      const seen: string[] = []
      const visit = (value: unknown, path: string): void => {
        if (Array.isArray(value)) {
          value.forEach((item, index) => {
            visit(item, `${path}[${String(index)}]`)
          })
        } else if (typeof value === 'object' && value !== null) {
          for (const [key, child] of Object.entries(value)) {
            // dmg.sign is a switch (sign the disk image), not a signing identity or function.
            const isDmgSwitch = path === 'config.dmg' && key === 'sign' && child === false
            if (forbidden.includes(key) && !isDmgSwitch) seen.push(`${path}.${key}`)
            visit(child, `${path}.${key}`)
          }
        }
      }
      visit(config, 'config')
      expect(seen).toEqual([])
      expect(yamlText).not.toMatch(/-----BEGIN [A-Z ]*(PRIVATE KEY|CERTIFICATE)-----/)
    })

    it('leaves whisper-cli and the ggml modules to the whisper build on Windows (signExts)', async () => {
      const signExts = section('win').signExts ?? []
      // Only exclusions: nothing is added to what electron-builder signs by itself, the .exe files.
      expect(signExts.length).toBeGreaterThan(0)
      expect(signExts.every((entry) => entry.startsWith('!'))).toBe(true)

      // electron-builder's own decision, WinPackager.shouldSignFile. It is private, so it is
      // reached through the prototype, and `this` only has to carry the platform options.
      type ShouldSignFile = (this: unknown, file: string, fallbackValue?: boolean) => boolean
      const { shouldSignFile } = WinPackager.prototype as unknown as {
        shouldSignFile: ShouldSignFile
      }
      const signed = (file: string, fallbackValue = false): boolean =>
        shouldSignFile.call({ platformSpecificBuildOptions: section('win') }, file, fallbackValue)

      const files = await whisperFiles('win32')
      expect(files.map(({ file }) => file)).toEqual(
        expect.arrayContaining(['whisper-cli.exe', 'whisper.dll', 'ggml.dll', 'ggml-base.dll']),
      )
      for (const { key, file } of files) {
        const path = `C:\\dist\\win-unpacked\\resources\\whisper\\${key}\\${file}`
        expect(signed(path), path).toBe(false)
        expect(signed(path, true), `${path} (explicit)`).toBe(false)
      }
      // The application, its installer and its uninstaller are still signed.
      expect(signed('C:\\dist\\win-unpacked\\KEYREC.exe')).toBe(true)
      expect(signed('C:\\dist\\KEYREC-0.1.0-win-x64-setup.exe', true)).toBe(true)
      // ffmpeg is not the whisper build's: electron-builder signs its .exe like any other.
      expect(signed('C:\\dist\\win-unpacked\\resources\\bin\\win32-x64\\ffmpeg.exe')).toBe(true)
    })

    it('leaves whisper-cli and its libraries to the whisper build on macOS (signIgnore)', async () => {
      const signIgnore = section('mac').signIgnore
      expect(signIgnore).toEqual(['/Contents/Resources/whisper/'])
      // electron-builder turns every entry into a RegExp and tests it against the path of each file
      // that it is about to sign (MacTargetHelper.buildSignOptions).
      const skipped = (file: string): boolean =>
        (signIgnore as string[]).some((pattern) => new RegExp(pattern).test(file))

      const bundle = '/work/dist/mac-arm64/KEYREC.app/Contents'
      for (const { key, file } of await whisperFiles('darwin')) {
        expect(skipped(`${bundle}/Resources/whisper/${key}/${file}`), `${key}/${file}`).toBe(true)
      }
      // Everything else is signed: the app, Electron's frameworks, ffmpeg and the native module.
      for (const file of [
        `${bundle}/MacOS/KEYREC`,
        `${bundle}/Frameworks/Electron Framework.framework/Electron Framework`,
        `${bundle}/Resources/bin/darwin-arm64/ffmpeg`,
        `${bundle}/Resources/app.asar.unpacked/node_modules/better-sqlite3/prebuilds/darwin-arm64.node`,
      ]) {
        expect(skipped(file), file).toBe(false)
      }
    })

    it('does not make signing mandatory, so unsigned local builds work', () => {
      expect(config.forceCodeSigning).toBe(false)
    })

    it('uses the hardened runtime, and asks Gatekeeper nothing at build time', () => {
      expect(section('mac')).toMatchObject({ hardenedRuntime: true, gatekeeperAssess: false })
      expect(section('mac').notarize).toBeUndefined()
    })

    it('does not publish from the build: the release command passes the provider (ARCH-17)', () => {
      expect(config.publish).toBeUndefined()
    })
  })

  describe('macOS', () => {
    const plist = abs('build', 'entitlements.mac.plist')

    it('signs the app and everything nested with the one entitlements file', () => {
      expect(section('mac')).toMatchObject({
        entitlements: 'build/entitlements.mac.plist',
        entitlementsInherit: 'build/entitlements.mac.plist',
      })
      expect(existsSync(plist)).toBe(true)
    })

    it('asks for JIT and the microphone and for nothing broader', () => {
      expect(entitlementKeys(plist).sort()).toEqual([
        'com.apple.security.cs.allow-jit',
        'com.apple.security.device.audio-input',
      ])
    })

    it('explains the screen, microphone and system audio permissions', () => {
      const info = section('mac').extendInfo as Record<string, unknown>
      for (const key of [
        'NSMicrophoneUsageDescription',
        'NSScreenCaptureUsageDescription',
        'NSAudioCaptureUsageDescription',
      ]) {
        expect(typeof info[key] === 'string' && info[key].length > 20, key).toBe(true)
      }
      expect(info.CFBundleLocalizations).toEqual(['en', 'pt_BR'])
    })

    it('builds per CPU, never universal, and follows the system appearance', () => {
      expect(JSON.stringify(section('mac').target)).not.toContain('universal')
      expect(section('mac').darkModeSupport).toBe(true)
    })
  })

  describe('Windows installer', () => {
    it('installs per user without administrator rights, in en and pt-BR', () => {
      expect(section('win').requestedExecutionLevel).toBe('asInvoker')
      expect(config.nsis).toMatchObject({
        oneClick: true,
        perMachine: false,
        multiLanguageInstaller: true,
        installerLanguages: ['en_US', 'pt_BR'],
      })
    })
  })

  describe('Linux packages', () => {
    it('builds AppImage, deb and rpm with metadata that fpm requires', () => {
      const linux = section('linux')
      expect(linux.target).toEqual(['AppImage', 'deb', 'rpm'])
      // A name and no email address, on purpose: the project publishes none. fpm only insists on
      // the "Name <email>" form when the maintainer is taken from the author of package.json.
      expect(linux.maintainer).toBe('CamposCodes')
      expect(linux.category).toContain('AudioVideo')
      // fpm also refuses to run without a project URL, which electron-builder takes from here.
      const { homepage } = readPackageJson()
      expect(typeof homepage === 'string' && /^https:\/\//.test(homepage)).toBe(true)
    })

    it('builds the AppImage with the static runtime, which needs no libfuse2', () => {
      expect(config.toolsets).toEqual({ appimage: '1.0.3' })
    })

    it('ties the window to its desktop file', () => {
      expect(section('linux').syncDesktopName).toBe(true)
      expect(config.extraMetadata).toMatchObject({ desktopName: `${config.appId ?? ''}.desktop` })
      expect(section('linux').executableName).toBe('keyrec')
    })
  })

  describe('artifact names (electron-updater picks the file by process.arch)', () => {
    it.each([
      ['nsis', () => config.nsis?.artifactName],
      ['mac', () => section('mac').artifactName],
      ['appImage', () => config.appImage?.artifactName],
    ])('%s names carry the CPU', (_name, read) => {
      expect(read()).toContain('${arch}')
    })

    it('builds one installer per CPU', () => {
      expect(config.nsis?.buildUniversalInstaller).toBe(false)
    })
  })

  describe('locales', () => {
    it('keeps the Chromium locale files of the two UI languages', () => {
      expect(config.electronLanguages).toEqual(['en-US', 'pt-BR'])
    })

    /** Runs electron-builder's own locale clean-up, with this configuration, on a made-up app folder. */
    async function trim(
      platform: Platform,
      folders: string[],
      names: string[],
      extension: string,
    ): Promise<string[][]> {
      const appOutDir = mkdtempSync(join(tmpdir(), 'keyrec-locales-'))
      scratch.push(appOutDir)
      for (const folder of folders) {
        mkdirSync(join(appOutDir, folder), { recursive: true })
        for (const name of names) {
          writeFileSync(join(appOutDir, folder, `${name}${extension}`), 'x')
        }
      }
      const packager = {
        config,
        platformSpecificBuildOptions: {},
        platform,
        getResourcesDir: (dir: string) =>
          join(dir, platform === Platform.MAC ? 'Resources' : 'resources'),
        getMacOsElectronFrameworkResourcesDir: (dir: string) => join(dir, 'Framework'),
      }
      await removeUnusedLanguagesIfNeeded({ packager, appOutDir } as never)
      return folders.map((folder) => readdirSync(join(appOutDir, folder)).sort())
    }

    it('trims a Windows or Linux build to en-US.pak and pt-BR.pak', async () => {
      const electronLocales = abs('node_modules', 'electron', 'dist', 'locales')
      const real = existsSync(electronLocales)
        ? readdirSync(electronLocales).map((file) => file.replace(/\.pak$/, ''))
        : ['en-US', 'en-GB', 'pt-BR', 'pt-PT', 'de', 'fr']
      expect(real).toEqual(expect.arrayContaining(['en-US', 'en-GB', 'pt-BR', 'pt-PT']))
      // The clean-up looks for <app>/resources/../locales, so build that layout.
      const [locales] = await trim(Platform.WINDOWS, ['locales', 'resources'], real, '.pak')
      expect(locales).toEqual(['en-US.pak', 'pt-BR.pak'])
    })

    it('trims a macOS bundle to en.lproj and pt_BR.lproj', async () => {
      // Chromium's macOS locale folders: English is "en" and Brazilian Portuguese is "pt_BR".
      const names = [
        'ar',
        'de',
        'en',
        'en_GB',
        'es',
        'es_419',
        'fr',
        'ja',
        'pt_BR',
        'pt_PT',
        'zh_CN',
        'zh_TW',
      ]
      const [resources, framework] = await trim(
        Platform.MAC,
        ['Resources', 'Framework'],
        names,
        '.lproj',
      )
      expect(resources).toEqual(['en.lproj', 'pt_BR.lproj'])
      expect(framework).toEqual(['en.lproj', 'pt_BR.lproj'])
    })
  })

  describe('files it points at', () => {
    it('has every icon, with the sizes each platform needs', () => {
      const icon = (value: string | null | undefined): string => abs(...(value ?? '').split('/'))
      const ico = readFileSync(icon(section('win').icon))
      expect(ico.readUInt16LE(2)).toBe(1)
      const sizes = Array.from(
        { length: ico.readUInt16LE(4) },
        (_, index) => ico[6 + index * 16] ?? -1,
      )
      // Every size the Windows shell asks for at 100% to 250% scale; 0 means 256.
      expect(sizes).toEqual(expect.arrayContaining([16, 20, 24, 32, 40, 48, 64, 128, 0]))

      const icns = readFileSync(icon(section('mac').icon))
      expect(icns.subarray(0, 4).toString('ascii')).toBe('icns')
      expect(icns.readUInt32BE(4)).toBe(icns.length)
      const chunks: string[] = []
      for (let offset = 8; offset < icns.length; offset += icns.readUInt32BE(offset + 4)) {
        chunks.push(icns.subarray(offset, offset + 4).toString('ascii'))
        expect(icns.subarray(offset + 8, offset + 12).toString('hex'), 'PNG payload').toBe(
          '89504e47',
        )
      }
      expect(chunks).toEqual(expect.arrayContaining(['icp4', 'ic07', 'ic09', 'ic10']))

      expect(pngSize(abs('build', 'icons', 'icon.png'))).toEqual([1024, 1024])
      const linuxDir = icon(section('linux').icon)
      const linux = readdirSync(linuxDir).sort()
      expect(linux.length).toBeGreaterThanOrEqual(8)
      for (const file of linux) {
        const size = Number(/^(\d+)x\1\.png$/.exec(file)?.[1])
        expect(pngSize(join(linuxDir, file)), file).toEqual([size, size])
      }
      expect(linux).toEqual(expect.arrayContaining(['16x16.png', '256x256.png', '512x512.png']))
    })

    it('has every tray frame at the size each Windows scale needs', () => {
      const scales: [string, number][] = [
        ['', 16],
        ['@1.25x', 20],
        ['@1.5x', 24],
        ['@2x', 32],
      ]
      const trayDir = abs('build', 'tray')
      const frames = readdirSync(trayDir).filter((file) => /^tray-[a-z0-9-]+\.png$/.test(file))
      expect(frames.length).toBe(8)
      for (const frame of frames) {
        for (const [suffix, size] of scales) {
          const file = frame.replace('.png', `${suffix}.png`)
          expect(pngSize(join(trayDir, file)), file).toEqual([size, size])
        }
      }
    })

    it('has no hook or resource that does not exist yet (electron-builder stops on those)', () => {
      const must: [string, unknown][] = [
        ['afterPack', config.afterPack],
        ['afterSign', config.afterSign],
        ['nsis.include', config.nsis?.include],
        ['nsis.script', config.nsis?.script],
        ['nsis.license', config.nsis?.license],
        ['dmg.background', config.dmg?.background],
        ['dmg.icon', config.dmg?.icon],
      ]
      for (const [name, value] of must) {
        if (typeof value === 'string')
          expect(existsSync(abs(value)), `${name} -> ${value}`).toBe(true)
      }
    })
  })
})
