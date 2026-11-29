import type { VueWrapper } from '@vue/test-utils'
import { parseRules } from '../../styles/cssTokens.testkit'
import dragRegionSfc from './DragRegion.vue?raw'

/**
 * Support for the tests of the primitives (UI-04). Test support only: the app never imports this
 * file.
 *
 * Reads `-webkit-app-region` for the tests of DragRegion and Surface. jsdom keeps no
 * property it does not know, so `getComputedStyle(el)` has nothing to say about it. The tests read
 * the stylesheet that sets it (the <style> of DragRegion.vue) and match its selectors against the
 * mounted DOM, which is what Chromium does. Vitest empties every .css file it imports, `?raw`
 * included, which is why the rules live in an SFC.
 */
export type AppRegion = 'drag' | 'no-drag' | 'none'

/**
 * The root element of a mounted component. `wrapper.element` is typed `any` by Vue Test Utils,
 * which the strict lint rules do not accept, so it is narrowed here.
 */
export function rootElement(wrapper: Pick<VueWrapper, 'element'>): HTMLElement {
  const element: unknown = wrapper.element
  if (!(element instanceof HTMLElement)) {
    throw new Error('the root of the component is not an HTMLElement')
  }
  return element
}

/** The CSS of every <style> block of a component, read from its source. */
export function styleOf(sfc: string): string {
  return [...sfc.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)]
    .map((match) => match[1] ?? '')
    .join('\n')
}

const PROPERTY = '-webkit-app-region'

interface RegionRule {
  readonly selectors: readonly string[]
  readonly value: string
}

/** The rules of DragRegion.vue that set the property, with the value each one gives. */
export const regionRules: readonly RegionRule[] = parseRules(styleOf(dragRegionSfc)).flatMap(
  (rule) => {
    const value = rule.declarations.get(PROPERTY)
    return value === undefined ? [] : [{ selectors: rule.selectors, value }]
  },
)

/**
 * What the stylesheet sets on this element itself. The no-drag rule is more specific than the drag
 * rule (a class plus an `:is()` list against one class), so it wins when both match.
 */
export function ownRegion(element: Element): AppRegion {
  const matching = regionRules.filter((rule) =>
    rule.selectors.some((selector) => element.matches(selector)),
  )
  if (matching.some((rule) => rule.value === 'no-drag')) return 'no-drag'
  if (matching.some((rule) => rule.value === 'drag')) return 'drag'
  return 'none'
}

/**
 * Where a press on this element goes. An element that sets nothing is as draggable as the
 * nearest ancestor that sets something: Chromium builds the draggable area from the boxes of the
 * elements that carry the property, and the box of a plain child lies inside its parent's.
 */
export function effectiveRegion(element: Element | null): AppRegion {
  for (let node = element; node !== null; node = node.parentElement) {
    const region = ownRegion(node)
    if (region !== 'none') return region
  }
  return 'none'
}
