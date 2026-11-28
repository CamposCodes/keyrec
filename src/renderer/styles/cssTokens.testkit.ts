/**
 * Small CSS reader for the design token tests (UI-01). It understands exactly what tokens.css and
 * global.css use: nested @media blocks, selector lists, custom properties, quoted strings and
 * url(). Test support only: nothing in the app imports this file.
 */

export interface CssBlock {
  /** Text before the `{`: a selector list, or an at-rule head such as `@media (...)`. */
  readonly prelude: string
  /** Text between the braces. */
  readonly body: string
}

export interface CssRule {
  readonly selectors: readonly string[]
  /** Conditions of the enclosing @media rules, outermost first, without the `@media` keyword. */
  readonly media: readonly string[]
  readonly declarations: ReadonlyMap<string, string>
}

export function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/**
 * Splits `text` at `separator` where it is outside parentheses and quotes. Empty pieces are
 * dropped, so a space separator also collapses runs of whitespace.
 */
export function splitTopLevel(text: string, separator: string): string[] {
  const pieces: string[] = []
  let depth = 0
  let quote = ''
  let current = ''
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index)
    if (quote !== '') {
      current += char
      if (char === '\\') {
        index += 1
        current += text.charAt(index)
      } else if (char === quote) {
        quote = ''
      }
      continue
    }
    if (char === '"' || char === "'") quote = char
    else if (char === '(') depth += 1
    else if (char === ')') depth -= 1
    if (char === separator && depth === 0) {
      pieces.push(current.trim())
      current = ''
    } else {
      current += char
    }
  }
  pieces.push(current.trim())
  return pieces.filter((piece) => piece !== '')
}

/** The `prelude { body }` blocks at the top level of a stylesheet. Statements (`@import`) are skipped. */
export function topLevelBlocks(css: string): CssBlock[] {
  const blocks: CssBlock[] = []
  let depth = 0
  let parens = 0
  let quote = ''
  let start = 0
  let bodyStart = 0
  let prelude = ''
  for (let index = 0; index < css.length; index += 1) {
    const char = css.charAt(index)
    if (quote !== '') {
      if (char === '\\') index += 1
      else if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") quote = char
    else if (char === '(') parens += 1
    else if (char === ')') parens -= 1
    else if (char === '{' && parens === 0) {
      if (depth === 0) {
        prelude = css.slice(start, index).trim()
        bodyStart = index + 1
      }
      depth += 1
    } else if (char === '}' && parens === 0) {
      depth -= 1
      if (depth === 0) {
        blocks.push({ prelude, body: css.slice(bodyStart, index) })
        start = index + 1
      }
    } else if (char === ';' && depth === 0 && parens === 0) {
      start = index + 1
    }
  }
  return blocks
}

/** `name: value; ...` into a map. A later declaration of the same name wins, as in CSS. */
export function parseDeclarations(body: string): Map<string, string> {
  const declarations = new Map<string, string>()
  for (const piece of splitTopLevel(body, ';')) {
    const colon = piece.indexOf(':')
    if (colon <= 0) continue
    declarations.set(piece.slice(0, colon).trim(), piece.slice(colon + 1).trim())
  }
  return declarations
}

/** Style rules of a stylesheet, with the @media conditions around each. Other at-rules are skipped. */
export function parseRules(css: string, media: readonly string[] = []): CssRule[] {
  const rules: CssRule[] = []
  for (const block of topLevelBlocks(stripComments(css))) {
    if (block.prelude.startsWith('@media')) {
      const condition = block.prelude.slice('@media'.length).trim()
      rules.push(...parseRules(block.body, [...media, condition]))
    } else if (!block.prelude.startsWith('@')) {
      rules.push({
        selectors: splitTopLevel(block.prelude, ','),
        media,
        declarations: parseDeclarations(block.body),
      })
    }
  }
  return rules
}

/** The blocks of one at-rule, for example `atRuleBlocks(css, '@font-face')`. */
export function atRuleBlocks(css: string, name: string): CssBlock[] {
  return topLevelBlocks(stripComments(css)).filter(
    (block) => block.prelude === name || block.prelude.startsWith(`${name} `),
  )
}

/**
 * Evaluates the @media blocks of a stylesheet with `matches` (a stub of window.matchMedia) and
 * returns plain CSS: the rules of a matching block stay where the block was, the others go. jsdom
 * ignores every @media condition except `screen`, so the result is what a browser would apply for
 * those conditions, and jsdom's own getComputedStyle can do the cascade.
 */
export function resolveMedia(css: string, matches: (condition: string) => boolean): string {
  return topLevelBlocks(stripComments(css))
    .map((block) => {
      if (block.prelude.startsWith('@media')) {
        const condition = block.prelude.slice('@media'.length).trim()
        return matches(condition) ? resolveMedia(block.body, matches) : ''
      }
      return `${block.prelude} {${block.body}}`
    })
    .join('\n')
}

/** Replaces every `var(--name)` using `lookup`. Throws on an unknown name or a cycle. */
export function resolveVars(
  value: string,
  lookup: (name: string) => string | undefined,
  depth = 0,
): string {
  if (depth > 16) throw new Error(`var() nesting is too deep (a cycle?) in: ${value}`)
  return value.replace(/var\(\s*(--[\w-]+)\s*\)/g, (_whole, name: string) => {
    const found = lookup(name)
    if (found === undefined) throw new Error(`custom property ${name} is not defined`)
    return resolveVars(found, lookup, depth + 1)
  })
}

/**
 * A comparison form of a CSS value: lower case, single quotes, no spaces around `,` `(` `)` `/`,
 * and numbers in their shortest form (`.50` and `0.5` both become `0.5`, `0.20` becomes `0.2`).
 * Hex colors and words such as `woff2` are left alone.
 */
export function normalizeValue(value: string): string {
  return value
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/"/g, "'")
    .replace(/\s*([,()/])\s*/g, '$1')
    .replace(/-?\d*\.?\d+/g, (number, offset: number, whole: string) => {
      const before = whole.charAt(offset - 1)
      return offset > 0 && /[\w#.]/.test(before) ? number : String(Number(number))
    })
}
