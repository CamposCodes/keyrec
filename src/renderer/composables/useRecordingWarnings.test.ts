import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mountWithApp } from '../../../tests/component/helpers/mountWithApp'
import type { RecordingSnapshot, RecordingWarning } from '../../shared/ipc/recording'
import ToastHost from '../components/composite/ToastHost.vue'
import { useToasts } from '../components/composite/useToasts'
import { useRecordingWarnings } from './useRecordingWarnings'

afterEach(() => {
  useToasts().clear()
})

function mountWarnings(locale?: 'en' | 'pt-BR') {
  let listener: ((warning: RecordingWarning) => void) | undefined
  const off = vi.fn()
  const bridge = {
    onWarning: vi.fn((next: (warning: RecordingWarning) => void) => {
      listener = next
      return off
    }),
  }
  const state = ref<RecordingSnapshot['state']>('recording')
  const Host = defineComponent({
    setup() {
      useRecordingWarnings(state, bridge)
      return () => h(ToastHost)
    },
  })
  const { wrapper } = mountWithApp(Host, locale ? { locale } : {})
  const warn = async (warning: RecordingWarning) => {
    listener?.(warning)
    await flushPromises()
  }
  return { wrapper, state, warn, off }
}

it('draws the low-disk warning of Jornada 12 with the minutes left (SM-27)', async () => {
  const { wrapper, warn } = mountWarnings()
  await warn({ kind: 'lowDisk', minutesLeft: 8 })
  const toast = wrapper.get('.kr-toast')
  expect(toast.classes()).toContain('kr-toast--warning')
  expect(toast.text()).toContain('Low disk space')
  expect(toast.text()).toContain('About 8 min of recording left.')
  // The disk, not the alert of the warning tone (Jornada 12).
  expect(toast.get('svg.kr-toast__icon').attributes('data-icon')).toBe('hard-drive')
})

it('draws the disk-full stop as a danger toast, and keeps it once the recording is over', async () => {
  const { wrapper, warn, state } = mountWarnings()
  await warn({ kind: 'diskFull' })
  state.value = 'stopping'
  await nextTick()
  const toast = wrapper.get('.kr-toast')
  expect(toast.classes()).toContain('kr-toast--danger')
  expect(toast.text()).toContain('Recording stopped')
  expect(toast.text()).toContain('The disk is almost full. What was recorded is saved.')
  expect(toast.get('svg.kr-toast__icon').attributes('data-icon')).toBe('hard-drive')
})

it('says the recording goes on with system audio, or without sound, when the mic goes away', async () => {
  const { wrapper, warn } = mountWarnings()
  await warn({ kind: 'micDisconnected', systemAudio: true })
  expect(wrapper.text()).toContain('Microphone disconnected')
  expect(wrapper.text()).toContain('Recording continues with system audio.')
  await warn({ kind: 'micDisconnected', systemAudio: false })
  expect(wrapper.text()).toContain('Recording continues without sound.')
  // Both draw the struck microphone.
  expect(wrapper.findAll('svg.kr-toast__icon').map((icon) => icon.attributes('data-icon'))).toEqual(
    ['mic-off', 'mic-off'],
  )
})

it('takes the warnings of the recording away once it is over, but not during a pause', async () => {
  const { warn, state } = mountWarnings()
  await warn({ kind: 'lowDisk', minutesLeft: 3 })
  await warn({ kind: 'micDisconnected', systemAudio: true })
  state.value = 'paused'
  await nextTick()
  expect(useToasts().toasts.value).toHaveLength(2)
  state.value = 'transcribing'
  await nextTick()
  expect(useToasts().toasts.value).toHaveLength(0)
})

it('speaks pt-BR', async () => {
  const { wrapper, warn } = mountWarnings('pt-BR')
  await warn({ kind: 'lowDisk', minutesLeft: 5 })
  expect(wrapper.text()).toContain('Pouco espaço em disco')
  expect(wrapper.text()).toContain('Restam cerca de 5 min de gravação.')
})

it('stops listening when the host unmounts', () => {
  const { wrapper, off } = mountWarnings()
  wrapper.unmount()
  expect(off).toHaveBeenCalledOnce()
})
