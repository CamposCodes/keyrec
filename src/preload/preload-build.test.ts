import { execFile } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import vm from 'node:vm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { expectedApiKeys, registry } from '../shared/ipc'

// ARCH-12: the BUILT preload. The bridge is unit-tested in bridge.test.ts, with the source loaded by
// Vitest. What reaches a window is different: `electron-vite build` bundles the preload into one
// CommonJS file, and a sandboxed preload can `require` the `electron` module and nothing else (no
// Node built-ins, no Buffer, no process.nextTick), so a Node-flavoured import anywhere under
// src/shared/ipc/*.ts would leave `window.keyrec` undefined in the real app, while every unit test
// stays green. This test builds the preload the way `npm run build` does (the preload section of the
// project's own electron.vite.config.ts, into a temp folder) and
//   - scans the bundle for everything it asks `require` for,
//   - runs it in a bare V8 context that has a fake `electron` module and no Node globals,
//   - compares what it exposes with the contract (`expectedApiKeys`) and calls a method.
// It does so twice: with the preload section as it is, and with the channels plugin
// (./vite-plugin.ts) added to it unless the section has it already, which it does since the plugin
// is registered in electron.vite.config.ts. That plugin is what keeps zod out of the bundle. Then
// the Playwright launch spec (tests/e2e/launch.spec.ts) checks the same in the real app.

const run = promisify(execFile)
const projectRoot = resolve(__dirname, '../..')
const PLUGIN_NAME = 'keyrec:bridge-channels'

/** An import specifier takes forward slashes on every OS. */
function specifier(...segments: string[]): string {
  return JSON.stringify(
    join(projectRoot, ...segments)
      .split(sep)
      .join('/'),
  )
}

/** The `electron` module as the bundle sees it: `contextBridge` and `ipcRenderer`, both fakes. */
function fakeElectron(): {
  module: { contextBridge: { exposeInMainWorld: (key: string, api: unknown) => void } }
  exposed: Map<string, unknown>
  ipc: EventEmitter & { invoke: ReturnType<typeof vi.fn> }
} {
  const exposed = new Map<string, unknown>()
  const ipc = Object.assign(new EventEmitter(), {
    invoke: vi.fn((): Promise<unknown> => Promise.resolve(undefined)),
  })
  return {
    exposed,
    ipc,
    module: {
      contextBridge: {
        exposeInMainWorld: (key: string, api: unknown): void => {
          exposed.set(key, api)
        },
      },
      ipcRenderer: ipc,
    } as never,
  }
}

// The work folders of every build below, deleted when the file is done, also after a failed build.
const workDirs: string[] = []

afterAll(async () => {
  // Windows can hold a just-written file for a moment (antivirus, the build's last handles).
  await Promise.all(
    workDirs.map((dir) =>
      rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }),
    ),
  )
})

/**
 * Builds the preload alone, with the preload section of the project's config, and returns the
 * bundle. With `channelsPlugin` the plugin is added, unless the project's config has it already.
 */
async function buildPreload(channelsPlugin: boolean): Promise<{ file: string; bundle: string }> {
  // The work folder is under node_modules/.cache, where electron-vite finds its own packages: it
  // bundles a config file next to it and imports the result, and that import has to resolve
  // 'electron-vite' and '@vitejs/plugin-vue' from there. (The OS temp folder cannot.)
  const cache = join(projectRoot, 'node_modules', '.cache')
  await mkdir(cache, { recursive: true })
  const workDir = await mkdtemp(join(cache, 'keyrec-preload-build-'))
  workDirs.push(workDir)
  const outDir = join(workDir, 'out')

  // A config of its own that takes the preload section of the project's config, and nothing else:
  // electron-vite then builds the preload alone, with whatever the project's config says about it
  // (plugins included), so a change there is built here too.
  const configDir = join(workDir, 'config')
  await mkdir(configDir)
  const configFile = join(configDir, 'electron.vite.config.mts')
  const source = [
    `import projectConfig from ${specifier('electron.vite.config.ts')}`,
    `import { keyrecBridgeChannels } from ${specifier('src', 'preload', 'vite-plugin.ts')}`,
    'export default (env) => {',
    '  const preload = projectConfig(env).preload ?? {}',
    '  const plugins = [preload.plugins ?? []].flat(Infinity)',
    channelsPlugin
      ? `  const has = plugins.some((plugin) => plugin && plugin.name === '${PLUGIN_NAME}')`
      : '  const has = true',
    '  return { preload: { ...preload, plugins: has ? plugins : [...plugins, keyrecBridgeChannels()] } }',
    '}',
    '',
  ].join('\n')
  await writeFile(configFile, source)

  try {
    // NODE_ENV is production, because the Vitest worker sets `test`, which would make a
    // development build (renderer-build.test.ts has the same note).
    await run(
      process.execPath,
      [
        join(projectRoot, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'),
        'build',
        '-c',
        configFile,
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
      `electron-vite build of the preload failed:\n${output?.stdout ?? ''}${output?.stderr ?? ''}${output?.message ?? String(error)}`,
      { cause: error },
    )
  }
  // electron-vite writes the preload to <outDir>/preload/index.js, next to out/main in a real build.
  const file = join(outDir, 'preload', 'index.js')
  return { file, bundle: await readFile(file, 'utf8') }
}

describe.each([
  { name: "the project's build config", channelsPlugin: false },
  { name: 'the channels plugin', channelsPlugin: true },
])('the built preload, with $name', ({ channelsPlugin }) => {
  let bundleFile: string
  let bundle: string

  beforeAll(async () => {
    ;({ file: bundleFile, bundle } = await buildPreload(channelsPlugin))
  }, 120_000)

  /** Runs the bundle in a bare context, where `require` answers only for `electron`. */
  function load(): { electron: ReturnType<typeof fakeElectron>; required: string[] } {
    const electron = fakeElectron()
    const required: string[] = []
    // A bare context: V8's built-ins and what is passed here, so no `process`, `Buffer`,
    // `setImmediate` or `__dirname`, as in a sandboxed preload.
    vm.runInNewContext(
      bundle,
      {
        console,
        require: (name: string): unknown => {
          required.push(name)
          if (name !== 'electron') throw new Error(`Cannot find module '${name}'`)
          return electron.module
        },
      },
      { filename: bundleFile },
    )
    return { electron, required }
  }

  it('asks `require` for the electron module and nothing else', () => {
    const literal = [...bundle.matchAll(/\brequire\(\s*(["'`])([^"'`]*)\1\s*\)/gu)].map(
      (match) => match[2],
    )
    // A `require(name)` with a computed name could be anything, so it counts as a finding too.
    const computed = [...bundle.matchAll(/\brequire\(\s*[^"'`\s)]/gu)].map((match) => match[0])

    expect(new Set(literal)).toEqual(new Set(['electron']))
    expect(computed).toEqual([])
    // A page script is a CommonJS script: ESM syntax would not even parse.
    expect(bundle).not.toMatch(/^\s*(?:import|export)\s/mu)
    expect(bundle).not.toMatch(/\bimport\s*\(/u)
  })

  it('runs where only electron can be required, and exposes window.keyrec and nothing else', () => {
    const { electron, required } = load()

    expect(required).toEqual(['electron'])
    expect([...electron.exposed.keys()]).toEqual(['keyrec'])
  })

  it('exposes exactly the contract: the keys of expectedApiKeys(registry), all functions', () => {
    const api = load().electron.exposed.get('keyrec') as Record<string, Record<string, unknown>>

    const tree = Object.fromEntries(
      Object.entries(api).map(([namespace, members]) => [namespace, Object.keys(members).sort()]),
    )
    expect(tree).toEqual(expectedApiKeys(registry))
    expect(Object.keys(api)).not.toContain('platform')
    for (const [namespace, members] of Object.entries(api)) {
      for (const [key, member] of Object.entries(members)) {
        expect(typeof member, `${namespace}.${key}`).toBe('function')
      }
    }
  })

  it('does not expose ipcRenderer, and passes a call on to ipcRenderer.invoke', async () => {
    const { electron } = load()
    const api = electron.exposed.get('keyrec') as Record<
      string,
      Record<string, (...args: unknown[]) => unknown>
    >
    const reachable: unknown[] = []
    const visit = (value: unknown): void => {
      reachable.push(value)
      if (typeof value === 'object' && value !== null) Object.values(value).forEach(visit)
    }
    visit(api)

    expect(reachable).not.toContain(electron.ipc)
    expect(reachable).not.toContain(electron.ipc.invoke)
    expect(reachable).not.toContain(electron.ipc.on)

    // The first invoke channel of the contract, whatever it is.
    const first = [...registry.invoke.values()][0]
    if (first === undefined) throw new Error('the contract has no invoke channel')
    const payload = { probe: true }
    await api[first.namespace]?.[first.method]?.(payload)
    expect(electron.ipc.invoke).toHaveBeenCalledExactlyOnceWith(first.channel, payload)
  })

  // What the plugin is for. The contracts are zod schemas, so a bundle that has the real registry
  // in it has zod in it, and every window pays for building the schemas again. electron.vite.config.ts
  // registers the plugin, so the build of the project's own config is held to this too: taking the
  // plugin out of it fails here.
  it('has no zod and no schema in it, only the channel names', () => {
    expect(bundle).not.toMatch(/zod/iu)
    expect(bundle).not.toMatch(/\bsafeParse\b/u)
    // The bridge and the names of the contract. The real registry makes the bundle 185 KB with one
    // domain, so a loose bound tells the two apart, and it keeps holding as domains are added.
    expect(bundle.length).toBeLessThan(100_000)
    for (const channel of registry.invoke.keys()) expect(bundle).toContain(`"${channel}"`)
    for (const channel of registry.events.keys()) expect(bundle).toContain(`"${channel}"`)
  })
})
