import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Configuration } from 'app-builder-lib'
import { getFileMatchers } from 'app-builder-lib/out/fileMatcher'
import { createAddLangsMacro, LangConfigurator } from 'app-builder-lib/out/targets/nsis/nsisLang'
import { NsisScriptGenerator } from 'app-builder-lib/out/targets/nsis/nsisScriptGenerator'
import { getConfig } from 'app-builder-lib/out/util/config/config'
import { bundledLanguages, lcid, toLangWithRegion } from 'app-builder-lib/out/util/langs'
import { copyDir } from 'builder-util/out/fs'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { SOURCE_LOCALE, SUPPORTED_LOCALES } from '../../src/shared/i18n/locales'

// PKG-07: the localized installer and OS metadata. electron-builder.yml (ARCH-15) names three kinds
// of locale data, and this file checks that each one is complete:
//   macOS    build/locales/mac/<lang>.lproj/InfoPlist.strings: the permission prompts. Each file has
//            one line per *UsageDescription key of mac.extendInfo, the English file repeats the
//            Info.plist text, the files are plain ASCII (an accent is a \U escape: electron-builder
//            copies them unchanged, and ASCII is the one form that reads the same whatever
//            encoding macOS assumes), and they travel into Contents/Resources through
//            mac.extraResources.
//   Windows  nsis.installerLanguages: the installer's languages, resolved by electron-builder's own
//            code (the NSIS language files and Windows language ids it needs).
//   Linux    linux.desktop.entry: the translated keys of the .desktop file.
// All three have to name exactly the UI languages of src/shared/i18n/locales.ts, so a new language
// fails here until every package format has it.
//
// What stays manual (docs/plan/BACKLOG.md, PKG-07): reading the prompts on a Mac whose language is
// Portuguese (Brazil), and starting the NSIS installer on a Windows with that display language.
// The darwin-only block at the end gives the macOS CI job Apple's own parser (plutil) on the files.
//
// Like tests/unit/electron-builder-config.test.ts, this imports app-builder-lib from its `out/`
// folder, which electron-builder 26.18.1 (pinned in package.json) keeps stable. A bump that moves
// one shows up as a failure of this file, and the fix is to update the import.

const root = fileURLToPath(new URL('../../', import.meta.url))
const abs = (...parts: string[]): string => join(root, ...parts)

const MAC_LOCALES = abs('build', 'locales', 'mac')
const STRINGS_FILE = 'InfoPlist.strings'

/** The UI languages in the form macOS and the Desktop Entry spec use: `en`, `pt_BR`. */
const UI_LANGUAGES: readonly string[] = SUPPORTED_LOCALES.map((locale) => locale.replace('-', '_'))
const SOURCE_LANGUAGE = SOURCE_LOCALE.replace('-', '_')
const TRANSLATED_LANGUAGES = UI_LANGUAGES.filter((language) => language !== SOURCE_LANGUAGE)

const stringsPath = (language: string): string =>
  join(MAC_LOCALES, `${language}.lproj`, STRINGS_FILE)

/** A parsed strings file: key to text. */
type StringsFile = ReadonlyMap<string, string>

/**
 * A strict reader for the part of the strings-file format that these files use: comments (block
 * comments as in C, and `//` to the end of the line) and entries of the form `"key" = "text";`,
 * with the escapes \" \\ \n \r \t and \U followed by four hexadecimal digits (Apple's "Resource
 * Programming Guide" describes the format). It is stricter than Apple's parser on purpose: no
 * unquoted keys, no text that spans lines, and a key that appears twice is an error, because one
 * of the two lines would be dead.
 */
function parseStrings(source: string): StringsFile {
  const entries = new Map<string, string>()
  let pos = 0

  function fail(message: string, at = pos): never {
    throw new Error(`line ${String(source.slice(0, at).split('\n').length)}: ${message}`)
  }

  function skipTrivia(): void {
    while (pos < source.length) {
      if (/\s/.test(source.charAt(pos))) {
        pos += 1
      } else if (source.startsWith('/*', pos)) {
        const end = source.indexOf('*/', pos + 2)
        if (end === -1) fail('a comment is never closed')
        pos = end + 2
      } else if (source.startsWith('//', pos)) {
        const end = source.indexOf('\n', pos)
        pos = end === -1 ? source.length : end + 1
      } else {
        return
      }
    }
  }

  function readString(): string {
    if (source.charAt(pos) !== '"') fail('expected a string in double quotes')
    const start = pos
    pos += 1
    let text = ''
    while (pos < source.length) {
      const char = source.charAt(pos)
      pos += 1
      if (char === '"') return text
      if (char === '\n') break
      if (char !== '\\') {
        text += char
        continue
      }
      const escape = source.charAt(pos)
      pos += 1
      switch (escape) {
        case '"':
        case '\\':
          text += escape
          break
        case 'n':
          text += '\n'
          break
        case 'r':
          text += '\r'
          break
        case 't':
          text += '\t'
          break
        case 'U': {
          const hex = source.slice(pos, pos + 4)
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('\\U needs four hexadecimal digits')
          text += String.fromCharCode(Number.parseInt(hex, 16))
          pos += 4
          break
        }
        default:
          fail(`unknown escape \\${escape}`)
      }
    }
    return fail('a string is never closed', start)
  }

  skipTrivia()
  while (pos < source.length) {
    const keyAt = pos
    const key = readString()
    skipTrivia()
    if (source.charAt(pos) !== '=') fail(`expected "=" after "${key}"`)
    pos += 1
    skipTrivia()
    const text = readString()
    skipTrivia()
    if (source.charAt(pos) !== ';') fail(`expected ";" after the text of "${key}"`)
    pos += 1
    if (entries.has(key)) fail(`"${key}" is defined twice`, keyAt)
    entries.set(key, text)
    skipTrivia()
  }
  return entries
}

/**
 * Reads one of our files as the build ships it, and parses it. The file has to be plain ASCII.
 * electron-builder copies it unchanged (Xcode, which would re-encode a strings file to UTF-16, is
 * not in the build), and ASCII is the one form that reads the same whatever encoding macOS
 * assumes for a file without a byte order mark. A letter with an accent is written as a \U escape.
 */
function readStrings(file: string): StringsFile {
  const bytes = readFileSync(file)
  const offset = bytes.findIndex((byte) => byte > 0x7f)
  expect(
    offset,
    `${file} has a byte above 0x7f at offset ${String(offset)}: write accents as \\U escapes`,
  ).toBe(-1)
  return parseStrings(bytes.toString('latin1'))
}

let config: Configuration

// electron-builder's own loader reads electron-builder.yml, the call that its CLI makes. Importing
// app-builder-lib takes several seconds on a cold machine.
beforeAll(async () => {
  config = await getConfig(root, null, null)
}, 120_000)

const scratch: string[] = []
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** `mac.extendInfo` as a map: the Info.plist keys that electron-builder adds to the app. */
function macInfo(): Record<string, unknown> {
  const info = config.mac?.extendInfo as unknown
  if (typeof info !== 'object' || info === null || Array.isArray(info)) {
    throw new Error('electron-builder.yml has no mac.extendInfo map')
  }
  return info as Record<string, unknown>
}

/** The keys of mac.extendInfo that carry a permission prompt, and so need a translation. */
function usageKeys(): string[] {
  return Object.keys(macInfo()).filter((key) => /^NS\w+UsageDescription$/.test(key))
}

/**
 * What Finder and Explorer leave in a folder that someone browsed. They only exist on a
 * developer's machine (.DS_Store is in .gitignore) and are no reason to fail.
 */
const FILE_MANAGER_LITTER = /^(\.DS_Store|Thumbs\.db|desktop\.ini)$/i

function filesBelow(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !FILE_MANAGER_LITTER.test(entry.name))
    .flatMap((entry) =>
      entry.isDirectory()
        ? filesBelow(join(dir, entry.name)).map((file) => `${entry.name}/${file}`)
        : [entry.name],
    )
    .sort()
}

function listing(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => !FILE_MANAGER_LITTER.test(name))
    .sort()
}

describe('parseStrings (the checker for the strings-file syntax)', () => {
  it('reads entries, both comment styles and every escape', () => {
    const parsed = parseStrings(
      [
        '/* a block',
        '   comment */',
        '// a line comment',
        '"plain" = "text";',
        '"escaped" = "quote \\" slash \\\\ lf \\n cr \\r tab \\t \\U00E7\\U00e3o";',
        '"empty"="";',
        '',
      ].join('\n'),
    )
    expect([...parsed]).toEqual([
      ['plain', 'text'],
      ['escaped', 'quote " slash \\ lf \n cr \r tab \t \u00e7\u00e3o'],
      ['empty', ''],
    ])
  })

  it('reads a file with no entry at all', () => {
    expect(parseStrings('/* nothing here */\n').size).toBe(0)
    expect(parseStrings('').size).toBe(0)
  })

  it.each([
    ['a missing semicolon', '"a" = "b"\n"c" = "d";', 'line 2: expected ";" after the text of "a"'],
    ['a missing equals sign', '"a" "b";', 'line 1: expected "=" after "a"'],
    ['an unquoted key', 'a = "b";', 'line 1: expected a string in double quotes'],
    ['an unquoted text', '"a" = b;', 'line 1: expected a string in double quotes'],
    ['a string that is never closed', '"a" = "b;\n', 'line 1: a string is never closed'],
    ['a comment that is never closed', '/* "a" = "b";', 'line 1: a comment is never closed'],
    ['an unknown escape', '"a" = "b\\q";', 'line 1: unknown escape \\q'],
    ['a short \\U escape', '"a" = "\\U12G4";', 'line 1: \\U needs four hexadecimal digits'],
    // Apple documents the capital \U only, and the small \u is not part of the format.
    ['a lowercase \\u escape', '"a" = "\\u00e7";', 'line 1: unknown escape \\u'],
    [
      'text after the last entry',
      '"a" = "b";\nstray',
      'line 2: expected a string in double quotes',
    ],
    ['a key that appears twice', '"a" = "b";\n"a" = "c";', 'line 2: "a" is defined twice'],
  ])('rejects %s', (_name, source, message) => {
    expect(() => parseStrings(source)).toThrow(message)
  })
})

describe('macOS: build/locales/mac/<lang>.lproj/InfoPlist.strings', () => {
  it('declares the UI languages of the app in CFBundleLocalizations', () => {
    // Without the entry macOS ignores an .lproj folder that Info.plist does not list.
    expect(macInfo().CFBundleLocalizations).toEqual(UI_LANGUAGES)
  })

  it('has one .lproj folder per UI language and nothing else', () => {
    // The extraResources filter ships everything below *.lproj, so a stray file would end up in
    // the bundle, and a folder for a language that Info.plist does not list is dead weight.
    expect(listing(MAC_LOCALES)).toEqual(UI_LANGUAGES.map((language) => `${language}.lproj`).sort())
    for (const language of UI_LANGUAGES) {
      expect(listing(join(MAC_LOCALES, `${language}.lproj`)), language).toEqual([STRINGS_FILE])
    }
  })

  it('has at least one permission prompt to translate', () => {
    expect(usageKeys().length).toBeGreaterThan(0)
  })

  it.each(UI_LANGUAGES)(
    '%s: holds a line for every permission key of mac.extendInfo, and no other',
    (language) => {
      const strings = readStrings(stringsPath(language))
      expect([...strings.keys()].sort()).toEqual(usageKeys().sort())
      for (const [key, text] of strings) {
        // Apple's checks for a purpose string: not blank, under 4000 bytes, and one complete
        // sentence. The 20 characters keep a placeholder out.
        expect(text.trim().length, key).toBeGreaterThan(20)
        expect(Buffer.byteLength(text), key).toBeLessThan(4000)
        expect(text, key).toMatch(/\.$/)
      }
    },
  )

  it('en: repeats the text that Info.plist carries, word for word', () => {
    // The fallback in Info.plist is what a user sees whose language is not listed.
    const english = readStrings(stringsPath(SOURCE_LANGUAGE))
    for (const key of usageKeys()) {
      expect(english.get(key), key).toBe(macInfo()[key])
    }
  })

  it.each(TRANSLATED_LANGUAGES)(
    '%s: translates every text and keeps the product name',
    (language) => {
      const english = readStrings(stringsPath(SOURCE_LANGUAGE))
      const strings = readStrings(stringsPath(language))
      for (const key of usageKeys()) {
        const text = strings.get(key) ?? ''
        expect(text, key).not.toBe(english.get(key))
        expect(text, key).toContain('KEYREC')
      }
    },
  )

  it('pt_BR: keeps its accents, as escapes in the file and as letters once read', () => {
    const text = [...readStrings(stringsPath('pt_BR')).values()].join(' ')
    // Portuguese folded to ASCII ("voce", "regiao") has no letter beyond ASCII once the escapes
    // are read. Every one of those letters has to be an escape in the file (see readStrings).
    expect(text).toMatch(/\P{ASCII}/u)
    expect(readFileSync(stringsPath('pt_BR'), 'latin1')).toMatch(/\\U[0-9A-F]{4}/)
  })

  describe('travels into the bundle (mac.extraResources)', () => {
    it("is copied to Contents/Resources by electron-builder's own copy, filter included", async () => {
      const resources = mkdtempSync(join(tmpdir(), 'keyrec-mac-resources-'))
      scratch.push(resources)
      const matchers = getFileMatchers(config, 'extraResources', resources, {
        macroExpander: (pattern) => pattern.replaceAll('${arch}', 'arm64'),
        customBuildOptions: config.mac ?? {},
        globalOutDir: abs('dist'),
        defaultSrc: root,
      })
      const matcher = matchers?.find((candidate) => candidate.from === MAC_LOCALES)
      if (matcher === undefined) {
        throw new Error(
          `mac.extraResources has no entry with "from: ${relative(root, MAC_LOCALES).replaceAll('\\', '/')}"`,
        )
      }
      // No "to": the files go to the resources folder itself, which is where macOS looks for the
      // <lang>.lproj folders of the main bundle.
      expect(matcher.to).toBe(resources)

      await copyDir(matcher.from, matcher.to, { filter: matcher.createFilter() })

      expect(filesBelow(resources)).toEqual(
        UI_LANGUAGES.map((language) => `${language}.lproj/${STRINGS_FILE}`).sort(),
      )
    })
  })
})

describe('Windows: NSIS installer languages (nsis.installerLanguages)', () => {
  const nsisLanguages = (): LangConfigurator => new LangConfigurator(config.nsis ?? {})

  it('is one installer that speaks exactly the UI languages of the app', () => {
    const languages = nsisLanguages()
    expect(languages.isMultiLang).toBe(true)
    // en is English with the region electron-builder gives it, en_US.
    expect(languages.langs).toEqual(UI_LANGUAGES.map((language) => toLangWithRegion(language)))
  })

  it('has an NSIS language and a Windows language id for each of them', () => {
    const script = new NsisScriptGenerator()
    createAddLangsMacro(script, nsisLanguages())
    const addLangs = script.build()
    // The names of the NSIS language files (Contrib/Language files/PortugueseBR.nsh and so on).
    const nsisNames: Record<string, string> = { en_US: 'English', pt_BR: 'PortugueseBR' }
    // electron-builder types its table of Windows language ids as `any`.
    const windowsIds = lcid as Record<string, number | undefined>
    for (const language of nsisLanguages().langs) {
      expect(bundledLanguages, language).toContain(language)
      expect(windowsIds[language], language).toBeGreaterThan(0)
      expect(addLangs, language).toContain(
        `!insertmacro MUI_LANGUAGE "${nsisNames[language] ?? `(no NSIS name known for ${language})`}"`,
      )
    }
    // Windows language ids: 1033 is English (United States) and 1046 is Portuguese (Brazil).
    expect(windowsIds.en_US).toBe(1033)
    expect(windowsIds.pt_BR).toBe(1046)
  })
})

describe('Linux: .desktop translations (linux.desktop.entry)', () => {
  const TRANSLATED_KEYS = ['GenericName', 'Comment', 'Keywords']

  interface Translation {
    key: string
    locale: string
    text: string
  }

  function entry(): Record<string, string> {
    return { ...config.linux?.desktop?.entry }
  }

  /** `Key[locale]=text` lines of the entry. */
  function translations(): Translation[] {
    return Object.entries(entry()).flatMap(([name, text]) => {
      const [, key, locale] = /^([A-Za-z0-9-]+)\[([^\]]+)\]$/.exec(name) ?? []
      return key !== undefined && locale !== undefined ? [{ key, locale, text }] : []
    })
  }

  /** The text that a translation stands for: the entry's own key, or the generated Comment. */
  function original(key: string): string | undefined {
    const own = entry()[key]
    if (own !== undefined) return own
    // electron-builder writes Comment from linux.description (LinuxTargetHelper.computeDesktopEntry).
    return key === 'Comment' ? (config.linux?.description ?? undefined) : undefined
  }

  it('translates into the UI languages and no other, in the lang_COUNTRY form of the spec', () => {
    const locales = new Set(translations().map(({ locale }) => locale))
    expect([...locales].sort()).toEqual([...TRANSLATED_LANGUAGES].sort())
    for (const locale of locales) expect(locale).toMatch(/^[a-z]{2,3}(_[A-Z]{2})?$/)
  })

  it('keeps the unlocalized key next to every translated one (the spec requires it)', () => {
    for (const { key, locale } of translations()) {
      expect(original(key), `${key}[${locale}] has no ${key}`).toBeTruthy()
    }
  })

  it.each(TRANSLATED_LANGUAGES)('%s: translates GenericName, Comment and Keywords', (language) => {
    for (const key of TRANSLATED_KEYS) {
      const found = translations().find((item) => item.key === key && item.locale === language)
      expect(found, `${key}[${language}]`).toBeDefined()
      expect(found?.text.trim(), `${key}[${language}]`).toBeTruthy()
      expect(found?.text, `${key}[${language}] repeats the English text`).not.toBe(original(key))
    }
  })

  it('writes Keywords as a list that ends with a semicolon, as long in every language', () => {
    const english = original('Keywords') ?? ''
    expect(english).toMatch(/;$/)
    const words = (list: string): number => list.split(';').filter(Boolean).length
    for (const { key, text } of translations().filter((item) => item.key === 'Keywords')) {
      expect(text, key).toMatch(/;$/)
      expect(words(text), key).toBe(words(english))
    }
  })
})

// Apple's own parser reads the files on the macOS CI job (the one place that has plutil), so a
// file that parses here and not on a Mac cannot pass unnoticed.
describe.runIf(process.platform === 'darwin')("macOS: Apple's parser (plutil)", () => {
  it.each(UI_LANGUAGES)('%s: plutil accepts the file and reads the same strings', (language) => {
    const file = stringsPath(language)
    const lint = execFileSync('plutil', ['-lint', file], { encoding: 'utf8' })
    expect(lint, 'plutil -lint').toContain('OK')

    const json = execFileSync('plutil', ['-convert', 'json', '-o', '-', file], {
      encoding: 'utf8',
    })
    expect(JSON.parse(json) as unknown).toEqual(Object.fromEntries(readStrings(file)))
  })
})
