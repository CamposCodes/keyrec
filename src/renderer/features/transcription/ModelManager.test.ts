import { flushPromises, type DOMWrapper } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { parseRules } from '../../styles/cssTokens.testkit'
import { styleOf } from '../../components/primitives/primitives.testkit'
import modelManagerSfc from './ModelManager.vue?raw'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import { createContractKeyrec } from '../../../../tests/component/helpers/fakeKeyrec'
import type { ModelInfo } from '../../../shared/transcription/types'
import ModelManager from './ModelManager.vue'
import { canTranslate, downloadPercent, rowState, visibleModels } from './models'

function model(
  name: string,
  status: ModelInfo['status'],
  extra: Partial<ModelInfo> = {},
): ModelInfo {
  const bytes = 100_000_000
  return {
    name,
    bytes,
    multilingual: true,
    quant: 'f16',
    status,
    downloadedBytes: status === 'installed' ? bytes : 0,
    error: null,
    ...extra,
  }
}

const list: ModelInfo[] = [
  model('base', 'installed'),
  model('tiny', 'installed'),
  model('small', 'not-downloaded'),
  model('medium', 'downloading', { downloadedBytes: 61_000_000 }),
  model('large-v3', 'failed', {
    error: { code: 'TRX_E_MODEL_CHECKSUM', message: 'bad digest' },
  }),
  model('tiny.en', 'installed'),
]

function setup(selected = 'base') {
  const fake = createContractKeyrec({ models: { list: () => Promise.resolve(list) } })
  const mounted = mountWithApp(ModelManager, { keyrec: fake, props: { modelValue: selected } })
  return { ...mounted, fake }
}

/** The legend a cap shows, and the one it only reserves room for (the other cap's). */
function legends(cap: Pick<DOMWrapper<Element>, 'get'>): { shown: string; spacer: string } {
  const legend = cap.get('.kr-model__legend')
  const spacer = legend.get('.kr-model__legend-spacer')
  const shown = legend.findAll('span').find((span) => !span.classes('kr-model__legend-spacer'))
  return { shown: shown?.text() ?? '', spacer: spacer.text() }
}

/** What the stylesheet of ModelManager.vue declares for one selector (no @media). */
function declared(selector: string): ReadonlyMap<string, string> {
  const merged = new Map<string, string>()
  for (const rule of parseRules(styleOf(modelManagerSfc))) {
    if (rule.media.length === 0 && rule.selectors.includes(selector))
      for (const [name, value] of rule.declarations) merged.set(name, value)
  }
  return merged
}

function at(index: number): ModelInfo {
  const found = list[index]
  if (!found) throw new Error('no model')
  return found
}

describe('model helpers', () => {
  it('lists the five models of the design in order, plus a chosen other one', () => {
    expect(visibleModels(list, 'base').map((m) => m.name)).toEqual([
      'tiny',
      'base',
      'small',
      'medium',
      'large-v3',
    ])
    expect(visibleModels(list, 'tiny.en').at(-1)?.name).toBe('tiny.en')
  })
  it('maps states and percents', () => {
    expect(rowState(at(0))).toBe('ok')
    expect(rowState(at(2))).toBe('get')
    expect(rowState(at(3))).toBe('download')
    expect(downloadPercent(at(3))).toBe(61)
    expect(downloadPercent(at(3), { bytes: 99, total: 100 })).toBe(99)
    expect(canTranslate('base')).toBe(true)
    expect(canTranslate('base.en')).toBe(false)
    expect(canTranslate('large-v3-turbo')).toBe(false)
  })
})

describe('ModelManager', () => {
  it('draws 32px rows with OK, GET, the bar and the error caption', async () => {
    const { wrapper } = setup()
    await flushPromises()
    const states = wrapper
      .findAll('.kr-model')
      .map((row) => [row.attributes('data-model'), row.attributes('data-state')])
    expect(states).toEqual([
      ['tiny', 'ok'],
      ['base', 'ok'],
      ['small', 'get'],
      ['medium', 'download'],
      ['large-v3', 'get'],
    ])
    expect(wrapper.get('[data-model="medium"]').text()).toContain('61%')
    expect(wrapper.text()).toContain('Download was damaged and removed. Try again.')
    expect(wrapper.get('[data-model="base"] [role="radio"]').attributes('aria-checked')).toBe(
      'true',
    )
  })

  it('shows a downloaded model as the OK cap: green glass, the size of GET, a state and not a button', async () => {
    const { wrapper } = setup()
    await flushPromises()
    for (const name of ['tiny', 'base']) {
      const ok = wrapper.get(`[data-model="${name}"] .kr-model__ok`)
      expect(ok.attributes('role')).toBe('img')
      expect(ok.attributes('aria-label')).toBe(`${name} downloaded`)
      const cap = ok.get('.keycap')
      expect(cap.element.tagName).toBe('SPAN')
      expect(cap.attributes('aria-hidden')).toBe('true')
      expect(cap.classes()).toEqual(
        expect.arrayContaining([
          'keycap--green-glass',
          'keycap--sm',
          'keycap--wide',
          'keycap--static',
        ]),
      )
      expect(legends(cap)).toEqual({ shown: 'OK', spacer: 'Get' })
    }
    // The GET cap it replaces has the same size: sm wide.
    expect(wrapper.get('[data-model="small"] .keycap').classes()).toEqual(
      expect.arrayContaining(['keycap--neutral', 'keycap--sm', 'keycap--wide']),
    )
    // The chosen row keeps its OK cap, and only the others can be deleted.
    expect(wrapper.get('[data-model="base"] .kr-model__ok').classes()).not.toContain('has-delete')
    expect(wrapper.find('[data-model="base"] .kr-model__delete').exists()).toBe(false)
    expect(wrapper.get('[data-model="tiny"] .kr-model__ok').classes()).toContain('has-delete')
    expect(wrapper.find('.kr-model__check').exists()).toBe(false)
  })

  it('lines up the cap column: OK and GET reserve the same two legends, in every language', async () => {
    for (const locale of ['en', 'pt-BR'] as const) {
      const fake = createContractKeyrec({ models: { list: () => Promise.resolve(list) } })
      const { wrapper } = mountWithApp(ModelManager, {
        keyrec: fake,
        locale,
        props: { modelValue: 'base' },
      })
      await flushPromises()
      const [ok, get] = locale === 'en' ? ['OK', 'Get'] : ['OK', 'Baixar']
      // OK (tiny, base) and GET (small) and the GET of a failed download (large-v3).
      expect(legends(wrapper.get('[data-model="tiny"] .keycap'))).toEqual({
        shown: ok,
        spacer: get,
      })
      expect(legends(wrapper.get('[data-model="small"] .keycap'))).toEqual({
        shown: get,
        spacer: ok,
      })
      expect(legends(wrapper.get('[data-model="large-v3"] .keycap'))).toEqual({
        shown: get,
        spacer: ok,
      })
      // The spacer is hidden from assistive tech: the cap's name stays the GET label.
      expect(
        wrapper.get('[data-model="small"] .kr-model__legend-spacer').attributes('aria-hidden'),
      ).toBe('true')
      expect(wrapper.get('[data-model="small"] .keycap').attributes('aria-label')).toContain(
        'small',
      )
      wrapper.unmount()
    }
  })

  it('stacks both legends, and the OK and its delete ✕, in one grid cell (DESIGN_SPEC 4.8)', () => {
    expect(declared('.kr-model__legend').get('display')).toBe('inline-grid')
    expect(declared('.kr-model__legend > *').get('grid-area')).toBe('1 / 1')
    expect(declared('.kr-model__legend-spacer').get('visibility')).toBe('hidden')
    expect(declared('.kr-model__tail').get('display')).toBe('grid')
    expect(declared('.kr-model__tail').get('justify-items')).toBe('end')
    expect(declared('.kr-model__tail > *').get('grid-area')).toBe('1 / 1')
    expect(declared('.kr-model__delete').get('justify-self')).toBe('center')
    // On hover the OK is hidden, not removed, so the slot keeps its width.
    expect(declared('.kr-model:hover .kr-model__ok.has-delete').get('visibility')).toBe('hidden')
  })

  it('downloads, cancels, deletes and selects through the bridge', async () => {
    const { wrapper, fake } = setup()
    await flushPromises()
    await wrapper.get('[data-model="small"] .keycap').trigger('click')
    expect(fake.keyrec.models.download).toHaveBeenCalledWith({ name: 'small' })
    await wrapper.get('[data-model="medium"] .kr-icon-button').trigger('click')
    expect(fake.keyrec.models.cancel).toHaveBeenCalledWith({ name: 'medium' })
    await wrapper.get('[data-model="tiny"] .kr-model__delete').trigger('click')
    expect(fake.keyrec.models.delete).toHaveBeenCalledWith({ name: 'tiny' })
    await wrapper.get('[data-model="small"] [role="radio"]').trigger('click')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    await wrapper.get('[data-model="tiny"] [role="radio"]').trigger('click')
    expect(wrapper.emitted('update:modelValue')).toEqual([['tiny']])
  })

  it('follows models.progress and models.changed', async () => {
    const { wrapper, fake } = setup()
    await flushPromises()
    fake.emit('models.onProgress', {
      name: 'medium',
      bytes: 80_000_000,
      total: 100_000_000,
      bps: 1,
    })
    await flushPromises()
    expect(wrapper.get('[data-model="medium"]').text()).toContain('80%')
    fake.emit('models.onChanged', model('medium', 'installed'))
    await flushPromises()
    expect(wrapper.get('[data-model="medium"]').attributes('data-state')).toBe('ok')
    // The finished download turns into the OK cap in the place of the bar.
    expect(legends(wrapper.get('[data-model="medium"] .keycap--green-glass')).shown).toBe('OK')
    expect(wrapper.find('[data-model="medium"] .kr-model__progress').exists()).toBe(false)
  })
})
