import { TEST_SEAM_MARKER } from '../marker'
import type { CallLog } from '../log'
import { Patches } from '../patch'

// The `shell` seam (docs/plan/05-test-strategy.md, section 5.2): `shell.openExternal`, `openPath`,
// `showItemInFolder` and `trashItem` are recorded and not executed, so a test run never starts a
// browser, a file manager or an editor, and never moves a person's file to the recycle bin. A test
// reads the calls with `__keyrecTest.shell.calls()` and asserts the URL or the path.
//
// `openExternal` and `openPath` resolve as they do on success (`undefined`, and `''`, which is what
// `shell.openPath` answers when there is no error). Code that must be tested against a failure can
// replace the method itself with `app.evaluate`, as tests/e2e/security/navigation.spec.ts does.

/** The part of Electron's `shell` that the seam replaces. */
export interface ShellLike {
  openExternal(url: string, options?: unknown): Promise<void>
  openPath(path: string): Promise<string>
  showItemInFolder(fullPath: string): void
  trashItem(path: string): Promise<void>
}

export const SHELL_METHODS = ['openExternal', 'openPath', 'showItemInFolder', 'trashItem'] as const
export type ShellMethod = (typeof SHELL_METHODS)[number]

export interface ShellCall {
  readonly seq: number
  readonly method: ShellMethod
  readonly args: unknown[]
  readonly at: number
}

export interface ShellHandle {
  readonly tag: string
  /** Every recorded call, oldest first. `method` keeps one kind. */
  calls(method?: ShellMethod): ShellCall[]
  /** The newest call of a method, or `null`. */
  last(method: ShellMethod): ShellCall | null
  clear(): void
}

export interface InstalledShell {
  readonly handle: ShellHandle
  dispose(): void
}

export function installShellSeam(shell: ShellLike, log: CallLog): InstalledShell {
  const patches = new Patches()

  const record = (method: ShellMethod, args: unknown[]): void => {
    log.record('shell', method, { args })
  }

  patches.replace(shell, 'openExternal', (url: string, options?: unknown) => {
    record('openExternal', options === undefined ? [url] : [url, options])
    return Promise.resolve()
  })
  patches.replace(shell, 'openPath', (path: string) => {
    record('openPath', [path])
    return Promise.resolve('')
  })
  patches.replace(shell, 'showItemInFolder', (fullPath: string) => {
    record('showItemInFolder', [fullPath])
  })
  patches.replace(shell, 'trashItem', (path: string) => {
    record('trashItem', [path])
    return Promise.resolve()
  })

  const calls = (method?: ShellMethod): ShellCall[] =>
    log.list({ seam: 'shell', ...(method === undefined ? {} : { name: method }) }).map((entry) => ({
      seq: entry.seq,
      method: entry.name as ShellMethod,
      args: (entry.data as { args: unknown[] }).args,
      at: entry.at,
    }))

  return {
    handle: {
      tag: `${TEST_SEAM_MARKER}:shell`,
      calls,
      last: (method) => calls(method).at(-1) ?? null,
      clear: () => {
        log.clear('shell')
      },
    },
    dispose: () => {
      patches.restoreAll()
    },
  }
}
