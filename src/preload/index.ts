import { contextBridge } from 'electron'

// STUB (ARCH-02). ARCH-12 replaces this file with the bridge generated from the IPC contract.
//
// The preload runs sandboxed, so `require` here loads only the `electron` module, and Node
// built-ins and globals such as Buffer are not available. Import nothing else Node-flavoured.
// electron-vite bundles every other import into this single file.

contextBridge.exposeInMainWorld('keyrec', Object.freeze({ platform: process.platform }))
