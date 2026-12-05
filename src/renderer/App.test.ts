import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it } from 'vitest'
import { createContractKeyrec } from '../../tests/component/helpers/fakeKeyrec'
import { mountWithApp } from '../../tests/component/helpers/mountWithApp'
import App from './App.vue'
import Surface from './components/primitives/Surface.vue'

const originalUrl = window.location.href
afterEach(() => {
  window.history.replaceState(null, '', originalUrl)
})

it.each(['native', 'solid'] as const)('paints the %s material selected by main', (material) => {
  window.history.replaceState(null, '', `?material=${material}`)
  const { wrapper } = mountWithApp(App)
  expect(wrapper.getComponent(Surface).props('material')).toBe(material)
  expect(wrapper.get('main').attributes('data-testid')).toBe('app-root')
})

it('shows the crash recovery toast once, and its Recover action opens Done of the recording', async () => {
  const keyrec = createContractKeyrec()
  keyrec.keyrec.library.takeRecovered
    .mockResolvedValueOnce({
      recordings: [{ id: 'rec-001', durationMs: 511_000, truncated: false }],
    })
    .mockResolvedValue({ recordings: [] })
  keyrec.keyrec.recording.openRecording.mockResolvedValue(undefined)
  const { wrapper } = mountWithApp(App, { keyrec })
  await flushPromises()
  expect(wrapper.text()).toContain('Recording recovered')
  expect(wrapper.text()).toContain('KEYREC closed while recording 8:31.')
  keyrec.emit('library.onRecovered', { recordings: [] })
  await flushPromises()
  expect(keyrec.keyrec.library.takeRecovered).toHaveBeenCalledTimes(2)
  await wrapper.get('.kr-toast__primary').trigger('click')
  expect(keyrec.keyrec.recording.openRecording).toHaveBeenCalledWith({ recordingId: 'rec-001' })
})

it('shows the disk-full stop of a recording as a toast in the panel that follows (Jornada 12)', async () => {
  const keyrec = createContractKeyrec()
  const { wrapper } = mountWithApp(App, { keyrec })
  await flushPromises()
  keyrec.emit('recording.onWarning', { kind: 'diskFull' })
  await flushPromises()
  expect(wrapper.text()).toContain('Recording stopped')
})
