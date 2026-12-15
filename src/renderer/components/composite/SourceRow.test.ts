import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import { disposeTheme } from '../../composables/useTheme'
import SourceRow from './SourceRow.vue'
import type { AudioDevice, AudioReading } from './types.ts'
import { CLIP_HOLD_MS, NO_SIGNAL_AFTER_MS } from './useChannelSignal.ts'

// UI-12: one audio channel of the source picker (the pin, the meter, the device and its menu), in
// the two layouts, with the clip LED and the "no signal" hint that the capture meter's readings
// drive. How it looks is measured in Chromium by tests/visual/composite/composite.spec.ts.

const DEVICES: AudioDevice[] = [
  { id: 'mic-1', label: 'MacBook Pro Microphone' },
  { id: 'mic-2', label: 'Built-in microphone' },
  { id: 'mic-3', label: 'USB headset' },
]

const normal: AudioReading = { rms: -24, peak: -12 }
const loud: AudioReading = { rms: -9, peak: -0.4 }
const quiet: AudioReading = { rms: -80, peak: -72 }

interface RowProps {
  label?: string
  name?: string
  layout?: 'column' | 'row'
  enabled?: boolean
  deviceId?: string | null
  devices?: readonly AudioDevice[]
  deviceName?: string
  menuLabel?: string
  reading?: AudioReading | null
  disabled?: boolean
  unavailable?: string
  locale?: 'en' | 'pt-BR'
}

function mountRow(options: RowProps = {}) {
  const { locale, ...rest } = options
  return mountWithApp(SourceRow, {
    attachTo: document.body,
    locale,
    reducedMotion: true,
    props: {
      label: 'Mic',
      name: 'Microphone',
      enabled: true,
      deviceId: 'mic-1',
      devices: DEVICES,
      ...rest,
    },
  })
}

const pin = (wrapper: VueWrapper) => wrapper.get('[role="switch"]')
const meter = (wrapper: VueWrapper) => wrapper.get('[role="meter"]')
const led = (wrapper: VueWrapper) => wrapper.get('.kr-source-row__clip')
const note = (wrapper: VueWrapper) => wrapper.find('.kr-source-row__note')
const live = (wrapper: VueWrapper) => wrapper.get('.sr-only[role="status"]')
const deviceButton = (wrapper: VueWrapper) => wrapper.find('button.kr-source-row__device')
const menu = (wrapper: VueWrapper) => wrapper.find('[role="menu"]')

afterEach(() => {
  disposeTheme()
  vi.useRealTimers()
})

describe('SourceRow: the column of Sources', () => {
  it('is a group named by the channel, with the tracked label, a pin, a meter and the device', () => {
    const { wrapper } = mountRow()

    expect(wrapper.classes()).toContain('kr-source-row--column')
    expect(wrapper.attributes('role')).toBe('group')
    expect(wrapper.attributes('aria-label')).toBe('Microphone')
    expect(wrapper.get('.kr-source-row__label').text()).toBe('Mic')
    expect(pin(wrapper).isVisible()).toBe(true)
    expect(meter(wrapper).isVisible()).toBe(true)
    expect(wrapper.get('.kr-source-row__device').text()).toContain('MacBook Pro Microphone')
  })

  it('has an md pin (64px) that is named by the channel and says whether it is on', () => {
    const on = mountRow({ enabled: true }).wrapper
    const off = mountRow({ enabled: false }).wrapper

    expect(pin(on).classes()).toContain('pin-switch--md')
    expect(pin(on).attributes('aria-label')).toBe('Microphone')
    expect(pin(on).attributes('aria-checked')).toBe('true')
    expect(pin(off).attributes('aria-checked')).toBe('false')
  })

  it('names the switch with text that contains the label on screen, so that "click Mic" finds it', () => {
    const { wrapper } = mountRow()

    const visible = wrapper.get('.kr-source-row__label').text().toLowerCase()
    expect(pin(wrapper).attributes('aria-label')?.toLowerCase()).toContain(visible)
  })

  it('names the meter by the channel, in the language of the app', () => {
    expect(meter(mountRow().wrapper).attributes('aria-label')).toBe('Microphone level')
    expect(meter(mountRow({ locale: 'pt-BR' }).wrapper).attributes('aria-label')).toBe(
      'Nível: Microphone',
    )
  })

  it('shows the device as a button that opens a menu when there are several devices', () => {
    const { wrapper } = mountRow()

    const button = deviceButton(wrapper)
    expect(button.exists()).toBe(true)
    expect(button.attributes('aria-haspopup')).toBe('menu')
    expect(button.attributes('aria-expanded')).toBe('false')
    expect(button.get('svg').attributes('aria-hidden')).toBe('true')
  })

  it('names the device button by the channel and the device, which contains the text on screen', () => {
    const { wrapper } = mountRow()

    const button = deviceButton(wrapper)
    expect(button.attributes('aria-label')).toBe('Microphone: MacBook Pro Microphone')
    expect(button.attributes('aria-label')).toContain(button.text())
  })

  it('shows the device as plain text when there is one device or none', () => {
    const one = mountRow({ devices: [DEVICES[0] as AudioDevice] }).wrapper
    expect(deviceButton(one).exists()).toBe(false)
    expect(one.get('.kr-source-row__device').text()).toBe('MacBook Pro Microphone')

    const system = mountRow({
      devices: [],
      deviceId: null,
      deviceName: 'System Audio',
      label: 'System',
      name: 'System audio',
    }).wrapper
    expect(deviceButton(system).exists()).toBe(false)
    expect(system.get('.kr-source-row__device').text()).toBe('System Audio')
  })

  it('says there is no device when it has none to show', () => {
    const { wrapper } = mountRow({ devices: [], deviceId: null })

    expect(wrapper.get('.kr-source-row__device').text()).toBe('No device')
  })

  it('falls back to the name that it is given when the chosen device is not among the devices', () => {
    const { wrapper } = mountRow({ deviceId: 'gone', deviceName: 'Default microphone' })

    expect(deviceButton(wrapper).text()).toBe('Default microphone')
  })

  it('draws a long device name once, whole, in one slot that the stylesheet cuts, with the chevron after it', () => {
    // A name of Windows that is wider than the column (Gabriel's report, 2026-12-08). The cut and
    // the width are the stylesheet's (styles.test.ts); here, the one text and the full name.
    const long = 'Microfone (2- Tecnologia Intel® Smart Sound para microfones digitais)'
    const devices = [{ id: 'intel', label: long }, ...DEVICES]
    const { wrapper } = mountRow({ devices, deviceId: 'intel', locale: 'pt-BR' })

    const button = deviceButton(wrapper)
    // The menu's anchor carries the class that caps it at the width of the column.
    expect(button.element.parentElement?.classList).toContain('kr-source-row__menu')
    expect(button.findAll('.kr-source-row__device-name')).toHaveLength(1)
    const name = button.get('.kr-source-row__device-name')
    expect(name.text()).toBe(long)
    expect(name.attributes('data-overflow')).toBe('ellipsis')
    expect(name.attributes('title')).toBe(long)
    // Nothing else in the button draws text: only the name and the chevron, in that order.
    const children = Array.from(button.element.children)
    expect(children).toHaveLength(2)
    expect(children[0]).toBe(name.element)
    expect(children[1]?.classList).toContain('kr-icon')
    expect(button.text()).toBe(long)
    expect(button.attributes('aria-label')).toContain(long)
  })

  it('gives a plain device name its full text as a tooltip, and an unavailable channel its reason', () => {
    const plain = mountRow({ devices: [], deviceId: null, deviceName: 'System Audio' }).wrapper
    expect(plain.get('.kr-source-row__device-name').attributes('title')).toBe('System Audio')

    const reason = mountRow({ unavailable: 'Not available on this system' }).wrapper
    expect(reason.get('.kr-source-row__device-name').attributes('title')).toBe(
      'Not available on this system',
    )
  })
})

describe('SourceRow: the compact row of Idle', () => {
  it('is a row with an sm pin, and the device is plain text even with several devices', () => {
    const { wrapper } = mountRow({ layout: 'row' })

    expect(wrapper.classes()).toContain('kr-source-row--row')
    expect(pin(wrapper).classes()).toContain('pin-switch--sm')
    expect(deviceButton(wrapper).exists()).toBe(false)
    expect(wrapper.get('.kr-source-row__device').text()).toBe('MacBook Pro Microphone')
  })

  it('has no note line under it: the hints take the place of the device text', async () => {
    vi.useFakeTimers()
    const { wrapper } = mountRow({ layout: 'row', reading: quiet })

    await vi.advanceTimersByTimeAsync(NO_SIGNAL_AFTER_MS)
    await nextTick()

    expect(note(wrapper).exists()).toBe(false)
    expect(wrapper.get('.kr-source-row__device').text()).toBe('No signal')
    expect(live(wrapper).text()).toBe('No signal')
  })
})

describe('SourceRow: the pin', () => {
  it('turns the channel off and on, and says so with update:enabled', async () => {
    const { wrapper } = mountRow({ enabled: true })

    await pin(wrapper).trigger('click')
    expect(wrapper.emitted('update:enabled')?.at(-1)).toEqual([false])

    await wrapper.setProps({ enabled: false })
    await pin(wrapper).trigger('click')
    expect(wrapper.emitted('update:enabled')?.at(-1)).toEqual([true])
  })

  it('follows the owner: a channel that is switched on from outside shows its pin on', async () => {
    const { wrapper } = mountRow({ enabled: false })

    await wrapper.setProps({ enabled: true })

    expect(pin(wrapper).attributes('aria-checked')).toBe('true')
  })

  it('cannot be switched when it is disabled', async () => {
    const { wrapper } = mountRow({ disabled: true })

    expect(pin(wrapper).attributes('disabled')).toBeDefined()
    await pin(wrapper).trigger('click')
    expect(wrapper.emitted('update:enabled')).toBeUndefined()
  })
})

describe('SourceRow: the label flips the channel (2026-12-14, point 17)', () => {
  const label = (wrapper: VueWrapper) => wrapper.get('label.kr-source-row__label')

  it('is the <label> of the pin, so a click on MIC turns the channel off and on', async () => {
    const { wrapper } = mountRow({ enabled: true })

    expect(label(wrapper).attributes('for')).toBe(pin(wrapper).attributes('id'))
    await label(wrapper).trigger('click')
    expect(wrapper.emitted('update:enabled')?.at(-1)).toEqual([false])

    await wrapper.setProps({ enabled: false })
    await label(wrapper).trigger('click')
    expect(wrapper.emitted('update:enabled')?.at(-1)).toEqual([true])
  })

  it('does it in the compact row too', async () => {
    const { wrapper } = mountRow({ layout: 'row', enabled: true })

    await label(wrapper).trigger('click')
    expect(wrapper.emitted('update:enabled')?.at(-1)).toEqual([false])
  })

  it('adds no control: one switch, named by the channel, and the label out of the tab order', () => {
    const { wrapper } = mountRow({ devices: [] })

    expect(wrapper.findAll('button')).toHaveLength(1)
    expect(wrapper.findAll('[role="switch"]')).toHaveLength(1)
    expect(pin(wrapper).attributes('aria-label')).toBe('Microphone')
    expect(label(wrapper).attributes('tabindex')).toBeUndefined()
    expect(label(wrapper).attributes('role')).toBeUndefined()
  })

  it('does nothing while the pin cannot be switched, and says so to the pointer', async () => {
    const disabled = mountRow({ disabled: true }).wrapper
    await label(disabled).trigger('click')
    expect(disabled.emitted('update:enabled')).toBeUndefined()
    expect(label(disabled).classes()).toContain('is-disabled')

    const unavailable = mountRow({ unavailable: 'Not available on this system' }).wrapper
    await label(unavailable).trigger('click')
    expect(unavailable.emitted('update:enabled')).toBeUndefined()
    expect(label(unavailable).classes()).toContain('is-disabled')

    expect(label(mountRow().wrapper).classes()).not.toContain('is-disabled')
  })
})

describe('SourceRow: the device menu', () => {
  it('opens a menu of the devices, one radio entry each, with the chosen one checked', async () => {
    const { wrapper } = mountRow()

    await deviceButton(wrapper).trigger('click')

    expect(menu(wrapper).attributes('aria-label')).toBe('Microphone')
    const entries = wrapper.findAll('[role="menuitemradio"]')
    expect(entries.map((entry) => entry.text())).toEqual(DEVICES.map((device) => device.label))
    expect(entries.map((entry) => entry.attributes('aria-checked'))).toEqual([
      'true',
      'false',
      'false',
    ])
    expect(deviceButton(wrapper).attributes('aria-expanded')).toBe('true')
  })

  it('names the menu by the label that it is given', async () => {
    const { wrapper } = mountRow({ menuLabel: 'Microphone devices' })

    await deviceButton(wrapper).trigger('click')

    expect(menu(wrapper).attributes('aria-label')).toBe('Microphone devices')
  })

  it('opens above the device first: the channels are at the bottom of the pop-up', async () => {
    const { wrapper } = mountRow()

    await deviceButton(wrapper).trigger('click')

    // jsdom lays nothing out, so nothing is flipped: the side that was asked for is the one used.
    expect((menu(wrapper).element as HTMLElement).dataset.side).toBe('top')
  })

  it('says which device was chosen with update:deviceId, and closes', async () => {
    const { wrapper } = mountRow()
    await deviceButton(wrapper).trigger('click')

    await wrapper.findAll('[role="menuitemradio"]')[2]?.trigger('click')

    expect(wrapper.emitted('update:deviceId')).toEqual([['mic-3']])
    expect(menu(wrapper).exists()).toBe(false)
  })

  it('shows the device that the owner says is chosen', async () => {
    const { wrapper } = mountRow()

    await wrapper.setProps({ deviceId: 'mic-2' })

    expect(deviceButton(wrapper).text()).toBe('Built-in microphone')
    await deviceButton(wrapper).trigger('click')
    expect(
      wrapper.findAll('[role="menuitemradio"]').map((entry) => entry.attributes('aria-checked')),
    ).toEqual(['false', 'true', 'false'])
  })
})

describe('SourceRow: the meter', () => {
  it('lights the bars for the reading: -24 dBFS is 0.6 of the scale, 7 of the 12 bars', () => {
    const { wrapper } = mountRow({ reading: normal })

    expect(meter(wrapper).attributes('aria-valuenow')).toBe('58')
    expect(wrapper.findAll('.kr-level-meter__bar.is-lit')).toHaveLength(7)
  })

  it('follows the readings as they come', async () => {
    const { wrapper } = mountRow({ reading: quiet })
    expect(meter(wrapper).attributes('aria-valuenow')).toBe('0')

    await wrapper.setProps({ reading: normal })

    expect(meter(wrapper).attributes('aria-valuenow')).toBe('58')
  })

  it('is empty without a reading', () => {
    const { wrapper } = mountRow({ reading: null })

    expect(meter(wrapper).attributes('aria-valuenow')).toBe('0')
  })

  it('is empty and crossed by the grey stroke of off while the channel is off (point 8)', () => {
    const { wrapper } = mountRow({ enabled: false, reading: normal })

    expect(meter(wrapper).attributes('aria-valuetext')).toBe('Off')
    expect(wrapper.findAll('.kr-level-meter__bar.is-lit')).toHaveLength(0)
    expect(meter(wrapper).classes()).toContain('kr-level-meter--off')
    expect(meter(wrapper).classes()).not.toContain('kr-level-meter--cut')
    expect(meter(wrapper).find('.kr-level-meter__cut').exists()).toBe(true)
    // Off is not unavailable: the device keeps its name.
    expect(wrapper.get('.kr-source-row__device').text()).toContain('MacBook Pro Microphone')
  })

  it('has no stroke while the channel is on', () => {
    const { wrapper } = mountRow({ enabled: true, reading: normal })

    expect(meter(wrapper).find('.kr-level-meter__cut').exists()).toBe(false)
  })
})

describe('SourceRow: the clip LED', () => {
  it('is out and hidden from assistive technology while the signal is fine', () => {
    const { wrapper } = mountRow({ reading: normal })

    expect(led(wrapper).classes()).not.toContain('is-lit')
    expect(led(wrapper).attributes('aria-hidden')).toBe('true')
    expect(led(wrapper).attributes('role')).toBeUndefined()
  })

  it('lights above -1 dBFS and says "Clipping" as an image', async () => {
    const { wrapper } = mountRow({ reading: normal })

    await wrapper.setProps({ reading: loud })

    expect(led(wrapper).classes()).toContain('is-lit')
    expect(led(wrapper).attributes('role')).toBe('img')
    expect(led(wrapper).attributes('aria-label')).toBe('Clipping')
    expect(led(wrapper).attributes('aria-hidden')).toBeUndefined()
  })

  it('says it in Brazilian Portuguese', async () => {
    const { wrapper } = mountRow({ reading: loud, locale: 'pt-BR' })
    await nextTick()

    expect(led(wrapper).attributes('aria-label')).toBe('Saturando')
  })

  it('goes out 1.5 s after the last clipping reading', async () => {
    vi.useFakeTimers()
    const { wrapper } = mountRow({ reading: normal })
    await wrapper.setProps({ reading: loud })
    await wrapper.setProps({ reading: normal })

    await vi.advanceTimersByTimeAsync(CLIP_HOLD_MS - 1)
    await nextTick()
    expect(led(wrapper).classes()).toContain('is-lit')
    await vi.advanceTimersByTimeAsync(1)
    await nextTick()
    expect(led(wrapper).classes()).not.toContain('is-lit')
  })

  it('stays out for a channel that is off', () => {
    const { wrapper } = mountRow({ enabled: false, reading: loud })

    expect(led(wrapper).classes()).not.toContain('is-lit')
  })
})

describe('SourceRow: the "no signal" hint', () => {
  it('shows after 5 s of silence, with the warning icon, and is announced politely', async () => {
    vi.useFakeTimers()
    const { wrapper } = mountRow({ reading: quiet })
    expect(note(wrapper).exists()).toBe(false)
    expect(live(wrapper).text()).toBe('')

    await vi.advanceTimersByTimeAsync(NO_SIGNAL_AFTER_MS)
    await nextTick()

    expect(note(wrapper).text()).toBe('No signal')
    expect(note(wrapper).find('svg').exists()).toBe(true)
    expect(note(wrapper).attributes('aria-hidden')).toBe('true')
    // The same words, once, for assistive technology, in a live region that was already there.
    expect(live(wrapper).text()).toBe('No signal')
  })

  it('does not show for a channel that is off', async () => {
    vi.useFakeTimers()
    const { wrapper } = mountRow({ enabled: false, reading: quiet })

    await vi.advanceTimersByTimeAsync(NO_SIGNAL_AFTER_MS * 2)
    await nextTick()

    expect(note(wrapper).exists()).toBe(false)
  })

  it('goes away when the signal comes back', async () => {
    vi.useFakeTimers()
    const { wrapper } = mountRow({ reading: quiet })
    await vi.advanceTimersByTimeAsync(NO_SIGNAL_AFTER_MS)
    await nextTick()

    await wrapper.setProps({ reading: normal })

    expect(note(wrapper).exists()).toBe(false)
    expect(live(wrapper).text()).toBe('')
  })

  it('says it in Brazilian Portuguese', async () => {
    vi.useFakeTimers()
    const { wrapper } = mountRow({ reading: quiet, locale: 'pt-BR' })

    await vi.advanceTimersByTimeAsync(NO_SIGNAL_AFTER_MS)
    await nextTick()

    expect(note(wrapper).text()).toBe('Sem sinal')
  })
})

describe('SourceRow: a channel that cannot be used here', () => {
  const EXPLANATION = 'System audio is not available on Linux in this version.'

  it('shows its pin off and disabled, whatever the setting says', () => {
    const { wrapper } = mountRow({ enabled: true, unavailable: EXPLANATION })

    expect(pin(wrapper).attributes('aria-checked')).toBe('false')
    expect(pin(wrapper).attributes('disabled')).toBeDefined()
  })

  it('says "Unavailable" in place of the device, with no menu, and ties the switch to the reason', () => {
    const { wrapper } = mountRow({ unavailable: EXPLANATION })

    // As in Idle (DESIGN_SPEC 4.2, 2026-12-14, point 8): the word takes the place of the device,
    // so that it never reads as merely off; the reason is its tooltip.
    expect(wrapper.get('.kr-source-row__device').text()).toBe('Unavailable')
    expect(wrapper.get('.kr-source-row__device').classes()).toContain('is-unavailable')
    expect(wrapper.get('.kr-source-row__device-name').attributes('title')).toBe(EXPLANATION)
    expect(wrapper.get('.kr-source-row__device-name').attributes('data-overflow')).toBeUndefined()
    expect(deviceButton(wrapper).exists()).toBe(false)
    // The explanation is not a hint: no line under it, no warning icon.
    expect(note(wrapper).exists()).toBe(false)
    expect(live(wrapper).text()).toBe(EXPLANATION)
    expect(pin(wrapper).attributes('aria-describedby')).toBe(live(wrapper).attributes('id'))
  })

  it('has its meter cut, and no clip and no hint, whatever the readings say', async () => {
    vi.useFakeTimers()
    const { wrapper } = mountRow({ unavailable: EXPLANATION, reading: loud })

    await vi.advanceTimersByTimeAsync(NO_SIGNAL_AFTER_MS * 2)
    await nextTick()

    // The cut of Idle (DESIGN_SPEC 3.3): empty bars crossed by a diagonal stroke, named Unavailable.
    expect(meter(wrapper).classes()).toContain('kr-level-meter--cut')
    expect(meter(wrapper).classes()).not.toContain('kr-level-meter--off')
    expect(meter(wrapper).find('.kr-level-meter__cut').exists()).toBe(true)
    expect(meter(wrapper).attributes('aria-label')).toBe('Unavailable')
    expect(meter(wrapper).attributes('aria-valuetext')).toBe('Muted')
    expect(wrapper.findAll('.kr-level-meter__bar.is-lit')).toHaveLength(0)
    expect(led(wrapper).classes()).not.toContain('is-lit')
    expect(note(wrapper).exists()).toBe(false)
    expect(wrapper.get('.kr-source-row__device').text()).toBe('Unavailable')
  })

  it('names the cut meter, and says the word, in the language of the app', () => {
    const { wrapper } = mountRow({ unavailable: EXPLANATION, locale: 'pt-BR' })

    expect(meter(wrapper).attributes('aria-label')).toBe('Indisponível')
    expect(wrapper.get('.kr-source-row__device').text()).toBe('Indisponível')
  })

  it('takes the place of the device text in the compact row', () => {
    const { wrapper } = mountRow({ layout: 'row', unavailable: EXPLANATION })

    expect(wrapper.get('.kr-source-row__device').text()).toBe('Unavailable')
    expect(live(wrapper).text()).toBe(EXPLANATION)
    expect(meter(wrapper).find('.kr-level-meter__cut').exists()).toBe(true)
  })

  it('does not describe the switch when there is nothing to explain', () => {
    const { wrapper } = mountRow()

    expect(pin(wrapper).attributes('aria-describedby')).toBeUndefined()
  })

  it('treats an empty explanation as none', () => {
    const { wrapper } = mountRow({ unavailable: '' })

    expect(pin(wrapper).attributes('disabled')).toBeUndefined()
    expect(note(wrapper).exists()).toBe(false)
    expect(meter(wrapper).find('.kr-level-meter__cut').exists()).toBe(false)
  })
})
