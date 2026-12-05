import { flushPromises } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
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
  it('draws 32px rows with ✓, GET, the bar and the error caption', async () => {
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
  })
})
