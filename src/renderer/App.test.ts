import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it } from 'vitest'
import { ref } from 'vue'
import { createContractKeyrec } from '../../tests/component/helpers/fakeKeyrec'
import { mountWithApp } from '../../tests/component/helpers/mountWithApp'
import App from './App.vue'
import appSfc from './App.vue?raw'
import { styleOf } from './components/primitives/primitives.testkit'
import { parseRules } from './styles/cssTokens.testkit'
import Surface from './components/primitives/Surface.vue'
import { useToasts } from './components/composite/useToasts'
import { BOOT_SNAPSHOT, recordingSnapshotKey } from './plugins/recording'

const originalUrl = window.location.href
afterEach(() => {
  window.history.replaceState(null, '', originalUrl)
  useToasts().clear()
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

it('shows the warnings of a recording right under the pill, outside it (Jornada 12)', async () => {
  const keyrec = createContractKeyrec()
  const snapshot = ref({ ...BOOT_SNAPSHOT, state: 'recording' as const, startedAt: Date.now() })
  const { wrapper } = mountWithApp(App, {
    keyrec,
    global: { provide: { [recordingSnapshotKey as symbol]: snapshot } },
  })
  await flushPromises()
  keyrec.emit('recording.onWarning', { kind: 'micDisconnected', systemAudio: true })
  await flushPromises()

  const host = wrapper.get('.kr-toast-host--pill')
  expect(host.text()).toContain('Microphone disconnected')
  expect(host.get('svg.kr-toast__icon').attributes('data-icon')).toBe('mic-off')
  // Not inside the pill, which is 248×48 and clips what it holds.
  expect(wrapper.getComponent(Surface).find('.kr-toast').exists()).toBe(false)
  expect(wrapper.getComponent(Surface).props('form')).toBe('pill')
})

it('draws the pill’s ⋯ menu with no drop shadow, which the window’s shape would cut, and lets it come out of the ⋯ (2026-12-14)', () => {
  const rules = parseRules(styleOf(appSfc))
  const menuRules = rules.filter((rule) =>
    rule.selectors.some(
      (selector) => selector.includes('.kr-surface--pill') && selector.endsWith('.kr-menu'),
    ),
  )

  expect(menuRules.length).toBeGreaterThan(0)
  const declared = new Map(menuRules.flatMap((rule) => [...rule.declarations]))
  // Main shapes the window to the menu's own box: a hairline inside it, nothing outside.
  expect(declared.get('box-shadow')).toBe('inset 0 0 0 1px var(--border-hairline)')
  // The motion is Menu.vue's, from the ⋯ under the pill or over it: no slide of its own here.
  expect([...declared.keys()].filter((name) => name.startsWith('animation'))).toEqual([])
})
