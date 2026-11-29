import { contextBridge, ipcRenderer } from 'electron'
import { registry } from '../shared/ipc'
import { createKeyrecBridge } from './bridge'

// The sandboxed preload (ARCH-12). It exposes `window.keyrec`, built from the IPC contract, and
// nothing else: what the bridge does and does not do is in ./bridge.ts.
//
// A sandboxed preload can `require` only `electron`, and it has no Node built-ins and no Buffer.
// electron-vite bundles every other import into this one file (`externalizeDeps: false` in
// electron.vite.config.ts), so what the preload imports has to load in a plain browser context:
// src/shared/ipc/*.ts and everything they import must stay free of Node. The preload build test
// (./preload-build.test.ts) fails if the bundle asks for anything but `electron`.
//
// `ipcRenderer` is passed to the bridge and goes no further. It is not exposed, and since Electron
// 29 the context bridge would not carry it across anyway.
//
// Cost to know about. The channel names come from the registry (src/shared/ipc/index.ts), which is
// built from the contracts, so this bundle holds zod and every schema, and every window runs them
// each time it loads a page (a real window, Electron 45.5.0: about 5 ms with one domain, 15 to
// 40 ms with four, and every domain adds to it). The bridge itself never touches a schema; it asks
// for names only (`BridgeChannels` in ./bridge.ts). ./vite-plugin.ts is the build step that gives
// it just the names: registered in the preload section of electron.vite.config.ts, it answers this
// `registry` import with the names, leaves zod out of the bundle (a few KB, under 1 ms) and needs
// no change here. preload-build.test.ts builds the preload both ways.
contextBridge.exposeInMainWorld('keyrec', createKeyrecBridge(registry, ipcRenderer))
