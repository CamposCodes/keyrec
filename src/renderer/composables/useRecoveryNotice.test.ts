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

it('gives the recovery toast one action only, Open (DESIGN_SPEC 3.7, Jornada 06)', async () => {
  const library = {
    takeRecovered: vi
      .fn()
      .mockResolvedValue({ recordings: [{ id: 'rec-1', durationMs: 1000, truncated: false }] }),
    onRecovered: vi.fn(() => () => undefined),
  }
  const recording = { openRecording: vi.fn().mockResolvedValue(undefined) }
  const Host = defineComponent({
    setup() {
      useRecoveryNotice(library, recording)
      return () => h(ToastHost)
    },
  })
  const { wrapper } = mountWithApp(Host)
  await flushPromises()
  const toast = wrapper.get('.kr-toast')
  expect(toast.findAll('button')).toHaveLength(1)
  expect(toast.get('.kr-toast__action').text()).toBe('Open')
  await toast.get('.kr-toast__action').trigger('click')
  expect(recording.openRecording).toHaveBeenCalledWith({ recordingId: 'rec-1' })
})
