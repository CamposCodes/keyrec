import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, on: vi.fn() } }))
const router = vi.hoisted(() => ({ emit: vi.fn() }))
vi.mock('../ipc/router', () => router)

import warningsModule from '../modules/recording-warnings'
import { emitRecordingWarning, onRecordingWarning } from './recording-warnings'

describe('the warnings of a recording', () => {
  it('reach every listener until it unsubscribes, past one that throws', () => {
    const first = vi.fn(() => {
      throw new Error('closed window')
    })
    const second = vi.fn()
    const offFirst = onRecordingWarning(first)
    const offSecond = onRecordingWarning(second)
    emitRecordingWarning({ kind: 'diskFull' })
    expect(first).toHaveBeenCalledOnce()
    expect(second).toHaveBeenCalledExactlyOnceWith({ kind: 'diskFull' })
    offFirst()
    offSecond()
    emitRecordingWarning({ kind: 'lowDisk', minutesLeft: 3 })
    expect(second).toHaveBeenCalledOnce()
  })

  it('go to the pop-up as recording.warning while the module runs', async () => {
    await warningsModule.start?.()
    await warningsModule.start?.()
    emitRecordingWarning({ kind: 'micDisconnected', systemAudio: true })
    expect(router.emit).toHaveBeenCalledExactlyOnceWith('recording.warning', {
      kind: 'micDisconnected',
      systemAudio: true,
    })
    await warningsModule.dispose?.()
    emitRecordingWarning({ kind: 'diskFull' })
    expect(router.emit).toHaveBeenCalledOnce()
  })
})
