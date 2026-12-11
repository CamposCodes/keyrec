import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import { createContractKeyrec } from '../../../../tests/component/helpers/fakeKeyrec'
import { DEFAULT_SETTINGS, type Settings } from '../../../shared/settingsSchema'
import type { HotkeysSnapshot } from '../../../shared/ipc/hotkeys'
import type { ModelInfo } from '../../../shared/transcription/types'
import SettingsView from './SettingsView.vue'
import Select from '../../components/composite/Select.vue'

function snapshot(platform: HotkeysSnapshot['platform'] = 'darwin'): HotkeysSnapshot {
  const entry = (accelerator: string) => ({ accelerator, state: 'registered' as const })
  return {
    platform,
    hotkeys: {
      startStop: entry(DEFAULT_SETTINGS.hotkeys.startStop),
      pause: entry(DEFAULT_SETTINGS.hotkeys.pause),
      marker: entry(DEFAULT_SETTINGS.hotkeys.marker),
      micMute: entry(DEFAULT_SETTINGS.hotkeys.micMute),
      showHide: entry(DEFAULT_SETTINGS.hotkeys.showHide),
    },
    suspended: false,
    notes: [],
  }
}

const models: ModelInfo[] = [
  {
    name: 'tiny',
    bytes: 77_691_713,
    multilingual: true,
    quant: 'f16',
    status: 'installed',
    downloadedBytes: 77_691_713,
    error: null,
  },
  {
    name: 'base',
    bytes: 147_951_465,
    multilingual: true,
    quant: 'f16',
    status: 'installed',
    downloadedBytes: 147_951_465,
    error: null,
  },
  {
    name: 'small',
    bytes: 487_601_967,
    multilingual: true,
    quant: 'f16',
    status: 'not-downloaded',
    downloadedBytes: 0,
    error: null,
  },
]

function setup(platform: HotkeysSnapshot['platform'] = 'darwin', locale: 'en' | 'pt-BR' = 'en') {
  let current: Settings = structuredClone(DEFAULT_SETTINGS as Settings)
  if (locale === 'pt-BR') current.general.language = 'pt-BR'
  const set = vi.fn((patch: Partial<Record<keyof Settings, object>>) => {
    const next = structuredClone(current)
    for (const [group, fields] of Object.entries(patch))
      Object.assign(next[group as keyof Settings], fields)
    current = next
    return Promise.resolve(next)
  })
  const fake = createContractKeyrec({
    settings: { get: () => Promise.resolve(current), set },
    hotkeys: {
      status: () => Promise.resolve(snapshot(platform)),
      suspend: () => Promise.resolve(snapshot(platform)),
      resume: () => Promise.resolve(snapshot(platform)),
    },
    paths: {
      outputDir: () => Promise.resolve({ path: '/Users/ana/Movies/KEYREC', isDefault: true }),
      chooseOutputDir: () =>
        Promise.resolve({
          changed: true,
          outputDir: { path: '/Volumes/Work/KEYREC', isDefault: false },
        }),
    },
    library: {
      list: () => Promise.resolve({ items: [], total: 0, totalCount: 0, totalBytes: 0 }),
    },
    models: { list: () => Promise.resolve(models) },
  })
  const mounted = mountWithApp(SettingsView, { keyrec: fake, locale })
  return { ...mounted, set, fake }
}

describe('SettingsView', () => {
  it('shows the sections of the spec in order, with the model list embedded', async () => {
    const { wrapper } = setup()
    await flushPromises()
    const labels = wrapper.findAll('.kr-settings__label').map((node) => node.text())
    expect(labels).toEqual([
      'Model',
      'Language',
      'Hotkeys',
      'Output',
      'General',
      'Library',
      'About',
    ])
    expect(wrapper.findAll('.kr-model').map((row) => row.attributes('data-model'))).toEqual([
      'tiny',
      'base',
      'small',
    ])
    expect(wrapper.get('[data-testid="output-dir"]').text()).toBe('/Users/ana/Movies/KEYREC')
  })

  it('writes each change at once: pins, the inverted pop-up switch and the model', async () => {
    const { wrapper, set } = setup()
    await flushPromises()
    await wrapper.get('[data-setting="launchAtLogin"]').trigger('click')
    expect(set).toHaveBeenLastCalledWith({ general: { launchAtLogin: true } })
    await wrapper.get('[data-setting="hidePopup"]').trigger('click')
    expect(set).toHaveBeenLastCalledWith({ capture: { showPopupInRecording: true } })
    await wrapper.get('[data-model="tiny"] .kr-model__pick').trigger('click')
    expect(set).toHaveBeenLastCalledWith({ transcription: { model: 'tiny' } })
  })

  it('picks the file format and the quality of the capture', async () => {
    const { wrapper, set } = setup()
    await flushPromises()
    const select = (name: string) => {
      const found = wrapper
        .findAllComponents(Select)
        .find((c) => c.attributes('data-setting') === name)
      if (!found) throw new Error(`no ${name} select`)
      return found
    }
    expect((select('format').props() as { modelValue: unknown }).modelValue).toBe('webm')
    expect((select('quality').props() as { modelValue: unknown }).modelValue).toBe('high')
    select('format').vm.$emit('update:modelValue', 'mp4')
    expect(set).toHaveBeenLastCalledWith({ capture: { format: 'mp4' } })
    select('quality').vm.$emit('update:modelValue', 'low')
    expect(set).toHaveBeenLastCalledWith({ capture: { quality: 'low' } })
  })

  it('hides Launch at login on Linux', async () => {
    const { wrapper } = setup('linux')
    await flushPromises()
    expect(wrapper.find('[data-setting="launchAtLogin"]').exists()).toBe(false)
  })

  it('records a hotkey and shows the clash caption when main refuses a duplicate', async () => {
    const { wrapper, set } = setup('win32')
    await flushPromises()
    const pause = wrapper.get('[data-hotkey="pause"] .kr-hotkey__field')
    expect(pause.findAll('.keycap').map((cap) => cap.text())).toEqual(['Ctrl', 'Shift', 'P'])
    set.mockRejectedValueOnce(new Error('STO_E_SETTINGS_INVALID: hotkeys.pause'))
    await pause.trigger('click')
    expect(wrapper.text()).toContain('Press keys…')
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'R', code: 'KeyR', ctrlKey: true, shiftKey: true }),
    )
    await flushPromises()
    expect(set).toHaveBeenLastCalledWith({ hotkeys: { pause: 'CommandOrControl+Shift+R' } })
    expect(wrapper.get('[data-hotkey="pause"]').text()).toContain('Already used by Start / Stop')
  })

  it('Esc cancels the recording of a hotkey and keeps the old one', async () => {
    const { wrapper, set } = setup('darwin')
    await flushPromises()
    await wrapper.get('[data-hotkey="marker"] .kr-hotkey__field').trigger('click')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape' }))
    await flushPromises()
    expect(set).not.toHaveBeenCalled()
    expect(
      wrapper
        .get('[data-hotkey="marker"]')
        .findAll('.keycap')
        .map((cap) => cap.text()),
    ).toEqual(['⌘', '⇧', 'M'])
  })

  it('CHANGE asks main for the folder and never sends a path', async () => {
    const { wrapper, fake } = setup()
    await flushPromises()
    await wrapper.get('[data-testid="output-change"]').trigger('click')
    await flushPromises()
    expect(fake.keyrec.paths.chooseOutputDir).toHaveBeenCalledWith()
    expect(wrapper.get('[data-testid="output-dir"]').text()).toBe('/Volumes/Work/KEYREC')
  })

  it('opens the library and about panels and comes back', async () => {
    const { wrapper } = setup()
    await flushPromises()
    await wrapper.get('[data-testid="open-library"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="library-panel"]').exists()).toBe(true)
    await wrapper.get('.kr-library .kr-back').trigger('click')
    await wrapper.get('[data-testid="open-about"]').trigger('click')
    expect(wrapper.get('[data-testid="about-panel"]').text()).toContain('KEYREC')
  })

  it('emits back', async () => {
    const { wrapper } = setup()
    await flushPromises()
    await wrapper.get('[data-testid="settings-back"]').trigger('click')
    expect(wrapper.emitted('back')).toHaveLength(1)
  })

  it('speaks Portuguese', async () => {
    const { wrapper } = setup('darwin', 'pt-BR')
    await flushPromises()
    expect(wrapper.text()).toContain('Ajustes')
    expect(wrapper.text()).toContain('Traduzir para o inglês')
    expect(wrapper.text()).toContain('Esconder o pop-up na gravação')
  })
})
