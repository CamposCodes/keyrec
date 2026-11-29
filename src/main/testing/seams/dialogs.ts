import { mkdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { TEST_SEAM_MARKER } from '../marker'
import type { CallLog } from '../log'
import { Patches } from '../patch'

// The `dialogs` seam (docs/plan/05-test-strategy.md, section 5.2): no native dialog ever opens in a
// test run. `dialog.showSaveDialog`, `showOpenDialog`, `showMessageBox` (and their `Sync` forms) and
// `showErrorBox` are answered at once, and recorded:
//
//   save     a file in the test folder (`dialogs.dir`) named after `defaultPath`, so an export lands
//            where the test can read it ("export dialog writes file to chosen dir", EX-05)
//   open     `[dir]`, or the paths of the config. A folder picker gets the test folder.
//   message  button 0, unchecked (the button a dialog marks as its default is usually the first)
//
// A test steers one dialog with `next`: `__keyrecTest.dialogs.next('showSaveDialog', { canceled:
// true })` answers the next save dialog that way and then goes back to the default. The folder is
// inside the profile of the run (`<userData>/test-dialogs`) unless the config names another.

export const DIALOG_METHODS = [
  'showSaveDialog',
  'showSaveDialogSync',
  'showOpenDialog',
  'showOpenDialogSync',
  'showMessageBox',
  'showMessageBoxSync',
  'showErrorBox',
] as const
export type DialogMethod = (typeof DIALOG_METHODS)[number]

/** The part of Electron's `dialog` that the seam replaces. */
export interface DialogLike {
  showSaveDialog(...args: unknown[]): Promise<unknown>
  showSaveDialogSync(...args: unknown[]): unknown
  showOpenDialog(...args: unknown[]): Promise<unknown>
  showOpenDialogSync(...args: unknown[]): unknown
  showMessageBox(...args: unknown[]): Promise<unknown>
  showMessageBoxSync(...args: unknown[]): unknown
  showErrorBox(title: string, content: string): void
}

export interface DialogsOptions {
  readonly dir: string
  readonly save: { readonly cancel: boolean }
  readonly open: { readonly cancel: boolean; readonly paths: readonly string[] | undefined }
  readonly message: { readonly response: number; readonly checkboxChecked: boolean }
}

/** What `next` can say. Only the fields a test names are changed. */
export interface DialogAnswer {
  readonly canceled?: boolean
  readonly filePath?: string
  readonly filePaths?: string[]
  readonly response?: number
  readonly checkboxChecked?: boolean
}

export interface DialogCall {
  readonly seq: number
  readonly method: DialogMethod
  /** The options the app passed (the window is left out). */
  readonly options: unknown
  /** What the dialog answered. */
  readonly answer: unknown
  readonly at: number
}

export interface DialogsHandle {
  readonly tag: string
  /** The folder that save dialogs answer with a file in. */
  readonly dir: string
  calls(method?: DialogMethod): DialogCall[]
  /** Answers the next call of `method` with `answer` (several calls queue up). */
  next(method: DialogMethod, answer: DialogAnswer): void
  clear(): void
}

export interface InstalledDialogs {
  readonly handle: DialogsHandle
  dispose(): void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** `showXDialog(window, options)` or `showXDialog(options)`: the options either way. */
export function optionsOf(args: readonly unknown[]): Record<string, unknown> {
  const [first, second] = args
  if (args.length >= 2 && isRecord(second)) return second
  return isRecord(first) ? first : {}
}

/** The file name a save dialog proposes: that of `defaultPath`, or a name from the first filter. */
export function proposedName(options: Record<string, unknown>): string {
  const proposed = options['defaultPath']
  if (typeof proposed === 'string' && proposed !== '') {
    const name = basename(proposed.replaceAll('\\', '/'))
    if (name !== '') return name
  }
  const filters = options['filters']
  if (Array.isArray(filters)) {
    const first: unknown = filters[0]
    const extensions = isRecord(first) ? first['extensions'] : undefined
    const extension: unknown = Array.isArray(extensions) ? extensions[0] : undefined
    if (typeof extension === 'string' && extension !== '' && extension !== '*') {
      return `untitled.${extension}`
    }
  }
  return 'untitled'
}

export function installDialogsSeam(
  dialog: DialogLike,
  options: DialogsOptions,
  log: CallLog,
): InstalledDialogs {
  mkdirSync(options.dir, { recursive: true })
  const patches = new Patches()
  const queued = new Map<DialogMethod, DialogAnswer[]>()

  const takeAnswer = (method: DialogMethod): DialogAnswer | undefined => {
    const queue = queued.get(method)
    return queue?.shift()
  }

  // One function answers a family (save, open, message) and each method adapts the result.
  const save = (method: DialogMethod, args: unknown[]): { canceled: boolean; filePath: string } => {
    const asked = optionsOf(args)
    const steer = takeAnswer(method)
    const canceled = steer?.canceled ?? options.save.cancel
    const filePath = canceled ? '' : (steer?.filePath ?? join(options.dir, proposedName(asked)))
    log.record('dialogs', method, { options: asked, answer: { canceled, filePath } })
    return { canceled, filePath }
  }
  const open = (
    method: DialogMethod,
    args: unknown[],
  ): { canceled: boolean; filePaths: string[] } => {
    const asked = optionsOf(args)
    const steer = takeAnswer(method)
    const canceled = steer?.canceled ?? options.open.cancel
    const filePaths = canceled
      ? []
      : (steer?.filePaths ?? [...(options.open.paths ?? [options.dir])])
    log.record('dialogs', method, { options: asked, answer: { canceled, filePaths } })
    return { canceled, filePaths }
  }
  const message = (
    method: DialogMethod,
    args: unknown[],
  ): { response: number; checkboxChecked: boolean } => {
    const asked = optionsOf(args)
    const steer = takeAnswer(method)
    const answer = {
      response: steer?.response ?? options.message.response,
      checkboxChecked: steer?.checkboxChecked ?? options.message.checkboxChecked,
    }
    log.record('dialogs', method, { options: asked, answer })
    return answer
  }

  patches.replace(dialog, 'showSaveDialog', (...args: unknown[]) =>
    Promise.resolve(save('showSaveDialog', args)),
  )
  patches.replace(dialog, 'showSaveDialogSync', (...args: unknown[]) => {
    return save('showSaveDialogSync', args).filePath
  })
  patches.replace(dialog, 'showOpenDialog', (...args: unknown[]) =>
    Promise.resolve(open('showOpenDialog', args)),
  )
  patches.replace(dialog, 'showOpenDialogSync', (...args: unknown[]) => {
    const answer = open('showOpenDialogSync', args)
    return answer.canceled ? undefined : answer.filePaths
  })
  patches.replace(dialog, 'showMessageBox', (...args: unknown[]) =>
    Promise.resolve(message('showMessageBox', args)),
  )
  patches.replace(dialog, 'showMessageBoxSync', (...args: unknown[]) => {
    return message('showMessageBoxSync', args).response
  })
  patches.replace(dialog, 'showErrorBox', (title: string, content: string) => {
    log.record('dialogs', 'showErrorBox', { options: { title, content }, answer: null })
  })

  const calls = (method?: DialogMethod): DialogCall[] =>
    log
      .list({ seam: 'dialogs', ...(method === undefined ? {} : { name: method }) })
      .map((entry) => {
        const data = entry.data as { options: unknown; answer: unknown }
        return {
          seq: entry.seq,
          method: entry.name as DialogMethod,
          options: data.options,
          answer: data.answer,
          at: entry.at,
        }
      })

  return {
    handle: {
      tag: `${TEST_SEAM_MARKER}:dialogs`,
      dir: options.dir,
      calls,
      next(method, answer) {
        const queue = queued.get(method) ?? []
        queue.push(answer)
        queued.set(method, queue)
      },
      clear() {
        log.clear('dialogs')
        queued.clear()
      },
    },
    dispose: () => {
      patches.restoreAll()
    },
  }
}
