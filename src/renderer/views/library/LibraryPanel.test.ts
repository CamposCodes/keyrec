import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import { createContractKeyrec } from '../../../../tests/component/helpers/fakeKeyrec'
import type { LibraryRecording } from '../../../shared/ipc/library'
import Menu from '../../components/composite/Menu.vue'
import { useToasts } from '../../components/composite/useToasts'
import { effectiveRegion } from '../../components/primitives/primitives.testkit'
import { settingsSchema, type Settings } from '../../../shared/settingsSchema'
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
  function setup(items: LibraryRecording[], transcription?: Settings['transcription']) {
    const fake = createContractKeyrec({
      library: {
        list: () =>
          Promise.resolve({
            items,
            total: items.length,
            totalCount: items.length,
            totalBytes: items.reduce((sum, item) => sum + item.fileSize, 0),
          }),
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
    return {
      ...mountWithApp(LibraryPanel, { keyrec: fake, props: { shortcut: '⌘⇧R', transcription } }),
      fake,
    }
  }

  it('has Open recordings folder at the left and Import video… at the right of its footer', async () => {
    const { wrapper, fake } = setup([])
    await flushPromises()
    const links = wrapper.get('.kr-library__footer').findAll('button')
    expect(links.map((link) => link.text())).toEqual(['Open recordings folder', 'Import video…'])
    // The dialog opens in main: the page sends nothing and gets no path.
    await links[1]?.trigger('click')
    expect(fake.keyrec.videoImport.chooseFile).toHaveBeenCalledWith()
  })

  it('says so when the import could not even ask for a file', async () => {
    const { toasts, clear } = useToasts()
    clear()
    const { wrapper, fake } = setup([])
    fake.keyrec.videoImport.chooseFile.mockRejectedValueOnce(new Error('IPC_E_NO_HANDLER'))
    await flushPromises()
    await wrapper.get('.kr-library__footer').findAll('button')[1]?.trigger('click')
    await flushPromises()
    expect(toasts.value.map((toast) => toast.title)).toEqual([
      'That didn’t work. The file may have moved.',
    ])
    clear()
  })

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

  it('heads with the totals of the whole library, not of the loaded rows', async () => {
    const fake = createContractKeyrec({
      library: {
        list: () =>
          Promise.resolve({
            items: [recording('meeting', Date.now())],
            total: 250,
            totalCount: 250,
            totalBytes: 3 * 1024 ** 3,
          }),
      },
    })
    const { wrapper } = mountWithApp(LibraryPanel, { keyrec: fake, props: { shortcut: '⌘⇧R' } })
    await flushPromises()
    expect(wrapper.get('.kr-library__header').text()).toMatch(/250 · 3(\.0)? GB/)
  })

  it('moves the window from its header, never from Back or the search field (DESIGN_SPEC 4.8, 5)', async () => {
    const { wrapper } = setup([recording('meeting', Date.now())])
    await flushPromises()
    expect(effectiveRegion(wrapper.get('.kr-library__header').element)).toBe('drag')
    expect(effectiveRegion(wrapper.get('.kr-library__title').element)).toBe('drag')
    expect(effectiveRegion(wrapper.get('.kr-library__summary').element)).toBe('drag')
    expect(effectiveRegion(wrapper.get('.kr-library__header .kr-back').element)).toBe('no-drag')
    // The search field sits under the header, outside the region: typing never grabs the window.
    expect(effectiveRegion(wrapper.get('[data-testid="library-search"]').element)).toBe('none')
    expect(effectiveRegion(wrapper.get('.kr-library__search').element)).toBe('none')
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
  it('opens and copies the transcript from the row actions', async () => {
    const { wrapper, fake } = setup([
      recording('meeting', Date.now()),
      recording('standup', Date.now(), { transcript: null }),
    ])
    fake.keyrec.trx.get.mockResolvedValue({
      version: 1,
      recordingId: 'meeting',
      model: 'base',
      language: 'pt',
      translated: false,
      durationMs: 767_000,
      createdAt: '2026-11-27T10:00:00.000Z',
      segments: [{ id: 0, startMs: 2000, endMs: 5000, text: 'Bom dia a todos.' }],
    })
    await flushPromises()
    const menus = wrapper.findAllComponents(Menu)
    const menu = menus[0]
    if (!menu || !menus[1]) throw new Error('no menus')
    const disabled = (menus[1].props('items') as readonly { id?: string; disabled?: boolean }[])
      .filter((i) => i.disabled)
      .map((i) => i.id)
    expect(disabled).toEqual(expect.arrayContaining(['transcript', 'copy']))
    menu.vm.$emit('select', 'copy')
    await flushPromises()
    expect(fake.keyrec.trx.get).toHaveBeenCalledWith({ recordingId: 'meeting' })
    expect(fake.keyrec.clipboard.writeText).toHaveBeenCalledWith(
      expect.stringContaining('Bom dia a todos.'),
    )
    menu.vm.$emit('select', 'transcript')
    await flushPromises()
    expect(fake.keyrec.recording.openRecording).toHaveBeenCalledWith({ recordingId: 'meeting' })
  })
  it('re-transcribes in the language picked from the row menu', async () => {
    const transcription = settingsSchema.parse({}).transcription
    const { wrapper, fake } = setup([recording('meeting', Date.now())], transcription)
    await flushPromises()
    const menu = wrapper.findComponent(Menu)
    menu.vm.$emit('select', 'retranscribe')
    await flushPromises()
    expect(fake.keyrec.trx.start).not.toHaveBeenCalled()
    expect(menu.props('open')).toBe(true)
    const ids = (menu.props('items') as readonly { id?: string }[]).map((i) => i.id)
    expect(ids).toEqual(expect.arrayContaining(['en', 'pt']))
    menu.vm.$emit('select', 'pt')
    await flushPromises()
    expect(fake.keyrec.trx.start).toHaveBeenCalledWith(
      expect.objectContaining({ recordingId: 'meeting', language: 'pt' }),
    )
  })
})
