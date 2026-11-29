import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createServer, normalizePath, type Plugin } from 'vite'
import type { Registry } from '../shared/ipc/core'
import type { BridgeEventChannel, BridgeInvokeChannel } from './bridge'

// A build step for the preload (ARCH-12): it keeps zod, and every schema of every contract, out of
// the preload bundle. It runs in Node, inside the preload build of electron-vite, and is not part
// of the preload itself.
//
// Why. The bridge needs the channel names and nothing else, but the registry that holds them
// (src/shared/ipc/index.ts) is built from the contracts, and a contract is made of zod schemas.
// Imported as it is, the registry puts zod and every schema into the bundle, and every window
// builds those schemas again each time it loads a page. Measured in a real window on Electron
// 45.5.0: the preload takes about 5 ms with one domain and 15 to 40 ms with four, and every domain
// adds to it; with this plugin it takes under 1 ms whatever the domains, and the bundle is a few
// KB instead of 185 KB with one domain and over 200 KB with four.
//
// How. The plugin answers the preload's import of the registry with a virtual module that has the
// same exports. It loads the real registry in Node (a Vite server in middleware mode, which also
// resolves `import.meta.glob`) and writes down the channel names it holds:
//
//   export * from '<root>/src/shared/ipc/core.ts'        // what else index.ts exports
//   export const registry = { invoke: new Map([...]), events: new Map([...]) }   // names only
//
// so the registry that the bundle sees is the real one as of the build, and it cannot drift from
// the contracts. Only imports made by files under src/preload/ are answered. The contract folder is
// watched, so a watching build (`npm run dev`) rebuilds the preload when a contract changes and
// when a new one appears. (Without the plugin a new contract file does not rebuild it: Vite's watch
// mode cannot watch a file that did not exist yet, which is why main has `watchNewModules`.)
//
// It is registered in the preload section of electron.vite.config.ts:
//
//   preload: { plugins: [keyrecBridgeChannels()], build: { externalizeDeps: false, watch } }
//
// Nothing else changes: src/preload/index.ts keeps importing `registry` from '../shared/ipc', and
// without the plugin it gets the real registry. preload-build.test.ts builds the preload both ways
// and fails if the plugin leaves zod in the bundle.

const VIRTUAL_ID = '\0keyrec:bridge-channels'

/** What the bridge needs of the registry (`BridgeChannels` in ./bridge.ts), as plain data. */
interface ChannelNames {
  readonly invoke: readonly BridgeInvokeChannel[]
  readonly events: readonly BridgeEventChannel[]
}

function isRegistry(value: unknown): value is Registry {
  return (
    typeof value === 'object' &&
    value !== null &&
    'invoke' in value &&
    value.invoke instanceof Map &&
    'events' in value &&
    value.events instanceof Map
  )
}

/** Loads the real registry in Node and returns the names of the channels in it. */
async function readChannelNames(root: string): Promise<ChannelNames> {
  const server = await createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    // No port, no websocket and no file watcher: this server only evaluates modules.
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  try {
    const loaded: Record<string, unknown> = await server.ssrLoadModule('/src/shared/ipc/index.ts')
    const registry = loaded['registry']
    if (!isRegistry(registry)) throw new Error('src/shared/ipc/index.ts does not export `registry`')
    return {
      invoke: [...registry.invoke.values()].map(({ channel, namespace, method }) => ({
        channel,
        namespace,
        method,
      })),
      events: [...registry.events.values()].map(({ channel, namespace, listener }) => ({
        channel,
        namespace,
        listener,
      })),
    }
  } finally {
    await server.close()
  }
}

/** The source of the virtual module. `coreFile` is what `src/shared/ipc/index.ts` re-exports. */
function moduleSource(names: ChannelNames, coreFile: string): string {
  const map = (list: readonly { readonly channel: string }[]): string =>
    `new Map(${JSON.stringify(list.map((info) => [info.channel, info]))})`
  return (
    `export * from ${JSON.stringify(coreFile)}\n` +
    `export const registry = { invoke: ${map(names.invoke)}, events: ${map(names.events)} }\n`
  )
}

export function keyrecBridgeChannels(): Plugin {
  let root = ''
  return {
    name: 'keyrec:bridge-channels',
    // Before Vite's own resolver, so that the registry import is not resolved to the real file.
    enforce: 'pre',

    configResolved(config) {
      root = normalizePath(config.root)
    },

    async resolveId(source, importer, options) {
      // Only what src/preload/ imports. The renderer and main do not go through this build.
      if (importer === undefined || !normalizePath(importer).startsWith(`${root}/src/preload/`)) {
        return null
      }
      // Whatever the import is spelled like, it has to lead to src/shared/ipc/index.ts.
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
      return resolved !== null && normalizePath(resolved.id) === `${root}/src/shared/ipc/index.ts`
        ? VIRTUAL_ID
        : null
    },

    async load(id) {
      if (id !== VIRTUAL_ID) return null
      // A change to a contract, and a new contract, rebuilds the preload in `npm run dev`. A folder
      // is watched for what appears in it, which is how electron.vite.config.ts does it for main.
      const directory = join(root, 'src', 'shared', 'ipc')
      this.addWatchFile(directory)
      for (const file of readdirSync(directory)) {
        if (file.endsWith('.ts')) this.addWatchFile(join(directory, file))
      }
      return moduleSource(await readChannelNames(root), `${root}/src/shared/ipc/core.ts`)
    },
  }
}
