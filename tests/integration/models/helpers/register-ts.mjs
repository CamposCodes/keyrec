// Lets Node run the downloader's own TypeScript in a child process that the test kills (TRX-05).
//
// Node strips the types of a .ts file by itself, but it follows only imports that name the file with its
// extension, it wants an import attribute for JSON, and the app's code imports `./manifest` and
// `../../../resources/models/models.json` as Vite and tsc allow. This hook adds the missing `.ts` (or
// `/index.ts`), loads a .json file as a module that exports it, and stands a small module in for
// `electron`, which has no API outside the Electron binary (a unit test does the same with
// `vi.mock('electron')`). There is no bundler and no transpiler, so the child runs the same source that
// the tests import. The pattern is the one of tests/integration/capture/helpers/register-ts.mjs (CAP-03).
//
// Use it as `node --import <file URL of this file> child.ts` (see child.ts). It needs `module.registerHooks`,
// which Node 22.15 and later have; package.json asks for 24.15 or later.
import { readFileSync, statSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'

const ELECTRON = 'keyrec-test-stub:electron'

const ELECTRON_STUB = `
const nope = (what) => () => { throw new Error('the electron stub of the child process has no ' + what) }
export const net = { fetch: nope('net.fetch') }
export const app = { getPath: nope('app.getPath'), isPackaged: false }
export default { net, app }
`

function isFile(url) {
  try {
    return statSync(fileURLToPath(url)).isFile()
  } catch {
    return false
  }
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'electron') return { url: ELECTRON, shortCircuit: true }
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
  load(url, context, nextLoad) {
    if (url === ELECTRON) return { format: 'module', source: ELECTRON_STUB, shortCircuit: true }
    if (url.startsWith('file:') && url.endsWith('.json')) {
      const text = readFileSync(fileURLToPath(url), 'utf8')
      return { format: 'module', source: `export default ${text}`, shortCircuit: true }
    }
    return nextLoad(url, context)
  },
})
