import { describe, expect, it } from 'vitest'
import {
  callOptionsShell,
  environmentReads,
  importsOf,
  interfaceMembers,
  isAllowedPath,
  isShipped,
  memberReferences,
  parseSource,
  propertyAssignments,
  scanModuleUses,
  scriptOfVue,
  stringLiterals,
  testCalls,
  topLevelCalls,
} from './scan'

// The scanner of ARCH-18 is tested on its own first, so that a green scan of the real tree means
// something: it has to find what it is asked for in every spelling, and it has to leave the code that
// is fine alone. The cases that eslint.config.js cannot see are the point of it (the header of scan.ts).

function scan(code: string, modules: readonly string[] = ['electron']) {
  return scanModuleUses(parseSource('probe.ts', code), modules)
}

/** `export:kind` or `export:kind:member`, one per use, in the order of the file. */
function uses(code: string, modules?: readonly string[]): string[] {
  return scan(code, modules).uses.map(
    (use) => `${use.export}:${use.kind}${use.member === undefined ? '' : `:${use.member}`}`,
  )
}

describe('window classes that the eslint selectors of eslint.config.js do not catch', () => {
  // Each of these gets a window without `new BrowserWindow` appearing in the text, or without the name
  // that the selector looks for.
  it.each([
    [
      'an import alias',
      "import { BrowserWindow as Win } from 'electron'\nnew Win({})",
      ['BrowserWindow:construct'],
    ],
    [
      'an assignment alias',
      "import { BrowserWindow } from 'electron'\nconst Win = BrowserWindow\nnew Win()",
      ['BrowserWindow:alias', 'BrowserWindow:construct'],
    ],
    [
      'an alias of an alias',
      "import { BrowserWindow } from 'electron'\nconst A = BrowserWindow\nconst B = A\nnew B()",
      ['BrowserWindow:alias', 'BrowserWindow:alias', 'BrowserWindow:construct'],
    ],
    [
      'a destructured rename from require',
      "const { BrowserWindow: Win } = require('electron')\nnew Win()",
      ['BrowserWindow:construct'],
    ],
    [
      'a subclass',
      "import { BrowserWindow } from 'electron'\nclass Mine extends BrowserWindow {}\nnew Mine()",
      ['BrowserWindow:extends', 'BrowserWindow:construct'],
    ],
    [
      'a subclass expression',
      "import { BrowserWindow } from 'electron'\nconst Mine = class extends BrowserWindow {}\nnew Mine()",
      ['BrowserWindow:extends', 'BrowserWindow:construct'],
    ],
    [
      'a computed member of the module',
      "import * as electron from 'electron'\nnew electron['BrowserWindow']()",
      ['BrowserWindow:construct'],
    ],
    [
      'the default import',
      "import electron from 'electron'\nnew electron.BaseWindow()",
      ['BaseWindow:construct'],
    ],
    [
      'a rename taken from the default import',
      "import electron from 'electron'\nconst { BaseWindow: B } = electron\nnew B()",
      ['BaseWindow:construct'],
    ],
    [
      'a dynamic import',
      "async function f() { const { WebContentsView: V } = await import('electron'); return new V() }",
      ['WebContentsView:construct'],
    ],
    [
      'a type assertion round the callee',
      "import { BrowserWindow } from 'electron'\nnew (BrowserWindow as unknown as new () => object)()",
      ['BrowserWindow:construct'],
    ],
    [
      'a require that nothing renamed',
      "new (require('electron').BrowserView)()",
      ['BrowserView:construct'],
    ],
    [
      'Reflect.construct',
      "import { BrowserWindow } from 'electron'\nReflect.construct(BrowserWindow, [])",
      ['BrowserWindow:escape'],
    ],
    [
      'a class handed to another function',
      "import { BrowserWindow } from 'electron'\nregister(BrowserWindow)",
      ['BrowserWindow:escape'],
    ],
    [
      'a re-export',
      "import { BrowserWindow } from 'electron'\nexport { BrowserWindow }",
      ['BrowserWindow:escape'],
    ],
    [
      'an exported alias',
      "import { BrowserWindow } from 'electron'\nexport const Win = BrowserWindow",
      ['BrowserWindow:escape'],
    ],
    [
      'a default export',
      "import { BrowserWindow } from 'electron'\nexport default BrowserWindow",
      ['BrowserWindow:escape'],
    ],
    [
      'a property of an object',
      "import { BrowserWindow } from 'electron'\nconst kit = { Window: BrowserWindow }",
      ['BrowserWindow:escape'],
    ],
  ])('finds a window made through %s', (_label, code, expected) => {
    expect(uses(code)).toEqual(expected)
  })

  it('finds a window class that is read under a name that is not a literal', () => {
    expect(uses("import * as electron from 'electron'\nelectron[name]")).toEqual([
      '*:dynamic-member',
    ])
  })

  it('is not fooled by a name that is not Electron', () => {
    expect(uses('const BrowserWindow = makeFake()\nnew BrowserWindow()')).toEqual([])
    expect(uses("import { BrowserWindow } from './my-electron'\nnew BrowserWindow()")).toEqual([])
  })

  it.each([
    [
      'a static method',
      "import { BrowserWindow } from 'electron'\nBrowserWindow.getAllWindows()",
      ['BrowserWindow:member:getAllWindows'],
    ],
    [
      'a static method through the module',
      "import * as electron from 'electron'\nelectron.BrowserWindow.fromWebContents(contents)",
      ['BrowserWindow:member:fromWebContents'],
    ],
    [
      'instanceof',
      "import { BrowserWindow } from 'electron'\nconst is = (w: unknown) => w instanceof BrowserWindow",
      ['BrowserWindow:instanceof'],
    ],
    [
      'typeof',
      "import { BrowserWindow } from 'electron'\nconst kind = typeof BrowserWindow",
      ['BrowserWindow:typeof'],
    ],
    [
      'a type of the class',
      "import { BrowserWindow } from 'electron'\nlet w: BrowserWindow | undefined\nfunction f(x: BrowserWindow): void {}",
      [],
    ],
    [
      'a type-only import',
      "import type { BrowserWindow } from 'electron'\nlet w: BrowserWindow | undefined",
      [],
    ],
    [
      'an inline type-only import',
      "import { type BrowserWindow, app } from 'electron'\nlet w: BrowserWindow | undefined\napp.quit()",
      ['app:member:quit'],
    ],
    [
      'an interface that extends it',
      "import { BrowserWindow } from 'electron'\ninterface Window2 extends BrowserWindow {}",
      [],
    ],
    [
      'a class that implements it',
      "import { BrowserWindow } from 'electron'\nclass Fake implements BrowserWindow {}",
      [],
    ],
    [
      'a type query',
      "import { BrowserWindow } from 'electron'\ntype Ctor = typeof BrowserWindow",
      [],
    ],
    [
      'an object key with the same name',
      "import { BrowserWindow } from 'electron'\nconst o = { BrowserWindow: 1 }\nfoo.BrowserWindow",
      [],
    ],
  ])('lets %s through', (_label, code, expected) => {
    expect(uses(code)).toEqual(expected)
  })

  it('treats a parameter that shadows the import as the import, which can only be stricter', () => {
    expect(
      uses(
        "import { BrowserWindow } from 'electron'\nfunction f(BrowserWindow: new () => object) { return new BrowserWindow() }",
      ),
    ).toEqual(['BrowserWindow:construct'])
  })
})

describe('utility processes and ports that the eslint selectors do not catch', () => {
  it.each([
    [
      'an import alias',
      "import { utilityProcess as up } from 'electron'\nup.fork(path)",
      ['utilityProcess:member:fork'],
    ],
    [
      'a computed member',
      "import { utilityProcess } from 'electron'\nutilityProcess['fork'](path)",
      ['utilityProcess:member:fork'],
    ],
    [
      'call',
      "import { utilityProcess } from 'electron'\nutilityProcess.fork.call(null, path)",
      ['utilityProcess:member:fork'],
    ],
    [
      'the module object',
      "import * as e from 'electron'\ne.utilityProcess.fork(path)",
      ['utilityProcess:member:fork'],
    ],
    [
      'a detached method',
      "import { utilityProcess } from 'electron'\nconst { fork } = utilityProcess\nfork(path)",
      ['utilityProcess:destructure'],
    ],
    [
      'a variable',
      "import { utilityProcess } from 'electron'\nconst up = utilityProcess\nup.fork(path)",
      ['utilityProcess:alias', 'utilityProcess:member:fork'],
    ],
    [
      'a port made under another name',
      "import { MessageChannelMain as M } from 'electron'\nnew M()",
      ['MessageChannelMain:construct'],
    ],
  ])('sees a use through %s', (_label, code, expected) => {
    expect(uses(code)).toEqual(expected)
  })
})

describe('what is done with shell, ipcMain and ipcRenderer', () => {
  it.each([
    [
      'an import alias',
      "import { shell as sh } from 'electron'\nsh.openExternal(url)",
      ['shell:member:openExternal'],
    ],
    [
      'a method taken off the object',
      "import { shell } from 'electron'\nconst open = shell.openExternal\nopen(url)",
      ['shell:member:openExternal'],
    ],
    [
      'a destructuring',
      "import { shell } from 'electron'\nconst { openExternal } = shell",
      ['shell:destructure'],
    ],
    [
      'a variable',
      "import { shell } from 'electron'\nconst s = shell\ns.openPath(p)",
      ['shell:alias', 'shell:member:openPath'],
    ],
    [
      'require',
      "const { shell } = require('electron')\nshell.openPath(p)",
      ['shell:member:openPath'],
    ],
    [
      'require, with no name taken',
      "require('electron').shell.trashItem(p)",
      ['shell:member:trashItem'],
    ],
    [
      'ipcMain',
      "import { ipcMain } from 'electron'\nipcMain.on('x', () => {})",
      ['ipcMain:member:on'],
    ],
    [
      'ipcRenderer handed on',
      "import { ipcRenderer } from 'electron'\nexpose(ipcRenderer)",
      ['ipcRenderer:escape'],
    ],
  ])('sees %s', (_label, code, expected) => {
    expect(uses(code)).toEqual(expected)
  })
})

describe('the module object itself', () => {
  it('reports a module that is passed on, where the scanner cannot follow it', () => {
    expect(scan("import * as electron from 'electron'\nuse(electron)").moduleEscapes).toHaveLength(
      1,
    )
    expect(scan("use(require('electron'))").moduleEscapes).toHaveLength(1)
    expect(scan("import e from 'electron'\nexport { e }").moduleEscapes).toHaveLength(1)
  })

  it('does not report a module that is only read from or renamed', () => {
    expect(
      scan("import * as electron from 'electron'\nelectron.app.quit()\nconst { shell } = electron")
        .moduleEscapes,
    ).toEqual([])
    expect(scan("const e = require('electron')\ne.app.quit()").moduleEscapes).toEqual([])
    expect(
      scan("async function f() { const e = await import('electron'); e.app.quit() }").moduleEscapes,
    ).toEqual([])
  })

  it('follows other modules too, such as child_process', () => {
    expect(
      uses("import { spawn as run } from 'node:child_process'\nrun(cmd, args)", [
        'child_process',
        'node:child_process',
      ]),
    ).toEqual(['spawn:call'])
  })
})

describe('imports', () => {
  function imports(code: string): string[] {
    return importsOf(parseSource('probe.ts', code)).map(
      (record) =>
        `${record.reexport ? 'export ' : ''}${record.specifier}[${record.names.join(',')}]`,
    )
  }

  it('lists what is taken from a module, and nothing for a type', () => {
    expect(
      imports(
        [
          "import { spawn, type ChildProcess } from 'node:child_process'",
          "import type { Options } from 'node:child_process'",
          "import fs from 'node:fs'",
          "import * as path from 'node:path'",
          "import 'side-effect'",
          "import { a as b } from './x'",
        ].join('\n'),
      ),
    ).toEqual([
      'node:child_process[spawn]',
      'node:child_process[]',
      'node:fs[default]',
      'node:path[*]',
      'side-effect[*]',
      './x[a]',
    ])
  })

  it('lists require, import() and re-exports', () => {
    expect(
      imports(
        [
          "const { spawn, exec: run } = require('child_process')",
          "const cp = require('child_process')",
          "async function f() { return (await import('electron')).app }",
          "export { shell } from 'electron'",
          "export * from 'node:fs'",
          "export type { Foo } from './types'",
          "import fs = require('fs')",
        ].join('\n'),
      ),
    ).toEqual([
      'child_process[spawn,exec]',
      'child_process[*]',
      'electron[*]',
      'export electron[shell]',
      'export node:fs[*]',
      'fs[*]',
    ])
  })
})

describe('members, literals and calls', () => {
  it('finds a member by name, however it is read, and not a declaration of it', () => {
    const source = parseSource(
      'probe.ts',
      [
        'contents.setWindowOpenHandler(fn)',
        "contents['setWindowOpenHandler'](fn)",
        'const { setWindowOpenHandler } = contents',
        'interface Contents { setWindowOpenHandler(fn: unknown): void }',
        "type K = Pick<Contents, 'setWindowOpenHandler'>",
        'const other = contents.somethingElse',
      ].join('\n'),
    )
    expect(
      memberReferences(source, new Set(['setWindowOpenHandler'])).map((found) => found.line),
    ).toEqual([1, 2, 3])
  })

  it('finds string literals that a predicate accepts', () => {
    const source = parseSource(
      'probe.ts',
      "const a = 'no-sandbox'\nconst b = `no-sandbox`\nconst c = 'x'",
    )
    expect(
      stringLiterals(source, (text) => text === 'no-sandbox').map((found) => found.line),
    ).toEqual([1, 2])
  })

  it('reads literal values of properties, and notes a value it cannot read', () => {
    const source = parseSource(
      'probe.ts',
      "const o = { sandbox: false, 'webSecurity': true, nodeIntegration: flag, contextIsolation }",
    )
    expect(
      propertyAssignments(
        source,
        new Set(['sandbox', 'webSecurity', 'nodeIntegration', 'contextIsolation']),
      ).map((found) => `${found.name}=${found.value}`),
    ).toEqual([
      'sandbox=false',
      'webSecurity=true',
      'nodeIntegration=other',
      'contextIsolation=other',
    ])
  })

  it('lists the calls at the top level of a file, in order', () => {
    const source = parseSource(
      'probe.ts',
      "import { app } from 'electron'\napp.enableSandbox()\nvoid runLifecycle(modules)\nif (x) { app.disableHardwareAcceleration() }\nconst y = 1",
    )
    expect(topLevelCalls(source)).toEqual(['app.enableSandbox', 'runLifecycle'])
  })

  it('tells a read of the dev server variable behind import.meta.env.DEV from one that is not', () => {
    const source = parseSource(
      'probe.ts',
      [
        'export function a() {',
        '  if (!import.meta.env.DEV) return undefined',
        '  return process.env.ELECTRON_RENDERER_URL',
        '}',
        'export const b = {',
        '  init() { return import.meta.env.DEV ? process.env.ELECTRON_RENDERER_URL : undefined },',
        '}',
        'export function c() { return process.env.ELECTRON_RENDERER_URL }',
        "export function d() { return process.env['ELECTRON_RENDERER_URL'] }",
      ].join('\n'),
    )
    expect(environmentReads(source, 'ELECTRON_RENDERER_URL').map((read) => read.guarded)).toEqual([
      true,
      true,
      false,
      false,
    ])
  })

  it('reads the shell option of the call that a use is the callee of', () => {
    const shellOf = (call: string, index = 2): string => {
      const found = scan(`import { spawn } from 'node:child_process'\n${call}`, [
        'node:child_process',
      ])
      const use = found.uses.find((candidate) => candidate.kind === 'call')
      return use === undefined ? 'no call' : callOptionsShell(use, index)
    }
    expect(shellOf('spawn(c, a, { shell: false })')).toBe('false')
    expect(shellOf('spawn(c, a, { cwd, shell: true })')).toBe('true')
    expect(shellOf("spawn(c, a, { shell: 'cmd.exe' })")).toBe('other')
    expect(shellOf('spawn(c, a, { cwd })')).toBe('missing')
    expect(shellOf('spawn(c, a, options)')).toBe('not-literal')
    expect(shellOf('spawn(c, a, { ...base })')).toBe('not-literal')
    expect(shellOf('spawn(c, a)')).toBe('none')
  })
})

describe('test files', () => {
  function calls(code: string): string[] {
    return testCalls(parseSource('probe.test.ts', code)).map(
      (call) =>
        `${call.kind}${call.modifiers.length === 0 ? '' : `.${call.modifiers.join('.')}`} ${call.title}`,
    )
  }

  it('lists describe, it and test calls with their modifiers, and the title as written', () => {
    expect(
      calls(
        [
          "describe('SEC-01 a', () => { it('works', () => {}) })",
          "test.skip('SEC-02 b', () => {})",
          "it.todo('SEC-03 c')",
          "it.skipIf(cond)('SEC-04 d', () => {})",
          "describe.each(table)('SEC-05 %s', () => {})",
          "it.each(table)('SEC-06 %s', () => {})",
          "it.only.each(table)('SEC-07 %s', () => {})",
          'it(`SEC-08 ${x}`, () => {})',
          "describe('SEC-09 ' + 'joined', () => {})",
        ].join('\n'),
      ),
    ).toEqual([
      "describe 'SEC-01 a'",
      "it 'works'",
      "it.skip 'SEC-02 b'",
      "it.todo 'SEC-03 c'",
      "it.skipIf 'SEC-04 d'",
      "describe.each 'SEC-05 %s'",
      "it.each 'SEC-06 %s'",
      "it.only.each 'SEC-07 %s'",
      'it `SEC-08 ${x}`',
      "describe 'SEC-09 ' + 'joined'",
    ])
  })

  it('does not take the table of an each, or a call that is not a test, for a test', () => {
    expect(
      calls("expect(thing).toBe(1)\nit.each([['a']])('x %s', () => {})\nfoo.describe('no')"),
    ).toEqual(["it.each 'x %s'"])
  })

  it('reads the members that an interface declares', () => {
    const tree = parseSource(
      'probe.ts',
      'interface A { b(): void; c: number; readonly d?: string }\ninterface E { f(): void }',
    )
    expect(interfaceMembers(tree, 'A')).toEqual(['b', 'c', 'd'])
    expect(interfaceMembers(tree, 'E')).toEqual(['f'])
    expect(interfaceMembers(tree, 'Missing')).toBeUndefined()
  })
})

describe('files', () => {
  it('leaves out tests, their support code, declarations and the test seams', () => {
    for (const path of [
      'src/main/ffmpeg/service.test.ts',
      'src/main/ffmpeg/x.spec.ts',
      'src/main/capture/chunks.testkit.ts',
      'src/renderer/env.d.ts',
      'src/main/testing/seams/shell.ts',
      'src/main/testing/install.ts',
    ]) {
      expect(isShipped(path), path).toBe(false)
    }
    for (const path of [
      'src/main/ffmpeg/service.ts',
      'src/main/testing.ts',
      'src/main/modules/testing.ts',
    ]) {
      expect(isShipped(path), path).toBe(true)
    }
  })

  it('matches a file, or a folder when the entry ends with a slash', () => {
    expect(isAllowedPath({ file: 'src/main/utility/' }, 'src/main/utility/spawn.ts')).toBe(true)
    expect(isAllowedPath({ file: 'src/main/utility/' }, 'src/main/utility2/x.ts')).toBe(false)
    expect(isAllowedPath({ file: 'src/main/a.ts' }, 'src/main/a.ts')).toBe(true)
    expect(isAllowedPath({ file: 'src/main/a.ts' }, 'src/main/a.tsx')).toBe(false)
  })

  it('takes the scripts of a single-file component', () => {
    expect(
      scriptOfVue(
        '<template><p/></template>\n<script setup lang="ts">\nimport a from "b"\n</script>',
      ),
    ).toContain('import a from "b"')
  })
})
