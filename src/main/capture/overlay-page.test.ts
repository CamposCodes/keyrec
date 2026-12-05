import { readFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// What the region overlay page loads, read from its source: nothing it runs may lead to zod (CAP-08).
//
// zod looks for permission to generate code with `new Function("")` when it is first used, and the
// production policy of the page (no 'unsafe-eval') and the build scan of src/main/security/
// renderer-build.test.ts refuse that text wherever it comes from. The files that hold the contracts are
// a way in: src/shared/errors.ts and every file of src/shared/ipc have schemas, so the page imports only
// their types (erased by the compiler) and keeps what it needs at run time in files that import nothing
// (src/shared/capture/region.ts) or in the zod-free half of the error registry, with the error forwarder
// (src/shared/errors-core.ts). This is the cheap check that no import brings one of them back; the
// build scan is the one that reads what was built. It is the test of the capture page, for this page.
//
// It lives here and not next to the page because the page's project has no Node types (a `node:*`
// import in renderer code is a type error, see tsconfig.web.json).

const root = resolve(import.meta.dirname, '..', '..', '..')
const entry = resolve(root, 'src', 'renderer', 'overlay.ts')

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

/** The part of a Vue single-file component that runs: its <script> blocks. */
function scriptOf(source: string): string {
  return [...source.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gu)]
    .map((m) => m[1] ?? '')
    .join('\n')
}

function readFromDisk(path: string): string | undefined {
  try {
    const text = readFileSync(path, 'utf8')
    return path.endsWith('.vue') ? scriptOf(text) : text
  } catch {
    return undefined
  }
}

/** The file that a relative specifier names, if there is one that `read` can read. */
function resolveImport(
  from: string,
  specifier: string,
  read: (path: string) => string | undefined,
): string | undefined {
  if (!specifier.startsWith('.')) return undefined
  const base = resolve(dirname(from), specifier.replace(/\?.*$/u, ''))
  return [base, `${base}.ts`, `${base}.vue`, resolve(base, 'index.ts')].find(
    (candidate) => /\.(?:ts|vue)$/u.test(candidate) && read(candidate) !== undefined,
  )
}

interface Finding {
  /** The files from the entry to the one that imports zod. */
  readonly chain: string[]
  readonly specifier: string
}

/** Every file that `start` loads by a run-time import, and every import of zod among them. */
function walk(
  start: string,
  read: (path: string) => string | undefined,
): { reached: string[]; findings: Finding[] } {
  const parent = new Map<string, string | undefined>([[start, undefined]])
  const reached = [start]
  const findings: Finding[] = []
  const chainOf = (file: string): string[] => {
    const chain: string[] = []
    for (let at: string | undefined = file; at !== undefined; at = parent.get(at)) chain.unshift(at)
    return chain
  }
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

const named = (files: readonly string[]): string[] =>
  files.map((file) => relative(root, file).replaceAll('\\', '/'))

describe('what the overlay page loads', () => {
  it('reaches no zod from the entry of the page, by any run-time import', () => {
    const { reached, findings } = walk(entry, readFromDisk)
    // The walk really walked: it got from the entry to the components, the bridge, the geometry shared with
    // main, the forwarder of errors and the renderer's own translation.
    expect(named(reached)).toEqual(
      expect.arrayContaining([
        'src/renderer/overlay.ts',
        'src/overlay/main.ts',
        'src/overlay/boot.ts',
        'src/overlay/RegionOverlay.vue',
        'src/overlay/SelectionLayer.vue',
        'src/overlay/FrameBorder.vue',
        'src/overlay/bridge.ts',
        'src/overlay/selection.ts',
        'src/shared/capture/region.ts',
        'src/shared/errors-core.ts',
        'src/renderer/i18n/index.ts',
        'src/shared/i18n/bundled.ts',
      ]),
    )
    expect(
      findings.map((finding) => `${named(finding.chain).join(' -> ')} -> ${finding.specifier}`),
    ).toEqual([])
  })

  it('does not reach the shared files that hold schemas, which is how zod would come in', () => {
    const { reached } = walk(entry, readFromDisk)
    const names = named(reached)
    expect(names.filter((name) => name === 'src/shared/errors.ts')).toEqual([])
    expect(names.filter((name) => name.startsWith('src/shared/ipc/'))).toEqual([])
    expect(names.filter((name) => name === 'src/shared/settingsSchema.ts')).toEqual([])
  })

  it('does not reach any file of the main process', () => {
    const { reached } = walk(entry, readFromDisk)
    expect(named(reached).filter((name) => name.startsWith('src/main/'))).toEqual([])
  })
})

describe('the finder of run-time imports', () => {
  it('takes what is loaded and leaves what the compiler erases', () => {
    const source = [
      "import type { A } from '../shared/errors'",
      "import { b, type C } from './b'",
      "import f from 'zod'",
      "import './side-effect'",
      "export type { J } from './j'",
      "const lazy = import('./l')",
    ].join('\n')
    expect(runtimeImports(source)).toEqual(['./b', 'zod', './side-effect', './l'])
  })

  it('reads only the script of a single-file component, where the imports are', () => {
    const sfc =
      '<script setup lang="ts">\nimport { a } from "./a"\nimport b from \'./b\'\n</script>\n<template><p>import c from \'zod\'</p></template>'
    expect(runtimeImports(scriptOf(sfc))).toEqual(['./b'])
  })
})
