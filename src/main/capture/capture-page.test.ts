import { readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// What the hidden capture page loads, read from its source: nothing it runs may lead to zod.
//
// zod looks for permission to generate code with `new Function("")` when it is first used, and the
// production policy of the page (no 'unsafe-eval') and the build scan of src/main/security/
// renderer-build.test.ts refuse that text wherever it comes from. The files that hold the contracts
// are a way in: src/shared/errors.ts and every file of src/shared/ipc have schemas, so the page
// imports only their types (erased by the compiler) and keeps its own copy of what it needs at run
// time (src/capture-renderer/errors.ts, src/shared/capture/vocabulary.ts). This is the cheap check
// that no import brings one of them back; the build scan is the one that reads what was built.
//
// It lives here and not next to the page because the page's project has no Node types (a `node:*`
// import in renderer code is a type error, see tsconfig.web.json).

const root = resolve(import.meta.dirname, '..', '..', '..')
const entry = resolve(root, 'src', 'renderer', 'capture.ts')

/**
 * The specifiers that a file loads when it runs: `import x from 'y'`, `import 'y'`, `export * from 'y'`
 * and `import('y')`. An `import type` or an `export type` is erased by the compiler and loads nothing.
 */
function runtimeImports(source: string): string[] {
  const found: string[] = []
  // The clause of an import has no quote and no semicolon in it, so one match cannot run into the
  // next statement.
  for (const match of source.matchAll(/^import\s+([^'";]+?)\s+from\s+'([^']+)'/gmu)) {
    if (!(match[1] ?? '').startsWith('type ')) found.push(match[2] ?? '')
  }
  for (const match of source.matchAll(/^import\s+'([^']+)'/gmu)) found.push(match[1] ?? '')
  for (const match of source.matchAll(
    /^export\s+(type\s+)?(?:\*|\{[^}]*\})\s+from\s+'([^']+)'/gmu,
  )) {
    if (match[1] === undefined) found.push(match[2] ?? '')
  }
  for (const match of source.matchAll(/\bimport\(\s*'([^']+)'\s*\)/gu)) found.push(match[1] ?? '')
  return found
}

/** The source of a file, or undefined for a path that is not a file that can be read. */
function readFromDisk(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
}

/** The TypeScript file that a relative specifier names, if there is one that `read` can read. */
function resolveImport(
  from: string,
  specifier: string,
  read: (path: string) => string | undefined,
): string | undefined {
  if (!specifier.startsWith('.')) return undefined
  // `./meter-processor?worker&url` is a file with a query that Vite understands.
  const base = resolve(dirname(from), specifier.replace(/\?.*$/u, ''))
  return [base, `${base}.ts`, resolve(base, 'index.ts')].find(
    (candidate) => candidate.endsWith('.ts') && read(candidate) !== undefined,
  )
}

interface Finding {
  /** The files from the entry to the one that imports zod. */
  readonly chain: string[]
  readonly specifier: string
}

interface Walk {
  readonly reached: string[]
  readonly findings: Finding[]
}

/** Every file that `entry` loads by a run-time import, and every import of zod among them. */
function walk(start: string, read: (path: string) => string | undefined): Walk {
  const parent = new Map<string, string | undefined>([[start, undefined]])
  const reached = [start]
  const findings: Finding[] = []
  const chainOf = (file: string): string[] => {
    const chain: string[] = []
    for (let at: string | undefined = file; at !== undefined; at = parent.get(at)) chain.unshift(at)
    return chain
  }
  // The array grows while it is walked: a file that is reached is read in its turn.
  for (const file of reached) {
    for (const specifier of runtimeImports(read(file) ?? '')) {
      if (specifier === 'zod' || specifier.startsWith('zod/')) {
        findings.push({ chain: chainOf(file), specifier })
        continue
      }
      const target = resolveImport(file, specifier, read)
      if (target === undefined || parent.has(target)) continue
      parent.set(target, file)
      reached.push(target)
    }
  }
  return { reached, findings }
}

function describeFinding(finding: Finding, base: string): string {
  return `${finding.chain.map((file) => relative(base, file).replaceAll('\\', '/')).join(' -> ')} -> ${finding.specifier}`
}

describe('what the capture page loads', () => {
  it('reaches no zod from the entry of the page, by any run-time import', () => {
    const { reached, findings } = walk(entry, readFromDisk)
    // The walk really walked: it got from the entry to the session and to the meters.
    const names = reached.map((file) => relative(root, file).replaceAll('\\', '/'))
    expect(names).toEqual(
      expect.arrayContaining([
        'src/renderer/capture.ts',
        'src/capture-renderer/main.ts',
        'src/capture-renderer/session.ts',
        'src/capture-renderer/errors.ts',
        'src/capture-renderer/audio/meter.ts',
        'src/shared/capture/vocabulary.ts',
      ]),
    )
    expect(findings.map((finding) => describeFinding(finding, root))).toEqual([])
  })

  it('does not reach the shared files that hold schemas, which is how zod would come in', () => {
    const { reached } = walk(entry, readFromDisk)
    const names = reached.map((file) => relative(root, file).replaceAll('\\', '/'))
    expect(names.filter((name) => name === 'src/shared/errors.ts')).toEqual([])
    expect(names.filter((name) => name.startsWith('src/shared/ipc/'))).toEqual([])
  })
})

describe('the finder of run-time imports', () => {
  it('takes what is loaded and leaves what the compiler erases', () => {
    const source = [
      "import type { A } from '../shared/errors'",
      "import { b, type C } from './b'",
      'import {',
      '  d,',
      "} from '../shared/ipc/recorder'",
      'import type {',
      '  E,',
      "} from '../shared/ipc/core'",
      "import f from 'zod'",
      "import './side-effect'",
      "import type { G } from './g'",
      "export * from './h'",
      "export { i } from './i'",
      "export type { J } from './j'",
      "export type * from './k'",
      "const lazy = import('./l')",
    ].join('\n')
    expect(runtimeImports(source)).toEqual([
      './b',
      '../shared/ipc/recorder',
      'zod',
      './side-effect',
      './h',
      './i',
      './l',
    ])
  })

  it('does not take a type import for the statement before it, or after it', () => {
    expect(runtimeImports("import './a'\nimport type { B } from './b'\nimport './c'")).toEqual([
      './a',
      './c',
    ])
  })
})

describe('the walk of the imports', () => {
  const at = (name: string): string => resolve('/virtual', name)
  const files: Record<string, string> = {
    [at('a.ts')]: "import { b } from './b'\nimport type { Never } from './never'",
    [at('b.ts')]:
      "import { c } from './lib/c'\nimport * as lib from './lib'\nexport { d } from './d'",
    [at('never.ts')]: "import 'zod'",
    [at('lib/index.ts')]: '',
    [at('lib/c.ts')]: "import { z } from 'zod'",
    [at('d.ts')]: "import w from './worker?worker&url'\nimport { e } from 'node:path'",
    [at('worker.ts')]: "import { zz } from 'zod/v4'",
  }
  const read = (path: string): string | undefined => files[path]

  it('follows the imports that it can resolve, queries and extensions aside, and no other', () => {
    const { reached } = walk(at('a.ts'), read)
    expect(reached.map((file) => relative(at('.'), file).replaceAll('\\', '/'))).toEqual([
      'a.ts',
      'b.ts',
      'lib/c.ts',
      'lib/index.ts',
      'd.ts',
      'worker.ts',
    ])
  })

  it('says how it got to every import of zod: the files of the way, in order', () => {
    const { findings } = walk(at('a.ts'), read)
    expect(findings.map((finding) => describeFinding(finding, at('.')))).toEqual([
      'a.ts -> b.ts -> lib/c.ts -> zod',
      'a.ts -> b.ts -> d.ts -> worker.ts -> zod/v4',
    ])
  })

  it('finds nothing in a graph that does not import zod, and ends on a cycle', () => {
    const cyclic: Record<string, string> = {
      [at('x.ts')]: "import './y'",
      [at('y.ts')]: "import './x'",
    }
    const { reached, findings } = walk(at('x.ts'), (path) => cyclic[path])
    expect(reached).toHaveLength(2)
    expect(findings).toEqual([])
  })
})
