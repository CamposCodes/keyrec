import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import ToastHost from './ToastHost.vue'
import { TOAST_DURATION_MS, TOAST_TEXT_DURATION_MS } from './types.ts'
import { MAX_TOASTS, useToasts } from './useToasts.ts'

// UI-12: the list of toasts that views add to (useToasts) and the host that draws it (ToastHost).

const { show, dismiss, clear, toasts } = useToasts()

beforeEach(() => {
  vi.useFakeTimers()
  clear()
})

afterEach(() => {
  clear()
  vi.useRealTimers()
})

describe('useToasts', () => {
  it('adds a toast with the defaults: info, 4 seconds, no message, no control', () => {
    show({ title: 'Saved' })

    expect(toasts.value).toEqual([
      {
        id: expect.any(Number) as number,
        tone: 'info',
        title: 'Saved',
        message: undefined,
        icon: undefined,
        actionLabel: undefined,
        onAction: undefined,
        actionDeletes: false,
        textLabel: undefined,
        onText: undefined,
        close: false,
        closeLabel: undefined,
        onClose: undefined,
        duration: TOAST_DURATION_MS,
        hold: false,
        hint: undefined,
        dialog: false,
        welcome: false,
      },
    ])
  })

  it('follows the rule of DESIGN_SPEC 3.7 for the ✕ and the time', () => {
    show({ tone: 'warning', title: 'Low disk space' })
    show({ tone: 'success', title: 'Saved', textLabel: 'Show' })
    show({ title: 'Recover?', actionLabel: 'Recover', textLabel: 'Discard' })
    expect(toasts.value.map(({ close, duration }) => ({ close, duration }))).toEqual([
      { close: true, duration: 0 },
      { close: false, duration: TOAST_TEXT_DURATION_MS },
      { close: false, duration: 0 },
    ])

    clear()
    show({
      tone: 'danger',
      title: 'Recording failed',
      actionLabel: 'Open',
      close: true,
      closeLabel: 'Not now',
    })
    expect(toasts.value[0]).toMatchObject({ close: true, closeLabel: 'Not now', duration: 0 })
  })

  it('keeps what it is given', () => {
    const onAction = vi.fn()

    show({
      tone: 'warning',
      title: 'Hotkey in use',
      message: '⌘⇧R is taken',
      actionLabel: 'Change',
      onAction,
      duration: 1000,
    })

    expect(toasts.value[0]).toMatchObject({
      tone: 'warning',
      title: 'Hotkey in use',
      message: '⌘⇧R is taken',
      actionLabel: 'Change',
      onAction,
      duration: 1000,
    })
  })

  it('numbers the toasts, oldest first, and answers the id of the one it added', () => {
    const first = show({ title: 'One' })
    const second = show({ title: 'Two' })

    expect(second).toBeGreaterThan(first)
    expect(toasts.value.map((item) => item.id)).toEqual([first, second])
    expect(toasts.value.map((item) => item.title)).toEqual(['One', 'Two'])
  })

  it('shows at most three at once: a new one pushes the oldest out', () => {
    for (const title of ['One', 'Two', 'Three', 'Four', 'Five']) show({ title })

    expect(MAX_TOASTS).toBe(3)
    expect(toasts.value.map((item) => item.title)).toEqual(['Three', 'Four', 'Five'])
  })

  it('removes a toast by id, and ignores an id that is not there', () => {
    const first = show({ title: 'One' })
    const second = show({ title: 'Two' })

    dismiss(first)
    expect(toasts.value.map((item) => item.id)).toEqual([second])
    const before = toasts.value
    dismiss(9999)
    expect(toasts.value).toBe(before)
  })

  it('removes them all with clear, and leaves an empty list alone', () => {
    show({ title: 'One' })
    show({ title: 'Two' })

    clear()
    expect(toasts.value).toEqual([])
    const before = toasts.value
    clear()
    expect(toasts.value).toBe(before)
  })

  it('is one list for everyone who asks for it', () => {
    const other = useToasts()

    show({ title: 'Shared' })

    expect(other.toasts.value).toBe(toasts.value)
  })
})

describe('ToastHost', () => {
  const mountHost = () => mountWithApp(ToastHost, { attachTo: document.body }).wrapper
  const shown = (host: ReturnType<typeof mountHost>) =>
    host.findAll('.kr-toast').map((toast) => toast.find('.kr-toast__title').text())

  it('draws nothing while there are no toasts', () => {
    const host = mountHost()

    expect(host.classes()).toContain('kr-toast-host')
    expect(shown(host)).toEqual([])
  })

  it('draws a toast for each one that is added, in order, with its tone, message and action', async () => {
    const host = mountHost()

    show({ tone: 'success', title: 'Copied 1,842 words', message: 'On the clipboard.' })
    show({ title: 'Saved', textLabel: 'Show' })
    await nextTick()

    expect(shown(host)).toEqual(['Copied 1,842 words', 'Saved'])
    const [first, second] = host.findAll('.kr-toast')
    expect(first?.classes()).toContain('kr-toast--success')
    expect(first?.find('.kr-toast__message').text()).toBe('On the clipboard.')
    expect(second?.find('.kr-toast__text').text()).toBe('Show')
  })

  it('draws the icon that a toast chose, and the one of its tone for the others', async () => {
    const host = mountHost()

    show({ tone: 'warning', title: 'Low disk space', icon: 'hard-drive' })
    // A warning with no subject has no icon (point 20): its amber light says it.
    show({ tone: 'warning', title: 'Hotkey in use' })
    show({ tone: 'danger', title: 'Recording stopped' })
    await nextTick()

    expect(toasts.value[0]?.icon).toBe('hard-drive')
    expect(host.findAll('svg.kr-toast__icon').map((icon) => icon.attributes('data-icon'))).toEqual([
      'hard-drive',
      'circle-x',
    ])
    expect(host.findAll('.kr-toast')[1]?.classes()).toContain('kr-toast--no-icon')
  })

  it('draws a decision as quiet text and one key, the key last, and runs the one pressed', async () => {
    const host = mountHost()
    const onAction = vi.fn()
    const onText = vi.fn()

    show({ title: 'Decide', actionLabel: 'Open', onAction, textLabel: 'Discard', onText })
    await nextTick()

    const toast = host.get('.kr-toast')
    expect(
      toast
        .get('.kr-toast__actions')
        .findAll('button')
        .map((button) => button.text()),
    ).toEqual(['Discard', 'Open'])
    expect(toast.find('.kr-toast__close').exists()).toBe(false)
    await toast.get('.kr-toast__text').trigger('click')
    expect(onText).toHaveBeenCalledOnce()
    expect(onAction).not.toHaveBeenCalled()
    await nextTick()
    expect(shown(host)).toEqual([])
  })

  it('runs the ✕ of a toast and takes the toast away', async () => {
    const host = mountHost()
    const onClose = vi.fn()
    show({ tone: 'warning', title: 'Low disk space', onClose })
    await nextTick()

    await host.get('.kr-toast__close').trigger('click')
    await nextTick()

    expect(onClose).toHaveBeenCalledOnce()
    expect(shown(host)).toEqual([])
  })

  it('closes the newest alert that Esc may close, when the focus is elsewhere', async () => {
    const host = mountHost()
    const onClose = vi.fn()
    show({ title: 'Recover?', actionLabel: 'Recover', textLabel: 'Discard' })
    show({ tone: 'warning', title: 'Low disk space', onClose })
    show({ title: 'Blocked', tone: 'danger', close: false, duration: 0 })
    await nextTick()

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    document.body.dispatchEvent(escape)
    await nextTick()

    expect(escape.defaultPrevented).toBe(true)
    expect(onClose).toHaveBeenCalledOnce()
    expect(shown(host)).toEqual(['Recover?', 'Blocked'])

    // Nothing left that Esc closes: the key goes on to the view.
    const again = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    document.body.dispatchEvent(again)
    expect(again.defaultPrevented).toBe(false)
    expect(shown(host)).toEqual(['Recover?', 'Blocked'])
  })

  it('leaves Esc to a control that took it first', async () => {
    const host = mountHost()
    show({ tone: 'warning', title: 'Low disk space' })
    await nextTick()

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    escape.preventDefault()
    document.body.dispatchEvent(escape)
    await nextTick()

    expect(shown(host)).toEqual(['Low disk space'])
  })

  it('takes a toast away after its 4 seconds, and only that one', async () => {
    const host = mountHost()
    show({ title: 'Early' })
    await nextTick()
    vi.advanceTimersByTime(2000)
    show({ title: 'Late' })
    await nextTick()

    vi.advanceTimersByTime(2000)
    await nextTick()

    expect(shown(host)).toEqual(['Late'])
    vi.advanceTimersByTime(2000)
    await nextTick()
    expect(shown(host)).toEqual([])
  })

  it('keeps a toast with no time until it is dismissed', async () => {
    const host = mountHost()
    const id = show({ title: 'Stays', duration: 0 })
    await nextTick()

    vi.advanceTimersByTime(10 * 60_000)
    await nextTick()
    expect(shown(host)).toEqual(['Stays'])

    dismiss(id)
    await nextTick()
    expect(shown(host)).toEqual([])
  })

  it('runs the action of a toast and takes the toast away', async () => {
    const host = mountHost()
    const onAction = vi.fn()
    show({ title: 'Saved', actionLabel: 'Show', onAction })
    await nextTick()

    await host.get('.kr-toast__primary').trigger('click')
    await nextTick()

    expect(onAction).toHaveBeenCalledTimes(1)
    expect(shown(host)).toEqual([])
  })

  it('takes the toast away on its action even when the toast has no function to run', async () => {
    const host = mountHost()
    show({ title: 'Saved', textLabel: 'Show' })
    await nextTick()

    await host.get('.kr-toast__text').trigger('click')
    await nextTick()

    expect(shown(host)).toEqual([])
  })

  it('shows at most three, which is what the list holds', async () => {
    const host = mountHost()

    for (const title of ['One', 'Two', 'Three', 'Four']) show({ title, duration: 0 })
    await nextTick()

    expect(shown(host)).toEqual(['Two', 'Three', 'Four'])
  })

  it('follows a clear', async () => {
    const host = mountHost()
    show({ title: 'One', duration: 0 })
    await nextTick()

    clear()
    await nextTick()

    expect(shown(host)).toEqual([])
  })
})
