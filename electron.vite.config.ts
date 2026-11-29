import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'electron-vite'
import { readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'
import { keyrecBridgeChannels } from './src/preload/vite-plugin'

// Build layout (electron-vite 6 defaults, package.json "main" points at out/main/index.js):
//   src/main/index.ts       -> out/main/index.js       CommonJS (the package has no "type")
//   src/preload/index.ts    -> out/preload/index.js    CommonJS, as a sandboxed preload requires
//   src/renderer/*.html     -> out/renderer/*.html
//
// Conventions that keep other tasks out of this file:
//   - Main modules: every src/main/modules/*.ts is loaded by src/main/index.ts.
//   - Renderer pages: every src/renderer/<name>.html is a page of its own, so a new window (the
//     hidden capture window, the region overlay) adds an html file there. In development it is
//     served at `${ELECTRON_RENDERER_URL}/<name>.html`, in a build it is out/renderer/<name>.html.
//     index.html is the pop-up. The page's <script> must sit inside src/renderer: the dev server
//     cannot serve a `../` script URL, but it does serve a `../` import. So keep the feature code
//     in its own folder and add a one-line entry next to the page, for example
//     src/renderer/capture.html -> <script type="module" src="./capture.ts"> and
//     src/renderer/capture.ts   -> import '../capture-renderer/main'
//     No inline <script>: the CSP (ARCH-08) will not allow it.
//   - Utility processes: import the entry with `?modulePath` from main, for example
//     `import path from '../utility/transcriber/index?modulePath'` and
//     `utilityProcess.fork(path)`. electron-vite bundles it as its own chunk under out/main/chunks.
//   - No path aliases. Relative imports work the same in Vite, Vitest and tsc.

const rendererRoot = resolve(__dirname, 'src/renderer')

function rendererPages(): Record<string, string> {
  return Object.fromEntries(
    readdirSync(rendererRoot)
      .filter((file) => file.endsWith('.html'))
      .sort()
      .map((file) => [file.slice(0, -'.html'.length), resolve(rendererRoot, file)]),
  )
}

// `.npmrc` sets ignore-scripts, and since Electron 42 the electron package has no postinstall, so
// the binary is only fetched the first time something `require`s it. electron-vite would stop at
// "Electron uninstall" before that. Requiring it here does the same checksum-verified download
// that Electron's own first run does, and does nothing when the binary is already there.
function ensureElectronBinary(): void {
  createRequire(import.meta.url)('electron')
}

// Folders that main bundles file by file with `import.meta.glob`, so that a task adds a file and
// edits nothing else:
//   src/main/modules       the main modules, loaded by src/main/index.ts
//   src/main/ipc/handlers  the IPC handlers, loaded by src/main/ipc/router.ts (ARCH-06)
//   src/shared/ipc         the IPC contracts, collected by src/shared/ipc/index.ts (ARCH-06)
//   locales                the message catalogs, locales/<language>/<namespace>.json (PKG-03)
//   migrations             the SQL migrations of the library, migrations/*.sql (STO-02)
const GLOBBED_FOLDERS = [
  'src/main/modules',
  'src/main/ipc/handlers',
  'src/shared/ipc',
  'locales',
  'migrations',
]

// A catalog file is one level down (locales/en/common.json), and a watcher may watch a folder
// without its sub-folders, so every language folder is watched on its own as well.
function foldersToWatch(): string[] {
  const folders = GLOBBED_FOLDERS.map((folder) => resolve(__dirname, folder))
  const locales = resolve(__dirname, 'locales')
  const languages = readdirSync(locales, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => resolve(locales, entry.name))
  return [...folders, ...languages]
}

// Watch mode rebuilds when a file it bundled changes, but a file that did not exist yet cannot be
// watched. Watching the folders above makes a new file in one of them count as a change.
function watchNewModules(): Plugin {
  return {
    name: 'keyrec:watch-new-modules',
    buildStart() {
      for (const folder of foldersToWatch()) this.addWatchFile(folder)
    },
  }
}

export default defineConfig(({ command }) => {
  const dev = command === 'serve'
  if (dev) ensureElectronBinary()

  // Rebuild main and preload on change in `npm run dev`, which restarts Electron, the same as
  // `electron-vite dev --watch`. A production build never watches.
  const watch = dev ? {} : undefined

  return {
    main: {
      // Packages under "dependencies" stay external (better-sqlite3, electron-store,
      // electron-updater); everything else is bundled. This is the electron-vite default.
      plugins: dev ? [watchNewModules()] : [],
      build: { watch },
    },
    preload: {
      // The bridge only needs the channel names. This plugin (ARCH-12) answers the preload's import
      // of the IPC registry with those names, which keeps zod and every schema out of the bundle:
      // about 7.6 KB instead of 238 KB, and nothing to build again when a window loads a page. It
      // also rebuilds the preload in `npm run dev` when a contract changes or a new one appears.
      plugins: [keyrecBridgeChannels()],
      // A sandboxed preload can only `require('electron')`, so bundle every import into it.
      build: { externalizeDeps: false, watch },
    },
    renderer: {
      plugins: [vue()],
      build: { rolldownOptions: { input: rendererPages() } },
    },
  }
})
