import type { KeyrecTestBridge } from './types'

// Puts the bridge where `electronApp.evaluate` finds it: `globalThis.__keyrecTest`. It is not
// enumerable, so a `for...in` over the global does not meet it. Returns the function that removes it.
export function publishBridge(bridge: KeyrecTestBridge): () => void {
  Object.defineProperty(globalThis, '__keyrecTest', {
    value: bridge,
    configurable: true,
    enumerable: false,
    writable: false,
  })
  return () => {
    Reflect.deleteProperty(globalThis, '__keyrecTest')
  }
}
