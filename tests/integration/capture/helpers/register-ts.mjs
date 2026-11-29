// Lets Node run the app's own TypeScript in a child process of the crash tests (CAP-03).
//
// Node strips the types of a .ts file by itself, but it only follows imports that name the file
// with its extension, and the app's code imports `./manifest`, as Vite and tsc allow. This hook
// adds the missing `.ts` (or `/index.ts`) to a relative import that has none. Nothing else changes:
// there is no bundler and no transpiler, so the child runs the same source that the tests import.
//
// Use it as `node --import <file URL of this file> child.ts` (see session.ts). It needs
// `module.registerHooks`, which Node 22.15 and later have; package.json asks for 24.15 or later.
import { statSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'

function isFile(url) {
  try {
    return statSync(fileURLToPath(url)).isFile()
  } catch {
    return false
  }
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    const relative = specifier.startsWith('./') || specifier.startsWith('../')
    const named = /\.[cm]?[jt]s$|\.json$/.test(specifier)
    if (relative && !named && context.parentURL?.startsWith('file:')) {
      const base = new URL(specifier, context.parentURL).href
      for (const candidate of [`${base}.ts`, `${base}/index.ts`]) {
        if (isFile(candidate)) return nextResolve(candidate, context)
      }
    }
    return nextResolve(specifier, context)
  },
})
