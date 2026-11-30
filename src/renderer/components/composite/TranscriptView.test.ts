import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import type { Segment } from '../../../shared/transcription/types.ts'
import { keyEvent } from './composite.testkit'
import TranscriptView from './TranscriptView.vue'

// UI-12: the TranscriptView. The segments, the 64px time column's text, the dotted underline of a
// word that whisper was not sure of, the search (which hides what does not match and marks what
// does), the current segment, and the keyboard of the list. How it looks is measured in Chromium by
// tests/visual/composite/composite.spec.ts.

function words(text: string, unsure: readonly string[] = []): Segment['words'] {
  return text.split(' ').map((word, index) => ({
    text: word,
    startMs: index * 300,
    endMs: index * 300 + 280,
    p: unsure.includes(word) ? 0.31 : 0.96,
  }))
}

function segment(id: number, startMs: number, text: string, extra: Partial<Segment> = {}): Segment {
  return { id, startMs, endMs: startMs + 5000, text, ...extra }
}

const SEGMENTS: Segment[] = [
  segment(0, 2000, 'Bom dia a todos, vamos começar a reunião de planejamento do trimestre.'),
  segment(1, 9000, 'O primeiro ponto é o lançamento da versão beta.', {
    words: words('O primeiro ponto é o lançamento da versão beta.', ['lançamento']),
  }),
  segment(2, 21000, 'A equipe de design já fechou as telas principais.'),
  segment(3, 3_683_000, 'Então decidimos mover o lançamento para a semana seguinte.'),
]

interface ViewOptions {
  segments?: readonly Segment[]
  searchable?: boolean
  lowConfidence?: number
  query?: string
  activeId?: number | null
  locale?: 'en' | 'pt-BR'
}

function mountView(options: ViewOptions = {}) {
  const props: Record<string, unknown> = { segments: options.segments ?? SEGMENTS }
  if (options.searchable !== undefined) props.searchable = options.searchable
  if (options.lowConfidence !== undefined) props.lowConfidence = options.lowConfidence
  if (options.query !== undefined) props.query = options.query
  if (options.activeId !== undefined) props.activeId = options.activeId
  return mountWithApp(TranscriptView, { attachTo: document.body, props, locale: options.locale })
}

const list = (wrapper: VueWrapper) => wrapper.find('[role="listbox"]')
const rows = (wrapper: VueWrapper) => wrapper.findAll('[role="option"]')
const times = (wrapper: VueWrapper) =>
  rows(wrapper).map((row) => row.get('.kr-transcript__time').text())
const texts = (wrapper: VueWrapper) =>
  rows(wrapper).map((row) => row.get('.kr-transcript__text').text())
const search = (wrapper: VueWrapper) => wrapper.get('input[type="search"]')
const status = (wrapper: VueWrapper) => wrapper.get('[role="status"]').text()

async function press(wrapper: VueWrapper, key: string, init: KeyboardEventInit = {}) {
  const event = keyEvent('keydown', key, init)
  list(wrapper).element.dispatchEvent(event)
  await nextTick()
  return event
}

afterEach(() => {
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
})

describe('TranscriptView: the segments', () => {
  it('shows a segment for each one, in order, with its time as hh:mm:ss and its text', () => {
    const { wrapper } = mountView()

    expect(times(wrapper)).toEqual(['00:00:02', '00:00:09', '00:00:21', '01:01:23'])
    expect(texts(wrapper)[0]).toBe(
      'Bom dia a todos, vamos começar a reunião de planejamento do trimestre.',
    )
    expect(texts(wrapper)[3]).toBe('Então decidimos mover o lançamento para a semana seguinte.')
  })

  it('is a listbox named "Transcript" with one tab stop, of options', () => {
    const { wrapper } = mountView()

    expect(list(wrapper).attributes('aria-label')).toBe('Transcript')
    expect(list(wrapper).attributes('tabindex')).toBe('0')
    expect(rows(wrapper)).toHaveLength(4)
    for (const row of rows(wrapper)) expect(row.attributes('id')).toBeTruthy()
  })

  it('has the language of the app: Brazilian Portuguese names the list "Transcrição"', () => {
    const { wrapper } = mountView({ locale: 'pt-BR' })

    expect(list(wrapper).attributes('aria-label')).toBe('Transcrição')
    expect(search(wrapper).attributes('aria-label')).toBe('Pesquisar na transcrição')
  })

  it('writes the time with digits and colons, the same in every language', () => {
    expect(times(mountView({ locale: 'pt-BR' }).wrapper)).toEqual(times(mountView().wrapper))
  })

  it('says that there was no speech when there are no segments, and draws no list', () => {
    const { wrapper } = mountView({ segments: [] })

    expect(list(wrapper).exists()).toBe(false)
    expect(wrapper.get('.kr-transcript__empty').text()).toBe('No speech was detected.')
  })

  it('says it in Brazilian Portuguese too', () => {
    const { wrapper } = mountView({ segments: [], locale: 'pt-BR' })

    expect(wrapper.get('.kr-transcript__empty').text()).toBe('Nenhuma fala foi detectada.')
  })

  it('follows a change of its segments', async () => {
    const { wrapper } = mountView()

    await wrapper.setProps({ segments: SEGMENTS.slice(0, 2) })

    expect(times(wrapper)).toEqual(['00:00:02', '00:00:09'])
  })

  it('names who spoke when a segment has a speaker, in the language of the app', () => {
    const spoken = [
      segment(0, 0, 'Bom dia.', { speaker: 'me' }),
      segment(1, 4000, 'Bom dia, tudo bem?', { speaker: 'others' }),
      segment(2, 9000, 'Tudo.'),
    ]

    const en = mountView({ segments: spoken }).wrapper
    expect(en.findAll('.kr-transcript__speaker').map((label) => label.text())).toEqual([
      'Me',
      'Others',
    ])
    const pt = mountView({ segments: spoken, locale: 'pt-BR' }).wrapper
    expect(pt.findAll('.kr-transcript__speaker').map((label) => label.text())).toEqual([
      'Eu',
      'Outros',
    ])
    expect(en.findAll('.kr-transcript__speaker')).toHaveLength(2)
  })

  it('carries no static style attribute', () => {
    const { wrapper } = mountView()

    expect(wrapper.html()).not.toContain('style=')
  })
})

describe('TranscriptView: the words that whisper was not sure of', () => {
  const unsure = (wrapper: VueWrapper) =>
    wrapper.findAll('.kr-transcript__uncertain').map((word) => word.text())

  it('draws a word under the threshold with the class of the dotted underline', () => {
    const { wrapper } = mountView()

    expect(unsure(wrapper)).toEqual(['lançamento'])
    // The text of the segment is what it was: the mark adds nothing.
    expect(texts(wrapper)[1]).toBe('O primeiro ponto é o lançamento da versão beta.')
  })

  it('does not underline anything in a segment without words', () => {
    const { wrapper } = mountView({ segments: [SEGMENTS[0] as Segment] })

    expect(unsure(wrapper)).toEqual([])
  })

  it('takes the threshold of its owner: 0.5 by default', () => {
    expect(unsure(mountView({ lowConfidence: 0.2 }).wrapper)).toEqual([])
    // All nine words of the second segment are under 0.99, with a plain space between each pair.
    expect(unsure(mountView({ lowConfidence: 0.99 }).wrapper)).toHaveLength(9)
  })

  it('marks a word that is said twice where it is unsure, not at its first place', () => {
    const text = 'sim sim sim'
    const { wrapper } = mountView({
      segments: [
        segment(0, 0, text, {
          words: [
            { text: 'sim', startMs: 0, endMs: 100, p: 0.9 },
            { text: 'sim', startMs: 100, endMs: 200, p: 0.2 },
            { text: 'sim', startMs: 200, endMs: 300, p: 0.9 },
          ],
        }),
      ],
    })

    const inner = rows(wrapper)[0]?.get('.kr-transcript__text')
    expect(inner?.text()).toBe(text)
    expect(unsure(wrapper)).toEqual(['sim'])
    // The unsure one is the second: a plain "sim " before it, and a plain " sim" after it. (Vue puts
    // empty text nodes at the edges of a fragment, which say nothing and are left out.)
    const parts = [...(inner?.element.childNodes ?? [])].filter((node) => node.textContent !== '')
    expect(parts.map((node) => node.textContent)).toEqual(['sim ', 'sim', ' sim'])
    expect(parts.map((node) => node.nodeType)).toEqual([
      Node.TEXT_NODE,
      Node.ELEMENT_NODE,
      Node.TEXT_NODE,
    ])
  })
})

describe('TranscriptView: the search', () => {
  it('has a search field with a placeholder and a name', () => {
    const { wrapper } = mountView()

    expect(search(wrapper).attributes('placeholder')).toBe('Search transcript')
    expect(search(wrapper).attributes('aria-label')).toBe('Search transcript')
    expect(wrapper.find('.kr-transcript__search svg').exists()).toBe(true)
  })

  it('is not there when the view is not searchable', () => {
    const { wrapper } = mountView({ searchable: false })

    expect(wrapper.find('input').exists()).toBe(false)
    expect(rows(wrapper)).toHaveLength(4)
  })

  it('shows only the segments that contain what is typed, and marks it', async () => {
    const { wrapper } = mountView()

    await search(wrapper).setValue('lançamento')

    expect(times(wrapper)).toEqual(['00:00:09', '01:01:23'])
    expect(wrapper.findAll('mark.kr-transcript__hit').map((hit) => hit.text())).toEqual([
      'lançamento',
      'lançamento',
    ])
  })

  it('ignores case and accents: "LANCAMENTO" finds "lançamento"', async () => {
    const { wrapper } = mountView()

    await search(wrapper).setValue('LANCAMENTO')

    expect(times(wrapper)).toEqual(['00:00:09', '01:01:23'])
    expect(wrapper.findAll('mark').map((hit) => hit.text())).toEqual(['lançamento', 'lançamento'])
  })

  it('marks every match in a segment', async () => {
    const { wrapper } = mountView()

    await search(wrapper).setValue('a')

    const first = rows(wrapper)[0]
    expect(first?.findAll('mark').length).toBeGreaterThan(3)
    expect(first?.get('.kr-transcript__text').text()).toBe(SEGMENTS[0]?.text)
  })

  it('draws a match inside an unsure word with both marks, and keeps the text', async () => {
    const { wrapper } = mountView()

    await search(wrapper).setValue('çam')

    const hit = wrapper.get('.kr-transcript__hit.kr-transcript__uncertain')
    expect(hit.text()).toBe('çam')
    expect(rows(wrapper)[0]?.get('.kr-transcript__text').text()).toBe(SEGMENTS[1]?.text)
  })

  it('says how many segments match, for a screen reader, with the plural of the language', async () => {
    const { wrapper } = mountView()

    await search(wrapper).setValue('lançamento')
    expect(status(wrapper)).toBe('2 segments match')
    await search(wrapper).setValue('versão')
    expect(status(wrapper)).toBe('1 segment matches')
  })

  it('says it in Brazilian Portuguese', async () => {
    const { wrapper } = mountView({ locale: 'pt-BR' })

    await search(wrapper).setValue('lancamento')
    expect(status(wrapper)).toBe('2 trechos correspondem')
    await search(wrapper).setValue('versao')
    expect(status(wrapper)).toBe('1 trecho corresponde')
  })

  it('says that nothing matches, with the words that were typed, and draws no list', async () => {
    const { wrapper } = mountView()

    await search(wrapper).setValue('orçamento')

    expect(list(wrapper).exists()).toBe(false)
    expect(wrapper.get('.kr-transcript__empty').text()).toBe('No matches for “orçamento”.')
    expect(status(wrapper)).toBe('No matches for “orçamento”.')
  })

  it('shows all the segments again when the search is cleared, and says nothing', async () => {
    const { wrapper } = mountView()
    await search(wrapper).setValue('lançamento')

    await search(wrapper).setValue('')

    expect(rows(wrapper)).toHaveLength(4)
    expect(wrapper.findAll('mark')).toHaveLength(0)
    expect(status(wrapper)).toBe('')
  })

  it('does not search for a query of spaces', async () => {
    const { wrapper } = mountView()

    await search(wrapper).setValue('   ')

    expect(rows(wrapper)).toHaveLength(4)
    expect(status(wrapper)).toBe('')
  })

  it('takes a query from its owner, and tells its owner what is typed', async () => {
    const { wrapper } = mountView({ query: 'beta' })
    expect(times(wrapper)).toEqual(['00:00:09'])

    await search(wrapper).setValue('equipe')

    expect(wrapper.emitted('update:query')?.at(-1)).toEqual(['equipe'])
  })

  it('keeps saying that there was no speech for a transcript with nothing in it, whatever is searched', async () => {
    const { wrapper } = mountView({ segments: [] })

    expect(wrapper.get('.kr-transcript__empty').text()).toBe('No speech was detected.')
    await search(wrapper).setValue('algo')
    expect(wrapper.get('.kr-transcript__empty').text()).toBe('No speech was detected.')
    // The search itself still answers, for a screen reader.
    expect(status(wrapper)).toBe('No matches for “algo”.')
  })
})

describe('TranscriptView: the current segment', () => {
  it('lights the segment that its owner says is current, and says it is selected', () => {
    const { wrapper } = mountView({ activeId: 2 })

    expect(rows(wrapper).map((row) => row.classes('is-active'))).toEqual([
      false,
      false,
      true,
      false,
    ])
    expect(rows(wrapper).map((row) => row.attributes('aria-selected'))).toEqual([
      'false',
      'false',
      'true',
      'false',
    ])
  })

  it('has no current segment by default', () => {
    const { wrapper } = mountView()

    expect(rows(wrapper).filter((row) => row.classes('is-active'))).toHaveLength(0)
  })

  it('makes a segment current when it is clicked, and says which, with the segment itself', async () => {
    const { wrapper } = mountView()

    await rows(wrapper)[1]?.trigger('click')

    expect(wrapper.emitted('select')).toEqual([[SEGMENTS[1]]])
    expect(wrapper.emitted('update:activeId')).toEqual([[1]])
    expect(rows(wrapper)[1]?.classes()).toContain('is-active')
  })

  it('keeps the current segment lit when the search hides others', async () => {
    const { wrapper } = mountView({ activeId: 3 })

    await search(wrapper).setValue('lançamento')

    expect(rows(wrapper).map((row) => row.classes('is-active'))).toEqual([false, true])
  })

  it('brings a segment that becomes current from outside into view', async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    const { wrapper } = mountView()

    await wrapper.setProps({ activeId: 2 })
    await nextTick()

    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' })
  })
})

describe('TranscriptView: the keyboard', () => {
  const cursor = (wrapper: VueWrapper) => rows(wrapper).findIndex((row) => row.classes('is-cursor'))
  const described = (wrapper: VueWrapper) => {
    const id = list(wrapper).attributes('aria-activedescendant')
    return rows(wrapper).findIndex((row) => row.attributes('id') === id)
  }

  it('puts the cursor on the first segment when the list takes the focus', async () => {
    const { wrapper } = mountView()

    await list(wrapper).trigger('focus')

    expect(cursor(wrapper)).toBe(0)
    expect(described(wrapper)).toBe(0)
  })

  it('puts it on the current segment instead, when there is one', async () => {
    const { wrapper } = mountView({ activeId: 2 })

    await list(wrapper).trigger('focus')

    expect(cursor(wrapper)).toBe(2)
  })

  it('points at no segment before the list has had the focus', () => {
    const { wrapper } = mountView()

    expect(list(wrapper).attributes('aria-activedescendant')).toBeUndefined()
  })

  it('moves the cursor down and up, and stops at the ends', async () => {
    const { wrapper } = mountView()
    await list(wrapper).trigger('focus')

    await press(wrapper, 'ArrowDown')
    await press(wrapper, 'ArrowDown')
    expect(cursor(wrapper)).toBe(2)
    await press(wrapper, 'ArrowUp')
    expect(cursor(wrapper)).toBe(1)
    await press(wrapper, 'ArrowUp')
    await press(wrapper, 'ArrowUp')
    expect(cursor(wrapper)).toBe(0)
    await press(wrapper, 'End')
    await press(wrapper, 'ArrowDown')
    expect(cursor(wrapper)).toBe(3)
  })

  it('jumps with Home and End', async () => {
    const { wrapper } = mountView()
    await list(wrapper).trigger('focus')

    await press(wrapper, 'End')
    expect(cursor(wrapper)).toBe(3)
    await press(wrapper, 'Home')
    expect(cursor(wrapper)).toBe(0)
  })

  it('stops the page from scrolling with the keys that it takes', async () => {
    const { wrapper } = mountView()
    await list(wrapper).trigger('focus')

    for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' ']) {
      expect((await press(wrapper, key)).defaultPrevented, key).toBe(true)
    }
  })

  it('starts the cursor on its own when a key comes before the focus event', async () => {
    const { wrapper } = mountView()

    await press(wrapper, 'ArrowDown')

    expect(cursor(wrapper)).toBe(1)
  })

  it.each(['Enter', ' '])('chooses the segment under the cursor with %s', async (key) => {
    const { wrapper } = mountView()
    await list(wrapper).trigger('focus')
    await press(wrapper, 'ArrowDown')

    await press(wrapper, key)

    expect(wrapper.emitted('select')).toEqual([[SEGMENTS[1]]])
    expect(wrapper.emitted('update:activeId')).toEqual([[1]])
  })

  it('leaves the keys with a modifier, and the other keys, to the browser', async () => {
    const { wrapper } = mountView()
    await list(wrapper).trigger('focus')

    expect((await press(wrapper, 'ArrowDown', { ctrlKey: true })).defaultPrevented).toBe(false)
    expect((await press(wrapper, 'a')).defaultPrevented).toBe(false)
    expect(cursor(wrapper)).toBe(0)
  })

  it('keeps the cursor on the segment when it was clicked', async () => {
    const { wrapper } = mountView()

    await rows(wrapper)[2]?.trigger('click')

    expect(cursor(wrapper)).toBe(2)
  })

  it('moves the cursor to the first segment left when a search takes its own away', async () => {
    const { wrapper } = mountView()
    await list(wrapper).trigger('focus')
    await press(wrapper, 'ArrowDown')
    expect(cursor(wrapper)).toBe(1)

    await search(wrapper).setValue('equipe')
    await list(wrapper).trigger('focus')

    expect(rows(wrapper)).toHaveLength(1)
    expect(cursor(wrapper)).toBe(0)
  })

  it('scrolls the cursor into view', async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    const { wrapper } = mountView()
    await list(wrapper).trigger('focus')
    scroll.mockClear()

    await press(wrapper, 'ArrowDown')
    await nextTick()

    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' })
  })
})
