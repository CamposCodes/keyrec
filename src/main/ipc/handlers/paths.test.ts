import { beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  dialog: { showOpenDialog: vi.fn() },
  webContents: { fromId: vi.fn(() => undefined) },
  BrowserWindow: { fromWebContents: vi.fn(() => null) },
}))
vi.mock('electron', () => electron)

const paths = {
  outputDir: vi.fn(() => '/home/ana/Videos/KEYREC'),
  checkOutputFolder: vi.fn((folder: string) => Promise.resolve(folder)),
  openOutputDir: vi.fn(() => Promise.resolve(true)),
}
const settings = { storage: { outputDir: null as string | null } }
const settingsService = {
  get: vi.fn(() => settings),
  set: vi.fn((patch: { storage: { outputDir: string } }) => {
    settings.storage.outputDir = patch.storage.outputDir
    paths.outputDir.mockReturnValue(patch.storage.outputDir)
    return settings
  }),
}
vi.mock('../../services/paths', () => ({ getPathsService: () => paths }))
vi.mock('../../services/settings', () => ({ getSettingsService: () => settingsService }))

const { default: handlers } = await import('./paths')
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

describe('paths handlers', () => {
  beforeEach(() => {
    settings.storage.outputDir = null
    paths.outputDir.mockReturnValue('/home/ana/Videos/KEYREC')
    vi.clearAllMocks()
  })

  it('answers the output folder and whether it is the default', () => {
    expect(call('paths.outputDir')).toEqual({ path: '/home/ana/Videos/KEYREC', isDefault: true })
  })

  it('changes nothing when the dialog is closed', async () => {
    electron.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] })
    await expect(call('paths.chooseOutputDir')).resolves.toMatchObject({ changed: false })
    expect(settingsService.set).not.toHaveBeenCalled()
  })

  it('checks the picked folder and writes the setting itself', async () => {
    electron.dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: ['/mnt/work'],
    })
    await expect(call('paths.chooseOutputDir')).resolves.toEqual({
      changed: true,
      outputDir: { path: '/mnt/work', isDefault: false },
    })
    expect(paths.checkOutputFolder).toHaveBeenCalledWith('/mnt/work')
    expect(settingsService.set).toHaveBeenCalledWith({ storage: { outputDir: '/mnt/work' } })
  })

  it('a refused folder changes nothing', async () => {
    electron.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['/'] })
    paths.checkOutputFolder.mockRejectedValueOnce(new Error('STO_E_PATH_INVALID'))
    await expect(call('paths.chooseOutputDir')).rejects.toThrow('STO_E_PATH_INVALID')
    expect(settingsService.set).not.toHaveBeenCalled()
  })

  it('opens the output folder through PathsService, the one caller of shell.openPath', async () => {
    await call('paths.openOutputDir')
    expect(paths.openOutputDir).toHaveBeenCalledOnce()
  })

  it('answers STO_E_FILE_MISSING when the system cannot open the folder', async () => {
    paths.openOutputDir.mockResolvedValueOnce(false)
    await expect(call('paths.openOutputDir')).rejects.toMatchObject({ code: 'STO_E_FILE_MISSING' })
  })
})
