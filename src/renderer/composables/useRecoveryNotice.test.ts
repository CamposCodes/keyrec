import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mountWithApp } from '../../../tests/component/helpers/mountWithApp'
import ToastHost from '../components/composite/ToastHost.vue'
import { useToasts } from '../components/composite/useToasts'
import { useRecoveryNotice } from './useRecoveryNotice'

afterEach(() => {
  useToasts().clear()
})

function mountNotice(recordings: { id: string; durationMs: number; truncated: boolean }[]) {
  const library = {
    takeRecovered: vi.fn().mockResolvedValue({ recordings }),
    onRecovered: vi.fn(() => () => undefined),
    discardRecovered: vi.fn().mockResolvedValue(undefined),
  }
  const recording = { openRecording: vi.fn().mockResolvedValue(undefined) }
  const Host = defineComponent({
    setup() {
      useRecoveryNotice(library, recording)
      return () => h(ToastHost)
    },
  })
  const { wrapper } = mountWithApp(Host)
  return { wrapper, library, recording }
}

it('draws the recovery toast with Discard and Recover, as the v18 journey does (Jornada 06)', async () => {
  const { wrapper, recording } = mountNotice([{ id: 'rec-1', durationMs: 1000, truncated: false }])
  await flushPromises()
  const toast = wrapper.get('.kr-toast')
  expect(toast.get('.kr-toast__secondary').text()).toBe('Discard')
  expect(toast.get('.kr-toast__primary').text()).toBe('Recover')
  await toast.get('.kr-toast__primary').trigger('click')
  expect(recording.openRecording).toHaveBeenCalledWith({ recordingId: 'rec-1' })
})

it('sends every recovered recording to the trash on Discard (FR-06)', async () => {
  const { wrapper, library, recording } = mountNotice([
    { id: 'rec-1', durationMs: 1000, truncated: false },
    { id: 'rec-2', durationMs: 2000, truncated: true },
  ])
  await flushPromises()
  await wrapper.get('.kr-toast__secondary').trigger('click')
  expect(library.discardRecovered).toHaveBeenCalledWith({ id: 'rec-1' })
  expect(library.discardRecovered).toHaveBeenCalledWith({ id: 'rec-2' })
  expect(recording.openRecording).not.toHaveBeenCalled()
})
