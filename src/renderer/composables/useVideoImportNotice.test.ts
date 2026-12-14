import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mountWithApp } from '../../../tests/component/helpers/mountWithApp'
import type { ImportEnded } from '../../shared/ipc/video-import'
import ToastHost from '../components/composite/ToastHost.vue'
import { useToasts } from '../components/composite/useToasts'
import { useVideoImportNotice } from './useVideoImportNotice'

afterEach(() => {
  useToasts().clear()
})

const IDS = { importId: 'imp-1', recordingId: 'rec-1' }

function mountNotice() {
  let listener: ((ended: ImportEnded) => void) | undefined
  const stop = vi.fn()
  const videoImport = {
    onEnded: vi.fn((next: (ended: ImportEnded) => void) => {
      listener = next
      return stop
    }),
  }
  const library = { reveal: vi.fn().mockResolvedValue(undefined) }
  const Host = defineComponent({
    setup() {
      useVideoImportNotice(videoImport, library)
      return () => h(ToastHost)
    },
  })
  const { wrapper } = mountWithApp(Host)
  const end = async (ended: ImportEnded): Promise<void> => {
    listener?.(ended)
    await flushPromises()
  }
  return { wrapper, library, end, stop }
}

describe('the alerts of the video import', () => {
  it('a refusal: "Can\'t import this file" and the reason, with ✕', async () => {
    const { wrapper, end } = mountNotice()
    await end({ outcome: 'refused', code: 'IMP_E_NO_AUDIO' })
    const toast = wrapper.get('.kr-toast')
    expect(toast.classes()).toContain('kr-toast--danger')
    expect(toast.text()).toContain("Can't import this file")
    expect(toast.text()).toContain('This video has no sound to transcribe.')
    expect(toast.classes()).toContain('kr-toast--closes')
  })

  it('a disk too small says what it needs and what is free', async () => {
    const { wrapper, end } = mountNotice()
    await end({
      outcome: 'refused',
      code: 'IMP_E_DISK_LOW',
      neededBytes: 3 * 1024 ** 3,
      freeBytes: 512 * 1024 ** 2,
    })
    expect(wrapper.get('.kr-toast').text()).toMatch(/Needs 3(\.0)? GB\. 512 MB free\./)
  })

  it('a failure and a cancel of the import', async () => {
    const { wrapper, end } = mountNotice()
    await end({ outcome: 'failed', importId: 'imp-1', code: 'IMP_E_COPY' })
    expect(wrapper.text()).toContain("Couldn't import the video")
    expect(wrapper.text()).toContain("The video couldn't be copied into the recordings folder.")
    useToasts().clear()
    await end({ outcome: 'cancelled', importId: 'imp-1' })
    expect(wrapper.text()).toContain('Import cancelled. Nothing was added to the library.')
  })

  it('a compact copy saved, with Show, which reveals the recording', async () => {
    const { wrapper, library, end } = mountNotice()
    await end({ outcome: 'imported', ...IDS, compact: 'saved', compactBytes: 1_288_490_189 })
    const toast = wrapper.get('.kr-toast')
    expect(toast.classes()).toContain('kr-toast--success')
    expect(toast.text()).toMatch(/Compact copy saved · 1\.2 GB/)
    await toast.get('.kr-toast__text').trigger('click')
    expect(library.reveal).toHaveBeenCalledWith({ id: 'rec-1' })
  })

  it('already compact, not made, cancelled, and nothing for a video that needed no copy', async () => {
    const { wrapper, end } = mountNotice()
    await end({ outcome: 'imported', ...IDS, compact: 'already-compact', compactBytes: null })
    expect(wrapper.text()).toContain('The video is already compact. Only the original was kept.')
    useToasts().clear()
    await end({
      outcome: 'imported',
      ...IDS,
      compact: 'failed',
      compactBytes: null,
      code: 'CAP_E_FFMPEG_FAILED',
    })
    expect(wrapper.get('.kr-toast').classes()).toContain('kr-toast--warning')
    expect(wrapper.text()).toContain('Compact copy not made')
    expect(wrapper.text()).toContain('The original and the transcript are saved.')
    useToasts().clear()
    await end({ outcome: 'imported', ...IDS, compact: 'cancelled', compactBytes: null })
    expect(wrapper.text()).toContain(
      'Compacting cancelled. The original and the transcript are saved.',
    )
    useToasts().clear()
    await end({ outcome: 'imported', ...IDS, compact: 'not-needed', compactBytes: null })
    expect(wrapper.find('.kr-toast').exists()).toBe(false)
  })

  it('stops listening when the page goes', () => {
    const { wrapper, stop } = mountNotice()
    wrapper.unmount()
    expect(stop).toHaveBeenCalledOnce()
  })
})
