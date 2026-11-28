import { THEME_QUERIES } from './useTheme'

/**
 * A stand-in for window.matchMedia, for the theme tests (UI-01). jsdom has no matchMedia. The stub
 * answers the five media queries useTheme follows, and notifies the `change` listeners when a test
 * flips one of them, the way the OS settings changing would. Test support only: the app never
 * imports this file.
 */

export type MediaCondition = keyof typeof THEME_QUERIES

export interface MediaStub {
  /** Turns one condition on or off and notifies its listeners. */
  set: (condition: MediaCondition, value: boolean) => void
  /** Number of `change` listeners still attached. */
  listenerCount: () => number
  /** Takes matchMedia away again, as in a bare jsdom window. */
  remove: () => void
}

type ChangeListener = (event: MediaQueryListEvent) => void

export function installMediaStub(): MediaStub {
  const active = new Set<string>()
  const listeners = new Map<string, Set<ChangeListener>>()

  const matchMedia = (query: string): MediaQueryList => {
    const registered = listeners.get(query) ?? new Set<ChangeListener>()
    listeners.set(query, registered)
    return {
      media: query,
      get matches() {
        return active.has(query)
      },
      // useTheme only ever listens for `change`, so the event type is not looked at.
      addEventListener: (_type: string, listener: ChangeListener) => {
        registered.add(listener)
      },
      removeEventListener: (_type: string, listener: ChangeListener) => {
        registered.delete(listener)
      },
    } as unknown as MediaQueryList
  }
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: matchMedia,
  })

  return {
    set(condition, value) {
      const query = THEME_QUERIES[condition]
      if (value) active.add(query)
      else active.delete(query)
      for (const listener of listeners.get(query) ?? []) {
        listener({ matches: value, media: query } as MediaQueryListEvent)
      }
    },
    listenerCount: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0),
    remove() {
      delete (window as unknown as { matchMedia?: unknown }).matchMedia
    },
  }
}
