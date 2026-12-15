import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import { disposeTheme } from '../../composables/useTheme'
import type { SourceKind } from '../keycap/types.ts'
import { keyEvent } from './composite.testkit'
import SourcePicker from './SourcePicker.vue'
import type { AudioChannel, SourceRegionPreview, SourceTile } from './types.ts'

// UI-12: the SourcePicker, the body of the Sources screen. The capture caps, the grid of screens or
// windows with its radio-group keyboard, the portal and empty notes, and the two channels. How it
// looks is measured in Chromium by tests/visual/composite/composite.spec.ts.

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg=='

const SOURCES: SourceTile[] = [
  { id: 'screen:1:0', kind: 'screen', name: 'Display 1', thumbnail: JPEG },
  { id: 'screen:2:0', kind: 'screen', name: 'Display 2', thumbnail: null },
  { id: 'window:10:0', kind: 'window', name: 'Figma: KEYREC', thumbnail: JPEG },
  { id: 'window:11:0', kind: 'window', name: 'Terminal', thumbnail: JPEG },
  { id: 'window:12:0', kind: 'window', name: 'Meeting notes', thumbnail: null },
]

const MIC: AudioChannel = {
  enabled: true,
  deviceId: 'mic-1',
  devices: [
    { id: 'mic-1', label: 'MacBook Pro Microphone' },
    { id: 'mic-2', label: 'USB headset' },
  ],
  reading: { rms: -24, peak: -12 },
}

const SYSTEM: AudioChannel = {
  enabled: true,
  deviceId: null,
  devices: [],
  deviceName: 'System Audio',
  reading: { rms: -34, peak: -20 },
}

interface PickerOptions {
  source?: SourceKind
  sourceId?: string | null
  sources?: readonly SourceTile[]
  picker?: 'app' | 'portal'
  loading?: boolean
  region?: SourceRegionPreview | null
  mic?: AudioChannel
  system?: AudioChannel
  locale?: 'en' | 'pt-BR'
}

function mountPicker(options: PickerOptions = {}) {
  const { locale, ...overrides } = options
  const props = {
    ...overrides,
    source: options.source ?? 'screen',
    sources: options.sources ?? SOURCES,
    mic: options.mic ?? MIC,
    system: options.system ?? SYSTEM,
  }
  return mountWithApp(SourcePicker, {
    attachTo: document.body,
    locale,
    reducedMotion: true,
    props,
  })
}

const caps = (wrapper: VueWrapper) => wrapper.findAll('[role="radiogroup"] > [data-source]')
const grid = (wrapper: VueWrapper) => wrapper.find('.kr-source-picker__grid')
const gridLabel = (wrapper: VueWrapper) => wrapper.find('.kr-source-picker__label--grid')
/** The name of the grid: the visible label it points at with aria-labelledby. */
const gridName = (wrapper: VueWrapper) => {
  const id = grid(wrapper).attributes('aria-labelledby') ?? ''
  return wrapper.find(`[id="${id}"]`).text()
}
const tiles = (wrapper: VueWrapper) => wrapper.findAll('.kr-thumb')
const tileNames = (wrapper: VueWrapper) =>
  tiles(wrapper).map((tile) => tile.get('.kr-thumb__name').text())
const note = (wrapper: VueWrapper) => wrapper.find('.kr-source-picker__note')
const rowsOf = (wrapper: VueWrapper) => wrapper.findAll('.kr-source-row')

afterEach(() => {
  disposeTheme()
})

describe('SourcePicker: the structure', () => {
  it('has the mode label and caps, the grid label and grid, then the two audio channels, in that order (order A)', () => {
    const { wrapper } = mountPicker()

    expect((wrapper.element as Element).tagName).toBe('SECTION')
    expect(wrapper.get('.kr-source-picker__label').text()).toBe('Mode')
    expect(caps(wrapper).map((cap) => cap.text())).toEqual(['Screen', 'Window', 'Region'])
    expect(grid(wrapper).exists()).toBe(true)
    const order = [
      '.kr-source-picker__capture',
      '.kr-source-picker__label--grid',
      '.kr-source-picker__grid',
      '.kr-source-picker__channels',
    ].map((selector) => wrapper.get(selector).element)
    for (let i = 1; i < order.length; i += 1) {
      const before = order[i - 1] as Element
      expect(
        before.compareDocumentPosition(order[i] as Element) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    }
    const channels = wrapper.get('[aria-label="Audio"]')
    expect(channels.attributes('role')).toBe('group')
    expect(rowsOf(wrapper).map((row) => row.attributes('aria-label'))).toEqual([
      'Microphone',
      'System audio',
    ])
  })

  it('draws the channels as the two columns of Sources: md pins, a tracked label each', () => {
    const { wrapper } = mountPicker()

    expect(rowsOf(wrapper).map((row) => row.get('.kr-source-row__label').text())).toEqual([
      'Mic',
      'System',
    ])
    for (const row of rowsOf(wrapper)) {
      expect(row.classes()).toContain('kr-source-row--column')
      expect(row.get('[role="switch"]').classes()).toContain('pin-switch--md')
    }
  })

  it('speaks Brazilian Portuguese', () => {
    const { wrapper } = mountPicker({ locale: 'pt-BR' })

    expect(wrapper.get('.kr-source-picker__label').text()).toBe('Modo')
    expect(gridName(wrapper)).toBe('Telas')
    expect(rowsOf(wrapper).map((row) => row.get('.kr-source-row__label').text())).toEqual([
      'Mic',
      'Sistema',
    ])
    expect(wrapper.find('[role="group"][aria-label="Áudio"]').exists()).toBe(true)
  })

  it('has no static style attribute of its own', () => {
    const { wrapper } = mountPicker()

    expect(wrapper.get('.kr-source-picker__capture').html()).not.toContain(' style=')
    expect(grid(wrapper).html()).not.toContain(' style=')
  })
})

describe('SourcePicker: the grid of screens and windows', () => {
  it('shows the screens under SCREEN, with their names under the tiles, as a radio group named by its visible label', () => {
    const { wrapper } = mountPicker({ source: 'screen' })

    expect(grid(wrapper).attributes('role')).toBe('radiogroup')
    expect(gridLabel(wrapper).text()).toBe('Displays')
    expect(gridName(wrapper)).toBe('Displays')
    expect(grid(wrapper).attributes('aria-label')).toBeUndefined()
    expect(tileNames(wrapper)).toEqual(['Display 1', 'Display 2'])
    for (const tile of tiles(wrapper)) {
      expect(tile.element.tagName).toBe('BUTTON')
      expect(tile.attributes('role')).toBe('radio')
    }
  })

  it('shows the windows under WINDOW, named "Windows"', () => {
    const { wrapper } = mountPicker({ source: 'window' })

    expect(gridName(wrapper)).toBe('Windows')
    expect(tileNames(wrapper)).toEqual(['Figma: KEYREC', 'Terminal', 'Meeting notes'])
  })

  it('shows the displays under REGION with no area kept, as SCREEN does', () => {
    const { wrapper } = mountPicker({ source: 'region' })

    expect(gridName(wrapper)).toBe('Displays')
    expect(tileNames(wrapper)).toEqual(['Display 1', 'Display 2'])
    expect(wrapper.find('.kr-thumb__area').exists()).toBe(false)
  })

  it('swaps the grid when the cap changes', async () => {
    const { wrapper } = mountPicker({ source: 'screen' })

    await wrapper.get('[data-source="window"]').trigger('click')

    expect(tileNames(wrapper)).toEqual(['Figma: KEYREC', 'Terminal', 'Meeting notes'])
    expect(wrapper.emitted('update:source')).toEqual([['window']])
  })

  it('draws the thumbnail of a tile as a decorative image, cropped to the box, and a plain tile without one', () => {
    const { wrapper } = mountPicker()

    const [first, second] = tiles(wrapper)
    const image = first?.get('img')
    expect(image?.attributes('src')).toBe(JPEG)
    expect(image?.attributes('alt')).toBe('')
    expect(image?.attributes('draggable')).toBe('false')
    // The listing without thumbnails comes first: a tile with none is a tile with its name.
    expect(second?.find('img').exists()).toBe(false)
    expect(second?.find('.kr-thumb__image').exists()).toBe(true)
  })

  it('names a tile by its text, which is what is on screen', () => {
    const { wrapper } = mountPicker()

    for (const tile of tiles(wrapper)) {
      expect(tile.attributes('aria-label')).toBeUndefined()
      expect(tile.text()).toBeTruthy()
    }
  })

  it('says which tile is chosen: aria-checked, and the class of the outline', () => {
    const { wrapper } = mountPicker({ sourceId: 'screen:2:0' })

    expect(tiles(wrapper).map((tile) => tile.attributes('aria-checked'))).toEqual(['false', 'true'])
    expect(tiles(wrapper).map((tile) => tile.classes('is-selected'))).toEqual([false, true])
  })

  it('has nothing chosen when there is no id, or an id of the other kind', () => {
    expect(tiles(mountPicker().wrapper).map((tile) => tile.attributes('aria-checked'))).toEqual([
      'false',
      'false',
    ])
    expect(
      tiles(mountPicker({ sourceId: 'window:10:0' }).wrapper).map((tile) =>
        tile.attributes('aria-checked'),
      ),
    ).toEqual(['false', 'false'])
  })

  it('chooses a tile on a click, and says so with update:sourceId', async () => {
    const { wrapper } = mountPicker()

    await tiles(wrapper)[1]?.trigger('click')

    expect(wrapper.emitted('update:sourceId')).toEqual([['screen:2:0']])
    expect(tiles(wrapper)[1]?.attributes('aria-checked')).toBe('true')
  })

  it('crops nothing of the name: it is cut by the stylesheet with an ellipsis, in one line', () => {
    const { wrapper } = mountPicker({
      sources: [
        {
          id: 'window:1:0',
          kind: 'window',
          name: 'A window with a title that is much longer than a tile of 148 pixels',
          thumbnail: null,
        },
      ],
      source: 'window',
    })

    expect(tileNames(wrapper)[0]).toContain('much longer')
  })
})

describe('SourcePicker: the keyboard of the grid', () => {
  const press = async (wrapper: VueWrapper, from: number, key: string) => {
    const tile = tiles(wrapper)[from]
    const event = keyEvent('keydown', key)
    tile?.element.dispatchEvent(event)
    await nextTick()
    await nextTick()
    return event
  }

  it('has one tab stop: the chosen tile, or the first when nothing is chosen', () => {
    const chosen = mountPicker({ sourceId: 'screen:2:0' }).wrapper
    expect(tiles(chosen).map((tile) => tile.attributes('tabindex'))).toEqual(['-1', '0'])

    const none = mountPicker().wrapper
    expect(tiles(none).map((tile) => tile.attributes('tabindex'))).toEqual(['0', '-1'])
  })

  it.each([
    ['ArrowRight', 0, 1],
    ['ArrowDown', 0, 1],
    ['ArrowLeft', 1, 0],
    ['ArrowUp', 1, 0],
    ['ArrowRight', 1, 0],
    ['ArrowLeft', 0, 1],
  ] as const)('%s on tile %s moves the choice to tile %s, and wraps', async (key, from, to) => {
    const { wrapper } = mountPicker({ sourceId: from === 0 ? 'screen:1:0' : 'screen:2:0' })

    const event = await press(wrapper, from, key)

    expect(event.defaultPrevented).toBe(true)
    expect(tiles(wrapper)[to]?.attributes('aria-checked')).toBe('true')
    expect(wrapper.emitted('update:sourceId')?.at(-1)).toEqual([
      to === 0 ? 'screen:1:0' : 'screen:2:0',
    ])
  })

  it('moves the focus with the choice', async () => {
    const { wrapper } = mountPicker({ sourceId: 'screen:1:0' })

    await press(wrapper, 0, 'ArrowRight')

    expect(document.activeElement).toBe(tiles(wrapper)[1]?.element)
  })

  it('jumps to the first and the last tile with Home and End', async () => {
    const { wrapper } = mountPicker({ source: 'window', sourceId: 'window:11:0' })

    await press(wrapper, 1, 'End')
    expect(wrapper.emitted('update:sourceId')?.at(-1)).toEqual(['window:12:0'])
    await press(wrapper, 2, 'Home')
    expect(wrapper.emitted('update:sourceId')?.at(-1)).toEqual(['window:10:0'])
  })

  it('starts from the first tile when nothing is chosen', async () => {
    const { wrapper } = mountPicker({ source: 'window' })

    await press(wrapper, 0, 'ArrowRight')

    expect(wrapper.emitted('update:sourceId')?.at(-1)).toEqual(['window:11:0'])
  })

  it('leaves the other keys alone', async () => {
    const { wrapper } = mountPicker({ sourceId: 'screen:1:0' })

    const event = await press(wrapper, 0, 'a')

    expect(event.defaultPrevented).toBe(false)
    expect(wrapper.emitted('update:sourceId')).toBeUndefined()
  })
})

describe('SourcePicker: when there is no grid to show', () => {
  it('says that there are no screens, or no windows, when the listing is empty', () => {
    expect(note(mountPicker({ sources: [] }).wrapper).text()).toBe('No screens found.')
    expect(note(mountPicker({ sources: [], source: 'window' }).wrapper).text()).toBe(
      'No windows found.',
    )
    expect(note(mountPicker({ sources: [], locale: 'pt-BR' }).wrapper).text()).toBe(
      'Nenhuma tela encontrada.',
    )
  })

  it('says it politely, so that a screen reader hears it', () => {
    expect(note(mountPicker({ sources: [] }).wrapper).attributes('role')).toBe('status')
  })

  it('says nothing about an empty list while the listing is on its way', () => {
    const { wrapper } = mountPicker({ sources: [], loading: true })

    expect(grid(wrapper).exists()).toBe(false)
    expect(note(wrapper).exists()).toBe(false)
  })

  it('marks the grid busy while the thumbnails come in', () => {
    const { wrapper } = mountPicker({ loading: true })

    expect(grid(wrapper).attributes('aria-busy')).toBe('true')
    expect(
      mountPicker().wrapper.get('.kr-source-picker__grid').attributes('aria-busy'),
    ).toBeUndefined()
  })

  it('has no grid on a Wayland session, where the desktop asks, and says so for a screen or a window', () => {
    const screen = mountPicker({ picker: 'portal' }).wrapper
    expect(grid(screen).exists()).toBe(false)
    expect(note(screen).text()).toBe(
      'The desktop will ask which screen to share when recording starts.',
    )
    expect(note(screen).attributes('role')).toBeUndefined()

    const win = mountPicker({ picker: 'portal', source: 'window' }).wrapper
    expect(note(win).text()).toBe(
      'The desktop will ask which screen to share when recording starts.',
    )

    expect(note(mountPicker({ picker: 'portal', locale: 'pt-BR' }).wrapper).text()).toBe(
      'O sistema vai perguntar qual tela compartilhar quando a gravação começar.',
    )
  })

  it('says nothing for REGION on a Wayland session either', () => {
    const { wrapper } = mountPicker({ picker: 'portal', source: 'region' })

    expect(note(wrapper).exists()).toBe(false)
  })
})

describe('SourcePicker: the capture caps', () => {
  it('latches the chosen cap and moves the choice with update:source', async () => {
    const { wrapper } = mountPicker({ source: 'screen' })
    expect(wrapper.get('[data-source="screen"]').attributes('aria-checked')).toBe('true')

    await wrapper.get('[data-source="window"]').trigger('click')

    expect(wrapper.get('[data-source="window"]').attributes('aria-checked')).toBe('true')
    expect(wrapper.emitted('update:source')).toEqual([['window']])
  })

  it('says select for every activation, REGION again too, which is what opens the overlay', async () => {
    const { wrapper } = mountPicker({ source: 'region' })

    await wrapper.get('[data-source="region"]').trigger('click')
    await wrapper.get('[data-source="region"]').trigger('click')
    await wrapper.get('[data-source="screen"]').trigger('click')

    expect(wrapper.emitted('select')).toEqual([['region'], ['region'], ['screen']])
  })
})

describe('SourcePicker: the audio channels', () => {
  it('shows each channel with its devices, its reading and its pin', () => {
    const { wrapper } = mountPicker()

    const [mic, system] = rowsOf(wrapper)
    expect(mic?.get('button.kr-source-row__device').text()).toBe('MacBook Pro Microphone')
    expect(system?.get('.kr-source-row__device').text()).toBe('System Audio')
    expect(mic?.get('[role="meter"]').attributes('aria-valuenow')).toBe('58')
    expect(system?.get('[role="switch"]').attributes('aria-checked')).toBe('true')
  })

  it('answers a pin with the whole channel, changed', async () => {
    const { wrapper } = mountPicker()

    await rowsOf(wrapper)[0]?.get('[role="switch"]').trigger('click')

    expect(wrapper.emitted('update:mic')).toEqual([[{ ...MIC, enabled: false }]])
    expect(wrapper.emitted('update:system')).toBeUndefined()
  })

  it('answers the system pin the same way, and shows the change', async () => {
    const { wrapper } = mountPicker()

    await rowsOf(wrapper)[1]?.get('[role="switch"]').trigger('click')

    expect(wrapper.emitted('update:system')).toEqual([[{ ...SYSTEM, enabled: false }]])
    expect(rowsOf(wrapper)[1]?.get('[role="switch"]').attributes('aria-checked')).toBe('false')
  })

  it('answers a device chosen in the menu with the whole channel, changed', async () => {
    const { wrapper } = mountPicker()
    await rowsOf(wrapper)[0]?.get('button.kr-source-row__device').trigger('click')

    await wrapper.findAll('[role="menuitemradio"]')[1]?.trigger('click')

    expect(wrapper.emitted('update:mic')).toEqual([[{ ...MIC, deviceId: 'mic-2' }]])
    expect(rowsOf(wrapper)[0]?.get('.kr-source-row__device').text()).toBe('USB headset')
  })

  it('shows a channel that cannot be used as Unavailable, its pin off and its meter cut (point 8)', () => {
    const { wrapper } = mountPicker({
      system: {
        ...SYSTEM,
        enabled: false,
        reading: null,
        unavailable: 'System audio is not available on Linux in this version.',
      },
    })

    const system = rowsOf(wrapper)[1]
    expect(system?.get('.kr-source-row__device').text()).toBe('Unavailable')
    expect(system?.get('.kr-source-row__device-name').attributes('title')).toBe(
      'System audio is not available on Linux in this version.',
    )
    expect(system?.get('[role="switch"]').attributes('disabled')).toBeDefined()
    expect(system?.find('.kr-level-meter__cut').exists()).toBe(true)
  })

  it('passes a disabled channel on to the pin', () => {
    const { wrapper } = mountPicker({ mic: { ...MIC, disabled: true } })

    expect(rowsOf(wrapper)[0]?.get('[role="switch"]').attributes('disabled')).toBeDefined()
  })

  it('follows readings that come in from outside', async () => {
    const { wrapper } = mountPicker()

    await wrapper.setProps({ mic: { ...MIC, reading: { rms: -9, peak: -0.4 } } })

    expect(rowsOf(wrapper)[0]?.get('.kr-source-row__clip').classes()).toContain('is-lit')
  })
})

describe('SourcePicker: the tiles (DESIGN_SPEC 4.2)', () => {
  it('shows the icon of its kind in a tile whose picture has not come yet', () => {
    const { wrapper } = mountPicker({ source: 'window' })

    const placeholders = tiles(wrapper).map((tile) => tile.find('.kr-thumb__placeholder').exists())
    expect(placeholders).toEqual([false, false, true])
  })

  it('carries the full name in the tooltip, for a name cut with an ellipsis', () => {
    const { wrapper } = mountPicker({ source: 'window' })

    expect(tiles(wrapper).map((tile) => tile.attributes('title'))).toEqual([
      'Figma: KEYREC',
      'Terminal',
      'Meeting notes',
    ])
  })
})

describe('SourcePicker: the region kept (preview P1)', () => {
  const REGION: SourceRegionPreview = {
    tileId: 'screen:1:0',
    x: 0.25,
    y: 0.2,
    width: 0.5,
    height: 0.5,
    aspect: 16 / 9,
    size: '1280 × 720',
  }

  it('names the grid Region and draws the area, with its size, on the tile of its display only', () => {
    const { wrapper } = mountPicker({ source: 'region', sourceId: 'screen:1:0', region: REGION })

    expect(gridName(wrapper)).toBe('Region')
    expect(tileNames(wrapper)).toEqual(['Display 1', 'Display 2'])
    const [first, second] = tiles(wrapper)
    expect(first?.attributes('aria-checked')).toBe('true')
    const area = first?.get('.kr-thumb__area')
    expect(area?.attributes('style')).toBe('left: 25%; top: 20%; width: 50%; height: 50%;')
    expect(area?.get('.kr-thumb__size').text()).toBe('1280 × 720')
    expect(second?.find('.kr-thumb__area').exists()).toBe(false)
  })

  it('lays the area on the picture in the shape of the display, contained in 148x84', () => {
    const wide = mountPicker({ source: 'region', region: REGION }).wrapper
    expect(wide.get('.kr-thumb__frame').attributes('style')).toBe('width: 148px; height: 83px;')

    const square = mountPicker({ source: 'region', region: { ...REGION, aspect: 4 / 3 } }).wrapper
    expect(square.get('.kr-thumb__frame').attributes('style')).toBe('width: 112px; height: 84px;')
  })

  it('keeps an area that reaches past the display inside its picture', () => {
    const { wrapper } = mountPicker({
      source: 'region',
      region: { ...REGION, x: 0.75, y: -0.1, width: 0.5, height: 1.4 },
    })

    expect(wrapper.get('.kr-thumb__area').attributes('style')).toBe(
      'left: 75%; top: 0%; width: 25%; height: 100%;',
    )
  })

  it('draws no area outside REGION, or for a display that is not listed', () => {
    expect(
      mountPicker({ source: 'screen', region: REGION }).wrapper.find('.kr-thumb__area').exists(),
    ).toBe(false)
    const gone = mountPicker({ source: 'region', region: { ...REGION, tileId: 'screen:9:0' } })
    expect(gone.wrapper.find('.kr-thumb__area').exists()).toBe(false)
    expect(gridName(gone.wrapper)).toBe('Displays')
  })

  it('speaks Brazilian Portuguese', () => {
    const { wrapper } = mountPicker({ source: 'region', region: REGION, locale: 'pt-BR' })

    expect(gridName(wrapper)).toBe('Região')
  })
})

describe('SourcePicker: the scroller of the grid', () => {
  function sized(element: Element, metrics: { top: number; client: number; scroll: number }) {
    Object.defineProperty(element, 'clientHeight', { configurable: true, value: metrics.client })
    Object.defineProperty(element, 'scrollHeight', { configurable: true, value: metrics.scroll })
    ;(element as HTMLElement).scrollTop = metrics.top
  }

  it('marks the edges where tiles are hidden, for the fade, and none when all of them fit', async () => {
    const { wrapper } = mountPicker({ source: 'window' })
    const element = grid(wrapper).element

    sized(element, { top: 0, client: 118, scroll: 118 })
    await grid(wrapper).trigger('scroll')
    expect(grid(wrapper).attributes('data-hidden')).toBeUndefined()

    sized(element, { top: 0, client: 118, scroll: 348 })
    await grid(wrapper).trigger('scroll')
    expect(grid(wrapper).attributes('data-hidden')).toBe('below')

    sized(element, { top: 60, client: 118, scroll: 348 })
    await grid(wrapper).trigger('scroll')
    expect(grid(wrapper).attributes('data-hidden')).toBe('both')

    sized(element, { top: 230, client: 118, scroll: 348 })
    await grid(wrapper).trigger('scroll')
    expect(grid(wrapper).attributes('data-hidden')).toBe('above')
  })
})
