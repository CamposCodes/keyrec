import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { vi, type Mock, type MockInstance } from 'vitest'

// The `electron` module of the IPC contract suite (TEST-05). The suite runs the real router and the
// real handler files in plain Node, and an unmocked import of `electron` there tries to download the
// binary (docs/plan/AGENT-BRIEF.md). A test file installs this with
//
//     vi.mock('electron', async () => (await import('./helpers/electron')).electronModule)
//
// (a dynamic import inside the factory, because `vi.mock` is hoisted above the file's imports), and a
// domain fake reaches the very same object through `electronFake`.
//
// Two layers:
//
//  - `electronFake` holds what the handlers and the services behind them use today, with defaults
//    that mean "the OS said yes and nothing is there": no windows, no sources, every permission
//    granted, every dialog cancelled, every shell call a success. Every member is a `vi.fn`, and
//    `resetElectronFake()` puts each one back to its default.
//  - `electronModule` is what `electron` resolves to: `electronFake`, plus an inert stub for any other
//    export. A handler file that another task adds may import an Electron API that this file does not
//    list, and it must still load; the stub answers `undefined` to a call and to `new`, and nothing
//    else. A domain whose answer depends on such an API gives it behaviour in its fake file, with
//    `Object.assign(electronFake, { tray: ... })`.
//
// An import made from inside node_modules (electron-store) is not reached by `vi.mock`, because
// Vitest loads those natively. A test file that could pull one in sets ELECTRON_OVERRIDE_DIST_PATH
// before its imports (see ipc.contract.test.ts), which makes the `electron` package return a path.

export interface ElectronFake {
  readonly app: {
    isPackaged: boolean
    readonly commandLine: {
      readonly getSwitchValue: Mock<(name: string) => string>
      readonly hasSwitch: Mock<(name: string) => boolean>
      readonly appendSwitch: Mock<(name: string, value?: string) => void>
    }
    readonly getPath: Mock<(name: string) => string>
    readonly getName: Mock<() => string>
    readonly getVersion: Mock<() => string>
    readonly getLocale: Mock<() => string>
    readonly getPreferredSystemLanguages: Mock<() => string[]>
    readonly relaunch: Mock<() => void>
    readonly quit: Mock<() => void>
    readonly exit: Mock<(code?: number) => void>
    readonly on: Mock<(event: string, listener: unknown) => void>
  }
  readonly BrowserWindow: {
    readonly getAllWindows: Mock<() => unknown[]>
    readonly fromWebContents: Mock<(contents: unknown) => unknown>
  }
  readonly ipcMain: {
    readonly handle: Mock<(channel: string, listener: unknown) => void>
    readonly removeHandler: Mock<(channel: string) => void>
  }
  readonly desktopCapturer: {
    readonly getSources: Mock<(options: unknown) => Promise<unknown[]>>
  }
  readonly shell: {
    readonly openExternal: Mock<(url: string) => Promise<void>>
    /** Resolves with '' for a success, as Electron does. */
    readonly openPath: Mock<(path: string) => Promise<string>>
    readonly showItemInFolder: Mock<(path: string) => void>
    readonly trashItem: Mock<(path: string) => Promise<void>>
  }
  readonly systemPreferences: {
    readonly getMediaAccessStatus: Mock<(kind: string) => string>
    readonly askForMediaAccess: Mock<(kind: string) => Promise<boolean>>
  }
  readonly clipboard: {
    readonly writeText: Mock<(text: string) => void>
    readonly readText: Mock<() => string>
  }
  readonly dialog: {
    readonly showOpenDialog: Mock<
      (options: unknown) => Promise<{ canceled: boolean; filePaths: string[] }>
    >
    readonly showSaveDialog: Mock<
      (options: unknown) => Promise<{ canceled: boolean; filePath?: string }>
    >
    readonly showMessageBox: Mock<(options: unknown) => Promise<{ response: number }>>
    readonly showErrorBox: Mock<(title: string, content: string) => void>
  }
}

function createElectronFake(): ElectronFake {
  return {
    app: {
      isPackaged: false,
      commandLine: {
        getSwitchValue: vi.fn<(name: string) => string>(() => ''),
        hasSwitch: vi.fn<(name: string) => boolean>(() => false),
        appendSwitch: vi.fn<(name: string, value?: string) => void>(() => undefined),
      },
      // A name inside the temporary folder: nothing is created there, a path is all a caller reads.
      getPath: vi.fn<(name: string) => string>((name) =>
        join(tmpdir(), 'keyrec-contract-suite', name),
      ),
      getName: vi.fn<() => string>(() => 'KEYREC'),
      getVersion: vi.fn<() => string>(() => '0.0.0-contract'),
      getLocale: vi.fn<() => string>(() => 'en-US'),
      getPreferredSystemLanguages: vi.fn<() => string[]>(() => ['en-US']),
      relaunch: vi.fn<() => void>(() => undefined),
      quit: vi.fn<() => void>(() => undefined),
      exit: vi.fn<(code?: number) => void>(() => undefined),
      on: vi.fn<(event: string, listener: unknown) => void>(() => undefined),
    },
    BrowserWindow: {
      getAllWindows: vi.fn<() => unknown[]>(() => []),
      fromWebContents: vi.fn<(contents: unknown) => unknown>(() => null),
    },
    ipcMain: {
      handle: vi.fn<(channel: string, listener: unknown) => void>(() => undefined),
      removeHandler: vi.fn<(channel: string) => void>(() => undefined),
    },
    desktopCapturer: {
      getSources: vi.fn<(options: unknown) => Promise<unknown[]>>(() => Promise.resolve([])),
    },
    shell: {
      openExternal: vi.fn<(url: string) => Promise<void>>(() => Promise.resolve()),
      openPath: vi.fn<(path: string) => Promise<string>>(() => Promise.resolve('')),
      showItemInFolder: vi.fn<(path: string) => void>(() => undefined),
      trashItem: vi.fn<(path: string) => Promise<void>>(() => Promise.resolve()),
    },
    systemPreferences: {
      getMediaAccessStatus: vi.fn<(kind: string) => string>(() => 'granted'),
      askForMediaAccess: vi.fn<(kind: string) => Promise<boolean>>(() => Promise.resolve(true)),
    },
    clipboard: {
      writeText: vi.fn<(text: string) => void>(() => undefined),
      readText: vi.fn<() => string>(() => ''),
    },
    dialog: {
      showOpenDialog: vi.fn<
        (options: unknown) => Promise<{ canceled: boolean; filePaths: string[] }>
      >(() => Promise.resolve({ canceled: true, filePaths: [] })),
      showSaveDialog: vi.fn<
        (options: unknown) => Promise<{ canceled: boolean; filePath?: string }>
      >(() => Promise.resolve({ canceled: true })),
      showMessageBox: vi.fn<(options: unknown) => Promise<{ response: number }>>(() =>
        Promise.resolve({ response: 0 }),
      ),
      showErrorBox: vi.fn<(title: string, content: string) => void>(() => undefined),
    },
  }
}

/** The fake that the domain fakes and the tests read and set. */
export const electronFake: ElectronFake = createElectronFake()

/** Every `vi.fn` under `value`, however deep. */
function* mocksIn(value: unknown): Generator<MockInstance> {
  if (vi.isMockFunction(value)) {
    yield value
  } else if (typeof value === 'object' && value !== null) {
    for (const member of Object.values(value)) yield* mocksIn(member)
  }
}

/**
 * Puts every member of the fake back to what `createElectronFake` made: the recorded calls and any
 * implementation a scenario set are gone. Members that a domain fake added with `Object.assign` are
 * reset too when they are mocks. Call it from the teardown of a scenario that changed the fake.
 */
export function resetElectronFake(): void {
  for (const mock of mocksIn(electronFake)) mock.mockReset()
  electronFake.app.isPackaged = false
}

// ---------------------------------------------------------------------------------------------
// The module
// ---------------------------------------------------------------------------------------------

// What a module namespace must answer as itself: `await import('electron')` reads `then`, and the
// interop helpers read `__esModule` and `default`. Making any of them an inert stub would turn the
// module into something that is awaited forever, or that is taken for a CommonJS default.
const OWN_ONLY = new Set<PropertyKey>(['then', '__esModule', 'default'])

/**
 * An inert stand-in for an Electron export that nothing here lists: any property is another stub, a
 * call answers `undefined`, and `new` gives another stub. It records nothing; a test that cares sets
 * a real fake.
 */
function inertStub(): unknown {
  const children = new Map<string, unknown>()
  const target = function inert(): void {
    // Deliberately empty.
  }
  return new Proxy(target, {
    get(_target, property) {
      if (typeof property === 'symbol' || property === 'then') return undefined
      let child = children.get(property)
      if (child === undefined) {
        child = inertStub()
        children.set(property, child)
      }
      return child
    },
    apply: () => undefined,
    construct: () => inertStub() as object,
  })
}

/** What `vi.mock('electron')` returns: the fake, and an inert stub for every other name. */
export const electronModule: Record<string, unknown> = new Proxy(
  electronFake as unknown as Record<string, unknown>,
  {
    has(target, property) {
      return (
        Reflect.has(target, property) || (typeof property === 'string' && !OWN_ONLY.has(property))
      )
    },
    get(target, property, receiver) {
      if (Reflect.has(target, property) || OWN_ONLY.has(property) || typeof property === 'symbol') {
        return Reflect.get(target, property, receiver) as unknown
      }
      const stub = inertStub()
      Reflect.set(target, property, stub)
      return stub
    },
  },
)
