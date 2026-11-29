import { describe, expect, it, vi } from 'vitest'
import { CallLog } from '../../../src/main/testing/log'
import {
  SHELL_METHODS,
  installShellSeam,
  type ShellLike,
} from '../../../src/main/testing/seams/shell'

/** A `shell` whose methods would really open a browser or a file manager. */
function realShell() {
  return {
    openExternal: vi.fn<ShellLike['openExternal']>(() =>
      Promise.reject(new Error('a browser was started')),
    ),
    openPath: vi.fn<ShellLike['openPath']>(() => Promise.reject(new Error('a file was opened'))),
    showItemInFolder: vi.fn<ShellLike['showItemInFolder']>(() => {
      throw new Error('a file manager was opened')
    }),
    trashItem: vi.fn<ShellLike['trashItem']>(() =>
      Promise.reject(new Error('a file was moved to the recycle bin')),
    ),
  } satisfies ShellLike
}

describe('installShellSeam', () => {
  it('records openExternal and does not run it', async () => {
    const shell = realShell()
    const original = shell.openExternal
    const { handle } = installShellSeam(shell, new CallLog())
    await expect(
      shell.openExternal('https://github.com/CamposCodes/keyrec'),
    ).resolves.toBeUndefined()
    expect(original).not.toHaveBeenCalled()
    expect(handle.calls()).toMatchObject([
      { method: 'openExternal', args: ['https://github.com/CamposCodes/keyrec'] },
    ])
  })

  it('records the deep links that the permission service opens, with their options', async () => {
    const shell = realShell()
    const { handle } = installShellSeam(shell, new CallLog())
    await shell.openExternal(
      'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
      {
        activate: true,
      },
    )
    expect(handle.last('openExternal')?.args).toEqual([
      'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
      { activate: true },
    ])
  })

  it('answers openPath with an empty string, which is what Electron says when there is no error', async () => {
    const shell = realShell()
    const { handle } = installShellSeam(shell, new CallLog())
    await expect(shell.openPath('/recordings/a/video.webm')).resolves.toBe('')
    expect(handle.calls('openPath')[0]?.args).toEqual(['/recordings/a/video.webm'])
  })

  it('records showItemInFolder and trashItem without touching the disk', async () => {
    const shell = realShell()
    const { handle } = installShellSeam(shell, new CallLog())
    expect(() => {
      shell.showItemInFolder('/recordings/a/video.webm')
    }).not.toThrow()
    await expect(shell.trashItem('/recordings/a.partial')).resolves.toBeUndefined()
    expect(handle.calls().map((call) => [call.method, call.args])).toEqual([
      ['showItemInFolder', ['/recordings/a/video.webm']],
      ['trashItem', ['/recordings/a.partial']],
    ])
  })

  it('numbers the calls and keeps one kind apart', async () => {
    const shell = realShell()
    const { handle } = installShellSeam(shell, new CallLog())
    await shell.openExternal('https://a.test')
    await shell.openPath('/p')
    await shell.openExternal('https://b.test')
    expect(handle.calls().map((call) => call.seq)).toEqual([1, 2, 3])
    expect(handle.calls('openExternal').map((call) => call.args[0])).toEqual([
      'https://a.test',
      'https://b.test',
    ])
    expect(handle.last('openExternal')?.args[0]).toBe('https://b.test')
    expect(handle.last('trashItem')).toBeNull()
  })

  it('clears the calls', async () => {
    const shell = realShell()
    const { handle } = installShellSeam(shell, new CallLog())
    await shell.openPath('/p')
    handle.clear()
    expect(handle.calls()).toEqual([])
  })

  it('does not take notes of another seam in the same log', async () => {
    const shell = realShell()
    const log = new CallLog()
    const { handle } = installShellSeam(shell, log)
    log.record('dialogs', 'showSaveDialog')
    await shell.openPath('/p')
    expect(handle.calls()).toHaveLength(1)
  })

  it('covers every method of the shell that leaves the app', () => {
    expect(SHELL_METHODS).toEqual(['openExternal', 'openPath', 'showItemInFolder', 'trashItem'])
  })

  it('puts the real methods back', () => {
    const shell = realShell()
    const before = SHELL_METHODS.map((method) => shell[method])
    const { dispose } = installShellSeam(shell, new CallLog())
    expect(SHELL_METHODS.map((method) => shell[method])).not.toEqual(before)
    dispose()
    expect(SHELL_METHODS.map((method) => shell[method])).toEqual(before)
  })
})
