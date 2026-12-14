import { flushPromises } from '@vue/test-utils'
import { ref, type Component } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mountWithApp } from '../../../tests/component/helpers/mountWithApp'
import { createContractKeyrec } from '../../../tests/component/helpers/fakeKeyrec'
import type { PermissionsSnapshot } from '../../shared/ipc/permissions'
import type { RecordingSnapshot } from '../../shared/ipc/recording'
import type { SourceList } from '../../shared/ipc/capture-sources'
import type { ModelInfo, Transcript } from '../../shared/transcription/types'
import { DEFAULT_SETTINGS } from '../../shared/settingsSchema'
import { RECORDING_STATES } from '../../shared/machine/states'
import { BOOT_SNAPSHOT, recordingSnapshotKey } from '../plugins/recording'
import { useToasts } from '../components/composite/useToasts'
import CountdownView from './CountdownView.vue'
import countdownSfc from './CountdownView.vue?raw'
import DoneView from './DoneView.vue'
import ErrorView from './ErrorView.vue'
import FirstModelView from './FirstModelView.vue'
import IdleView from './IdleView.vue'
import PermissionsView from './PermissionsView.vue'
import RecordingView from './RecordingView.vue'
import PausedView from './PausedView.vue'
import SourceSelectView from './SourceSelectView.vue'
import TranscribingView from './TranscribingView.vue'
import { VIEW_FILES, formOf, viewFor } from './index'
import type { OpenMicMeter } from '../composables/micMeter'

// The microphone test of Sources (point 6) opens no real microphone here: jsdom has none.
const micTest = vi.hoisted(() => ({ open: vi.fn<OpenMicMeter>(), stop: vi.fn() }))
vi.mock('../composables/micMeter', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../composables/micMeter')>()),
  openMicMeter: micTest.open,
}))
micTest.open.mockImplementation(() => Promise.resolve({ stop: micTest.stop }))

// UI-06, UI-07: the views with a fake bridge; the snapshot is provided as the recording plugin does.

const RID = '0b7e4c52-5a58-4b0a-9a35-2d6f6f3c1a11'
const CAPS_LINUX = {
  platform: 'linux',
  systemAudio: { available: false, reason: 'linux-loopback-disabled', minOsVersion: null },
  systemPicker: false,
  displayServer: 'x11',
} as const

function mountView(
  component: Component,
  snapshot: Partial<RecordingSnapshot> = {},
  setup?: (fake: ReturnType<typeof createContractKeyrec>) => void,
  props: Record<string, unknown> = {},
) {
  const fake = createContractKeyrec()
  setup?.(fake)
  const mounted = mountWithApp(component, {
    keyrec: fake,
    props,
    global: {
      provide: { [recordingSnapshotKey as symbol]: ref({ ...BOOT_SNAPSHOT, ...snapshot }) },
    },
  })
  return { ...mounted, api: fake.keyrec, fake }
}

describe('the view registry', () => {
  it('names a view file for every state of the machine, and the pill for recording/paused', () => {
    for (const state of RECORDING_STATES) expect(VIEW_FILES[state]).toMatch(/View\.vue$/)
    expect(VIEW_FILES.settings).toBe('./settings/SettingsView.vue')
    expect(RECORDING_STATES.filter((state) => formOf(state) === 'pill')).toEqual([
      'recording',
      'paused',
    ])
    for (const state of RECORDING_STATES) expect(viewFor(state)).toBeDefined()
  })
})

describe('Idle', () => {
  it('starts, opens Sources and Settings, and hides with ✕', async () => {
    const { wrapper, api } = mountView(IdleView, { state: 'idle' })
    await wrapper.get('[aria-label="rec, Start recording"]').trigger('click')
    await wrapper.get('.kr-idle__source').trigger('click')
    await wrapper.get('[aria-label="Settings"]').trigger('click')
    await wrapper.get('[aria-label="Close"]').trigger('click')
    expect(api.recording.command.mock.calls.map(([c]) => c)).toEqual([
      'toggleRecording',
      'selectSource',
      'openSettings',
      'hide',
    ])
  })

  it('shows a kept area on its source line, by its size, and REC records it (DESIGN_SPEC 4.2)', async () => {
    const { wrapper, api } = mountView(IdleView, {
      state: 'idle',
      source: { kind: 'region', id: null },
      region: { x: 480, y: 270, width: 960, height: 540 },
    })
    expect(wrapper.get('.kr-idle__source').text()).toContain('960 × 540')
    await wrapper.get('[aria-label="rec, Start recording"]').trigger('click')
    expect(api.recording.command).toHaveBeenCalledWith('toggleRecording')
  })

  it('disables the system audio with its reason where capture.caps says unavailable', async () => {
    const { wrapper } = mountView(IdleView, { state: 'idle' }, (fake) => {
      fake.keyrec.capture.getCapabilities.mockResolvedValue(CAPS_LINUX)
    })
    await flushPromises()
    const sys = wrapper.get('[aria-label="System audio"]')
    expect(sys.attributes('disabled')).toBeDefined()
    expect(sys.attributes('aria-checked')).toBe('false')
    // The word in place of the device (2026-12-14, point 8); the reason is its tooltip and describes
    // the pin.
    const device = wrapper.get('.kr-idle__device.is-unavailable')
    expect(device.text()).toBe('Unavailable')
    expect(device.attributes('title')).toBe('Not available on this system')
    const description = wrapper.get(`#${sys.attributes('aria-describedby') ?? ''}`)
    expect(description.text()).toBe('Not available on this system')
    expect(wrapper.find('[role="meter"].kr-level-meter--cut').attributes('aria-label')).toBe(
      'Unavailable',
    )
    expect(wrapper.find('.kr-level-meter--off').exists()).toBe(false)
  })

  it('flips MIC and SYS by their labels, the <label>s of the pins (point 17)', async () => {
    const { wrapper, api } = mountView(IdleView, { state: 'idle' }, (fake) => {
      fake.keyrec.settings.set.mockResolvedValue({ ...DEFAULT_SETTINGS })
    })
    await flushPromises()
    const labels = wrapper.findAll('label.kr-idle__tag')
    expect(labels.map((label) => label.text())).toEqual(['Mic', 'Sys'])
    const mic = wrapper.get('[role="switch"][aria-label="Microphone"]')
    const sys = wrapper.get('[role="switch"][aria-label="System audio"]')
    expect(labels[0]?.attributes('for')).toBe(mic.attributes('id'))
    expect(labels[1]?.attributes('for')).toBe(sys.attributes('id'))

    await labels[0]?.trigger('click')
    expect(api.settings.set).toHaveBeenLastCalledWith({ capture: { micEnabled: false } })
    await labels[1]?.trigger('click')
    expect(api.settings.set).toHaveBeenLastCalledWith({ capture: { systemAudioEnabled: false } })
    // One control per channel: the labels are not buttons and take no focus.
    expect(wrapper.findAll('[role="switch"]')).toHaveLength(2)
    expect(labels.every((label) => label.attributes('tabindex') === undefined)).toBe(true)
  })

  it('leaves the SYS label inert when the system audio is unavailable', async () => {
    const { wrapper, api } = mountView(IdleView, { state: 'idle' }, (fake) => {
      fake.keyrec.capture.getCapabilities.mockResolvedValue(CAPS_LINUX)
    })
    await flushPromises()
    const sysLabel = wrapper.findAll('label.kr-idle__tag')[1]
    expect(sysLabel?.classes()).toContain('is-disabled')
    await sysLabel?.trigger('click')
    expect(api.settings.set).not.toHaveBeenCalled()
  })

  it('crosses the meter of a channel that is off with the grey stroke, not the cut (point 8)', async () => {
    const { wrapper } = mountView(IdleView, { state: 'idle' }, (fake) => {
      fake.keyrec.settings.get.mockResolvedValue({
        ...DEFAULT_SETTINGS,
        capture: { ...DEFAULT_SETTINGS.capture, micEnabled: false },
      })
    })
    await flushPromises()
    const meters = wrapper.findAll('[role="meter"]')
    expect(meters[0]?.classes()).toContain('kr-level-meter--off')
    expect(meters[0]?.attributes('aria-valuetext')).toBe('Off')
    expect(meters[1]?.classes()).not.toContain('kr-level-meter--off')
    expect(wrapper.find('.kr-level-meter--cut').exists()).toBe(false)
    expect(wrapper.findAll('.kr-idle__device').map((device) => device.text())).toEqual([
      'Default microphone',
      'System Audio',
    ])
  })

  it('veils everything but ✕ when the disk is too full, in Portuguese too', () => {
    const { wrapper } = mountView(IdleView, { state: 'idle', error: 'CAP_E_DISK_LOW' })
    expect(wrapper.classes()).toContain('is-blocked')
    expect(wrapper.text()).toContain('Not enough space')
    const pt = mountView(IdleView, { state: 'idle' })
    expect(pt.wrapper.text()).toContain('Start recording')
  })
})

describe('Sources', () => {
  it('goes back with Back and DONE, and REGION chooses the region at once', async () => {
    const { wrapper, api } = mountView(SourceSelectView, { state: 'sourceSelect' })
    await wrapper.get('.kr-view__link').trigger('click')
    const done = wrapper.findAll('button').find((button) => button.text() === 'Done')
    await done?.trigger('click')
    const region = wrapper.findAll('button').find((button) => button.text() === 'Region')
    await region?.trigger('click')
    expect(api.recording.command.mock.calls.map(([c]) => c)).toEqual(['back', 'back'])
    expect(api.recording.chooseSource).toHaveBeenCalledWith({ kind: 'region', id: null })
  })

  it('goes back to Idle on Escape (SM-06), and leaves an Escape that a control kept', () => {
    const { api } = mountView(SourceSelectView, { state: 'sourceSelect' })
    const kept = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    kept.preventDefault()
    window.dispatchEvent(kept)
    expect(api.recording.command).not.toHaveBeenCalled()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    expect(api.recording.command.mock.calls.map(([c]) => c)).toEqual(['back'])
  })

  it('with the area kept, the footer has the caption and DONE only: DONE goes back to Idle with it (2026-12-09)', async () => {
    const { wrapper, api } = mountView(SourceSelectView, {
      state: 'sourceSelect',
      source: { kind: 'region', id: null },
    })
    const foot = wrapper.get('.kr-view__foot')
    expect(foot.get('.kr-sources__region').text()).toBe('Area kept for your next recording.')
    // One key, the same DONE as without an area: no REC in Sources (DESIGN_SPEC 4.2).
    expect(foot.findAll('button').map((button) => button.text())).toEqual(['Done'])
    expect(wrapper.find('.keycap--red-rec').exists()).toBe(false)
    await foot.get('button').trigger('click')
    expect(api.recording.command.mock.calls.map(([c]) => c)).toEqual(['back'])
    expect(api.recording.chooseSource).not.toHaveBeenCalled()
  })

  it('without an area, the footer is DONE alone, with no caption', () => {
    const { wrapper } = mountView(SourceSelectView, { state: 'sourceSelect' })
    const foot = wrapper.get('.kr-view__foot')
    expect(foot.find('.kr-sources__region').exists()).toBe(false)
    expect(foot.findAll('button').map((button) => button.text())).toEqual(['Done'])
  })

  describe('the area kept, on its display (DESIGN_SPEC 4.2, preview P1)', () => {
    afterEach(() => {
      vi.unstubAllGlobals()
    })

    const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg=='
    const LISTING: SourceList = {
      picker: 'app',
      sources: [
        { id: 'screen:1:0', kind: 'screen', name: 'Display 1', displayId: '1', thumbnail: JPEG },
        { id: 'screen:2:0', kind: 'screen', name: 'Display 2', displayId: '2', thumbnail: JPEG },
        { id: 'window:9:0', kind: 'window', name: 'Terminal', displayId: '', thumbnail: JPEG },
      ],
    }

    function mountKept(screen = { width: 1920, height: 1080, ratio: 1 }) {
      vi.stubGlobal('screen', { width: screen.width, height: screen.height })
      vi.stubGlobal('devicePixelRatio', screen.ratio)
      return mountView(
        SourceSelectView,
        {
          state: 'sourceSelect',
          source: { kind: 'region', id: null },
          region: { x: 480, y: 270, width: 960, height: 540 },
        },
        (fake) => {
          fake.keyrec.sources.list.mockResolvedValue(LISTING)
        },
      )
    }

    it('lists the displays under the Region label, the first one chosen with the area on it', async () => {
      const { wrapper } = mountKept()
      await flushPromises()
      expect(wrapper.get('.kr-source-picker__label--grid').text()).toBe('Region')
      const tiles = wrapper.findAll('.kr-thumb')
      expect(tiles.map((tile) => tile.get('.kr-thumb__name').text())).toEqual([
        'Display 1',
        'Display 2',
      ])
      expect(tiles.map((tile) => tile.attributes('aria-checked'))).toEqual(['true', 'false'])
      expect(tiles[1]?.find('.kr-thumb__area').exists()).toBe(false)
      const area = tiles[0]?.get('.kr-thumb__area')
      expect(area?.attributes('style')).toContain('left: 25%')
      expect(area?.attributes('style')).toContain('top: 25%')
      expect(area?.attributes('style')).toContain('width: 50%')
      expect(area?.attributes('style')).toContain('height: 50%')
      expect(area?.get('.kr-thumb__size').text()).toBe('960 × 540')
    })

    it('measures the display in physical pixels: the size of this screen times its scale', async () => {
      const { wrapper } = mountKept({ width: 960, height: 540, ratio: 2 })
      await flushPromises()
      expect(wrapper.get('.kr-thumb__area').attributes('style')).toContain('left: 25%')
    })

    it('goes to SCREEN on the other display, and keeps the area on its own', async () => {
      const { wrapper, api } = mountKept()
      await flushPromises()
      await wrapper.findAll('.kr-thumb')[0]?.trigger('click')
      expect(api.recording.chooseSource).not.toHaveBeenCalled()
      await wrapper.findAll('.kr-thumb')[1]?.trigger('click')
      expect(api.recording.chooseSource).toHaveBeenCalledWith({ kind: 'screen', id: 'screen:2:0' })
    })
  })

  describe('the live MIC meter (2026-12-14, point 6)', () => {
    afterEach(() => {
      micTest.open.mockClear()
      micTest.stop.mockClear()
    })

    const consent = (status: PermissionsSnapshot['microphone']['status']): PermissionsSnapshot => ({
      platform: 'win32',
      microphone: { status, action: status === 'granted' ? 'none' : 'settings' },
      screen: { status: 'granted', action: 'none' },
      relaunchRequired: false,
      notes: [],
    })

    function withMic(
      micEnabled: boolean,
      micDeviceId: string | null = 'usb-1',
      status: PermissionsSnapshot['microphone']['status'] = 'granted',
    ) {
      return (fake: ReturnType<typeof createContractKeyrec>) => {
        fake.keyrec.settings.get.mockResolvedValue({
          ...DEFAULT_SETTINGS,
          capture: { ...DEFAULT_SETTINGS.capture, micEnabled, micDeviceId },
        })
        fake.keyrec.permissions.status.mockResolvedValue(consent(status))
      }
    }

    it('measures the chosen microphone while Sources is shown, with no button, and lets it go when the view goes', async () => {
      const { wrapper } = mountView(SourceSelectView, { state: 'sourceSelect' }, withMic(true))
      await flushPromises()

      expect(micTest.open).toHaveBeenCalledTimes(1)
      expect(micTest.open.mock.calls[0]?.[0]).toBe('usb-1')
      const mic = wrapper.get('[role="group"][aria-label="Microphone"]')
      expect(mic.get('[role="meter"]').attributes('aria-valuenow')).toBe('0')
      micTest.open.mock.calls[0]?.[1]({ rms: -24, peak: -12 })
      await flushPromises()
      expect(mic.get('[role="meter"]').attributes('aria-valuenow')).toBe('58')
      // The system audio is not measured outside a recording: its meter stays still.
      const system = wrapper.get('[role="group"][aria-label="System audio"]')
      expect(system.get('[role="meter"]').attributes('aria-valuenow')).toBe('0')

      wrapper.unmount()
      expect(micTest.stop).toHaveBeenCalledTimes(1)
    })

    it('opens the default microphone when none is chosen, as the capture does', async () => {
      mountView(SourceSelectView, { state: 'sourceSelect' }, withMic(true, null))
      await flushPromises()

      expect(micTest.open.mock.calls[0]?.[0]).toBeNull()
    })

    it('measures nothing while the microphone is off', async () => {
      mountView(SourceSelectView, { state: 'sourceSelect' }, withMic(false))
      await flushPromises()

      expect(micTest.open).not.toHaveBeenCalled()
    })

    it('opens no microphone the OS has not let the app use, so it never prompts, and starts once it does', async () => {
      const { fake } = mountView(
        SourceSelectView,
        { state: 'sourceSelect' },
        withMic(true, 'usb-1', 'not-determined'),
      )
      await flushPromises()
      expect(micTest.open).not.toHaveBeenCalled()

      fake.emit('permissions.onChanged', consent('granted'))
      await flushPromises()
      expect(micTest.open).toHaveBeenCalledTimes(1)

      fake.emit('permissions.onChanged', consent('denied'))
      await flushPromises()
      expect(micTest.stop).toHaveBeenCalledTimes(1)
    })

    it('measures where the OS cannot say (unknown, Linux)', async () => {
      mountView(SourceSelectView, { state: 'sourceSelect' }, withMic(true, null, 'unknown'))
      await flushPromises()

      expect(micTest.open).toHaveBeenCalledTimes(1)
    })

    it('stops before a countdown starts from Sources (a start with an area kept)', async () => {
      const snapshot = ref<RecordingSnapshot>({ ...BOOT_SNAPSHOT, state: 'sourceSelect' })
      const fake = createContractKeyrec()
      withMic(true)(fake)
      const { wrapper } = mountWithApp(SourceSelectView, {
        keyrec: fake,
        global: { provide: { [recordingSnapshotKey as symbol]: snapshot } },
      })
      await flushPromises()
      expect(micTest.open).toHaveBeenCalledTimes(1)

      snapshot.value = { ...snapshot.value, state: 'countdown' }
      await flushPromises()

      expect(micTest.stop).toHaveBeenCalledTimes(1)
      wrapper.unmount()
    })
  })

  it('explains the disabled system audio', async () => {
    const { wrapper } = mountView(SourceSelectView, { state: 'sourceSelect' }, (fake) => {
      fake.keyrec.capture.getCapabilities.mockResolvedValue(CAPS_LINUX)
    })
    await flushPromises()
    const system = wrapper.get('[role="group"][aria-label="System audio"]')
    expect(system.get('.kr-source-row__device').text()).toBe('Unavailable')
    expect(system.text()).toContain('Not available on this system')
  })
})

describe('Countdown', () => {
  it('shows the seconds left and Esc cancels', async () => {
    const { wrapper, api } = mountView(CountdownView, {
      state: 'countdown',
      countdownEndsAt: Date.now() + 2500,
      countdownSec: 3,
    })
    expect(wrapper.get('[role="timer"]').attributes('aria-label')).toBe('Recording starts in 3')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(api.recording.command).toHaveBeenCalledWith('toggleRecording')
  })

  it('restarts the shake with every new digit: a fresh element per number', async () => {
    vi.useFakeTimers()
    try {
      const { wrapper } = mountView(CountdownView, {
        state: 'countdown',
        countdownEndsAt: Date.now() + 2500,
        countdownSec: 3,
      })
      const first = wrapper.get('.kr-countdown__cap').element
      vi.advanceTimersByTime(200)
      await flushPromises()
      // Same number: same element, the shake is not restarted.
      expect(wrapper.get('.kr-countdown__cap').element).toBe(first)
      vi.advanceTimersByTime(400)
      await flushPromises()
      expect(wrapper.get('[role="timer"]').attributes('aria-label')).toBe('Recording starts in 2')
      const second = wrapper.get('.kr-countdown__cap').element
      expect(second).not.toBe(first)
      vi.advanceTimersByTime(1000)
      await flushPromises()
      expect(wrapper.get('[role="timer"]').attributes('aria-label')).toBe('Recording starts in 1')
      expect(wrapper.get('.kr-countdown__cap').element).not.toBe(second)
    } finally {
      vi.useRealTimers()
    }
  })

  describe('the particles (in place of the ring, 2026-12-10)', () => {
    // A getter: the deadline is taken when the test mounts, not when the file loads.
    const live = {
      state: 'countdown' as const,
      get countdownEndsAt() {
        return Date.now() + 2500
      },
      countdownSec: 3,
    }
    const stubMotion = () => {
      const cancel = vi.fn()
      const animate = vi.fn(() => ({ cancel }) as unknown as Animation)
      Object.defineProperty(HTMLElement.prototype, 'animate', {
        value: animate,
        configurable: true,
      })
      return { animate, cancel }
    }
    afterEach(() => {
      delete (HTMLElement.prototype as { animate?: unknown }).animate
    })

    it('the ring and the ripple are gone; the timer keeps its role and label', () => {
      const { wrapper } = mountView(CountdownView, live)
      expect(wrapper.find('svg').exists()).toBe(false)
      expect(countdownSfc).not.toMatch(/kr-countdown__ring|kr-cd-ring|kr-cd-ripple|::after/u)
      expect(wrapper.get('[role="timer"]').attributes('aria-label')).toBe('Recording starts in 3')
    })

    it('fires 12 particles on the 3, behind the cap, hidden from assistive tech', async () => {
      const { animate, cancel } = stubMotion()
      const { wrapper } = mountView(CountdownView, live)
      await flushPromises()
      const fx = wrapper.get('.kr-countdown__fx')
      expect(fx.attributes('aria-hidden')).toBe('true')
      expect(fx.findAll('i')).toHaveLength(12)
      expect(animate).toHaveBeenCalledTimes(12)
      wrapper.unmount()
      expect(cancel).toHaveBeenCalledTimes(12)
    })

    it('does not fire with reduced motion', async () => {
      const { animate } = stubMotion()
      const { wrapper } = mountWithApp(CountdownView, {
        reducedMotion: true,
        global: {
          provide: { [recordingSnapshotKey as symbol]: ref({ ...BOOT_SNAPSHOT, ...live }) },
        },
      })
      await flushPromises()
      expect(animate).not.toHaveBeenCalled()
      expect(wrapper.get('.kr-countdown__fx').findAll('i')).toHaveLength(0)
    })
  })

  describe('the shake (kr-cd-shake)', () => {
    const css = countdownSfc
    const block = (re: RegExp): string => re.exec(css)?.[1] ?? ''

    it('runs 320ms, linear, on the cap, alongside the press', () => {
      const cap = block(/\n\.kr-countdown__cap \{([^}]*)\}/u)
      expect(cap).toMatch(/kr-cd-tap 1s both,\s*kr-cd-shake 320ms linear both/u)
      expect(cap).toMatch(/transform-origin: center/u)
    })

    it('moves only translate and rotate, through the values of the decision', () => {
      const frames = block(/@keyframes kr-cd-shake \{([\s\S]*?)\n\}/u)
      const props = [...frames.matchAll(/([a-z-]+):/gu)].map((m) => m[1])
      expect(new Set(props)).toEqual(new Set(['translate', 'rotate']))
      const offsets = [...frames.matchAll(/([\d.]+)% \{/gu)].map((m) => Number(m[1]))
      expect(offsets).toEqual([0, 12.5, 25, 37.5, 50, 62.5, 75, 87.5, 100])
      const x = [...frames.matchAll(/translate: (-?[\d.]+)/gu)].map((m) => Number(m[1]))
      expect(x).toEqual([0, -2.5, 2.5, -2, 2, -1.2, 1.2, -0.5, 0])
      const r = [...frames.matchAll(/rotate: (-?[\d.]+)deg/gu)].map((m) => Number(m[1]))
      expect(r).toEqual([0, -2, 2, -1.5, 1.5, -0.8, 0.8, -0.3, 0])
    })

    it('does not shake with reduced motion', () => {
      const reduced = block(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/u)
      expect(reduced).toMatch(/\.kr-countdown__cap,[\s\S]*?animation: none/u)
    })
  })
})

describe('the pill', () => {
  // DESIGN_SPEC 4.4 v1.6.1+: [II] and ⋯ at the left, the readouts and the mic mute in the middle,
  // the lit [■] at the far right (it was the other way round before the design moved the stop).
  it('has pause and more at the left, the readouts and the mic in the middle, the lit stop at the right', async () => {
    const { wrapper, api } = mountView(RecordingView, {
      state: 'recording',
      startedAt: Date.now() - 5000,
    })
    const buttons = wrapper.findAll('button').map((b) => b.attributes('aria-label'))
    expect(buttons).toEqual(['Pause', 'More', 'Mute microphone', 'Stop'])
    expect(wrapper.findAll('.keycap').at(-1)?.classes()).toContain('keycap--lit')
    expect(wrapper.get('.kr-pill__end').attributes('aria-label')).toBe('Stop')
    await wrapper.get('[aria-label="Pause"]').trigger('click')
    await wrapper.get('[aria-label="Stop"]').trigger('click')
    expect(api.recording.command.mock.calls.map(([c]) => c)).toEqual([
      'togglePause',
      'toggleRecording',
    ])
  })

  it('paused: resume in place of pause, the light off, "Paused" for screen readers', () => {
    const { wrapper } = mountView(PausedView, {
      state: 'paused',
      startedAt: 1000,
      pausedAt: 5000,
    })
    expect(wrapper.find('[aria-label="Resume"]').exists()).toBe(true)
    expect(wrapper.findAll('.keycap').at(-1)?.classes()).not.toContain('keycap--lit')
    expect(wrapper.get('[aria-live="polite"]').text()).toBe('Paused')
  })
})

describe('the mic mute of the pill (DESIGN_SPEC 4.4)', () => {
  const mic = (wrapper: ReturnType<typeof mountView>['wrapper']) =>
    wrapper.get('[aria-label="Mute microphone"]')

  it('is a toggle with a fixed label: live, then muted (sunk, mic-off)', async () => {
    const live = mountView(RecordingView, { state: 'recording' })
    await flushPromises()
    expect(mic(live.wrapper).attributes('aria-pressed')).toBe('false')
    expect(mic(live.wrapper).attributes('aria-keyshortcuts')).toBe('Control+Shift+U')
    expect(mic(live.wrapper).attributes('title')).toMatch(/^Mute mic · /)
    await mic(live.wrapper).trigger('click')
    expect(live.api.recording.setMicMuted).toHaveBeenCalledWith({ muted: true })

    const muted = mountView(RecordingView, { state: 'recording', micMuted: true })
    expect(mic(muted.wrapper).attributes('aria-pressed')).toBe('true')
    expect(mic(muted.wrapper).attributes('title')).toMatch(/^Unmute mic · /)
    expect(mic(muted.wrapper).classes()).toContain('kr-icon-button--toggle')
  })

  it('is unavailable when the recording has no working mic: disabled, with its own title', () => {
    const { wrapper } = mountView(RecordingView, { state: 'recording', micAvailable: false })
    expect(mic(wrapper).attributes('disabled')).toBeDefined()
    expect(mic(wrapper).attributes('title')).toBe('Microphone unavailable')
  })

  it('puts the meter in the muted state when nothing goes into the file, but not while paused', () => {
    const silent = mountView(RecordingView, {
      state: 'recording',
      micMuted: true,
      systemMuted: true,
    })
    expect(silent.wrapper.get('.kr-level-meter').classes()).toContain('kr-level-meter--muted')
    const live = mountView(RecordingView, { state: 'recording', micMuted: true })
    expect(live.wrapper.get('.kr-level-meter').classes()).not.toContain('kr-level-meter--muted')
    const paused = mountView(
      PausedView,
      { state: 'paused', micMuted: true, systemMuted: true },
      undefined,
    )
    expect(paused.wrapper.get('.kr-level-meter').classes()).not.toContain('kr-level-meter--muted')
  })

  it('announces a mute, whoever made it', async () => {
    const recording = ref({ ...BOOT_SNAPSHOT, state: 'recording' as const })
    const fake = createContractKeyrec()
    const { wrapper } = mountWithApp(RecordingView, {
      keyrec: fake,
      global: { provide: { [recordingSnapshotKey as symbol]: recording } },
    })
    recording.value = { ...recording.value, micMuted: true }
    await flushPromises()
    expect(wrapper.get('[aria-live="polite"]').text()).toBe('Microphone muted')
    recording.value = { ...recording.value, systemMuted: true }
    await flushPromises()
    expect(wrapper.get('[aria-live="polite"]').text()).toBe('System audio muted')
  })
})

describe('the pill menu (DESIGN_SPEC 4.4, Jornada 10)', () => {
  const open = async (wrapper: ReturnType<typeof mountView>['wrapper']) => {
    await wrapper.get('[aria-label="More"]').trigger('click')
    return wrapper.findAll('.kr-menu [role^="menuitem"]')
  }
  const pick = async (wrapper: ReturnType<typeof mountView>['wrapper'], label: string) => {
    const item = (await open(wrapper)).find((el) => el.text().startsWith(label))
    if (!item) throw new Error(`no menu item ${label}`)
    await item.trigger('click')
    await flushPromises()
  }

  it('lists Mute mic, Mute system, Add marker, Keep controls open (a checkbox) and Discard…, in order', async () => {
    const { wrapper } = mountView(RecordingView, { state: 'recording' })
    await flushPromises()
    const items = await open(wrapper)
    expect(items.map((item) => item.get('.kr-menu__label').text())).toEqual([
      'Mute mic',
      'Mute system',
      'Add marker',
      'Keep controls open',
      'Discard…',
    ])
    expect(items[0]?.attributes('aria-keyshortcuts')).toBe('Control+Shift+U')
    expect(items[3]?.attributes('role')).toBe('menuitemcheckbox')
    expect(items[3]?.attributes('aria-checked')).toBe('false')
    // The ✓ goes at the right, where a hint would sit (3.6), so no entry gets a check column.
    expect(items[3]?.find('.kr-menu__check-end').exists()).toBe(true)
    expect(wrapper.find('.kr-menu__check').exists()).toBe(false)
    expect(wrapper.findAll('.kr-menu [role="separator"]')).toHaveLength(2)
  })

  it('mutes or unmutes the mic and the system audio as the snapshot says', async () => {
    const { wrapper, api } = mountView(RecordingView, {
      state: 'recording',
      micMuted: true,
      systemMuted: true,
    })
    await pick(wrapper, 'Unmute mic')
    expect(api.recording.setMicMuted).toHaveBeenCalledWith({ muted: false })
    await pick(wrapper, 'Unmute system')
    expect(api.recording.setSystemMuted).toHaveBeenCalledWith({ muted: false })
  })

  it('disables Mute mic when the mic is unavailable, and Add marker while paused', async () => {
    const recording = mountView(RecordingView, { state: 'recording', micAvailable: false })
    const items = await open(recording.wrapper)
    expect(items[0]?.attributes('aria-disabled')).toBe('true')
    const paused = mountView(PausedView, { state: 'paused', startedAt: 1, pausedAt: 2 })
    const pausedItems = await open(paused.wrapper)
    expect(pausedItems[2]?.attributes('aria-disabled')).toBe('true')
  })

  it('adds a marker and shows its time for a moment', async () => {
    const { wrapper, api } = mountView(RecordingView, { state: 'recording' }, (fake) => {
      fake.keyrec.recording.addMarker.mockResolvedValue({ atMs: 12_000 })
    })
    await pick(wrapper, 'Add marker')
    expect(api.recording.addMarker).toHaveBeenCalled()
    // The flag of Add marker and the time, in place of the meter (DESIGN_SPEC 4.4, 3.9).
    expect(wrapper.get('.kr-pill__marker').text()).toBe('0:12')
    expect(wrapper.find('.kr-pill__marker svg').exists()).toBe(true)
  })

  it('keeps the controls open: saved as pill.controls, which the next recording starts with', async () => {
    const { wrapper, api } = mountView(RecordingView, { state: 'recording' }, (fake) => {
      fake.keyrec.settings.set.mockResolvedValue({
        ...DEFAULT_SETTINGS,
        pill: { controls: 'expanded' },
      })
    })
    await pick(wrapper, 'Keep controls open')
    expect(api.settings.set).toHaveBeenCalledWith({ pill: { controls: 'expanded' } })
    expect(wrapper.find('[role="group"][aria-label="More controls"]').exists()).toBe(true)
    expect(wrapper.get('[aria-live="polite"]').text()).toBe('Controls open')
  })

  it('asks before discarding, under the pill: hold DISCARD, ✕ and Esc keep recording (Jornada 11)', async () => {
    const { toasts, clear } = useToasts()
    clear()
    const { wrapper, api } = mountView(PausedView, {
      state: 'paused',
      startedAt: 1000,
      pausedAt: 768_000,
    })
    await pick(wrapper, 'Discard')
    // Nothing is squeezed into the 48px pill any more.
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false)
    expect(toasts.value).toHaveLength(1)
    const ask = toasts.value[0]
    expect(ask).toMatchObject({
      tone: 'warning',
      title: 'Discard this recording?',
      message: '12:47 of video and audio will be deleted. Hold to discard.',
      actionLabel: 'DISCARD',
      actionDeletes: true,
      close: true,
      closeLabel: 'Keep recording',
      hold: true,
      hint: 'keeps',
      dialog: true,
      duration: 0,
    })
    // No triangle: the warning's amber light says it (point 20).
    expect(ask?.icon).toBeUndefined()
    // Asking again does not stack a second question.
    await pick(wrapper, 'Discard')
    expect(toasts.value).toHaveLength(1)
    ask?.onAction?.()
    await flushPromises()
    expect(api.recording.discard).toHaveBeenCalledTimes(1)
    clear()
  })
})

describe('the controls kept open (DESIGN_SPEC 4.4, direction C)', () => {
  const expanded = (fake: ReturnType<typeof createContractKeyrec>) => {
    fake.keyrec.settings.get.mockResolvedValue({
      ...DEFAULT_SETTINGS,
      pill: { controls: 'expanded' },
    })
  }

  it('puts Mute system, Add marker, a hairline and Discard… in the row, and ⋯ becomes Collapse controls', async () => {
    const { wrapper } = mountView(RecordingView, { state: 'recording' }, expanded)
    await flushPromises()
    const group = wrapper.get('[role="group"][aria-label="More controls"]')
    expect(group.findAll('button').map((b) => b.attributes('aria-label'))).toEqual([
      'Mute system audio',
      'Add marker',
      'Discard recording…',
    ])
    expect(group.find('.kr-pill__sep').exists()).toBe(true)
    expect(wrapper.find('[aria-label="More"]').exists()).toBe(false)
    const collapse = wrapper.get('[aria-label="Collapse controls"]')
    expect(collapse.attributes('aria-expanded')).toBe('true')
    expect(collapse.attributes('aria-controls')).toBe(group.attributes('id'))
    const order = wrapper.findAll('button').map((b) => b.attributes('aria-label'))
    expect(order).toEqual([
      'Pause',
      'Collapse controls',
      'Mute microphone',
      'Mute system audio',
      'Add marker',
      'Discard recording…',
      'Stop',
    ])
  })

  it('opens with the controls kept open on the default settings (point 18)', async () => {
    const { wrapper } = mountView(RecordingView, { state: 'recording' }, (fake) => {
      fake.keyrec.settings.get.mockResolvedValue(DEFAULT_SETTINGS)
    })
    await flushPromises()
    expect(wrapper.find('[role="group"][aria-label="More controls"]').exists()).toBe(true)
    expect(wrapper.find('[aria-label="Collapse controls"]').exists()).toBe(true)
    expect(wrapper.find('[aria-label="More"]').exists()).toBe(false)
  })

  it('mutes the system audio as a toggle, and disables Add marker while paused', async () => {
    const recording = mountView(RecordingView, { state: 'recording' }, expanded)
    await flushPromises()
    const system = recording.wrapper.get('[aria-label="Mute system audio"]')
    expect(system.attributes('aria-pressed')).toBe('false')
    await system.trigger('click')
    expect(recording.api.recording.setSystemMuted).toHaveBeenCalledWith({ muted: true })

    const paused = mountView(PausedView, { state: 'paused', systemMuted: true }, expanded)
    await flushPromises()
    expect(paused.wrapper.get('[aria-label="Mute system audio"]').attributes('aria-pressed')).toBe(
      'true',
    )
    expect(paused.wrapper.get('[aria-label="Add marker"]').attributes('disabled')).toBeDefined()
  })

  it('collapses back to the ⋯ with Collapse controls, not with Esc', async () => {
    const { wrapper, api } = mountView(RecordingView, { state: 'recording' }, (fake) => {
      expanded(fake)
      fake.keyrec.settings.set.mockResolvedValue({
        ...DEFAULT_SETTINGS,
        pill: { controls: 'compact' },
      })
    })
    await flushPromises()
    await wrapper.get('.kr-pill').trigger('keydown', { key: 'Escape' })
    expect(api.settings.set).not.toHaveBeenCalled()
    await wrapper.get('[aria-label="Collapse controls"]').trigger('click')
    await flushPromises()
    expect(api.settings.set).toHaveBeenCalledWith({ pill: { controls: 'compact' } })
    expect(wrapper.find('[aria-label="More"]').exists()).toBe(true)
    expect(wrapper.get('[aria-live="polite"]').text()).toBe('Controls collapsed')
  })
})

describe('Transcribing', () => {
  it('follows trx.onProgress for its recording only, and CANCEL cancels the job', async () => {
    const { wrapper, api, fake } = mountView(TranscribingView, {
      state: 'transcribing',
      recordingId: RID,
    })
    await flushPromises()
    fake.emit('trx.onProgress', {
      jobId: 'other',
      recordingId: 'someone-else',
      stage: 'transcribing',
      pct: 90,
    })
    fake.emit('trx.onProgress', {
      jobId: 'job-1',
      recordingId: RID,
      stage: 'transcribing',
      pct: 64,
      lastText: 'e então decidimos',
    })
    await flushPromises()
    expect(wrapper.text()).toContain('64%')
    expect(wrapper.text()).toContain('e então decidimos')
    const cancel = wrapper.findAll('button').find((button) => button.text() === 'Cancel')
    await cancel?.trigger('click')
    expect(api.trx.cancel).toHaveBeenCalledWith({ jobId: 'job-1' })
  })

  it('is indeterminate while the video is saved', () => {
    const { wrapper } = mountView(TranscribingView, { state: 'finalizing' })
    expect(wrapper.text()).toContain('Saving video')
    expect(wrapper.text()).toContain('The transcript starts in a moment.')
  })
  const importProgress = {
    importId: 'imp-1',
    recordingId: null,
    stage: 'copying',
    pct: 30,
    fileName: 'Aula 3.mp4',
    durationMs: 5_400_000,
  } as const

  it('importing: IMPORTING VIDEO then EXTRACTING AUDIO, the file and its length, CANCEL cancels the import', async () => {
    const { wrapper, api, fake } = mountView(TranscribingView, { state: 'importing' })
    await flushPromises()
    fake.emit('videoImport.onProgress', importProgress)
    await flushPromises()
    expect(wrapper.get('[aria-live="polite"]').text()).toBe('Importing video')
    expect(wrapper.text()).toContain('Aula 3.mp4 · 1:30:00')
    expect(wrapper.text()).toContain('30%')
    expect(wrapper.text()).toContain('The original file is not changed.')
    expect(wrapper.find('[aria-label="Import progress"]').exists()).toBe(true)

    fake.emit('videoImport.onProgress', { ...importProgress, stage: 'extracting', pct: 80 })
    await flushPromises()
    expect(wrapper.get('[aria-live="polite"]').text()).toBe('Extracting audio')
    expect(wrapper.text()).toContain('80%')

    const cancel = wrapper.get('[aria-label="Cancel the import. Nothing is added to the library."]')
    expect(cancel.text()).toBe('Cancel')
    await cancel.trigger('click')
    expect(api.videoImport.cancel).toHaveBeenCalledOnce()
    expect(api.trx.cancel).not.toHaveBeenCalled()
  })

  it('importing: a view that loads while it runs asks for the current progress', async () => {
    const { wrapper } = mountView(TranscribingView, { state: 'importing' }, (fake) => {
      fake.keyrec.videoImport.current.mockResolvedValue({ ...importProgress, pct: 55 })
    })
    await flushPromises()
    expect(wrapper.text()).toContain('55%')
    expect(wrapper.text()).toContain('Aula 3.mp4')
  })

  it('compressing: COMPACTING VIDEO, WebM · VP9 + Opus, the time left, and what is kept', async () => {
    const { wrapper, api, fake } = mountView(TranscribingView, {
      state: 'compressing',
      recordingId: RID,
    })
    await flushPromises()
    fake.emit('videoImport.onProgress', {
      ...importProgress,
      recordingId: RID,
      stage: 'compressing',
      pct: 40,
      etaMs: 3_600_000,
    })
    await flushPromises()
    expect(wrapper.get('[aria-live="polite"]').text()).toBe('Compacting video')
    expect(wrapper.text()).toContain('WebM · VP9 + Opus')
    expect(wrapper.text()).toContain('~1:00:00 left')
    expect(wrapper.text()).toContain('The transcript is saved. The original stays as it is.')
    expect(wrapper.text()).not.toContain('whisper')
    expect(wrapper.find('[aria-label="Compacting progress"]').exists()).toBe(true)
    await wrapper
      .get('[aria-label="Cancel compacting. The original and the transcript are kept."]')
      .trigger('click')
    expect(api.videoImport.cancel).toHaveBeenCalledOnce()
  })
})

describe('Done', () => {
  const transcript: Transcript = {
    version: 1,
    recordingId: RID,
    model: 'base',
    language: 'pt',
    translated: false,
    durationMs: 767_000,
    createdAt: '2026-11-27T10:00:00.000Z',
    segments: [{ id: 0, startMs: 2000, endMs: 5000, text: 'Bom dia a todos.' }],
  }

  it('copies through main, saves, opens, reveals and trashes by recording id', async () => {
    const { wrapper, api } = mountView(DoneView, { state: 'done', recordingId: RID }, (fake) => {
      fake.keyrec.trx.get.mockResolvedValue(transcript)
      fake.keyrec.trx.export.mockResolvedValue({ paths: ['x.srt'] })
      fake.keyrec.library.open.mockResolvedValue({ opened: true })
    })
    await flushPromises()
    expect(wrapper.text()).toContain('Bom dia a todos.')
    const byText = (text: string) =>
      wrapper.findAll('button').find((button) => button.text() === text)
    await byText('Copy')?.trigger('click')
    await byText('Save')?.trigger('click')
    await byText('Open video')?.trigger('click')
    await byText('Show in folder')?.trigger('click')
    await wrapper.get('[aria-label="Move to trash"]').trigger('click')
    await flushPromises()
    expect(api.clipboard.writeText).toHaveBeenCalledWith(
      expect.stringContaining('Bom dia a todos.'),
    )
    expect(api.trx.export).toHaveBeenCalledWith({
      recordingId: RID,
      formats: ['srt'],
      destination: 'recording-folder',
    })
    expect(api.library.open).toHaveBeenCalledWith({ id: RID })
    expect(api.library.reveal).toHaveBeenCalledWith({ id: RID })
    expect(api.library.trash).toHaveBeenCalledWith({ id: RID })
    expect(api.recording.command).toHaveBeenCalledWith('newRecording')
  })

  it('disables SAVE and COPY when there is no transcript', async () => {
    const { wrapper } = mountView(DoneView, { state: 'done', recordingId: RID }, (fake) => {
      fake.keyrec.trx.get.mockResolvedValue(null)
    })
    await flushPromises()
    expect(wrapper.text()).toContain('Not transcribed')
    for (const text of ['Save', 'Copy'])
      expect(
        wrapper
          .findAll('button')
          .find((b) => b.text() === text)
          ?.attributes('disabled'),
      ).toBeDefined()
  })

  it('Re-run as… transcribes again in the language picked, without opening Settings (Jornada 15 G)', async () => {
    const { wrapper, api, fake } = mountView(DoneView, { state: 'done', recordingId: RID }, (f) => {
      f.keyrec.trx.get.mockResolvedValue({ ...transcript, detectedLanguageProb: 0.42 })
      f.keyrec.settings.get.mockResolvedValue(DEFAULT_SETTINGS)
      f.keyrec.trx.start.mockResolvedValue({ jobId: 'job-2' })
    })
    await flushPromises()
    expect(wrapper.text()).toContain('Detected PT')
    const link = wrapper.findAll('button').find((b) => b.text().startsWith('Re-run as'))
    await link?.trigger('click')
    await flushPromises()
    const english = wrapper.findAll('[role="menuitemradio"]').find((i) => i.text() === 'English')
    await english?.trigger('click')
    await flushPromises()
    expect(api.recording.command).not.toHaveBeenCalledWith('openSettings')
    expect(api.trx.start).toHaveBeenCalledWith(
      expect.objectContaining({ recordingId: RID, language: 'en' }),
    )
    fake.emit('trx.onProgress', {
      jobId: 'job-2',
      recordingId: RID,
      stage: 'transcribing',
      pct: 10,
    })
    await flushPromises()
    expect(wrapper.text()).toContain('Transcribing… 10%')
    expect(wrapper.text()).not.toContain('Not transcribed')
  })
})

describe('Done: not transcribed (Jornada 16)', () => {
  const byText = (wrapper: ReturnType<typeof mountView>['wrapper'], text: string) =>
    wrapper.findAll('button').find((button) => button.text() === text)

  it('without a model: says so, SETTINGS opens the settings, DOWNLOAD gets it and transcribes again', async () => {
    const { wrapper, api, fake } = mountView(
      DoneView,
      { state: 'done', recordingId: RID, transcriptError: 'TRX_E_MODEL_MISSING' },
      (f) => {
        f.keyrec.trx.get.mockResolvedValue(null)
        f.keyrec.settings.get.mockResolvedValue(DEFAULT_SETTINGS)
        f.keyrec.trx.start.mockResolvedValue({ jobId: 'job-1' })
      },
    )
    await flushPromises()
    expect(wrapper.text()).toContain('Not transcribed')
    expect(wrapper.text()).toContain('No transcription model')
    expect(wrapper.text()).toContain('Download base to transcribe this recording.')
    expect(byText(wrapper, 'Retry')).toBeUndefined()
    await byText(wrapper, 'Settings')?.trigger('click')
    expect(api.recording.command).toHaveBeenCalledWith('openSettings')
    await byText(wrapper, 'Download')?.trigger('click')
    await flushPromises()
    expect(api.models.download).toHaveBeenCalledWith({ name: 'base' })
    expect(wrapper.text()).toContain('Downloading base')
    fake.emit('models.onChanged', {
      name: 'base',
      bytes: 10,
      multilingual: true,
      quant: 'f16',
      status: 'installed',
      downloadedBytes: 10,
      error: null,
    })
    await flushPromises()
    expect(api.trx.start).toHaveBeenCalledWith(
      expect.objectContaining({ recordingId: RID, model: 'base' }),
    )
    fake.emit('trx.onProgress', {
      jobId: 'job-1',
      recordingId: RID,
      stage: 'transcribing',
      pct: 40,
    })
    await flushPromises()
    expect(wrapper.text()).toContain('Transcribing… 40%')
  })

  it('when whisper failed: the reason, USE A SMALLER MODEL and RETRY, the primary last', async () => {
    const { wrapper } = mountView(
      DoneView,
      { state: 'done', recordingId: RID, transcriptError: 'TRX_E_WHISPER_FAILED' },
      (f) => {
        f.keyrec.trx.get.mockResolvedValue(null)
      },
    )
    await flushPromises()
    expect(wrapper.text()).toContain('Transcription failed')
    const caps = wrapper.findAll('.kr-done__decide .keycap')
    expect(caps.map((cap) => cap.text())).toEqual(['Use a smaller model', 'Retry'])
    expect(caps.every((cap) => cap.classes().includes('keycap--act'))).toBe(true)
    expect(caps[1]?.classes()).toContain('keycap--blue-glass')
  })
})

describe('Permissions', () => {
  const entry = (status: 'granted' | 'denied', action: 'none' | 'prompt' | 'settings') => ({
    status,
    action,
  })

  it('polls while mounted, ALLOW follows the action, CONTINUE waits for both grants', async () => {
    const { wrapper, api } = mountView(PermissionsView, { state: 'permissions' }, (fake) => {
      fake.keyrec.permissions.startPolling.mockResolvedValue({
        platform: 'darwin',
        screen: entry('denied', 'settings'),
        microphone: entry('denied', 'prompt'),
        relaunchRequired: false,
        notes: [],
      })
    })
    await flushPromises()
    expect(api.permissions.startPolling).toHaveBeenCalledOnce()
    const allow = wrapper.findAll('button').filter((b) => b.text() === 'Allow')
    await allow[0]?.trigger('click')
    await allow[1]?.trigger('click')
    expect(api.permissions.openSettings).toHaveBeenCalledWith({ kind: 'screen' })
    expect(api.permissions.request).toHaveBeenCalledWith({ kind: 'microphone' })
    const cont = wrapper.findAll('button').find((b) => b.text() === 'Continue')
    expect(cont?.attributes('disabled')).toBeDefined()
    wrapper.unmount()
    expect(api.permissions.stopPolling).toHaveBeenCalledOnce()
  })

  it('offers Relaunch KEYREC when macOS asks for it, and CONTINUE once granted', async () => {
    const granted: PermissionsSnapshot = {
      platform: 'darwin',
      screen: entry('granted', 'none'),
      microphone: entry('granted', 'none'),
      relaunchRequired: true,
      notes: [],
    }
    const { wrapper, api, fake } = mountView(PermissionsView, {}, (f) => {
      f.keyrec.permissions.startPolling.mockResolvedValue(granted)
    })
    await flushPromises()
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Relaunch KEYREC')
      ?.trigger('click')
    expect(api.permissions.relaunch).toHaveBeenCalledOnce()
    fake.emit('permissions.onChanged', { ...granted, relaunchRequired: false })
    await flushPromises()
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Continue')
      ?.trigger('click')
    expect(api.recording.command).toHaveBeenCalledWith('continue')
  })
})

describe('Error', () => {
  it('shows the copy of the code and retries', async () => {
    const { wrapper, api } = mountView(ErrorView, { state: 'error', error: 'CAP_E_DISK_LOW' })
    expect(wrapper.text()).toContain('Less than 500 MB free')
    await wrapper.get('.keycap--blue-glass').trigger('click')
    expect(api.recording.command).toHaveBeenCalledWith('toggleRecording')
  })
})

vi.useRealTimers()

// The first-run model screen of Windows and Linux (DESIGN_SPEC 4.9, Jornada 04).
describe('First model', () => {
  const MB = 1024 * 1024
  const row = (name: string, bytes: number, over: Partial<ModelInfo> = {}): ModelInfo => ({
    name,
    bytes,
    multilingual: true,
    quant: 'f16',
    status: 'not-downloaded',
    downloadedBytes: 0,
    error: null,
    ...over,
  })
  const MODELS = [row('tiny', 77_691_713), row('base', 147_951_465), row('small', 487_601_967)]
  const ROOM = { requiredBytes: 162_746_612, freeBytes: 50_000 * MB, drive: 'C:' }

  function mountFirstModel(
    space: { requiredBytes: number; freeBytes: number | null; drive: string | null } = ROOM,
    models: ModelInfo[] = MODELS,
  ) {
    return mountView(FirstModelView, { state: 'firstModel' }, (fake) => {
      fake.keyrec.models.list.mockResolvedValue(models)
      fake.keyrec.models.space.mockResolvedValue(space)
      fake.keyrec.settings.get.mockResolvedValue(DEFAULT_SETTINGS)
      fake.keyrec.settings.set.mockResolvedValue({ ...DEFAULT_SETTINGS })
    })
  }
  const button = (wrapper: ReturnType<typeof mountFirstModel>['wrapper'], text: string) =>
    wrapper.findAll('button').find((b) => b.text() === text)

  it('rests on base, recommended, with its size, and turns to tiny and small', async () => {
    const { wrapper, api } = mountFirstModel()
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Pick a transcription model')
    const dial = wrapper.get('[role="slider"]')
    expect(dial.attributes('aria-label')).toBe('Transcription model')
    expect(dial.attributes('aria-valuetext')).toBe('base')
    expect(wrapper.get('.kr-first-model__name').text()).toBe('base142 MB')
    expect(wrapper.text()).toContain('Recommended')
    expect(wrapper.text()).toContain('Balanced speed and accuracy.')
    expect(wrapper.text()).toContain('Downloads 142 MB once.')
    expect(api.models.space).toHaveBeenLastCalledWith({ name: 'base' })
    expect(button(wrapper, 'Continue')?.attributes('disabled')).toBeUndefined()

    await dial.trigger('keydown', { key: 'Home' })
    await flushPromises()
    expect(wrapper.text()).toContain('Fastest. Good for clear speech.')
    expect(wrapper.text()).not.toContain('Recommended')
    expect(wrapper.text()).toContain('Downloads 75 MB once.')
    expect(api.models.space).toHaveBeenLastCalledWith({ name: 'tiny' })
    await dial.trigger('keydown', { key: 'End' })
    await flushPromises()
    expect(wrapper.text()).toContain('More accurate, a bit slower.')
    expect(wrapper.text()).toContain('Downloads 466 MB once.')
  })

  it('downloads on CONTINUE: the knob stops, the bar and the ✕ show, the header loads, then Idle', async () => {
    const { wrapper, api, fake } = mountFirstModel()
    await flushPromises()
    await button(wrapper, 'Continue')?.trigger('click')
    await flushPromises()
    expect(api.models.download).toHaveBeenCalledWith({ name: 'base' })
    fake.emit('models.onChanged', row('base', 147_951_465, { status: 'downloading' }))
    fake.emit('models.onProgress', { name: 'base', bytes: 54 * MB, total: 147_951_465, bps: 1 })
    await flushPromises()
    expect(wrapper.get('[role="slider"]').attributes('aria-disabled')).toBe('true')
    expect(wrapper.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('38')
    expect(wrapper.text()).toContain('38%')
    expect(wrapper.text()).toContain('Downloading base · 54 MB of 142 MB')
    expect(button(wrapper, 'Continue')?.attributes('disabled')).toBeDefined()
    expect(wrapper.findComponent({ name: 'Wordmark' }).props('loading')).toBe(true)

    fake.emit(
      'models.onChanged',
      row('base', 147_951_465, { status: 'installed', downloadedBytes: 147_951_465 }),
    )
    await flushPromises()
    expect(api.settings.set).toHaveBeenCalledWith({ transcription: { model: 'base' } })
    expect(api.recording.command).toHaveBeenCalledWith('continue')
  })

  it('cancels with the ✕ and goes back to the choice', async () => {
    const { wrapper, api, fake } = mountFirstModel()
    await flushPromises()
    fake.emit('models.onChanged', row('base', 147_951_465, { status: 'downloading' }))
    await flushPromises()
    await wrapper.get('button[aria-label="Cancel download"]').trigger('click')
    expect(api.models.cancel).toHaveBeenCalledWith({ name: 'base' })
    fake.emit(
      'models.onChanged',
      row('base', 147_951_465, { status: 'resumable', downloadedBytes: 54 * MB }),
    )
    await flushPromises()
    expect(wrapper.find('[role="progressbar"]').exists()).toBe(false)
    expect(button(wrapper, 'Continue')?.attributes('disabled')).toBeUndefined()
    expect(wrapper.findComponent({ name: 'Wordmark' }).props('loading')).toBe(false)
  })

  it('warns when the disk is too small, says to turn to tiny, and waits', async () => {
    const { wrapper } = mountFirstModel({
      requiredBytes: 157 * MB,
      freeBytes: 90 * MB,
      drive: 'C:',
    })
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe('Needs 157 MB. Only 90 MB free on C:.')
    expect(wrapper.text()).toContain('Free some space or turn to tiny (75 MB).')
    expect(button(wrapper, 'Continue')?.attributes('disabled')).toBeDefined()
  })

  it('names no drive off Windows, and goes on when the disk cannot say', async () => {
    const small = mountFirstModel({ requiredBytes: 157 * MB, freeBytes: 90 * MB, drive: null })
    await flushPromises()
    expect(small.wrapper.get('[role="alert"]').text()).toBe('Needs 157 MB. Only 90 MB free.')
    const unknown = mountFirstModel({ requiredBytes: 157 * MB, freeBytes: null, drive: null })
    await flushPromises()
    expect(unknown.wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(button(unknown.wrapper, 'Continue')?.attributes('disabled')).toBeUndefined()
  })

  it('says a failed download stopped, and CONTINUE tries again', async () => {
    const failed = row('base', 147_951_465, {
      status: 'failed',
      error: { code: 'TRX_E_MODEL_CHECKSUM', message: 'bad' },
    })
    const { wrapper, api } = mountFirstModel(ROOM, [
      MODELS[0] as ModelInfo,
      failed,
      MODELS[2] as ModelInfo,
    ])
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe('The download stopped. Continue tries again.')
    await button(wrapper, 'Continue')?.trigger('click')
    expect(api.models.download).toHaveBeenCalledWith({ name: 'base' })
  })

  it('leaves at once with a model that is already there', async () => {
    const ready = row('base', 147_951_465, { status: 'installed', downloadedBytes: 147_951_465 })
    const { wrapper, api } = mountFirstModel(ROOM, [
      MODELS[0] as ModelInfo,
      ready,
      MODELS[2] as ModelInfo,
    ])
    await flushPromises()
    await button(wrapper, 'Continue')?.trigger('click')
    await flushPromises()
    expect(api.models.download).not.toHaveBeenCalled()
    expect(api.recording.command).toHaveBeenCalledWith('continue')
  })

  it('reads in Brazilian Portuguese', async () => {
    const fake = createContractKeyrec()
    fake.keyrec.models.list.mockResolvedValue(MODELS)
    fake.keyrec.models.space.mockResolvedValue(ROOM)
    const { wrapper } = mountWithApp(FirstModelView, {
      keyrec: fake,
      locale: 'pt-BR',
      global: {
        provide: {
          [recordingSnapshotKey as symbol]: ref({ ...BOOT_SNAPSHOT, state: 'firstModel' }),
        },
      },
    })
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Escolha um modelo de transcrição')
    expect(wrapper.text()).toContain('Recomendado')
    expect(wrapper.text()).toContain('Baixa 142 MB uma vez.')
  })
})
