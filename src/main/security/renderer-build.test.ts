import { execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { compileTemplate } from 'vue/compiler-sfc'
import { CONTENT_SECURITY_POLICY } from './csp'
import { APP_ORIGIN, createAppProtocolHandler } from './protocol'

// SEC-07: the renderer build must be able to run under the Content-Security-Policy. The policy has
// no 'unsafe-inline' and no 'unsafe-eval', so a build that needs either would be a blank window in
// production while `npm run dev` looks fine. This test builds the renderer the way `npm run build`
// does, into a temp folder (the CI order is test, then build, and a parallel build must not touch
// out/), then
//   - scans every page for inline scripts, event-handler attributes, javascript: URLs, <style>
//     elements and style attributes,
//   - scans every script for eval(), new Function and Vue's runtime template compiler,
//   - serves the pages and what they load through the real `app://` handler.
// The scanners are tested on their own first, so a green scan means something.

interface Finding {
  readonly file: string
  readonly rule: string
  readonly excerpt: string
}

function excerptAround(text: string, index: number): string {
  return text
    .slice(Math.max(0, index - 30), index + 60)
    .replace(/\s+/gu, ' ')
    .trim()
}

function findAll(file: string, text: string, rule: string, pattern: RegExp): Finding[] {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
  return [...text.matchAll(new RegExp(pattern.source, flags))].map((match) => ({
    file,
    rule,
    excerpt: excerptAround(text, match.index),
  }))
}

// JSON data blocks are not executable, so the policy does not touch them.
const DATA_SCRIPT_TYPES = new Set(['application/json', 'application/ld+json'])

function scanHtml(file: string, html: string): Finding[] {
  const findings: Finding[] = []
  for (const tag of html.matchAll(/<(script|style|[a-z][a-z0-9-]*)\b([^>]*)>/giu)) {
    const [whole = '', name = '', attributes = ''] = tag
    const excerpt = excerptAround(html, tag.index)
    const lowerName = name.toLowerCase()
    if (lowerName === 'script') {
      const type = /\btype\s*=\s*["']?([^"'\s>]+)/iu.exec(attributes)?.[1]?.toLowerCase()
      const external = /\bsrc\s*=/iu.test(attributes)
      if (!external && !DATA_SCRIPT_TYPES.has(type ?? '')) {
        findings.push({ file, rule: 'inline <script>', excerpt })
      }
    }
    if (lowerName === 'style') findings.push({ file, rule: '<style> element', excerpt })
    if (/\son[a-z]+\s*=/iu.test(` ${attributes}`)) {
      findings.push({ file, rule: 'inline event handler attribute', excerpt })
    }
    if (/\sstyle\s*=/iu.test(` ${attributes}`)) {
      findings.push({ file, rule: 'style attribute', excerpt })
    }
    if (/\b(?:href|src|action|formaction)\s*=\s*["']?\s*javascript:/iu.test(whole)) {
      findings.push({ file, rule: 'javascript: URL', excerpt })
    }
  }
  return findings
}

function scanScript(file: string, source: string): Finding[] {
  return [
    ...findAll(file, source, 'new Function', /\bnew\s+Function\b/u),
    ...findAll(file, source, 'Function constructor call', /\bFunction\s*\(\s*["'`]/u),
    ...findAll(file, source, 'eval()', /\beval\s*\(/u),
    ...findAll(file, source, 'indirect eval', /\(\s*0\s*,\s*eval\s*\)/u),
    ...findAll(file, source, 'string passed to a timer', /\bset(?:Timeout|Interval)\s*\(\s*["'`]/u),
    // Vue's full build (vue.esm-bundler.js) compiles templates in the browser with new Function.
    ...findAll(file, source, 'Vue runtime template compiler', /\bcompileToFunction\b/u),
    // Vue's compiler folds a large static block of a template (20 nodes or more) into one HTML
    // string, `createStaticVNode("<li style=\"...\">...")`, which the browser parses as markup. A
    // style="..." attribute in it is an inline style, which the policy refuses. It shows only in a
    // production build and only for big blocks. Use a class, or a bound :style, instead.
    ...findAll(
      file,
      source,
      'inline style in a static HTML string',
      /createStaticVNode\(\s*"(?:[^"\\]|\\.)*?\sstyle=/u,
    ),
  ]
}

function describeFindings(findings: readonly Finding[]): string {
  return findings.map((f) => `${f.file}: ${f.rule}: ${f.excerpt}`).join('\n')
}

describe('the scanners', () => {
  const page =
    '<!doctype html><html><head><title>x</title></head><body><div id="app"></div></body></html>'

  it('accept what Vite emits for a page', () => {
    const vitePage = page.replace(
      '</head>',
      '<script type="module" crossorigin src="./assets/index-abc.js"></script>' +
        '<link rel="stylesheet" crossorigin href="./assets/index-abc.css"></head>',
    )
    expect(scanHtml('index.html', vitePage)).toEqual([])
    expect(
      scanHtml('index.html', '<script type="application/json" id="d">{"a":1}</script>'),
    ).toEqual([])
  })

  it.each([
    ['inline <script>', '<script>alert(1)</script>'],
    ['inline <script>', '<script type="module">import "./a.js"</script>'],
    ['inline event handler attribute', '<button onclick="go()">x</button>'],
    ['inline event handler attribute', '<img src="a.png" onerror=boom()>'],
    ['<style> element', '<style>body { margin: 0 }</style>'],
    ['style attribute', '<div style="color: red">x</div>'],
    ['javascript: URL', '<a href="javascript:void(0)">x</a>'],
  ])('flag %s in a page: %s', (rule, html) => {
    expect(scanHtml('page.html', html).map((f) => f.rule)).toContain(rule)
  })

  it('accept code that merely looks similar', () => {
    const innocent = [
      'const retrieval = (x) => x; retrieval(1)',
      'evaluate(code); evaluated(); obj.evalCount = 1',
      'class FunctionNode {}; new FunctionNode()',
      'const f = Function.prototype.call',
      'setTimeout(() => {}, 10); setInterval(tick, 1000)',
      'const t = "eval is discouraged"',
    ].join('\n')
    expect(scanScript('a.js', innocent)).toEqual([])
  })

  it("flag an inline style that Vue's compiler folds into a static HTML string", () => {
    const items = Array.from(
      { length: 25 },
      (_, index) => `<li style="margin: ${index}px">item ${index}</li>`,
    ).join('')
    const large = compileTemplate({
      source: `<ul>${items}</ul>`,
      filename: 'Static.vue',
      id: 'static',
    })
    expect(scanScript('Static.js', large.code).map((f) => f.rule)).toContain(
      'inline style in a static HTML string',
    )
    // A small template keeps the style as a bound object, which is set through the CSSOM.
    const small = compileTemplate({
      source: '<div style="margin: 1px">x</div>',
      filename: 'Small.vue',
      id: 'small',
    })
    expect(scanScript('Small.js', small.code)).toEqual([])
  })

  it.each([
    ['new Function', 'const f = new Function("a", "return a")'],
    ['Function constructor call', 'const g = Function("return this")()'],
    ['eval()', 'const v = eval("1 + 1")'],
    ['eval()', 'const w = eval ("2")'],
    ['indirect eval', 'const x = (0, eval)("3")'],
    ['string passed to a timer', 'setTimeout("run()", 0)'],
    ['Vue runtime template compiler', 'registerRuntimeCompiler(compileToFunction)'],
  ])('flag %s in a script: %s', (rule, source) => {
    expect(scanScript('a.js', source).map((f) => f.rule)).toContain(rule)
  })
})

const run = promisify(execFile)
const projectRoot = resolve(__dirname, '../../..')

async function filesBelow(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
}

describe('the renderer build', () => {
  let outDir: string
  let renderer: string
  let pages: string[]
  let scripts: string[]

  beforeAll(async () => {
    outDir = await mkdtemp(join(tmpdir(), 'keyrec-renderer-build-'))
    renderer = join(outDir, 'renderer')
    try {
      // The same command as `npm run build`, aimed at a temp folder. The vitest worker sets
      // NODE_ENV=test, which would turn this into a development build.
      await run(
        process.execPath,
        [
          join(projectRoot, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'),
          'build',
          '--outDir',
          outDir,
          '--logLevel',
          'error',
        ],
        { cwd: projectRoot, env: { ...process.env, NODE_ENV: 'production' }, maxBuffer: 1 << 24 },
      )
    } catch (error) {
      const output =
        error instanceof Error ? (error as Error & { stdout?: string; stderr?: string }) : undefined
      throw new Error(
        `electron-vite build failed:\n${output?.stdout ?? ''}${output?.stderr ?? ''}${output?.message ?? String(error)}`,
        { cause: error },
      )
    }
    const files = await filesBelow(renderer)
    pages = files.filter((file) => extname(file) === '.html')
    scripts = files.filter((file) => ['.js', '.mjs'].includes(extname(file)))
  }, 240_000)

  afterAll(async () => {
    // Windows can hold a just-written file for a moment (antivirus, the build's last handles).
    await rm(outDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  })

  it('has at least one page, and a script for it', () => {
    expect(pages.map((page) => relative(renderer, page))).toContain('index.html')
    expect(scripts.length).toBeGreaterThan(0)
  })

  it('has no inline script, event handler, javascript: URL or inline style in any page', async () => {
    const findings: Finding[] = []
    for (const page of pages) {
      findings.push(...scanHtml(relative(renderer, page), await readFile(page, 'utf8')))
    }
    expect(findings, describeFindings(findings)).toEqual([])
  })

  it('has no eval, new Function or runtime template compiler in any script', async () => {
    const findings: Finding[] = []
    for (const script of scripts) {
      findings.push(...scanScript(relative(renderer, script), await readFile(script, 'utf8')))
    }
    expect(findings, describeFindings(findings)).toEqual([])
  })

  it('loads through the app:// handler: every page, script and stylesheet, with the policy', async () => {
    const handler = createAppProtocolHandler({ root: renderer })
    const fetched: string[] = []
    for (const page of pages) {
      const pageUrl = `${APP_ORIGIN}/${relative(renderer, page).split('\\').join('/')}`
      const response = await handler(new Request(pageUrl))
      expect(response.status, pageUrl).toBe(200)
      expect(response.headers.get('content-type'), pageUrl).toBe('text/html; charset=utf-8')
      expect(response.headers.get('content-security-policy'), pageUrl).toBe(CONTENT_SECURITY_POLICY)

      const html = await response.text()
      const references = [
        ...html.matchAll(/<script\b[^>]*\ssrc=["']([^"']+)["']/giu),
        ...html.matchAll(/<link\b[^>]*\shref=["']([^"']+)["']/giu),
      ].map((match) => match[1] ?? '')
      for (const reference of references) {
        const url = new URL(reference, pageUrl)
        // What the page references has to be a file of the app, found by a relative URL.
        expect(url.origin === 'null' ? `${url.protocol}//${url.host}` : url.origin, reference).toBe(
          APP_ORIGIN,
        )
        const asset = await handler(
          Object.defineProperty(new Request(url), 'initiatorOrigin', { value: APP_ORIGIN }),
        )
        expect(asset.status, url.href).toBe(200)
        expect(asset.headers.get('content-security-policy'), url.href).toBe(CONTENT_SECURITY_POLICY)
        const type = asset.headers.get('content-type')
        expect(type, url.href).toMatch(/^(?:text\/javascript|text\/css)/u)
        fetched.push(url.href)
      }
    }
    // The page of an Electron + Vue build loads at least its entry script.
    expect(fetched.some((url) => url.endsWith('.js'))).toBe(true)
  })
})
