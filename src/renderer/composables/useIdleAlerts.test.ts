import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mountWithApp } from '../../../tests/component/helpers/mountWithApp'
import type { RecordingSnapshot } from '../../shared/ipc/recording'
import ToastHost from '../components/composite/ToastHost.vue'
import { useToasts } from '../components/composite/useToasts'
import { useIdleAlerts } from './useIdleAlerts'
import { BOOT_SNAPSHOT } from '../plugins/recording'

afterEach(() => {
  useToasts().clear()
})

function mountAlerts(initial: Partial<RecordingSnapshot>) {
  const snapshot = ref<RecordingSnapshot>({ ...BOOT_SNAPSHOT, ...initial })
  const Host = defineComponent({
    setup() {
      useIdleAlerts(snapshot)
      return () => h(ToastHost)
    },
  })
  const { wrapper } = mountWithApp(Host)
  const set = async (next: Partial<RecordingSnapshot>) => {
    snapshot.value = { ...snapshot.value, ...next }
    await flushPromises()
  }
  return { wrapper, set }
}

it('welcomes the first run as it leaves the permissions for Idle (DESIGN_SPEC 4.1, Jornada 03)', async () => {
  const { wrapper, set } = mountAlerts({ state: 'permissions' })
  await set({ state: 'idle' })
  const toast = wrapper.get('.kr-toast')
  expect(toast.classes()).toEqual(
    expect.arrayContaining(['kr-toast--welcome', 'kr-toast--success']),
  )
  expect(toast.attributes('role')).toBe('status')
  expect(toast.find('.wordmark').exists()).toBe(true)
  // The light sits in the title row, before the title; there is no icon and no control.
  expect(toast.find('.kr-toast__title .kr-toast__light').exists()).toBe(true)
  expect(toast.find('svg.kr-toast__icon').exists()).toBe(false)
  expect(toast.find('button').exists()).toBe(false)
  expect(toast.text()).toContain("You're all set")
  expect(toast.text()).toContain('Nothing leaves your computer.')
})

it('welcomes the first run of Windows and Linux as the model screen leaves for Idle (4.9, Jornada 04)', async () => {
  const { wrapper, set } = mountAlerts({ state: 'firstModel' })
  await set({ state: 'idle' })
  expect(wrapper.get('.kr-toast').classes()).toContain('kr-toast--welcome')
  expect(wrapper.text()).toContain("You're all set")
})

it('does not welcome an Idle that comes from anywhere else', async () => {
  const { wrapper, set } = mountAlerts({ state: 'sourceSelect' })
  await set({ state: 'idle' })
  expect(wrapper.find('.kr-toast').exists()).toBe(false)
})

it("shows Can't start recording while Idle is blocked for want of disk, and takes it away after", async () => {
  const { wrapper, set } = mountAlerts({ state: 'idle', error: null })
  expect(wrapper.find('.kr-toast').exists()).toBe(false)
  await set({ error: 'CAP_E_DISK_LOW' })
  const toast = wrapper.get('.kr-toast')
  expect(toast.classes()).toContain('kr-toast--danger')
  expect(toast.attributes('role')).toBe('alert')
  expect(toast.text()).toContain("Can't start recording")
  expect(toast.get('svg.kr-toast__icon').attributes('data-icon')).toBe('hard-drive')
  // Blocking (3.7): no control at all, not even the ✕.
  expect(toast.find('button').exists()).toBe(false)
  await set({ error: null })
  expect(useToasts().toasts.value).toHaveLength(0)
})
