import { buildRegistry, type Registry } from './core'

// The registry of every IPC contract, for main (router, emit), preload (generated bridge) and
// tests. Everything in `./core` is re-exported, so one import covers the vocabulary and the
// registry. A renderer module that only needs a helper imports './core' and skips the contracts.
export * from './core'

// Vite resolves the glob at build time. Every `./<domain>.ts` is a domain file, so a new domain
// needs no edit here. `core` and this file are not domains, and neither are tests and declaration
// files. Only the `contract` export is loaded: `samples` is test data and stays out of the
// preload and renderer bundles.
//
// Domain files must not import this file (they would form a cycle): they import './core'.
export const registry: Registry = buildRegistry(
  import.meta.glob<unknown>(
    ['./*.ts', '!./index.ts', '!./core.ts', '!./*.{test,spec}.ts', '!./*.d.ts'],
    { eager: true, import: 'contract' },
  ),
)
