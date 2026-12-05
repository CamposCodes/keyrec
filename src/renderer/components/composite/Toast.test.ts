import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import { ICONS, type IconName } from './icons.ts'
import Toast from './Toast.vue'
import { TOAST_DURATION_MS, TOAST_ICONS, TOAST_TONES, type ToastTone } from './types.ts'

// UI-12: the Toast. Fake timers drive its 4 seconds. How it looks and how it enters (the stripe,
// the 220ms slide, the reduced-motion fade) is CSS, which tests/visual/composite/composite.spec.ts
// measures in Chromium and styles.test.ts pins rule by rule.

interface ToastProps {
  tone?: ToastTone
  title?: string
  message?: string
  icon?: IconName
  actionLabel?: string
  duration?: number
}

function mountToast(props: ToastProps = {}) {
  const dismissed: number[] = []
  const actions: number[] = []
  let count = 0
  const app = mountWithApp(Toast, {
    attachTo: document.body,
    props: {
      title: 'Copied 1,842 words',
      ...props,
      onDismiss: () => dismissed.push((count += 1)),
      onAction: () => actions.push((count += 1)),
    },
  })
  return { ...app, dismissed, actions }
}

const tick = (ms: number): void => {
  vi.advanceTimersByTime(ms)
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('Toast: what it shows', () => {
  it('shows the title and the message, with the icon of its tone', () => {
    const { wrapper } = mountToast({
      tone: 'success',
      message: 'The transcript is on the clipboard.',
    })

    expect(wrapper.get('.kr-toast__title').text()).toBe('Copied 1,842 words')
    expect(wrapper.get('.kr-toast__message').text()).toBe('The transcript is on the clipboard.')
    expect(wrapper.find('.kr-toast__action').exists()).toBe(false)
  })

  it('is an info toast unless the tone says otherwise', () => {
    const { wrapper } = mountToast()

    expect(wrapper.classes()).toContain('kr-toast--info')
  })

  it.each(TOAST_TONES)('has the class and the icon of the %s tone', (tone) => {
    const { wrapper } = mountToast({ tone })

    expect(wrapper.classes()).toContain(`kr-toast--${tone}`)
    const icon = wrapper.get('svg.kr-toast__icon')
    const nodes = ICONS[TOAST_ICONS[tone]].nodes
    expect([...icon.element.children].map((child) => child.tagName.toLowerCase())).toEqual(
      nodes.map(([tag]) => tag),
    )
    expect(icon.attributes('aria-hidden')).toBe('true')
  })

  it('uses the design system icon for each tone: info, circle-check, alert, circle-x', () => {
    expect(TOAST_ICONS).toEqual({
      info: 'info',
      success: 'circle-check',
      warning: 'alert',
      danger: 'circle-x',
    })
  })

  it.each([
    ['hard-drive', 'warning'],
    ['mic-off', 'warning'],
    ['hard-drive', 'danger'],
  ] as const)('draws the icon it is given (%s), not the one of its tone (%s)', (icon, tone) => {
    const { wrapper } = mountToast({ tone, icon })

    const drawn = wrapper.get('svg.kr-toast__icon')
    expect(drawn.attributes('data-icon')).toBe(icon)
    expect(drawn.findAll('path').map((path) => path.attributes('d'))).toEqual(
      ICONS[icon].nodes.map(([, attributes]) => attributes.d),
    )
    // The tone still colors the stripe and the icon.
    expect(wrapper.classes()).toContain(`kr-toast--${tone}`)
  })

  it('says which icon it drew when it is the one of the tone', () => {
    expect(mountToast({ tone: 'warning' }).wrapper.get('svg').attributes('data-icon')).toBe('alert')
  })

  it('leaves the message out when there is none, or an empty one', () => {
    expect(mountToast().wrapper.find('.kr-toast__message').exists()).toBe(false)
    expect(mountToast({ message: '' }).wrapper.find('.kr-toast__message').exists()).toBe(false)
  })

  it('draws the action as a real button at the right, when it has a label', () => {
    const { wrapper } = mountToast({ actionLabel: 'Show' })

    const action = wrapper.get('.kr-toast__action')
    expect(action.element.tagName).toBe('BUTTON')
    expect(action.attributes('type')).toBe('button')
    expect(action.text()).toBe('Show')
  })

  it('has no action for an empty label', () => {
    expect(mountToast({ actionLabel: '' }).wrapper.find('.kr-toast__action').exists()).toBe(false)
  })

  it('carries no static style attribute and no color of its own in its markup', () => {
    const { wrapper } = mountToast({ tone: 'danger', message: 'x', actionLabel: 'Show' })

    expect(wrapper.html()).not.toContain('style=')
  })
})

describe('Toast: what a screen reader is told', () => {
  it.each([
    ['info', 'status'],
    ['success', 'status'],
    ['warning', 'alert'],
    ['danger', 'alert'],
  ] as const)('is role="%s" for the %s tone', (tone, role) => {
    expect(mountToast({ tone }).wrapper.attributes('role')).toBe(role)
  })

  it('names the action by its own text: no aria-label that could disagree with what is on screen', () => {
    const { wrapper } = mountToast({ actionLabel: 'Show' })

    expect(wrapper.get('.kr-toast__action').attributes('aria-label')).toBeUndefined()
  })
})

describe('Toast: the action', () => {
  it('says so when it is pressed', async () => {
    const { wrapper, actions, dismissed } = mountToast({ actionLabel: 'Show' })

    await wrapper.get('.kr-toast__action').trigger('click')

    expect(actions).toHaveLength(1)
    // Pressing it does not take the toast away: that is for the owner to decide.
    expect(dismissed).toEqual([])
  })
})

describe('Toast: its 4 seconds', () => {
  it('asks to be dismissed after 4 seconds, and not before', () => {
    const { dismissed } = mountToast()

    tick(TOAST_DURATION_MS - 1)
    expect(dismissed).toEqual([])
    tick(1)
    expect(dismissed).toHaveLength(1)
    tick(60_000)
    expect(dismissed).toHaveLength(1)
  })

  it('takes the time of its owner, in milliseconds', () => {
    const { dismissed } = mountToast({ duration: 1500 })

    tick(1499)
    expect(dismissed).toEqual([])
    tick(1)
    expect(dismissed).toHaveLength(1)
  })

  it.each([0, Number.POSITIVE_INFINITY])(
    'stays until its owner takes it away when the time is %s',
    (duration) => {
      const { dismissed } = mountToast({ duration })

      tick(10 * 60_000)

      expect(dismissed).toEqual([])
    },
  )

  it('stops its timer when it goes away', () => {
    const { wrapper, dismissed } = mountToast()

    wrapper.unmount()
    tick(TOAST_DURATION_MS * 2)

    expect(dismissed).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('Toast: the time waits for a person who is on it', () => {
  const hover = (wrapper: VueWrapper) => wrapper.trigger('pointerenter')
  const leave = (wrapper: VueWrapper) => wrapper.trigger('pointerleave')

  it('stops while the pointer is over the toast, and runs what was left when it leaves', async () => {
    const { wrapper, dismissed } = mountToast()
    tick(3000)

    await hover(wrapper)
    tick(60_000)
    expect(dismissed).toEqual([])

    await leave(wrapper)
    tick(999)
    expect(dismissed).toEqual([])
    tick(1)
    expect(dismissed).toHaveLength(1)
  })

  it('stops while the focus is inside the toast (on its action), and runs again when it leaves', async () => {
    const { wrapper, dismissed } = mountToast({ actionLabel: 'Show' })
    const action = wrapper.get('.kr-toast__action')
    tick(1000)

    await action.trigger('focusin')
    tick(60_000)
    expect(dismissed).toEqual([])

    await action.trigger('focusout', { relatedTarget: document.body })
    tick(2999)
    expect(dismissed).toEqual([])
    tick(1)
    expect(dismissed).toHaveLength(1)
  })

  it('does not run again when the focus moves inside the toast', async () => {
    const { wrapper, dismissed } = mountToast({ actionLabel: 'Show' })
    const action = wrapper.get('.kr-toast__action')
    await action.trigger('focusin')

    await action.trigger('focusout', { relatedTarget: wrapper.element as HTMLElement })
    tick(60_000)

    expect(dismissed).toEqual([])
  })

  it('keeps waiting while either of the two holds it: the pointer leaves, the focus stays', async () => {
    const { wrapper, dismissed } = mountToast({ actionLabel: 'Show' })
    const action = wrapper.get('.kr-toast__action')
    await hover(wrapper)
    await action.trigger('focusin')

    await leave(wrapper)
    tick(60_000)
    expect(dismissed).toEqual([])

    await action.trigger('focusout', { relatedTarget: document.body })
    tick(TOAST_DURATION_MS)
    expect(dismissed).toHaveLength(1)
  })

  it('takes the toast away at once when its time ran out while it was held', async () => {
    const { wrapper, dismissed } = mountToast()
    // The clock jumps (a machine that slept) without the timer having had its turn.
    vi.setSystemTime(Date.now() + TOAST_DURATION_MS + 1000)

    await hover(wrapper)
    expect(dismissed).toEqual([])
    await leave(wrapper)

    expect(dismissed).toHaveLength(1)
  })

  it('does not hold a toast that stays anyway, and never dismisses it', async () => {
    const { wrapper, dismissed } = mountToast({ duration: 0 })

    await hover(wrapper)
    await leave(wrapper)
    tick(60_000)

    expect(dismissed).toEqual([])
  })
})
