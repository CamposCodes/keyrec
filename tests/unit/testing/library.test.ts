import { describe, expect, it, vi } from 'vitest'
import { CallLog } from '../../../src/main/testing/log'
import { installLibrarySeam, type LibraryLike } from '../../../src/main/testing/seams/library'

describe('the library seam', () => {
  it('adds a recording through the library service, answers its id and records the call', () => {
    const createRecording = vi.fn(() => ({ id: 'r-1' }))
    const log = new CallLog()
    const { handle } = installLibrarySeam({ getLibrary: () => ({ createRecording }), log })
    expect(handle.insertRecording({ filePath: '/elsewhere/video.webm', title: 'away' })).toBe('r-1')
    expect(createRecording).toHaveBeenCalledWith({
      filePath: '/elsewhere/video.webm',
      title: 'away',
    })
    expect(log.list({ seam: 'library' })).toEqual([
      expect.objectContaining({
        name: 'insertRecording',
        data: { id: 'r-1', filePath: '/elsewhere/video.webm' },
      }),
    ])
  })

  it('looks the library up when it is called, and says so when it is not open', () => {
    const open: { library?: LibraryLike } = {}
    const { handle } = installLibrarySeam({ getLibrary: () => open.library, log: new CallLog() })
    expect(() => handle.insertRecording({ filePath: '/x.webm' })).toThrow(/not open yet/u)
    open.library = { createRecording: () => ({ id: 'r-2' }) }
    expect(handle.insertRecording({ filePath: '/x.webm' })).toBe('r-2')
  })
})
