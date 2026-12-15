import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import { ICONS, type IconName } from './icons.ts'
import Toast from './Toast.vue'
import {
  TOAST_DURATION_MS,
  TOAST_ICONS,
  TOAST_TEXT_DURATION_MS,
  TOAST_TONES,
  toastClosesByDefault,
  toastDurationByDefault,
  toastIcon,
  type ToastTone,
} from './types.ts'

// UI-12: the Toast, an alert of direction A, "lâmpada de painel" (DESIGN_SPEC 3.7). Fake timers
// drive its time. How it looks and moves (the light, the 220ms slide, the blink, the reduced-motion
// fade) is CSS, which tests/visual/composite/composite.spec.ts measures in Chromium and
// styles.test.ts pins rule by rule.

interface ToastProps {
  tone?: ToastTone
  title?: string
  message?: string
  icon?: IconName
  actionLabel?: string
  actionDeletes?: boolean
  textLabel?: string
  close?: boolean
  closeLabel?: string
  duration?: number
  hold?: boolean
  hint?: string
  dialog?: boolean
}

function mountToast(props: ToastProps = {}) {
  const events: string[] = []
  const app = mountWithApp(Toast, {
    attachTo: document.body,
    props: {
      title: 'Copied 1,842 words',
      ...props,
      onDismiss: () => events.push('dismiss'),
      onAction: () => events.push('action'),
      onText: () => events.push('text'),
      onClose: () => events.push('close'),
    },
  })
  const dismissed = () => events.filter((event) => event === 'dismiss')
  return { ...app, events, dismissed }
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
  it('shows the light, the icon, the title and the message, and no control by default', () => {
    const { wrapper } = mountToast({
      tone: 'success',
      message: 'The transcript is on the clipboard.',
    })

    expect(wrapper.get('.kr-toast__light').attributes('aria-hidden')).toBe('true')
    expect(wrapper.get('.kr-toast__title').text()).toBe('Copied 1,842 words')
    expect(wrapper.get('.kr-toast__message').text()).toBe('The transcript is on the clipboard.')
    expect(wrapper.find('.kr-toast__actions').exists()).toBe(false)
    expect(wrapper.find('.kr-toast__close').exists()).toBe(false)
  })

  it('draws the light before the icon, and the icon before the text (2026-12-08)', () => {
    const { wrapper } = mountToast()
    const root = wrapper.element as HTMLElement
    const children = [...root.children].map((child) => child.getAttribute('class'))

    expect(children.slice(0, 3)).toEqual([
      'kr-toast__light',
      'kr-icon kr-toast__icon',
      'kr-toast__body',
    ])
  })

  it('has no stripe any more', () => {
    expect(mountToast().wrapper.html()).not.toContain('stripe')
  })

  it('is an info toast unless the tone says otherwise', () => {
    expect(mountToast().wrapper.classes()).toContain('kr-toast--info')
  })

  // Every level but warning, which has no icon (point 20, below).
  it.each(['info', 'success', 'danger'] as const)(
    'has the class and the icon of the %s level',
    (tone) => {
      const { wrapper } = mountToast({ tone })

      expect(wrapper.classes()).toContain(`kr-toast--${tone}`)
      expect(wrapper.classes()).not.toContain('kr-toast--no-icon')
      const level = TOAST_ICONS[tone]
      const icon = wrapper.get('svg.kr-toast__icon')
      expect(icon.attributes('data-icon')).toBe(level)
      const nodes = ICONS[level].nodes
      expect([...icon.element.children].map((child) => child.tagName.toLowerCase())).toEqual(
        nodes.map(([tag]) => tag),
      )
      expect(icon.attributes('aria-hidden')).toBe('true')
    },
  )

  describe('a warning, whose amber light says it (point 20, 2026-12-14)', () => {
    it('has no icon of its level, and toastIcon never gives it the triangle', () => {
      expect(TOAST_ICONS.warning).toBeNull()
      // The levels above, with an icon each, are every other one.
      expect(TOAST_TONES.filter((tone) => tone !== 'warning')).toEqual([
        'info',
        'success',
        'danger',
      ])
      expect(toastIcon('warning')).toBeNull()
      expect(toastIcon('warning', 'alert')).toBeNull()
      expect(toastIcon('warning', 'hard-drive')).toBe('hard-drive')
      expect(toastIcon('danger')).toBe('circle-x')
      expect(toastIcon('danger', 'alert')).toBe('alert')
      expect(toastIcon('info')).toBe('info')
      expect(toastIcon('success')).toBe('circle-check')
    })

    it('draws no triangle, even when it is asked for, and the text comes right after the light', () => {
      for (const icon of [undefined, 'alert'] as const) {
        const { wrapper } = mountToast({ tone: 'warning', icon })

        expect(wrapper.find('.kr-toast__icon').exists()).toBe(false)
        expect(wrapper.find('[data-icon="alert"]').exists()).toBe(false)
        expect(wrapper.classes()).toContain('kr-toast--no-icon')
        const children = [...(wrapper.element as HTMLElement).children]
        expect(children.slice(0, 2).map((child) => child.getAttribute('class'))).toEqual([
          'kr-toast__light',
          'kr-toast__body',
        ])
      }
    })

    it('still says it is a warning without the colour: role="alert" and its words', () => {
      const { wrapper } = mountToast({
        tone: 'warning',
        title: 'Hotkey in use',
        message: 'Another app took it.',
      })

      expect(wrapper.attributes('role')).toBe('alert')
      expect(wrapper.text()).toContain('Hotkey in use')
      expect(wrapper.get('.kr-toast__light').attributes('aria-hidden')).toBe('true')
    })

    it('keeps the triangle on the other levels when it is asked for', () => {
      for (const tone of ['info', 'success', 'danger'] as const) {
        const { wrapper } = mountToast({ tone, icon: 'alert' })
        expect(wrapper.get('svg.kr-toast__icon').attributes('data-icon')).toBe('alert')
        expect(wrapper.classes()).not.toContain('kr-toast--no-icon')
      }
    })
  })

  it.each([
    ['hard-drive', 'warning'],
    ['mic-off', 'warning'],
    ['hard-drive', 'danger'],
  ] as const)('draws the icon of its subject (%s), not the one of its level (%s)', (icon, tone) => {
    const { wrapper } = mountToast({ tone, icon })

    const drawn = wrapper.get('svg.kr-toast__icon')
    expect(drawn.attributes('data-icon')).toBe(icon)
    expect(drawn.findAll('path').map((path) => path.attributes('d'))).toEqual(
      ICONS[icon].nodes.map(([, attributes]) => attributes.d),
    )
    expect(wrapper.classes()).toContain(`kr-toast--${tone}`)
  })

  it('leaves the message out when there is none, or an empty one', () => {
    expect(mountToast().wrapper.find('.kr-toast__message').exists()).toBe(false)
    expect(mountToast({ message: '' }).wrapper.find('.kr-toast__message').exists()).toBe(false)
  })

  it('carries no static style attribute and no color of its own in its markup', () => {
    const { wrapper } = mountToast({
      tone: 'danger',
      message: 'x',
      actionLabel: 'Retry',
      textLabel: 'Skip',
    })

    expect(wrapper.html()).not.toContain('style=')
  })
})

describe('Toast: one key, quiet text, the ✕ (DESIGN_SPEC 3.7, "Buttons")', () => {
  it('draws the primary action as the one key: the small key, blue', () => {
    const { wrapper } = mountToast({ actionLabel: 'Recover' })

    const keys = wrapper.findAll('.kr-toast__primary')
    expect(keys).toHaveLength(1)
    expect(keys[0]?.element.tagName).toBe('BUTTON')
    expect(keys[0]?.text()).toBe('Recover')
    expect(keys[0]?.classes()).toContain('keycap--sm')
    expect(keys[0]?.classes()).toContain('keycap--blue-glass')
    expect(wrapper.classes()).toContain('kr-toast--has-key')
  })

  it('makes the key red when it deletes', () => {
    const key = mountToast({ actionLabel: 'Discard', actionDeletes: true }).wrapper.get(
      '.kr-toast__primary',
    )

    expect(key.classes()).toContain('keycap--red-rec')
  })

  it('draws any other choice as quiet text, a real button named by its own text', () => {
    const { wrapper } = mountToast({ textLabel: 'Show' })

    const text = wrapper.get('.kr-toast__text')
    expect(text.element.tagName).toBe('BUTTON')
    expect(text.attributes('type')).toBe('button')
    expect(text.text()).toBe('Show')
    expect(text.attributes('aria-label')).toBeUndefined()
    expect(wrapper.find('.kr-toast__primary').exists()).toBe(false)
    expect(wrapper.classes()).toContain('kr-toast--has-text')
  })

  it('puts the text before the key, and the ✕ last: Tab goes text → key → ✕', () => {
    const { wrapper } = mountToast({
      actionLabel: 'Retry',
      textLabel: 'Record without mic',
      close: true,
    })

    const order = wrapper.findAll('button').map((button) => button.classes())
    expect(order.map((classes) => classes.find((name) => name.startsWith('kr-toast__')))).toEqual([
      'kr-toast__text',
      'kr-toast__primary',
      'kr-toast__close',
    ])
  })

  it('has no action for empty labels', () => {
    const { wrapper } = mountToast({ actionLabel: '', textLabel: '' })

    expect(wrapper.find('.kr-toast__actions').exists()).toBe(false)
  })

  it.each([
    ['info', false],
    ['success', false],
    ['warning', true],
    ['danger', true],
  ] as const)('a %s alert with no key has the ✕ by rule: %s', (tone, has) => {
    expect(mountToast({ tone }).wrapper.find('.kr-toast__close').exists()).toBe(has)
    expect(toastClosesByDefault({ tone, hasKey: false, hasText: false })).toBe(has)
  })

  it('a decision (it has the key) has no ✕ unless its owner says not choosing is valid', () => {
    expect(
      mountToast({ tone: 'danger', actionLabel: 'Retry' })
        .wrapper.find('.kr-toast__close')
        .exists(),
    ).toBe(false)
    expect(
      mountToast({ tone: 'danger', actionLabel: 'Retry', close: true })
        .wrapper.find('.kr-toast__close')
        .exists(),
    ).toBe(true)
  })

  it('names the ✕ by what it does: Dismiss by default, or what its owner says', () => {
    expect(
      mountToast({ tone: 'warning' }).wrapper.get('.kr-toast__close').attributes('aria-label'),
    ).toBe('Dismiss')
    expect(
      mountToast({ tone: 'warning', closeLabel: 'Not now' })
        .wrapper.get('.kr-toast__close')
        .attributes('aria-label'),
    ).toBe('Not now')
  })

  it('keeps the right free for the ✕ only when it is there', () => {
    expect(mountToast({ tone: 'warning' }).wrapper.classes()).toContain('kr-toast--closes')
    expect(mountToast({ tone: 'info' }).wrapper.classes()).not.toContain('kr-toast--closes')
  })

  it('says which control was used, and leaves the taking away to its owner', async () => {
    const { wrapper, events } = mountToast({ actionLabel: 'Retry', textLabel: 'Skip', close: true })

    await wrapper.get('.kr-toast__primary').trigger('click')
    await wrapper.get('.kr-toast__text').trigger('click')
    await wrapper.get('.kr-toast__close').trigger('click')

    expect(events).toEqual(['action', 'text', 'close'])
  })
})

describe('Toast: the destructive confirmation (Discard this recording?, Jornada 11)', () => {
  const ask = (props: ToastProps = {}) =>
    mountToast({
      tone: 'warning',
      title: 'Discard this recording?',
      message: '12:47 of video and audio will be deleted. Hold to discard.',
      actionLabel: 'Discard',
      actionDeletes: true,
      close: true,
      closeLabel: 'Keep recording',
      hold: true,
      hint: 'keeps',
      dialog: true,
      ...props,
    })

  it('is an alertdialog named by its title, with the focus on ✕ "Keep recording"', () => {
    const { wrapper } = ask()
    expect(wrapper.attributes('role')).toBe('alertdialog')
    expect(wrapper.attributes('aria-label')).toBe('Discard this recording?')
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Keep recording')
    wrapper.unmount()
  })

  it('shows the [esc] keeps hint at the left of the row, a mini cap that cannot be focused', () => {
    const { wrapper } = ask()
    const hint = wrapper.get('.kr-toast__hint')
    expect(hint.text()).toBe('esckeeps')
    expect(hint.get('.keycap').attributes('aria-hidden')).toBe('true')
    expect(hint.find('button').exists()).toBe(false)
    wrapper.unmount()
  })

  it('fires only once the key has been held 600 ms; letting go early does nothing', async () => {
    const { wrapper, events } = ask()
    const key = wrapper.get('.kr-toast__primary')
    await key.trigger('pointerdown', { button: 0 })
    expect(key.classes()).toContain('is-holding')
    tick(599)
    await key.trigger('pointerup')
    expect(key.classes()).not.toContain('is-holding')
    tick(1000)
    expect(events).not.toContain('action')
    // A click from the pointer (detail 1) is not a hold.
    await key.trigger('click', { detail: 1 })
    expect(events).not.toContain('action')

    await key.trigger('pointerdown', { button: 0 })
    tick(600)
    expect(events).toEqual(['action'])
    wrapper.unmount()
  })

  it('takes a held Space too, and a click with no pointer (assistive technology) at once', async () => {
    const { wrapper, events } = ask()
    const key = wrapper.get('.kr-toast__primary')
    await key.trigger('keydown', { key: ' ' })
    tick(300)
    await key.trigger('keyup', { key: ' ' })
    tick(600)
    expect(events).toEqual([])
    await key.trigger('keydown', { key: 'Enter' })
    tick(600)
    expect(events).toEqual(['action'])
    await key.trigger('click', { detail: 0 })
    expect(events).toEqual(['action', 'action'])
    wrapper.unmount()
  })

  it('keeps recording with Esc, which does what the ✕ does', async () => {
    const { wrapper, events } = ask()
    await wrapper.trigger('keydown', { key: 'Escape' })
    expect(events).toEqual(['close'])
    wrapper.unmount()
  })

  it('leaves an ordinary key alone: a click fires it at once', async () => {
    const { wrapper, events } = mountToast({ actionLabel: 'Recover' })
    expect(wrapper.attributes('role')).toBe('alert')
    expect(wrapper.find('.kr-toast__hint').exists()).toBe(false)
    await wrapper.get('.kr-toast__primary').trigger('click', { detail: 1 })
    expect(events).toEqual(['action'])
    wrapper.unmount()
  })
})

describe('Toast: Esc does what the ✕ does', () => {
  it('closes an alert with the ✕', async () => {
    const { wrapper, events } = mountToast({ tone: 'warning' })

    await wrapper.trigger('keydown', { key: 'Escape' })

    expect(events).toEqual(['close'])
  })

  it('takes away a timed alert with no control', async () => {
    const { wrapper, events } = mountToast()

    await wrapper.trigger('keydown', { key: 'Escape' })

    expect(events).toEqual(['dismiss'])
  })

  it('leaves a decision with no ✕ (Recover) and a blocking alert alone', async () => {
    const decision = mountToast({ actionLabel: 'Recover', textLabel: 'Discard' })
    const blocking = mountToast({ tone: 'danger', close: false, duration: 0 })

    await decision.wrapper.trigger('keydown', { key: 'Escape' })
    await blocking.wrapper.trigger('keydown', { key: 'Escape' })

    expect(decision.events).toEqual([])
    expect(blocking.events).toEqual([])
  })
})

describe('Toast: what a screen reader is told', () => {
  it.each([
    ['info', 'status'],
    ['success', 'status'],
    ['warning', 'alert'],
    ['danger', 'alert'],
  ] as const)('is role="%s" for the %s level', (tone, role) => {
    expect(mountToast({ tone }).wrapper.attributes('role')).toBe(role)
  })

  it('is an alert when it asks for a decision, whatever its level', () => {
    expect(mountToast({ tone: 'info', actionLabel: 'Recover' }).wrapper.attributes('role')).toBe(
      'alert',
    )
  })
})

describe('Toast: how long it stays (DESIGN_SPEC 3.7, "Behaviour")', () => {
  it('goes after 4 seconds when it has no control, and not before', () => {
    const { dismissed } = mountToast()

    tick(TOAST_DURATION_MS - 1)
    expect(dismissed()).toEqual([])
    tick(1)
    expect(dismissed()).toHaveLength(1)
    tick(60_000)
    expect(dismissed()).toHaveLength(1)
  })

  it('stays 6 seconds when it is an "all set" with a text action (Saved · Show)', () => {
    const { dismissed } = mountToast({ tone: 'success', textLabel: 'Show' })

    tick(TOAST_TEXT_DURATION_MS - 1)
    expect(dismissed()).toEqual([])
    tick(1)
    expect(dismissed()).toHaveLength(1)
  })

  it.each([
    ['a warning with its ✕', { tone: 'warning' }],
    ['an error with its ✕', { tone: 'danger' }],
    ['a decision', { actionLabel: 'Recover', textLabel: 'Discard' }],
    ['a blocking alert', { tone: 'danger', close: false, duration: 0 }],
  ] as const)('stays until it is used: %s', (_name, props) => {
    const { dismissed } = mountToast(props)

    tick(10 * 60_000)

    expect(dismissed()).toEqual([])
  })

  it('follows the rule of types.ts', () => {
    const none = { tone: 'info', hasKey: false, hasText: false, close: false } as const
    expect(toastDurationByDefault(none)).toBe(TOAST_DURATION_MS)
    expect(toastDurationByDefault({ ...none, close: true })).toBe(0)
    expect(toastDurationByDefault({ ...none, hasKey: true })).toBe(0)
    expect(toastDurationByDefault({ ...none, hasText: true })).toBe(0)
    expect(toastDurationByDefault({ ...none, tone: 'success', hasText: true })).toBe(
      TOAST_TEXT_DURATION_MS,
    )
  })

  it('takes the time of its owner, in milliseconds', () => {
    const { dismissed } = mountToast({ duration: 1500 })

    tick(1499)
    expect(dismissed()).toEqual([])
    tick(1)
    expect(dismissed()).toHaveLength(1)
  })

  it.each([0, Number.POSITIVE_INFINITY])('stays when its owner gives it %s', (duration) => {
    const { dismissed } = mountToast({ duration })

    tick(10 * 60_000)

    expect(dismissed()).toEqual([])
  })

  it('stops its timer when it goes away', () => {
    const { wrapper, dismissed } = mountToast()

    wrapper.unmount()
    tick(TOAST_DURATION_MS * 2)

    expect(dismissed()).toEqual([])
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
    expect(dismissed()).toEqual([])

    await leave(wrapper)
    tick(999)
    expect(dismissed()).toEqual([])
    tick(1)
    expect(dismissed()).toHaveLength(1)
  })

  it('stops while the focus is inside the toast (on its text), and runs again when it leaves', async () => {
    const { wrapper, dismissed } = mountToast({ tone: 'success', textLabel: 'Show' })
    const text = wrapper.get('.kr-toast__text')
    tick(1000)

    await text.trigger('focusin')
    tick(60_000)
    expect(dismissed()).toEqual([])

    await text.trigger('focusout', { relatedTarget: document.body })
    tick(TOAST_TEXT_DURATION_MS - 1001)
    expect(dismissed()).toEqual([])
    tick(1)
    expect(dismissed()).toHaveLength(1)
  })

  it('does not run again when the focus moves inside the toast', async () => {
    const { wrapper, dismissed } = mountToast({ tone: 'success', textLabel: 'Show' })
    const text = wrapper.get('.kr-toast__text')
    await text.trigger('focusin')

    await text.trigger('focusout', { relatedTarget: wrapper.element as HTMLElement })
    tick(60_000)

    expect(dismissed()).toEqual([])
  })

  it('takes the toast away at once when its time ran out while it was held', async () => {
    const { wrapper, dismissed } = mountToast()
    // The clock jumps (a machine that slept) without the timer having had its turn.
    vi.setSystemTime(Date.now() + TOAST_DURATION_MS + 1000)

    await hover(wrapper)
    expect(dismissed()).toEqual([])
    await leave(wrapper)

    expect(dismissed()).toHaveLength(1)
  })

  it('does not hold a toast that stays anyway, and never dismisses it', async () => {
    const { wrapper, dismissed } = mountToast({ duration: 0 })

    await hover(wrapper)
    await leave(wrapper)
    tick(60_000)

    expect(dismissed()).toEqual([])
  })
})
