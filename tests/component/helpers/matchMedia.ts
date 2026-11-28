import { vi, type Mock } from 'vitest'

// jsdom has no `window.matchMedia`. This stub answers the five media features the app reads
// (DESIGN_SPEC section 6; useTheme of UI-01 follows all five) and lets a test flip them while a
// component is mounted:
//
//   const media = installMatchMedia({ colorScheme: 'dark' })
//   ...
//   media.set({ reducedMotion: true })   // fires `change` on every list whose answer changed
//   media.restore()                      // mountWithApp does this when the test ends
//
// A query it does not know, such as `(min-width: 600px)`, never matches.

export type ColorScheme = 'light' | 'dark'

export interface MediaFeatures {
  /** `(prefers-color-scheme: light | dark)` */
  colorScheme: ColorScheme
  /** `(prefers-reduced-motion: reduce)` */
  reducedMotion: boolean
  /** `(forced-colors: active)` */
  forcedColors: boolean
  /** `(prefers-reduced-transparency: reduce)` */
  reducedTransparency: boolean
  /** `(prefers-contrast: more)` */
  highContrast: boolean
}

export interface MatchMediaStub {
  /** `window.matchMedia` itself, a mock, so a test can assert which queries were made. */
  readonly matchMedia: Mock<(query: string) => MediaQueryList>
  /** What the stub currently answers. */
  readonly features: Readonly<MediaFeatures>
  /** Changes some features and fires `change` on the lists whose answer changed. */
  set(changes: Partial<MediaFeatures>): void
  /** Puts back what was on `window` before `installMatchMedia`. */
  restore(): void
}

const QUERY = /^\(\s*([a-z-]+)\s*:\s*([a-z-]+)\s*\)$/

function evaluate(query: string, features: MediaFeatures): boolean {
  const match = QUERY.exec(query.trim().toLowerCase())
  const feature = match?.[1]
  const value = match?.[2]
  switch (feature) {
    case 'prefers-color-scheme':
      return value === features.colorScheme
    case 'prefers-reduced-motion':
      return value === (features.reducedMotion ? 'reduce' : 'no-preference')
    case 'forced-colors':
      return value === (features.forcedColors ? 'active' : 'none')
    case 'prefers-reduced-transparency':
      return value === (features.reducedTransparency ? 'reduce' : 'no-preference')
    case 'prefers-contrast':
      return value === (features.highContrast ? 'more' : 'no-preference')
    default:
      return false
  }
}

class FakeMediaQueryList extends EventTarget {
  onchange: ((event: Event) => void) | null = null

  constructor(
    readonly media: string,
    public matches: boolean,
  ) {
    super()
  }

  addListener(listener: (event: Event) => void): void {
    this.addEventListener('change', listener)
  }

  removeListener(listener: (event: Event) => void): void {
    this.removeEventListener('change', listener)
  }

  /** Re-evaluates the query and, when the answer changed, tells the listeners. */
  update(features: MediaFeatures): void {
    const matches = evaluate(this.media, features)
    if (matches === this.matches) return
    this.matches = matches
    // A real MediaQueryListEvent carries `matches` and `media`; jsdom has no such class.
    const event = Object.assign(new Event('change'), { matches, media: this.media })
    this.onchange?.(event)
    this.dispatchEvent(event)
  }
}

export function installMatchMedia(initial: Partial<MediaFeatures> = {}): MatchMediaStub {
  const features: MediaFeatures = {
    colorScheme: 'light',
    reducedMotion: false,
    forcedColors: false,
    reducedTransparency: false,
    highContrast: false,
    ...initial,
  }
  const lists: FakeMediaQueryList[] = []
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia')
  const matchMedia = vi.fn((query: string): MediaQueryList => {
    const list = new FakeMediaQueryList(query, evaluate(query, features))
    lists.push(list)
    return list as MediaQueryList
  })
  Object.defineProperty(globalThis, 'matchMedia', {
    configurable: true,
    writable: true,
    value: matchMedia,
  })

  return {
    matchMedia,
    features,
    set(changes) {
      Object.assign(features, changes)
      for (const list of lists) list.update(features)
    },
    restore() {
      if (previous === undefined) Reflect.deleteProperty(globalThis, 'matchMedia')
      else Object.defineProperty(globalThis, 'matchMedia', previous)
    },
  }
}
