import { describe, expect, it } from 'vitest'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import { createContractKeyrec } from '../../../../tests/component/helpers/fakeKeyrec'
import { DEFAULT_SETTINGS } from '../../../shared/settingsSchema'
import { effectiveRegion } from '../../components/primitives/primitives.testkit'
import AboutPanel from './AboutPanel.vue'

// The About panel (journey screen 20) with manual updates: the version, and a link to the Releases
// page on github.com, the one external host the app opens. No call to the updater.

describe('AboutPanel', () => {
  it('shows the version and links to the GitHub Releases page in the system browser', () => {
    const fake = createContractKeyrec()
    const { wrapper } = mountWithApp(AboutPanel, {
      keyrec: fake,
      props: { settings: DEFAULT_SETTINGS },
    })
    expect(wrapper.text()).toMatch(/KEYREC \d+\.\d+\.\d+/u)
    const link = wrapper.get('[data-testid="about-releases"]')
    expect(link.text()).toBe('Download new version')
    expect(link.attributes()).toMatchObject({
      href: 'https://github.com/CamposCodes/keyrec/releases',
      target: '_blank',
      rel: 'noopener noreferrer',
    })
    expect(new URL(link.attributes('href') ?? '').hostname).toBe('github.com')
    for (const call of Object.values(fake.keyrec.updates)) expect(call).not.toHaveBeenCalled()
  })

  it('moves the window from its header, and Back stays a button (DESIGN_SPEC 4.8, 5)', () => {
    const { wrapper } = mountWithApp(AboutPanel, { props: { settings: DEFAULT_SETTINGS } })
    expect(effectiveRegion(wrapper.get('.kr-settings__header').element)).toBe('drag')
    expect(effectiveRegion(wrapper.get('.kr-settings__title').element)).toBe('drag')
    expect(effectiveRegion(wrapper.get('.kr-back').element)).toBe('no-drag')
    expect(effectiveRegion(wrapper.get('[data-testid="about-releases"]').element)).toBe('none')
  })

  it('says it in Portuguese too', () => {
    const { wrapper } = mountWithApp(AboutPanel, {
      locale: 'pt-BR',
      props: { settings: DEFAULT_SETTINGS },
    })
    expect(wrapper.get('[data-testid="about-releases"]').text()).toBe('Baixar nova versão')
  })
})
