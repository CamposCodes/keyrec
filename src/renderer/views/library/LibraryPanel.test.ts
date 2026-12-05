import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import { createContractKeyrec } from '../../../../tests/component/helpers/fakeKeyrec'
import type { LibraryRecording } from '../../../shared/ipc/library'
import LibraryPanel from './LibraryPanel.vue'
import { groupOf, groupRecordings } from './groups'

const DAY = 86_400_000
function recording(
  id: string,
  createdAt: number,
  extra: Partial<LibraryRecording> = {},
): LibraryRecording {
  return {
    id,
    title: id,
    fileName: `${id}.webm`,
    createdAt,
    updatedAt: createdAt,
    durationMs: 767_000,
    fileSize: 1_000_000,
    container: 'webm',
    videoCodec: 'vp9',
    audioTracks: ['mic'],
    sourceKind: 'screen',
    sourceLabel: null,
    status: 'finalized',
    transcript: {
      status: 'done',
      model: 'base',
      language: 'pt',
      durationMs: 767_000,
      wordCount: 1842,
      createdAt,
      error: null,
    },
    ...extra,
  }
}

describe('library groups', () => {
  it('splits Today, This week and Earlier in local time', () => {
    const now = new Date(2026, 10, 28, 15).getTime()
    expect(groupOf(new Date(2026, 10, 28, 0, 1).getTime(), now)).toBe('today')
    expect(groupOf(new Date(2026, 10, 24).getTime(), now)).toBe('week')
    expect(groupOf(new Date(2026, 9, 30).getTime(), now)).toBe('earlier')
    const groups = groupRecordings([recording('a', now), recording('b', now - 40 * DAY)], now)
    expect(groups.map((g) => g.group)).toEqual(['today', 'earlier'])
  })
})

describe('LibraryPanel', () => {
  function setup(items: LibraryRecording[]) {
    const fake = createContractKeyrec({
      library: {
        list: () => Promise.resolve({ items, total: items.length }),
        search: () =>
          Promise.resolve({
            hits: [
              {
                recording: items[0] ?? recording('none', 0),
                snippet: [
                  { text: 'o ', match: false },
                  { text: 'lançamento', match: true },
                ],
              },
            ],
            hasMore: false,
          }),
        open: () => Promise.resolve({ opened: true }),
      },
    })
    return { ...mountWithApp(LibraryPanel, { keyrec: fake, props: { shortcut: '⌘⇧R' } }), fake }
  }

  it('lists recordings with words and language, or what is missing', async () => {
    const now = Date.now()
    const { wrapper } = setup([
      recording('meeting', now),
      recording('standup', now, { transcript: null }),
      recording('draft', now, { status: 'missing' }),
    ])
    await flushPromises()
    expect(wrapper.text()).toContain('1,842 words · pt')
    expect(wrapper.text()).toContain('Not transcribed')
    expect(wrapper.text()).toContain('File missing')
    expect(wrapper.text()).toContain('Today')
  })

  it('searches the transcripts and marks the hit', async () => {
    vi.useFakeTimers()
    const { wrapper, fake } = setup([recording('meeting', Date.now())])
    await flushPromises()
    await wrapper.get('[data-testid="library-search"]').setValue('lanç')
    vi.advanceTimersByTime(200)
    vi.useRealTimers()
    await flushPromises()
    expect(fake.keyrec.library.search).toHaveBeenCalledWith({ query: 'lanç', limit: 50 })
    expect(wrapper.get('[data-testid="library-hits"] mark').text()).toBe('lançamento')
  })

  it('opens the Done view of a row by recording id, and shows the empty state', async () => {
    const { wrapper, fake } = setup([recording('meeting', Date.now())])
    await flushPromises()
    await wrapper.get('.kr-library__row-main').trigger('click')
    expect(fake.keyrec.recording.openRecording).toHaveBeenCalledWith({ recordingId: 'meeting' })
    expect(fake.keyrec.library.open).not.toHaveBeenCalled()
    const empty = setup([])
    await flushPromises()
    expect(empty.wrapper.text()).toContain('No recordings yet')
    expect(empty.wrapper.text()).toContain('⌘⇧R')
  })
})
