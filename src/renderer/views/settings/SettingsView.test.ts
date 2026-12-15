import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import { createContractKeyrec } from '../../../../tests/component/helpers/fakeKeyrec'
import { DEFAULT_SETTINGS, type Settings } from '../../../shared/settingsSchema'
import type { HotkeysSnapshot } from '../../../shared/ipc/hotkeys'
import type { ModelInfo } from '../../../shared/transcription/types'
import SettingsView from './SettingsView.vue'
import Select from '../../components/composite/Select.vue'
import { effectiveRegion, styleOf } from '../../components/primitives/primitives.testkit'
import { parseRules } from '../../styles/cssTokens.testkit'
import settingsViewSfc from './SettingsView.vue?raw'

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

function setup(
  platform: HotkeysSnapshot['platform'] = 'darwin',
  locale: 'en' | 'pt-BR' = 'en',
  hotkeysStatus: HotkeysSnapshot = snapshot(platform),
) {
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
      status: () => Promise.resolve(hotkeysStatus),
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

/** What the stylesheet of SettingsView.vue declares for one selector, under one @media or none. */
function declared(selector: string, media?: string): ReadonlyMap<string, string> {
  const merged = new Map<string, string>()
  for (const rule of parseRules(styleOf(settingsViewSfc))) {
    const sameMedia = media === undefined ? rule.media.length === 0 : rule.media[0] === media
    if (sameMedia && rule.selectors.includes(selector))
      for (const [name, value] of rule.declarations) merged.set(name, value)
  }
  return merged
}

/** Opens the HOTKEYS section, which starts collapsed (DESIGN_SPEC 4.8). */
async function openHotkeys(wrapper: VueWrapper): Promise<void> {
  await wrapper.get('[data-testid="hotkeys-toggle"]').trigger('click')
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
    // The folder in its well: the name first, the folder above it as the detail, the whole path
    // on hover (DESIGN_SPEC 4.8, point 12).
    expect(wrapper.get('[data-testid="output-dir-name"]').text()).toBe('KEYREC')
    expect(wrapper.get('[data-testid="output-dir-parent"]').text()).toBe('/Users/ana/Movies')
    expect(wrapper.get('[data-testid="output-dir"]').attributes('title')).toBe(
      '/Users/ana/Movies/KEYREC',
    )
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

  it('picks the file format and the quality of the capture with latched keycaps (point 12)', async () => {
    const { wrapper, set } = setup()
    await flushPromises()
    const group = (name: string) => wrapper.get(`[data-setting="${name}"]`)
    const caps = (name: string) => group(name).findAll('[role="radio"]')
    const chosen = (name: string) =>
      caps(name)
        .filter((cap) => cap.attributes('aria-checked') === 'true')
        .map((cap) => cap.attributes('data-value'))

    expect(group('format').attributes('role')).toBe('radiogroup')
    expect(group('format').attributes('aria-label')).toBe('File format')
    expect(caps('format').map((cap) => cap.text())).toEqual(['WebM', 'MP4'])
    expect(caps('quality').map((cap) => cap.text())).toEqual(['High', 'Medium', 'Low'])
    expect(chosen('format')).toEqual(['webm'])
    expect(chosen('quality')).toEqual(['high'])
    // No select is left in the section.
    expect(
      wrapper.findAllComponents(Select).map((select) => select.attributes('data-setting')),
    ).not.toContain('format')

    await group('format').get('[data-value="mp4"]').trigger('click')
    expect(set).toHaveBeenLastCalledWith({ capture: { format: 'mp4' } })
    await group('quality').get('[data-value="low"]').trigger('click')
    expect(set).toHaveBeenLastCalledWith({ capture: { quality: 'low' } })
    // The cap already chosen writes nothing.
    const calls = set.mock.calls.length
    await group('quality').get('[data-value="low"]').trigger('click')
    expect(set.mock.calls.length).toBe(calls)
  })

  it('hides Launch at login on Linux', async () => {
    const { wrapper } = setup('linux')
    await flushPromises()
    expect(wrapper.find('[data-setting="launchAtLogin"]').exists()).toBe(false)
  })

  it('records a hotkey and shows the clash caption when main refuses a duplicate', async () => {
    const { wrapper, set } = setup('win32')
    await flushPromises()
    await openHotkeys(wrapper)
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
    await openHotkeys(wrapper)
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

  it('starts with the hotkeys collapsed, a disclosure button that opens and closes them', async () => {
    const { wrapper } = setup()
    await flushPromises()
    const toggle = wrapper.get('[data-testid="hotkeys-toggle"]')
    const region = wrapper.get('[data-testid="hotkeys-region"]')
    // The label is the button, inside the h2, and it points at the rows it shows.
    expect(toggle.element.tagName).toBe('BUTTON')
    expect(toggle.element.parentElement?.tagName).toBe('H2')
    expect(toggle.attributes('type')).toBe('button')
    expect(toggle.text()).toBe('Hotkeys')
    expect(toggle.find('svg').exists()).toBe(true)
    expect(toggle.attributes('aria-controls')).toBe(region.attributes('id'))
    expect(region.attributes('role')).toBe('region')
    expect(region.attributes('aria-labelledby')).toBe(toggle.attributes('id'))
    // Collapsed: the rows are there but inert, so Tab skips them.
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(region.attributes()).toHaveProperty('inert')
    expect(wrapper.get('.kr-settings__section--hotkeys').classes()).not.toContain('is-open')
    expect(wrapper.findAll('[data-hotkey]')).toHaveLength(5)

    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(region.attributes()).not.toHaveProperty('inert')
    expect(wrapper.get('.kr-settings__section--hotkeys').classes()).toContain('is-open')

    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(region.attributes()).toHaveProperty('inert')
  })

  it('animates the hotkeys with the motion tokens, and not at all under reduced motion', () => {
    const closed = declared('.kr-settings__collapsible')
    const open = declared('.kr-settings__section--hotkeys.is-open .kr-settings__collapsible')
    expect(closed.get('grid-template-rows')).toBe('0fr')
    expect(closed.get('visibility')).toBe('hidden')
    expect(closed.get('transition')).toContain(
      'grid-template-rows var(--duration-base) var(--ease-out)',
    )
    expect(open.get('grid-template-rows')).toBe('1fr')
    expect(open.get('visibility')).toBe('visible')
    expect(declared('.kr-settings__disclosure-chevron').get('transition')).toBe(
      'transform var(--duration-base) var(--ease-out)',
    )
    expect(
      declared('.kr-settings__section--hotkeys.is-open .kr-settings__disclosure-chevron').get(
        'transform',
      ),
    ).toBe('rotate(180deg)')
    for (const selector of [
      '.kr-settings__collapsible',
      '.kr-settings__section--hotkeys.is-open .kr-settings__collapsible',
      '.kr-settings__disclosure-chevron',
    ])
      expect(declared(selector, '(prefers-reduced-motion: reduce)').get('transition')).toBe('none')
    // The hit area of the header button (DESIGN_SPEC 6).
    expect(declared('.kr-settings__disclosure').get('min-block-size')).toBe('28px')
  })

  it('opens the hotkeys by itself when one needs attention, so the warning shows', async () => {
    const status = snapshot('win32')
    const conflicted: HotkeysSnapshot = {
      ...status,
      hotkeys: {
        ...status.hotkeys,
        marker: { accelerator: DEFAULT_SETTINGS.hotkeys.marker, state: 'conflict' },
      },
    }
    const { wrapper } = setup('win32', 'en', conflicted)
    await flushPromises()
    expect(wrapper.get('[data-testid="hotkeys-toggle"]').attributes('aria-expanded')).toBe('true')
    expect(wrapper.get('[data-testid="hotkeys-region"]').attributes()).not.toHaveProperty('inert')
    expect(wrapper.find('[data-hotkey="marker"] .kr-hotkey__caption').exists()).toBe(true)
  })

  it('CHANGE asks main for the folder and never sends a path', async () => {
    const { wrapper, fake } = setup()
    await flushPromises()
    await wrapper.get('[data-testid="output-change"]').trigger('click')
    await flushPromises()
    expect(fake.keyrec.paths.chooseOutputDir).toHaveBeenCalledWith()
    expect(wrapper.get('[data-testid="output-dir-name"]').text()).toBe('KEYREC')
    expect(wrapper.get('[data-testid="output-dir-parent"]').text()).toBe('/Volumes/Work')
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

  it('moves the window from its header, like Idle and Sources, and Back stays a button', async () => {
    const { wrapper } = setup()
    await flushPromises()
    expect(effectiveRegion(wrapper.get('.kr-settings__header').element)).toBe('drag')
    expect(effectiveRegion(wrapper.get('.kr-settings__title').element)).toBe('drag')
    expect(effectiveRegion(wrapper.get('[data-testid="settings-back"]').element)).toBe('no-drag')
    // Only the header: the list under it scrolls and its controls are never a handle.
    expect(effectiveRegion(wrapper.get('.kr-settings__scroll').element)).toBe('none')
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
