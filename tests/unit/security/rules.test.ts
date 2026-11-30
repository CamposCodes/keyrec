import { describe, expect, it } from 'vitest'
import { EXPORT_RULES, METHOD_RULES, type ExportRule, type MethodRule } from './policy'
import { exportViolations, methodViolations, type FileFacts } from './rules'
import { memberReferences, parseSource, scanModuleUses } from './scan'

// The allowlists of policy.ts, fed with code that is made up for the purpose. The real tree passes
// them (source-policy.test.ts), and that means something only if they fail where they should.

function file(path: string, code: string): FileFacts {
  const tree = parseSource(path, code)
  return {
    path,
    electron: scanModuleUses(tree, ['electron']),
    members: (wanted) => memberReferences(tree, wanted),
  }
}

function exportRule(name: string): ExportRule {
  const rule = EXPORT_RULES.find((candidate) => candidate.export === name)
  if (rule === undefined) throw new Error(`policy.ts has no rule for ${name}`)
  return rule
}

function methodRule(name: string): MethodRule {
  const rule = METHOD_RULES.find((candidate) => candidate.methods.includes(name))
  if (rule === undefined) throw new Error(`policy.ts has no rule for ${name}`)
  return rule
}

/** The paths of the files that the violations are in. */
function whereOf(violations: readonly string[]): string[] {
  return violations.map((line) => line.split(':')[0] ?? '')
}

const FACTORY = 'src/main/windows/factory.ts'
const MAKES_A_WINDOW =
  "import { BrowserWindow } from 'electron'\nexport const make = () => new BrowserWindow({})"

describe('windows', () => {
  const rule = exportRule('BrowserWindow')

  it('lets the factory construct a BrowserWindow, and nobody else', () => {
    expect(exportViolations(rule, [file(FACTORY, MAKES_A_WINDOW)])).toEqual([])
    expect(
      whereOf(exportViolations(rule, [file('src/main/modules/popup.ts', MAKES_A_WINDOW)])),
    ).toEqual(['src/main/modules/popup.ts'])
  })

  it('stops a window made through an alias or a subclass, anywhere', () => {
    const alias = "import { BrowserWindow as Win } from 'electron'\nnew Win()"
    const subclass = "import { BrowserWindow } from 'electron'\nclass Mine extends BrowserWindow {}"
    expect(exportViolations(rule, [file('src/main/a.ts', alias)])).toHaveLength(1)
    expect(exportViolations(rule, [file('src/main/b.ts', subclass)])).toHaveLength(1)
  })

  it('stops the factory itself from subclassing the class or handing it on', () => {
    expect(
      exportViolations(rule, [
        file(
          FACTORY,
          "import { BrowserWindow } from 'electron'\nclass Mine extends BrowserWindow {}",
        ),
      ]),
    ).toHaveLength(1)
    expect(
      exportViolations(rule, [
        file(FACTORY, "import { BrowserWindow } from 'electron'\nexport const Win = BrowserWindow"),
      ]),
    ).toHaveLength(1)
  })

  it('lets any file ask the class about the windows that exist', () => {
    expect(
      exportViolations(rule, [
        file(
          'src/main/ipc/router.ts',
          "import { BrowserWindow } from 'electron'\nexport const all = () => BrowserWindow.getAllWindows()\nexport const is = (x: unknown) => x instanceof BrowserWindow",
        ),
      ]),
    ).toEqual([])
  })

  it.each(['BaseWindow', 'WebContentsView', 'BrowserView'])(
    'allows no construction of %s anywhere, not even in the factory',
    (name) => {
      const code = `import { ${name} } from 'electron'\nnew ${name}()`
      expect(exportViolations(exportRule(name), [file(FACTORY, code)])).toHaveLength(1)
    },
  )
})

describe('utility processes', () => {
  it('lets src/main/utility/ fork and make ports, and nobody else, whatever it calls them', () => {
    const fork = "import { utilityProcess as up } from 'electron'\nup.fork(path)"
    const port = "import { MessageChannelMain } from 'electron'\nnew MessageChannelMain()"
    expect(
      exportViolations(exportRule('utilityProcess'), [file('src/main/utility/spawn.ts', fork)]),
    ).toEqual([])
    expect(
      exportViolations(exportRule('MessageChannelMain'), [file('src/main/utility/spawn.ts', port)]),
    ).toEqual([])
    expect(
      exportViolations(exportRule('utilityProcess'), [
        file('src/main/transcription/worker.ts', fork),
      ]),
    ).toHaveLength(1)
    expect(
      exportViolations(exportRule('utilityProcess'), [
        file(
          'src/main/x.ts',
          "import { utilityProcess } from 'electron'\nconst { fork } = utilityProcess",
        ),
      ]),
    ).toHaveLength(1)
    expect(
      exportViolations(exportRule('MessageChannelMain'), [file('src/main/windows/popup.ts', port)]),
    ).toHaveLength(1)
    // A folder is matched whole: a neighbour with a similar name is not inside it.
    expect(
      exportViolations(exportRule('utilityProcess'), [file('src/main/utility2/spawn.ts', fork)]),
    ).toHaveLength(1)
  })
})

describe('shell', () => {
  const rule = exportRule('shell')
  const open = (member: string): string => `import { shell } from 'electron'\nshell.${member}(x)`

  it('lets each named file read the members that it is allowed to, and no other', () => {
    expect(
      exportViolations(rule, [file('src/main/security/navigation.ts', open('openExternal'))]),
    ).toEqual([])
    expect(
      exportViolations(rule, [file('src/main/services/permissions.ts', open('openExternal'))]),
    ).toEqual([])
    expect(exportViolations(rule, [file('src/main/services/paths.ts', open('trashItem'))])).toEqual(
      [],
    )
    expect(
      exportViolations(rule, [file('src/main/services/paths.ts', open('showItemInFolder'))]),
    ).toEqual([])

    expect(
      exportViolations(rule, [file('src/main/security/navigation.ts', open('openPath'))]),
    ).toHaveLength(1)
    expect(
      exportViolations(rule, [file('src/main/services/permissions.ts', open('openPath'))]),
    ).toHaveLength(1)
    expect(
      exportViolations(rule, [file('src/main/services/paths.ts', open('openExternal'))]),
    ).toHaveLength(1)
    expect(
      exportViolations(rule, [file('src/main/services/paths.ts', open('writeShortcutLink'))]),
    ).toHaveLength(1)
  })

  it('stops any other file, whichever member and whatever the name', () => {
    expect(
      exportViolations(rule, [file('src/main/ipc/handlers/library.ts', open('openPath'))]),
    ).toHaveLength(1)
    expect(
      exportViolations(rule, [file('src/main/modules/popup.ts', open('openExternal'))]),
    ).toHaveLength(1)
    expect(
      exportViolations(rule, [
        file(
          'src/main/modules/tray.ts',
          "import { shell as sh } from 'electron'\nsh.openExternal(url)",
        ),
      ]),
    ).toHaveLength(1)
  })

  it('stops a member that is taken off the object, and the object that is passed on', () => {
    const detached = "import { shell } from 'electron'\nconst { openExternal } = shell"
    const passed = "import { shell } from 'electron'\nexport const actions = () => shell"
    expect(
      exportViolations(rule, [file('src/main/security/navigation.ts', detached)]),
    ).toHaveLength(1)
    // Only the paths service may hand it on, because it types it as the narrow ShellActions.
    expect(exportViolations(rule, [file('src/main/security/navigation.ts', passed)])).toHaveLength(
      1,
    )
    expect(exportViolations(rule, [file('src/main/services/permissions.ts', passed)])).toHaveLength(
      1,
    )
    expect(exportViolations(rule, [file('src/main/services/paths.ts', passed)])).toEqual([])
  })
})

describe('ipcMain, ipcRenderer and contextBridge', () => {
  it('keeps each with its one file', () => {
    const on = "import { ipcMain } from 'electron'\nipcMain.on('x', () => {})"
    expect(exportViolations(exportRule('ipcMain'), [file('src/main/ipc/router.ts', on)])).toEqual(
      [],
    )
    expect(
      exportViolations(exportRule('ipcMain'), [file('src/main/modules/x.ts', on)]),
    ).toHaveLength(1)

    const expose = "import { ipcRenderer } from 'electron'\nexpose(ipcRenderer)"
    expect(
      exportViolations(exportRule('ipcRenderer'), [file('src/preload/index.ts', expose)]),
    ).toEqual([])
    expect(
      exportViolations(exportRule('ipcRenderer'), [file('src/preload/bridge.ts', expose)]),
    ).toHaveLength(1)

    const bridge =
      "import { contextBridge } from 'electron'\ncontextBridge.exposeInMainWorld('x', {})"
    expect(
      exportViolations(exportRule('contextBridge'), [file('src/preload/index.ts', bridge)]),
    ).toEqual([])
    expect(
      exportViolations(exportRule('contextBridge'), [file('src/renderer/x.ts', bridge)]),
    ).toHaveLength(1)
  })
})

describe('guarded methods', () => {
  it('lets the one named file call a method, and not another, however it is written', () => {
    const rule = methodRule('setWindowOpenHandler')
    const call = 'contents.setWindowOpenHandler(handler)'
    expect(methodViolations(rule, [file('src/main/security/navigation.ts', call)])).toEqual([])
    expect(whereOf(methodViolations(rule, [file('src/main/windows/popup.ts', call)]))).toEqual([
      'src/main/windows/popup.ts',
    ])
    expect(
      methodViolations(rule, [
        file('src/main/windows/popup.ts', "contents['setWindowOpenHandler'](h)"),
      ]),
    ).toHaveLength(1)
    expect(
      methodViolations(rule, [
        file('src/main/windows/popup.ts', 'const { setWindowOpenHandler } = contents'),
      ]),
    ).toHaveLength(1)
  })

  it('keeps setDisplayMediaRequestHandler to src/main/capture/display-media.ts', () => {
    const rule = methodRule('setDisplayMediaRequestHandler')
    const call = 'session.setDisplayMediaRequestHandler(handler)'
    expect(methodViolations(rule, [file('src/main/capture/display-media.ts', call)])).toEqual([])
    expect(methodViolations(rule, [file('src/main/capture/sources.ts', call)])).toHaveLength(1)
    expect(methodViolations(rule, [file('src/main/modules/display-media.ts', call)])).toHaveLength(
      1,
    )
  })

  it('keeps the permission handlers to src/main/security/permissions.ts', () => {
    const rule = methodRule('setPermissionRequestHandler')
    for (const method of rule.methods) {
      expect(
        methodViolations(rule, [file('src/main/security/permissions.ts', `s.${method}(h)`)]),
      ).toEqual([])
      expect(
        methodViolations(rule, [
          file('src/main/modules/security-permissions.ts', `s.${method}(h)`),
        ]),
      ).toHaveLength(1)
    }
  })

  it('allows loadFile and executeJavaScript nowhere', () => {
    expect(
      methodViolations(methodRule('loadFile'), [
        file('src/main/windows/popup.ts', 'win.loadFile(p)'),
      ]),
    ).toHaveLength(1)
    expect(
      methodViolations(methodRule('executeJavaScript'), [
        file('src/main/windows/popup.ts', 'win.webContents.executeJavaScript(c)'),
      ]),
    ).toHaveLength(1)
  })

  it('does not take a type that names a method for a read of it', () => {
    const rule = methodRule('setPermissionRequestHandler')
    const types =
      "type A = Parameters<Session['setPermissionRequestHandler']>[0]\ninterface B { setPermissionRequestHandler(h: unknown): void }"
    expect(methodViolations(rule, [file('src/main/anywhere.ts', types)])).toEqual([])
  })
})
