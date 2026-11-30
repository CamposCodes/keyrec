import { existsSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  CHILD_PROCESS_ALLOWLIST,
  DANGEROUS_PREFERENCES,
  DANGEROUS_SWITCHES,
  EXPORT_RULES,
  METHOD_RULES,
  NO_NODE_FOLDERS,
  NOT_SCANNED,
  type Allowed,
} from './policy'
import { at, exportViolations, methodViolations } from './rules'
import {
  ROOT,
  callOptionsShell,
  callsOf,
  environmentReads,
  importsOf,
  interfaceMembers,
  isAllowedPath,
  memberReferences,
  parseSource,
  propertyAssignments,
  scanModuleUses,
  scriptOfVue,
  shippedSources,
  shippedVueFiles,
  stringLiterals,
  syntaxErrorCount,
  topLevelCalls,
  type ImportRecord,
  type ModuleScan,
  type SyntaxTree,
} from './scan'

// What the shipped code of KEYREC may do with the APIs that the Electron security checklist is about,
// read from its syntax trees (scan.ts) and held against the allowlists in policy.ts. Behaviour is
// tested in the other files of this folder; this file is about who is allowed to reach it.
//
// Out of scope on purpose: src/main/testing/** (the TEST-02 seams, which wrap these APIs and exist
// only in a build made in test mode), test files and test support code, scripts/ and build/. See
// NOT_SCANNED in policy.ts.

// The first test that needs a file parses it, and some tests need most of the 200 files of the app. On a
// machine where every worker is busy (a full `npm test`, a CI runner) that takes longer than the 5 s that
// Vitest gives a test, which made one of them time out in a run of the whole folder.
vi.setConfig({ testTimeout: 60_000 })

/** A file of the app. A file is parsed when a scan needs it, and most scans skip most files by name. */
class ShippedFile {
  readonly path: string
  readonly text: string
  #tree: SyntaxTree | undefined
  #imports: readonly ImportRecord[] | undefined
  #electron: ModuleScan | undefined | null = null

  constructor(path: string, text: string) {
    this.path = path
    this.text = text
  }

  get tree(): SyntaxTree {
    this.#tree ??= parseSource(this.path, this.text)
    return this.#tree
  }

  get imports(): readonly ImportRecord[] {
    this.#imports ??= importsOf(this.tree)
    return this.#imports
  }

  /** What the file does with what `electron` gives out, or `undefined` when it never mentions it. */
  get electron(): ModuleScan | undefined {
    if (this.#electron === null) {
      this.#electron = this.mentions("'electron'", '"electron"')
        ? scanModuleUses(this.tree, ['electron'])
        : undefined
    }
    return this.#electron
  }

  mentions(...needles: readonly string[]): boolean {
    return needles.some((needle) => this.text.includes(needle))
  }

  /** `memberReferences`, for a file that is read only when its text has one of the names. */
  members(wanted: ReadonlySet<string>): ReturnType<typeof memberReferences> {
    return this.mentions(...wanted) ? memberReferences(this.tree, wanted) : []
  }
}

const files: ShippedFile[] = shippedSources().map(({ path, text }) => new ShippedFile(path, text))

function fileAt(path: string): ShippedFile {
  const file = files.find((candidate) => candidate.path === path)
  if (file === undefined) throw new Error(`${path} is not a file of the app`)
  return file
}

function filesOf(allowed: Allowed): ShippedFile[] {
  return files.filter((file) => isAllowedPath(allowed, file.path))
}

// ---------------------------------------------------------------------------------------------------

describe('what the scans look at', () => {
  it('is the code that ships: src/, without tests, test support code or the test seams', () => {
    const paths = files.map((file) => file.path)
    expect(paths.length).toBeGreaterThan(150)
    for (const known of [
      'src/main/index.ts',
      'src/main/windows/factory.ts',
      'src/main/security/navigation.ts',
      'src/main/services/permissions.ts',
      'src/preload/index.ts',
    ]) {
      expect(paths, known).toContain(known)
    }
    expect(paths.filter((path) => /\.(?:test|spec|testkit)\./u.test(path))).toEqual([])
    expect(paths.filter((path) => path.endsWith('.d.ts'))).toEqual([])
  })

  it('leaves out src/main/testing/**, the TEST-02 seams (CHANGE-REQUESTS "From TEST-02")', () => {
    expect(files.filter((file) => file.path.startsWith('src/main/testing/'))).toEqual([])
    expect(NOT_SCANNED.map((entry) => entry.prefix)).toEqual(['src/main/testing/'])
    // The seams are real code that does what the scans forbid, which is why they are out of them:
    // they wrap shell.openExternal and session.setDisplayMediaRequestHandler.
    expect(existsSync(join(ROOT, 'src/main/testing/seams/shell.ts'))).toBe(true)
    expect(existsSync(join(ROOT, 'src/main/testing/seams/sources.ts'))).toBe(true)
  })

  it('reads every file of the app without a syntax error', () => {
    // A file that the parser cannot read would be a file that no scan has looked at.
    const counts = files.map((file) => [file.path, syntaxErrorCount(file.tree)] as const)
    expect(counts.filter(([, count]) => count === undefined)).toEqual([])
    expect(counts.filter(([, count]) => count !== 0)).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------------

const WINDOW_RULES = EXPORT_RULES.filter((rule) => rule.mode === 'constructor')
const UTILITY_RULES = EXPORT_RULES.filter((rule) =>
  ['utilityProcess', 'MessageChannelMain'].includes(rule.export),
)
const SHELL_RULE = EXPORT_RULES.find((rule) => rule.export === 'shell')
const OTHER_RULES = EXPORT_RULES.filter(
  (rule) => !WINDOW_RULES.includes(rule) && !UTILITY_RULES.includes(rule) && rule !== SHELL_RULE,
)

describe('SEC-02 SEC-03 SEC-04 SEC-06 SEC-08 SEC-09 SEC-10 SEC-11 only createWindow() makes a window, under any name', () => {
  // eslint.config.js bans `new BrowserWindow` by its text. These look for the class itself, through
  // an import alias, an assignment, a destructuring, a subclass or a computed member (scan.ts).
  it.each(WINDOW_RULES.map((rule) => [rule.export, rule] as const))(
    'nothing constructs, extends or hands on %s, except the window factory for BrowserWindow',
    (_name, rule) => {
      expect(exportViolations(rule, files)).toEqual([])
    },
  )

  it('has exactly one `new BrowserWindow` in the factory, and no other use of the class that makes one', () => {
    const kinds = (fileAt('src/main/windows/factory.ts').electron?.uses ?? [])
      .filter((use) => use.export === 'BrowserWindow')
      .map((use) => use.kind)
    expect(kinds).toEqual(['construct'])
  })

  it('does not let the Electron module itself get away: no re-export, nothing passed on whole', () => {
    const found: string[] = []
    for (const file of files) {
      for (const record of file.imports) {
        if (record.specifier === 'electron' && record.reexport) {
          found.push(`${file.path}:${String(record.line)}  re-exports electron`)
        }
      }
      for (const escape of file.electron?.moduleEscapes ?? []) {
        found.push(`${at(file.path, escape)}  [module object]`)
      }
    }
    expect(found).toEqual([])
  })

  it('never sets a webPreference to an unsafe value, in any object in the app', () => {
    const wanted = new Set(DANGEROUS_PREFERENCES.map((preference) => preference.name))
    const found: string[] = []
    for (const file of files.filter((candidate) => candidate.mentions(...wanted))) {
      for (const assignment of propertyAssignments(file.tree, wanted)) {
        const preference = DANGEROUS_PREFERENCES.find((entry) => entry.name === assignment.name)
        const unsafe =
          preference !== undefined &&
          (preference.value === undefined || assignment.value === String(preference.value))
        if (unsafe) found.push(`${at(file.path, assignment)}  [${preference.id}]`)
      }
    }
    expect(found).toEqual([])
  })

  it('never turns a Chromium switch on that weakens the sandbox, the same-origin policy or TLS', () => {
    const dangerous = new Set(DANGEROUS_SWITCHES)
    const found: string[] = []
    for (const file of files.filter((candidate) => candidate.mentions(...dangerous))) {
      const literals = stringLiterals(file.tree, (text) => {
        // `no-sandbox`, `--no-sandbox` and `js-flags=--x` all name the switch.
        const name = /^(?:--?)?([a-z][a-z-]*)(?:=.*)?$/u.exec(text)?.[1]
        return name !== undefined && dangerous.has(name)
      })
      for (const literal of literals) found.push(at(file.path, literal))
    }
    expect(found).toEqual([])
  })
})

describe('SEC-04 utility processes and their ports: src/main/utility/ only', () => {
  // CHANGE-REQUESTS "From ARCH-13". eslint.config.js has the same door for `utilityProcess.fork` and
  // `new MessageChannelMain` by name; this one follows aliases, `const { fork } = utilityProcess`,
  // `utilityProcess['fork']` and `.call`.
  it.each(UTILITY_RULES.map((rule) => [rule.export, rule] as const))(
    'nothing outside src/main/utility/ uses %s',
    (_name, rule) => {
      expect(exportViolations(rule, files)).toEqual([])
    },
  )

  it('has child_process.fork in no allowlist: a packaged build has no Node to start it with', () => {
    // RunAsNode is off in the release build (SEC-18), so fork() cannot start anything there.
    const names = CHILD_PROCESS_ALLOWLIST.flatMap((entry) => entry.names)
    expect(names).not.toContain('fork')
    expect(names).not.toContain('exec')
    expect(names).not.toContain('execSync')
  })
})

describe('SEC-14 shell: what may open a URL or a path on the OS', () => {
  const rule = SHELL_RULE
  if (rule === undefined) throw new Error('policy.ts has no rule for shell')

  it('has openExternal only in navigation.ts and in the permissions service, and openPath, showItemInFolder and trashItem only in the paths service', () => {
    expect(exportViolations(rule, files)).toEqual([])
  })

  it('has the paths service see shell through an interface of exactly the three members it needs', () => {
    // `() => shell` typed `() => ShellActions`: the compiler lets the service call these three and
    // nothing else (not openExternal, not writeShortcutLink), and the test keeps the interface to them.
    const entry = rule.allowed.find((candidate) => candidate.file === 'src/main/services/paths.ts')
    expect(entry?.handedOn).toBeDefined()
    const paths = fileAt('src/main/services/paths.ts')
    expect(interfaceMembers(paths.tree, entry?.handedOn?.typeName ?? '')).toEqual(
      [...(entry?.members ?? [])].sort(),
    )
    const escapes = (paths.electron?.uses ?? []).filter(
      (use) => use.export === 'shell' && use.kind === 'escape',
    )
    expect(escapes).toHaveLength(entry?.handedOn?.count ?? -1)
  })

  it('has exactly three links in the permissions service, all of them constants of main', () => {
    // CHANGE-REQUESTS "From ARCH-14": the service calls shell.openExternal directly, without the
    // https allowlist of openExternalSafely, so what it may be given has to stay a short list that
    // main writes. The renderer names a PermissionKind and never a URL.
    const links = stringLiterals(fileAt('src/main/services/permissions.ts').tree, (text) =>
      /^[a-z][a-z0-9+.-]*:\S/iu.test(text),
    ).map((literal) => literal.text)
    expect(links.sort()).toEqual([
      'ms-settings:privacy-microphone',
      'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
      'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
    ])
  })

  it('does not pass openExternal a string that a caller builds', () => {
    // openExternal is called with a variable: `url` from vetExternalUrl in navigation.ts, and from
    // settingsLink in the service. Nothing writes a URL out at the call.
    for (const path of ['src/main/security/navigation.ts', 'src/main/services/permissions.ts']) {
      const calls = callsOf(fileAt(path).tree, 'openExternal')
      expect(calls.length, path).toBeGreaterThan(0)
      expect(
        calls.filter((call) => call.firstArgument === 'text').map((call) => at(path, call)),
        path,
      ).toEqual([])
    }
  })
})

describe('SEC-16 SEC-19 ipcMain, ipcRenderer, contextBridge and protocol each have one owner', () => {
  it.each(OTHER_RULES.map((rule) => [rule.export, rule] as const))(
    'only the named file uses %s',
    (_name, rule) => {
      expect(exportViolations(rule, files)).toEqual([])
    },
  )

  it('exposes window.keyrec once, from the preload, under that name', () => {
    const calls = callsOf(fileAt('src/preload/index.ts').tree, 'exposeInMainWorld')
    expect(calls).toHaveLength(1)
    expect(calls[0]?.code).toContain("'keyrec'")
  })
})

describe('SEC-01 SEC-02 SEC-03 SEC-05 SEC-07 SEC-13 SEC-17 SEC-19 each guarded method is called in one place', () => {
  // `setWindowOpenHandler`, the three permission handlers and `setDisplayMediaRequestHandler` keep one
  // handler per object, and the last one set wins, so a second caller could undo the first. Read by
  // name, on any object (a destructured method counts).
  it.each(METHOD_RULES.map((rule) => [rule.methods.join(', '), rule] as const))(
    '%s',
    (_names, rule) => {
      expect(methodViolations(rule, files)).toEqual([])
    },
  )

  it('has setDisplayMediaRequestHandler in src/main/capture/display-media.ts and nowhere else (CAP-05)', () => {
    const wanted = new Set(['setDisplayMediaRequestHandler'])
    const callers = files.filter((file) => file.members(wanted).length > 0).map((file) => file.path)
    expect(callers).toEqual(['src/main/capture/display-media.ts'])
  })

  it('has setWindowOpenHandler only in src/main/security/navigation.ts', () => {
    const wanted = new Set(['setWindowOpenHandler'])
    const callers = files.filter((file) => file.members(wanted).length > 0).map((file) => file.path)
    expect(callers).toEqual(['src/main/security/navigation.ts'])
  })

  it('never loads a page from a string: loadURL is given what rendererUrl() returns', () => {
    // `window.loadURL('https://...')` or `loadURL(`file://...`)` would be remote or local content that
    // skips app:// and its Content-Security-Policy. The callers hand over a variable or a call.
    const found: string[] = []
    for (const file of files.filter((candidate) => candidate.mentions('loadURL'))) {
      for (const call of callsOf(file.tree, 'loadURL')) {
        if (call.firstArgument !== 'other') {
          found.push(`${at(file.path, call)}  [${call.firstArgument}]`)
        }
      }
    }
    expect(found).toEqual([])
  })

  it('has no file: URL written out anywhere in the app', () => {
    const found: string[] = []
    for (const file of files.filter((candidate) => candidate.mentions('file:'))) {
      for (const literal of stringLiterals(file.tree, (text) => /^file:/iu.test(text))) {
        found.push(at(file.path, literal))
      }
    }
    expect(found).toEqual([])
  })
})

describe('SEC-01 the dev server can only be reached by a development run', () => {
  // `import.meta.env.DEV` is fixed at build time, so a production bundle drops what it guards and
  // cannot be pointed at another origin through ELECTRON_RENDERER_URL. A read with no such guard
  // would be a way to load remote content into a packaged app.
  it('reads ELECTRON_RENDERER_URL only behind import.meta.env.DEV', () => {
    const reads: { path: string; line: number; guarded: boolean }[] = []
    for (const file of files.filter((candidate) => candidate.mentions('ELECTRON_RENDERER_URL'))) {
      for (const read of environmentReads(file.tree, 'ELECTRON_RENDERER_URL')) {
        reads.push({ path: file.path, ...read })
      }
    }
    // The three places that know about the dev server today: the page URL (protocol.ts), and the two
    // security modules that add its origin. They are listed so that this test cannot pass for lack of
    // anything to read. A reader that is added later is fine, as long as it is guarded (below).
    const readers = new Set(reads.map((read) => read.path))
    expect(
      [
        'src/main/security/protocol.ts',
        'src/main/modules/security-nav.ts',
        'src/main/modules/security-permissions.ts',
      ].filter((path) => !readers.has(path)),
    ).toEqual([])
    expect(
      reads.filter((read) => !read.guarded).map((read) => `${read.path}:${String(read.line)}`),
    ).toEqual([])
  })
})

describe('SEC-04 every renderer is sandboxed whatever a window says', () => {
  it('calls app.enableSandbox() at the top of the entry point, before the modules start', () => {
    const calls = topLevelCalls(fileAt('src/main/index.ts').tree)
    const sandbox = calls.indexOf('app.enableSandbox')
    expect(
      sandbox,
      'app.enableSandbox() at the top level of src/main/index.ts',
    ).toBeGreaterThanOrEqual(0)
    expect(calls.indexOf('runLifecycle')).toBeGreaterThan(sandbox)
  })
})

// ---------------------------------------------------------------------------------------------------

describe('SEC-02 SEC-19 page code has no Electron and no Node', () => {
  // The renderer, the capture page, the overlays, and src/shared (which both the pages and main
  // import) reach the app only through window.keyrec. An import of electron or of a Node built-in
  // there would be a page that expected Node, which the sandbox does not give it, or a way round the
  // bridge in a build that gave it.
  const nodeModules = new Set([...builtinModules, ...builtinModules.map((name) => `node:${name}`)])

  function isNodeOrElectron(specifier: string): boolean {
    return specifier === 'electron' || specifier.startsWith('node:') || nodeModules.has(specifier)
  }

  it.each(NO_NODE_FOLDERS.map((folder) => [folder] as const))('%s imports neither', (folder) => {
    const found: string[] = []
    for (const file of files.filter((candidate) => candidate.path.startsWith(folder))) {
      for (const record of file.imports) {
        if (isNodeOrElectron(record.specifier)) {
          found.push(`${file.path}:${String(record.line)}  ${record.specifier}`)
        }
      }
    }
    for (const file of shippedVueFiles().filter((candidate) => candidate.path.startsWith(folder))) {
      for (const record of importsOf(parseSource(`${file.path}.ts`, scriptOfVue(file.text)))) {
        if (isNodeOrElectron(record.specifier)) found.push(`${file.path}  ${record.specifier}`)
      }
    }
    expect(found).toEqual([])
  })

  it('has no reference to ipcRenderer or contextBridge outside the preload, in any form', () => {
    const wanted = new Set(['ipcRenderer', 'contextBridge'])
    const found: string[] = []
    for (const file of files) {
      if (file.path === 'src/preload/index.ts') continue
      for (const reference of file.members(wanted)) found.push(at(file.path, reference))
    }
    expect(found).toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------------

describe('processes: child_process, from the allowlist only (CHANGE-REQUESTS "From CAP-07")', () => {
  const MODULES = ['child_process', 'node:child_process']

  function importsFrom(file: ShippedFile): { names: string[]; line: number }[] {
    if (!file.mentions('child_process')) return []
    return file.imports
      .filter((record) => MODULES.includes(record.specifier))
      .map((record) => ({ names: [...record.names], line: record.line }))
  }

  it('is imported only by the files named in the allowlist, and only for the names it lists', () => {
    const found: string[] = []
    for (const file of files) {
      const allowance = CHILD_PROCESS_ALLOWLIST.find((entry) => entry.file === file.path)
      for (const record of importsFrom(file)) {
        const outside =
          allowance === undefined
            ? record.names
            : record.names.filter((name) => !allowance.names.includes(name))
        // A module that is imported with no name (a type, a side-effect import) is `[]`, or `['*']`.
        if (allowance === undefined || outside.length > 0) {
          found.push(`${file.path}:${String(record.line)}  ${record.names.join(', ') || '(types)'}`)
        }
      }
    }
    expect(found).toEqual([])
  })

  it('starts every process with spawn and `shell: false` written out, from a literal options object', () => {
    // exec and execSync run a shell and fork needs RunAsNode (off in the release build), so spawn is
    // the one way, and `shell: false` is stated so that no reader has to know the default.
    const found: string[] = []
    for (const entry of CHILD_PROCESS_ALLOWLIST) {
      const file = files.find((candidate) => candidate.path === entry.file)
      if (file === undefined) continue
      const scan = scanModuleUses(file.tree, MODULES)
      for (const use of scan.uses) {
        if (use.export !== 'spawn') {
          found.push(`${at(entry.file, use)}  [${use.export}]`)
        } else if (use.kind !== 'call') {
          found.push(`${at(entry.file, use)}  [spawn is ${use.kind}, not called]`)
        } else if (callOptionsShell(use, 2) !== 'false') {
          found.push(`${at(entry.file, use)}  [shell is ${callOptionsShell(use, 2)}]`)
        }
      }
      expect(scan.moduleEscapes, entry.file).toEqual([])
    }
    expect(found).toEqual([])
  })

  it('names files that start a process and still do (an entry goes with its feature)', () => {
    const stale = CHILD_PROCESS_ALLOWLIST.filter(
      (entry) => entry.planned !== true && !files.some((file) => file.path === entry.file),
    ).map((entry) => entry.file)
    expect(stale).toEqual([])
    for (const entry of CHILD_PROCESS_ALLOWLIST.filter((candidate) => candidate.planned !== true)) {
      const names = importsFrom(fileAt(entry.file)).flatMap((record) => record.names)
      expect(names.sort(), `what ${entry.file} takes from child_process`).toEqual(
        [...entry.names].sort(),
      )
    }
  })
})

// ---------------------------------------------------------------------------------------------------

describe('allowlists name what is there', () => {
  // An allowlist that outlives its feature is a permission that nobody is using. Every entry that a
  // task has not marked as planned must name a file that exists and really does the thing.
  function missing(owner: string, allowed: readonly Allowed[]): string[] {
    return allowed
      .filter((entry) => entry.planned !== true && filesOf(entry).length === 0)
      .map((entry) => `${owner}: ${entry.file} is not a file of the app`)
  }

  it('lists only files that exist, for every guarded export and method', () => {
    expect([
      ...EXPORT_RULES.flatMap((rule) => missing(rule.export, rule.allowed)),
      ...METHOD_RULES.flatMap((rule) => missing(rule.methods.join(', '), rule.allowed)),
    ]).toEqual([])
  })

  it('lists only files that really use the export that they are allowed to use', () => {
    const stale: string[] = []
    for (const rule of EXPORT_RULES) {
      for (const entry of rule.allowed.filter((candidate) => candidate.planned !== true)) {
        const uses = filesOf(entry).flatMap((file) =>
          (file.electron?.uses ?? []).filter((use) => use.export === rule.export),
        )
        if (uses.length === 0) stale.push(`${rule.export}: nothing in ${entry.file} uses it`)
        for (const member of entry.members ?? []) {
          // A file that hands `shell` on through an interface reads its members from that type.
          if (entry.handedOn === undefined && !uses.some((use) => use.member === member)) {
            stale.push(`${rule.export}: nothing in ${entry.file} reads ${member}`)
          }
        }
      }
    }
    expect(stale).toEqual([])
  })

  it('lists only files that really call the method that they are allowed to call', () => {
    const stale: string[] = []
    for (const rule of METHOD_RULES) {
      const wanted = new Set(rule.methods)
      for (const entry of rule.allowed.filter((candidate) => candidate.planned !== true)) {
        const calls = filesOf(entry).flatMap((file) => file.members(wanted))
        if (calls.length === 0) {
          stale.push(`${rule.methods.join(', ')}: nothing in ${entry.file} calls it`)
        }
      }
    }
    expect(stale).toEqual([])
  })

  it('gives every entry a reason', () => {
    const empty = [
      ...EXPORT_RULES.flatMap((rule) => [rule.why, ...rule.allowed.map((entry) => entry.reason)]),
      ...METHOD_RULES.flatMap((rule) => [rule.why, ...rule.allowed.map((entry) => entry.reason)]),
      ...CHILD_PROCESS_ALLOWLIST.map((entry) => entry.reason),
    ].filter((text) => text.trim().length < 20)
    expect(empty).toEqual([])
  })
})
