import { beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  app: { getPath: vi.fn((name: string) => `/home/ana/${name}`) },
  dialog: { showOpenDialog: vi.fn() },
  webContents: { fromId: vi.fn((): unknown => ({ id: 1 })) },
  BrowserWindow: { fromWebContents: vi.fn((): unknown => ({ id: 'popup' })) },
}))
vi.mock('electron', () => electron)

const controller = vi.hoisted(() => ({
  start: vi.fn((file: string) => Promise.resolve(file.length > 0 ? 'started' : 'refused')),
  cancel: vi.fn(),
  current: vi.fn((): unknown => null),
}))
const module = vi.hoisted(() => ({ ready: true }))
vi.mock('../../modules/video-import', () => ({
  getVideoImportController: () => (module.ready ? controller : undefined),
}))

const { default: handlers } = await import('./video-import')
const { importDialogOptions } = await import('../../import/dialog')
type Handler = (
  payload: undefined,
  ctx: { senderId: number; channel: string; senderUrl: string },
) => unknown
const call = (name: string) =>
  (handlers.handlers as unknown as Record<string, Handler | undefined>)[name]?.(undefined, {
    senderId: 1,
    channel: name,
    senderUrl: '',
  })

describe('videoImport handlers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    module.ready = true
  })

  it('shows the file dialog in main, over the pop-up: one video, from the Videos folder', async () => {
    electron.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] })
    await expect(call('videoImport.chooseFile')).resolves.toEqual({ result: 'cancelled' })
    expect(electron.dialog.showOpenDialog).toHaveBeenCalledWith(
      { id: 'popup' },
      {
        title: 'Import a video to transcribe',
        buttonLabel: 'Import',
        defaultPath: '/home/ana/videos',
        properties: ['openFile', 'dontAddToRecent'],
        filters: [
          {
            name: 'Videos (MP4, MOV, MKV, WebM)',
            extensions: ['mp4', 'm4v', 'mov', 'mkv', 'webm'],
          },
        ],
      },
    )
    expect(importDialogOptions().properties).not.toContain('multiSelections')
    expect(controller.start).not.toHaveBeenCalled()
  })

  it('hands the chosen file to the import, and gives the page only the result', async () => {
    electron.dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: ['/home/ana/Desktop/aula.mp4'],
    })
    controller.start.mockResolvedValueOnce('refused')
    await expect(call('videoImport.chooseFile')).resolves.toEqual({ result: 'refused' })
    expect(controller.start).toHaveBeenCalledWith('/home/ana/Desktop/aula.mp4')
  })

  it('shows the dialog alone when the sender has no window', async () => {
    electron.webContents.fromId.mockReturnValueOnce(undefined)
    electron.dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: ['/home/ana/a.mkv'],
    })
    await expect(call('videoImport.chooseFile')).resolves.toEqual({ result: 'started' })
    expect(electron.dialog.showOpenDialog.mock.calls[0]).toHaveLength(1)
  })

  it('shows no dialog before the import has started', async () => {
    module.ready = false
    await expect(call('videoImport.chooseFile')).resolves.toEqual({ result: 'cancelled' })
    expect(electron.dialog.showOpenDialog).not.toHaveBeenCalled()
    expect(call('videoImport.current')).toBeNull()
    expect(() => call('videoImport.cancel')).not.toThrow()
  })

  it('cancels and answers the current progress', () => {
    call('videoImport.cancel')
    expect(controller.cancel).toHaveBeenCalledOnce()
    const progress = { importId: 'i', stage: 'copying' }
    controller.current.mockReturnValueOnce(progress)
    expect(call('videoImport.current')).toBe(progress)
  })
})
