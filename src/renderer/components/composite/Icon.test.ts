import { describe, expect, it } from 'vitest'
import { mountWithApp } from '../../../../tests/component/helpers/mountWithApp'
import Icon from './Icon.vue'
import { ICON_NAMES, ICONS, isIconName, type IconName } from './icons.ts'

// UI-12: the Icon component. It draws the vendored Lucide paths of icons.ts as an inline SVG that
// takes `currentColor`. jsdom draws nothing, so what is checked is the markup: the namespace, the
// attributes that make the drawing (they are presentation attributes: the CSP allows no style
// attribute), the size, and what a screen reader is told. The registry itself is held to the design
// system's files by tests/unit/icons-registry.test.ts.

const SVG_NS = 'http://www.w3.org/2000/svg'

function mountIcon(props: { name: IconName; size?: number | string; label?: string }) {
  return mountWithApp(Icon, { props }).wrapper
}

describe('Icon: the drawing', () => {
  it('is an <svg> of the 24x24 viewBox with a 1.75 stroke, round caps and joins, and no fill', () => {
    const svg = mountIcon({ name: 'search' })

    expect((svg.element as SVGSVGElement).tagName.toLowerCase()).toBe('svg')
    expect(svg.attributes()).toMatchObject({
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.75',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    })
  })

  it('takes the color of the text around it, through currentColor, with no color of its own', () => {
    const svg = mountIcon({ name: 'x' })

    expect(svg.attributes('stroke')).toBe('currentColor')
    expect(svg.html()).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|rgba\(/i)
  })

  it('draws the elements of the icon, in the SVG namespace', () => {
    const svg = mountIcon({ name: 'circle-check' })

    const children = [...(svg.element as SVGSVGElement).children]
    expect(children.map((child) => child.tagName.toLowerCase())).toEqual(['circle', 'path'])
    for (const child of children) expect(child.namespaceURI).toBe(SVG_NS)
    expect(children[0]?.getAttribute('r')).toBe('10')
    expect(children[1]?.getAttribute('d')).toBe('m9 12 2 2 4-4')
  })

  it.each(ICON_NAMES)(
    'draws %s: at least one child, each with the attributes of the registry',
    (name) => {
      const svg = mountIcon({ name })

      const nodes = ICONS[name].nodes
      expect((svg.element as SVGSVGElement).children).toHaveLength(nodes.length)
      nodes.forEach(([tag, attributes], index) => {
        const child = (svg.element as SVGSVGElement).children[index]
        expect(child?.tagName.toLowerCase()).toBe(tag)
        for (const [attribute, value] of Object.entries(attributes)) {
          expect(child?.getAttribute(attribute), `${name} ${tag} ${attribute}`).toBe(value)
        }
      })
    },
  )

  it('draws an empty svg for a name that is not in the registry, instead of failing', () => {
    const svg = mountIcon({ name: 'no-such-icon' as IconName })

    expect((svg.element as SVGSVGElement).children).toHaveLength(0)
  })
})

describe('Icon: the size', () => {
  it('is 16px by default (DESIGN_SPEC: render at 16px)', () => {
    const svg = mountIcon({ name: 'search' })

    expect(svg.attributes('width')).toBe('16')
    expect(svg.attributes('height')).toBe('16')
  })

  it('takes a number of pixels or a CSS length, as the width and height attributes', () => {
    expect(mountIcon({ name: 'search', size: 24 }).attributes('width')).toBe('24')
    const wide = mountIcon({ name: 'search', size: '1.5em' })
    expect(wide.attributes('width')).toBe('1.5em')
    expect(wide.attributes('height')).toBe('1.5em')
  })

  it('never sets a style attribute: the CSP drops it and Vue drops it from a static template', () => {
    const svg = mountIcon({ name: 'download', size: 20 })

    expect(svg.attributes('style')).toBeUndefined()
    expect(svg.html()).not.toContain('style=')
  })
})

describe('Icon: what a screen reader is told', () => {
  it('is decoration without a label: aria-hidden, no role, no name', () => {
    const svg = mountIcon({ name: 'folder' })

    expect(svg.attributes('aria-hidden')).toBe('true')
    expect(svg.attributes('role')).toBeUndefined()
    expect(svg.attributes('aria-label')).toBeUndefined()
  })

  it('is an image with that name when it has a label, and is no longer hidden', () => {
    const svg = mountIcon({ name: 'circle-check', label: 'Ready' })

    expect(svg.attributes('role')).toBe('img')
    expect(svg.attributes('aria-label')).toBe('Ready')
    expect(svg.attributes('aria-hidden')).toBeUndefined()
  })

  it('treats an empty label as no label', () => {
    const svg = mountIcon({ name: 'folder', label: '' })

    expect(svg.attributes('aria-hidden')).toBe('true')
    expect(svg.attributes('role')).toBeUndefined()
  })

  it('lets a class and data attributes fall through to the svg', () => {
    const { wrapper } = mountWithApp(Icon, {
      props: { name: 'x' },
      attrs: { class: 'mine', 'data-testid': 'close' },
    })

    expect(wrapper.classes()).toEqual(expect.arrayContaining(['kr-icon', 'mine']))
    expect(wrapper.attributes('data-testid')).toBe('close')
  })
})

describe('the registry', () => {
  it('knows the names it holds, and nothing else', () => {
    expect(isIconName('search')).toBe(true)
    expect(isIconName('more')).toBe(true)
    expect(isIconName('toString')).toBe(false)
    expect(isIconName('lucide')).toBe(false)
    expect(isIconName(3)).toBe(false)
    expect(isIconName(undefined)).toBe(false)
  })

  it('lists its names in alphabetical order', () => {
    expect(ICON_NAMES).toEqual([...ICON_NAMES].sort())
  })
})
