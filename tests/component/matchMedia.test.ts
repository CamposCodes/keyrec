import { afterEach, describe, expect, it, vi } from 'vitest'
import { installMatchMedia, type MatchMediaStub } from './helpers/matchMedia'

let media: MatchMediaStub | undefined

afterEach(() => {
  media?.restore()
  media = undefined
})

describe('installMatchMedia', () => {
  it('adds matchMedia to a window that has none, and takes it away again', () => {
    expect(typeof window.matchMedia).toBe('undefined')

    media = installMatchMedia()
    expect(typeof window.matchMedia).toBe('function')

    media.restore()
    expect(typeof window.matchMedia).toBe('undefined')
  })

  it('answers the four media features, light and unreduced by default', () => {
    media = installMatchMedia()

    expect(window.matchMedia('(prefers-color-scheme: light)').matches).toBe(true)
    expect(window.matchMedia('(prefers-color-scheme: dark)').matches).toBe(false)
    expect(window.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(false)
    expect(window.matchMedia('(prefers-reduced-motion: no-preference)').matches).toBe(true)
    expect(window.matchMedia('(forced-colors: active)').matches).toBe(false)
    expect(window.matchMedia('(forced-colors: none)').matches).toBe(true)
    expect(window.matchMedia('(prefers-reduced-transparency: reduce)').matches).toBe(false)
    expect(window.matchMedia('(prefers-contrast: more)').matches).toBe(false)
    expect(window.matchMedia('(prefers-contrast: no-preference)').matches).toBe(true)
  })

  it('starts from the features it is given', () => {
    media = installMatchMedia({
      colorScheme: 'dark',
      reducedMotion: true,
      forcedColors: true,
      reducedTransparency: true,
      highContrast: true,
    })

    expect(window.matchMedia('(prefers-color-scheme: dark)').matches).toBe(true)
    expect(window.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(true)
    expect(window.matchMedia('(forced-colors: active)').matches).toBe(true)
    expect(window.matchMedia('(prefers-reduced-transparency: reduce)').matches).toBe(true)
    expect(window.matchMedia('(prefers-contrast: more)').matches).toBe(true)
  })

  it('tolerates spacing and case, and never matches a query it does not know', () => {
    media = installMatchMedia({ colorScheme: 'dark' })

    expect(window.matchMedia('( Prefers-Color-Scheme :  DARK )').matches).toBe(true)
    expect(window.matchMedia('(min-width: 600px)').matches).toBe(false)
    expect(window.matchMedia('print').matches).toBe(false)
    expect(window.matchMedia('(prefers-color-scheme: dark)').media).toBe(
      '(prefers-color-scheme: dark)',
    )
  })

  it('records the queries, so a test can assert which ones the code asked', () => {
    media = installMatchMedia()

    window.matchMedia('(prefers-reduced-motion: reduce)')

    expect(media.matchMedia).toHaveBeenCalledExactlyOnceWith('(prefers-reduced-motion: reduce)')
  })
})

describe('set', () => {
  it('changes what the lists already handed out answer', () => {
    media = installMatchMedia()
    const dark = window.matchMedia('(prefers-color-scheme: dark)')
    expect(dark.matches).toBe(false)

    media.set({ colorScheme: 'dark' })

    expect(dark.matches).toBe(true)
    expect(media.features.colorScheme).toBe('dark')
  })

  it('fires change on listeners, onchange and the legacy listener, only for lists that changed', () => {
    media = installMatchMedia()
    const dark = window.matchMedia('(prefers-color-scheme: dark)')
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onEvent = vi.fn<(event: Event) => void>()
    const onLegacy = vi.fn<(event: Event) => void>()
    const onProperty = vi.fn<(event: Event) => void>()
    const onMotion = vi.fn<(event: Event) => void>()
    dark.addEventListener('change', onEvent)
    // The legacy API is part of what the stub has to support.
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    dark.addListener(onLegacy)
    dark.onchange = onProperty
    motion.addEventListener('change', onMotion)

    media.set({ colorScheme: 'dark' })

    for (const listener of [onEvent, onLegacy, onProperty]) {
      expect(listener).toHaveBeenCalledOnce()
      expect(listener.mock.calls[0]?.[0]).toMatchObject({
        type: 'change',
        matches: true,
        media: '(prefers-color-scheme: dark)',
      })
    }
    expect(onMotion).not.toHaveBeenCalled()
  })

  it('does not fire when the answer stays the same, nor after a listener is removed', () => {
    media = installMatchMedia({ colorScheme: 'dark' })
    const dark = window.matchMedia('(prefers-color-scheme: dark)')
    const listener = vi.fn()
    dark.addEventListener('change', listener)

    media.set({ colorScheme: 'dark' })
    expect(listener).not.toHaveBeenCalled()

    dark.removeEventListener('change', listener)
    media.set({ colorScheme: 'light' })
    expect(listener).not.toHaveBeenCalled()
    expect(dark.matches).toBe(false)
  })
})

describe('restore', () => {
  it('puts back a matchMedia that was there before', () => {
    const initial = Object.getOwnPropertyDescriptor(window, 'matchMedia')
    const original = vi.fn()
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: original,
    })

    media = installMatchMedia()
    expect(window.matchMedia).not.toBe(original)
    media.restore()

    expect(window.matchMedia).toBe(original)
    if (initial === undefined) Reflect.deleteProperty(window, 'matchMedia')
    else Object.defineProperty(window, 'matchMedia', initial)
  })
})
