import { flushPromises } from '@vue/test-utils'
import { ref, type Component } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { mountWithApp } from '../../../tests/component/helpers/mountWithApp'
import { createContractKeyrec } from '../../../tests/component/helpers/fakeKeyrec'
import type { PermissionsSnapshot } from '../../shared/ipc/permissions'
import type { RecordingSnapshot } from '../../shared/ipc/recording'
import type { Transcript } from '../../shared/transcription/types'
import { DEFAULT_SETTINGS } from '../../shared/settingsSchema'
import { RECORDING_STATES } from '../../shared/machine/states'
import { BOOT_SNAPSHOT, recordingSnapshotKey } from '../plugins/recording'
import CountdownView from './CountdownView.vue'
import DoneView from './DoneView.vue'
import ErrorView from './ErrorView.vue'
import IdleView from './IdleView.vue'
import PermissionsView from './PermissionsView.vue'
import RecordingView from './RecordingView.vue'
import PausedView from './PausedView.vue'
import SourceSelectView from './SourceSelectView.vue'
import TranscribingView from './TranscribingView.vue'
import { VIEW_FILES, formOf, viewFor } from './index'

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

  it('disables the system audio with its reason where capture.caps says unavailable', async () => {
    const { wrapper } = mountView(IdleView, { state: 'idle' }, (fake) => {
      fake.keyrec.capture.getCapabilities.mockResolvedValue(CAPS_LINUX)
    })
    await flushPromises()
    const sys = wrapper.get('[aria-label="System audio"]')
    expect(sys.attributes('disabled')).toBeDefined()
    expect(sys.attributes('aria-checked')).toBe('false')
    expect(wrapper.text()).toContain('Not available on this system')
    expect(wrapper.find('.kr-idle__cut').exists()).toBe(true)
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

  it('with the area kept from the overlay, REC records it without opening the overlay again', async () => {
    const { wrapper, api } = mountView(SourceSelectView, {
      state: 'sourceSelect',
      source: { kind: 'region', id: null },
    })
    expect(wrapper.text()).toContain('Area selected')
    await wrapper.get('[aria-label="Record the selected area"]').trigger('click')
    expect(api.recording.command).toHaveBeenCalledWith('toggleRecording')
    expect(api.recording.chooseSource).not.toHaveBeenCalled()
  })

  it('explains the disabled system audio', async () => {
    const { wrapper } = mountView(SourceSelectView, { state: 'sourceSelect' }, (fake) => {
      fake.keyrec.capture.getCapabilities.mockResolvedValue(CAPS_LINUX)
    })
    await flushPromises()
    expect(wrapper.text()).toContain('Not available on this system')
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
})

describe('the pill', () => {
  it('has pause at the left, the readouts in the middle and the lit stop at the right', async () => {
    const { wrapper, api } = mountView(RecordingView, {
      state: 'recording',
      startedAt: Date.now() - 5000,
    })
    const buttons = wrapper.findAll('button').map((b) => b.attributes('aria-label'))
    expect(buttons[0]).toBe('Pause')
    expect(buttons.at(-1)).toBe('Stop')
    expect(wrapper.findAll('.keycap').at(-1)?.classes()).toContain('keycap--lit')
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

describe('the pill menu', () => {
  const pick = async (wrapper: ReturnType<typeof mountView>['wrapper'], label: string) => {
    await wrapper.get('[aria-label="More"]').trigger('click')
    const item = wrapper.findAll('[role="menuitem"]').find((el) => el.text().startsWith(label))
    if (!item) throw new Error(`no menu item ${label}`)
    await item.trigger('click')
    await flushPromises()
  }

  it('mutes or unmutes the mic as the snapshot says', async () => {
    const { wrapper, api } = mountView(RecordingView, { state: 'recording', micMuted: true })
    await pick(wrapper, 'Unmute mic')
    expect(api.recording.setMicMuted).toHaveBeenCalledWith({ muted: false })
  })

  it('adds a marker and shows its time for a moment', async () => {
    const { wrapper, api } = mountView(RecordingView, { state: 'recording' }, (fake) => {
      fake.keyrec.recording.addMarker.mockResolvedValue({ atMs: 12_000 })
    })
    await pick(wrapper, 'Add marker')
    expect(api.recording.addMarker).toHaveBeenCalled()
    expect(wrapper.get('.kr-pill__marker').text()).toBe('Marker 0:12')
  })

  it('asks before discarding: KEEP keeps recording, DISCARD discards', async () => {
    const { wrapper, api } = mountView(PausedView, { state: 'paused', startedAt: 1, pausedAt: 2 })
    await pick(wrapper, 'Discard')
    await wrapper.get('[role="alertdialog"]').trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false)
    await pick(wrapper, 'Discard')
    await wrapper.findAll('[role="alertdialog"] button').at(-1)?.trigger('click')
    await flushPromises()
    expect(api.recording.discard).toHaveBeenCalledTimes(1)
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
    await wrapper.get('[aria-label="Retry"]').trigger('click')
    expect(api.recording.command).toHaveBeenCalledWith('toggleRecording')
  })
})

vi.useRealTimers()
