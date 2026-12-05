import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mountWithApp } from '../../../tests/component/helpers/mountWithApp'
import { BOOT_SNAPSHOT, recordingSnapshotKey } from '../plugins/recording'
import { elapsedOf, useRecording, type UseRecording } from './useRecording'

describe('useRecording', () => {
  it('mirrors the provided snapshot and sends commands over IPC, flagging a failure', async () => {
    let api: UseRecording | undefined
    const Probe = defineComponent({
      setup() {
        api = useRecording()
        return () => h('i')
      },
    })
    const { keyrec } = mountWithApp(Probe, {
      global: {
        provide: { [recordingSnapshotKey as symbol]: ref({ ...BOOT_SNAPSHOT, state: 'idle' }) },
      },
    })
    if (!api) throw new Error('not mounted')
    expect(api.state.value).toBe('idle')
    await api.send('selectSource')
    expect(keyrec.keyrec.recording.command).toHaveBeenCalledWith('selectSource')
    keyrec.keyrec.recording.command.mockRejectedValueOnce(new Error('IPC_E_SENDER: no'))
    await api.send('back')
    expect(api.failed.value).toBe(true)
    await api.chooseSource({ kind: 'window', id: 'window:1:0' })
    expect(keyrec.keyrec.recording.chooseSource).toHaveBeenCalledWith({
      kind: 'window',
      id: 'window:1:0',
    })
  })

  it('counts the elapsed time without the pauses', () => {
    const base = { ...BOOT_SNAPSHOT, startedAt: 1000, pausedMs: 500 }
    expect(elapsedOf(base, 4000)).toBe(2500)
    expect(elapsedOf({ ...base, pausedAt: 3000 }, 9999)).toBe(1500)
    expect(elapsedOf(BOOT_SNAPSHOT, 9999)).toBe(0)
    vi.restoreAllMocks()
  })
})
