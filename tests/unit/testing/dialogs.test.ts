import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CallLog } from '../../../src/main/testing/log'
import {
  DIALOG_METHODS,
  installDialogsSeam,
  optionsOf,
  proposedName,
  type DialogLike,
  type DialogsOptions,
} from '../../../src/main/testing/seams/dialogs'

let work: string
beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), 'keyrec-test02-dialogs-'))
})
afterEach(async () => {
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

/** A `dialog` whose every method would block on a native window, which is what a test must never do. */
function realDialog(): DialogLike {
  const blocked = (): never => {
    throw new Error('a native dialog was opened')
  }
  return {
    showSaveDialog: blocked,
    showSaveDialogSync: blocked,
    showOpenDialog: blocked,
    showOpenDialogSync: blocked,
    showMessageBox: blocked,
    showMessageBoxSync: blocked,
    showErrorBox: blocked,
  }
}

function defaults(dir: string): DialogsOptions {
  return {
    dir,
    save: { cancel: false },
    open: { cancel: false, paths: undefined },
    message: { response: 0, checkboxChecked: false },
  }
}

describe('optionsOf', () => {
  it('takes the options of `show...Dialog(options)` and of `show...Dialog(window, options)`', () => {
    const options = { title: 'Save' }
    expect(optionsOf([options])).toBe(options)
    expect(optionsOf([{ webContents: {} }, options])).toBe(options)
    expect(optionsOf([])).toEqual({})
    expect(optionsOf(['title'])).toEqual({})
  })
})

describe('proposedName', () => {
  it('uses the file name of defaultPath, whichever separators it has', () => {
    expect(proposedName({ defaultPath: '/home/me/Videos/take.srt' })).toBe('take.srt')
    expect(proposedName({ defaultPath: 'C:\\Users\\me\\take.vtt' })).toBe('take.vtt')
    expect(proposedName({ defaultPath: 'plain.txt' })).toBe('plain.txt')
  })

  it('falls back to the extension of the first filter, then to `untitled`', () => {
    expect(proposedName({ filters: [{ name: 'SRT', extensions: ['srt'] }] })).toBe('untitled.srt')
    expect(proposedName({ filters: [{ name: 'All', extensions: ['*'] }] })).toBe('untitled')
    expect(proposedName({ defaultPath: '', filters: [] })).toBe('untitled')
    expect(proposedName({})).toBe('untitled')
  })
})

describe('installDialogsSeam', () => {
  it('creates the folder that save dialogs answer in', () => {
    const dir = join(work, 'nested', 'dialogs')
    installDialogsSeam(realDialog(), defaults(dir), new CallLog())
    expect(existsSync(dir)).toBe(true)
  })

  it('answers a save dialog with a file named after defaultPath, inside the test folder', async () => {
    const dialog = realDialog()
    const log = new CallLog()
    const { handle } = installDialogsSeam(dialog, defaults(work), log)
    const answer = await dialog.showSaveDialog({
      defaultPath: '/somewhere/else/talk.srt',
      title: 'Export',
    })
    expect(answer).toEqual({ canceled: false, filePath: join(work, 'talk.srt') })
    expect(handle.calls('showSaveDialog')[0]).toMatchObject({
      method: 'showSaveDialog',
      options: { defaultPath: '/somewhere/else/talk.srt', title: 'Export' },
      answer: { canceled: false, filePath: join(work, 'talk.srt') },
    })
  })

  it('takes the options from the second argument when the first is a window', async () => {
    const dialog = realDialog()
    installDialogsSeam(dialog, defaults(work), new CallLog())
    const window = { webContents: { id: 1 } }
    expect(await dialog.showSaveDialog(window, { defaultPath: 'a.txt' })).toEqual({
      canceled: false,
      filePath: join(work, 'a.txt'),
    })
  })

  it('answers the synchronous forms in their own shapes', () => {
    const dialog = realDialog()
    installDialogsSeam(dialog, defaults(work), new CallLog())
    expect(dialog.showSaveDialogSync({ defaultPath: 'b.md' })).toBe(join(work, 'b.md'))
    expect(dialog.showOpenDialogSync({ properties: ['openDirectory'] })).toEqual([work])
    expect(dialog.showMessageBoxSync({ message: 'Sure?' })).toBe(0)
  })

  it('answers an open dialog with the test folder, or with the paths of the config', async () => {
    const dialog = realDialog()
    installDialogsSeam(dialog, defaults(work), new CallLog())
    expect(await dialog.showOpenDialog({ properties: ['openDirectory'] })).toEqual({
      canceled: false,
      filePaths: [work],
    })

    const other = realDialog()
    installDialogsSeam(
      other,
      { ...defaults(work), open: { cancel: false, paths: ['/a/b.wav', '/a/c.wav'] } },
      new CallLog(),
    )
    expect(await other.showOpenDialog({})).toEqual({
      canceled: false,
      filePaths: ['/a/b.wav', '/a/c.wav'],
    })
  })

  it('answers a message box with button 0 and the box unchecked, unless told otherwise', async () => {
    const dialog = realDialog()
    installDialogsSeam(dialog, defaults(work), new CallLog())
    expect(
      await dialog.showMessageBox({
        message: 'Recover the recording?',
        buttons: ['Recover', 'Discard'],
      }),
    ).toEqual({
      response: 0,
      checkboxChecked: false,
    })

    const other = realDialog()
    installDialogsSeam(
      other,
      { ...defaults(work), message: { response: 1, checkboxChecked: true } },
      new CallLog(),
    )
    expect(await other.showMessageBox({})).toEqual({ response: 1, checkboxChecked: true })
  })

  it('cancels when the config says so, in both the promise and the synchronous form', async () => {
    const dialog = realDialog()
    installDialogsSeam(
      dialog,
      { ...defaults(work), save: { cancel: true }, open: { cancel: true, paths: undefined } },
      new CallLog(),
    )
    expect(await dialog.showSaveDialog({ defaultPath: 'x.txt' })).toEqual({
      canceled: true,
      filePath: '',
    })
    expect(dialog.showSaveDialogSync({ defaultPath: 'x.txt' })).toBe('')
    expect(await dialog.showOpenDialog({})).toEqual({ canceled: true, filePaths: [] })
    expect(dialog.showOpenDialogSync({})).toBeUndefined()
  })

  it('answers one call as `next` says and then goes back to the default', async () => {
    const dialog = realDialog()
    const { handle } = installDialogsSeam(dialog, defaults(work), new CallLog())
    handle.next('showSaveDialog', { canceled: true })
    handle.next('showSaveDialog', { filePath: '/chosen/by/the/test.srt' })
    expect(await dialog.showSaveDialog({ defaultPath: 'a.srt' })).toEqual({
      canceled: true,
      filePath: '',
    })
    expect(await dialog.showSaveDialog({ defaultPath: 'a.srt' })).toEqual({
      canceled: false,
      filePath: '/chosen/by/the/test.srt',
    })
    expect(await dialog.showSaveDialog({ defaultPath: 'a.srt' })).toEqual({
      canceled: false,
      filePath: join(work, 'a.srt'),
    })
  })

  it('steers a message box button and an open dialog', async () => {
    const dialog = realDialog()
    const { handle } = installDialogsSeam(dialog, defaults(work), new CallLog())
    handle.next('showMessageBox', { response: 2, checkboxChecked: true })
    handle.next('showOpenDialog', { filePaths: ['/x/y.wav'] })
    expect(await dialog.showMessageBox({})).toEqual({ response: 2, checkboxChecked: true })
    expect(await dialog.showOpenDialog({})).toEqual({ canceled: false, filePaths: ['/x/y.wav'] })
  })

  it('records an error box and shows nothing', () => {
    const dialog = realDialog()
    const { handle } = installDialogsSeam(dialog, defaults(work), new CallLog())
    dialog.showErrorBox('KEYREC could not start', 'out of luck')
    expect(handle.calls('showErrorBox')[0]?.options).toEqual({
      title: 'KEYREC could not start',
      content: 'out of luck',
    })
  })

  it('records every call in order, and clears them', async () => {
    const dialog = realDialog()
    const { handle } = installDialogsSeam(dialog, defaults(work), new CallLog())
    await dialog.showMessageBox({})
    await dialog.showSaveDialog({})
    expect(handle.calls().map((call) => call.method)).toEqual(['showMessageBox', 'showSaveDialog'])
    handle.clear()
    expect(handle.calls()).toEqual([])
    expect(handle.dir).toBe(work)
  })

  it('does not record the window, only the options', async () => {
    const dialog = realDialog()
    const { handle } = installDialogsSeam(dialog, defaults(work), new CallLog())
    await dialog.showSaveDialog({ webContents: { huge: 'object' } }, { title: 'T' })
    expect(JSON.stringify(handle.calls()[0]?.options)).toBe('{"title":"T"}')
  })

  it('covers every method of the dialog that opens a window', () => {
    const dialog = realDialog()
    installDialogsSeam(dialog, defaults(work), new CallLog())
    for (const method of DIALOG_METHODS) expect(() => dialog[method]('t', 'c')).not.toThrow()
  })

  it('puts every method back', () => {
    const dialog = realDialog()
    const before = DIALOG_METHODS.map((method) => dialog[method])
    const { dispose } = installDialogsSeam(dialog, defaults(work), new CallLog())
    expect(DIALOG_METHODS.map((method) => dialog[method])).not.toEqual(before)
    dispose()
    expect(DIALOG_METHODS.map((method) => dialog[method])).toEqual(before)
    expect(vi.isMockFunction(dialog.showSaveDialog)).toBe(false)
  })
})
