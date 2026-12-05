import { describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { mountWithApp } from '../../tests/component/helpers/mountWithApp'
import FrameBorder from './FrameBorder.vue'
import RegionOverlay from './RegionOverlay.vue'
import { frameSetup, installObjectUrls, selectSetup, stillSetup } from './overlay.testkit'

// The frame around a recording (CAP-08) and the root that chooses between it and the selection. The
// frame draws one line where main says; the root puts the title of the window in the language of the app.

describe('the frame around a recording', () => {
  it('draws one box where main wants the line, in DIP of the window', () => {
    const { wrapper } = mountWithApp(FrameBorder, {
      props: { outline: { x: 157.4, y: 77.4, width: 805.2, height: 405.2 } },
    })
    const line = wrapper.find<HTMLElement>('.kr-region__frame')
    expect(line.element.style.left).toBe('157.4px')
    expect(line.element.style.top).toBe('77.4px')
    expect(line.element.style.width).toBe('805.2px')
    expect(line.element.style.height).toBe('405.2px')
    expect(wrapper.findAll('.kr-region__frame')).toHaveLength(1)
  })

  it('draws nothing else: no dim layer, no box, no chip, no hint', () => {
    const { wrapper } = mountWithApp(FrameBorder, {
      props: { outline: { x: 0, y: 0, width: 10, height: 10 } },
    })
    for (const selector of [
      '.kr-region__scrim',
      '.kr-region__box',
      '.kr-region__chip',
      '.kr-region__hint',
      '.kr-region__line',
    ]) {
      expect(wrapper.find(selector).exists(), selector).toBe(false)
    }
    expect(wrapper.classes()).toContain('kr-region--frame')
  })

  it('is a landmark with a name, in the language of the app', () => {
    const english = mountWithApp(FrameBorder, {
      props: { outline: { x: 0, y: 0, width: 10, height: 10 } },
    })
    expect((english.wrapper.element as HTMLElement).tagName).toBe('MAIN')
    expect(english.wrapper.attributes('aria-label')).toBe('Recording area')
    const portuguese = mountWithApp(FrameBorder, {
      props: { outline: { x: 0, y: 0, width: 10, height: 10 } },
      locale: 'pt-BR',
    })
    expect(portuguese.wrapper.attributes('aria-label')).toBe('Área de gravação')
  })

  it('talks to main about nothing: the window takes no mouse and no focus', () => {
    const { keyrec } = mountWithApp(FrameBorder, {
      props: { outline: { x: 0, y: 0, width: 10, height: 10 } },
    })
    expect(keyrec.listenerCount('overlay.onCommand')).toBe(0)
    expect(keyrec.keyrec.overlay.begin).not.toHaveBeenCalled()
    expect(keyrec.keyrec.overlay.confirm).not.toHaveBeenCalled()
    expect(keyrec.keyrec.overlay.cancel).not.toHaveBeenCalled()
  })
})

describe('the root of the overlay page', () => {
  it('is the selection for a live display and for a still frame, and the frame for a recording', () => {
    const live = mountWithApp(RegionOverlay, { props: { setup: selectSetup() } })
    expect(live.wrapper.findComponent({ name: 'SelectionLayer' }).exists()).toBe(true)
    expect(live.wrapper.findComponent({ name: 'FrameBorder' }).exists()).toBe(false)

    const frame = mountWithApp(RegionOverlay, { props: { setup: frameSetup() } })
    expect(frame.wrapper.findComponent({ name: 'FrameBorder' }).exists()).toBe(true)
    expect(frame.wrapper.findComponent({ name: 'SelectionLayer' }).exists()).toBe(false)
    expect(frame.wrapper.find<HTMLElement>('.kr-region__frame').element.style.left).toBe('100px')
  })

  it('sets the title of the window: a selection, or the recording area', async () => {
    mountWithApp(RegionOverlay, { props: { setup: selectSetup() } })
    await nextTick()
    expect(document.title).toBe('Select a region')

    mountWithApp(RegionOverlay, { props: { setup: frameSetup() } })
    await nextTick()
    expect(document.title).toBe('Recording area')
  })

  it('writes the title in Portuguese when the app is', async () => {
    mountWithApp(RegionOverlay, {
      props: { setup: selectSetup({ locale: 'pt-BR' }) },
      locale: 'pt-BR',
    })
    await nextTick()
    expect(document.title).toBe('Selecionar uma região')
  })

  it('shows the selection on a still frame the same way as on a live display', async () => {
    const urls = installObjectUrls()
    try {
      const { wrapper } = mountWithApp(RegionOverlay, { props: { setup: stillSetup() } })
      await nextTick()
      expect(wrapper.find('img.kr-region__still').exists()).toBe(true)
    } finally {
      urls.restore()
    }
  })
})
