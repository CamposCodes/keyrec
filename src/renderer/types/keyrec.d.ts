import type { KeyrecApi } from '../../shared/ipc/core'

// `window.keyrec` for every page of the app (pop-up, capture window, region overlay): the typed API
// that the preload exposes (src/preload). `KeyrecApi` is derived from the IPC contracts, so a new
// domain file in src/shared/ipc shows up here without an edit, and a wrong namespace, method or
// payload is a compile error:
//
//   await window.keyrec.log.rendererError(report)          // <namespace>.<method>(payload)
//   const stop = window.keyrec.<namespace>.on<Name>((payload) => { ... })   // stop() unsubscribes
//
// What crosses the bridge (src/preload/bridge.ts has the rules; the behaviour below was observed in
// a real window on Electron 45.5.0):
//   - A call takes at most one argument, the payload. A channel without a payload takes none.
//   - Data crosses as a copy, so changing a result or an event payload changes nothing in main.
//     Plain data, Date, Map, Set, Uint8Array and ArrayBuffer arrive intact. A class instance arrives
//     as a plain object, a function or a symbol makes the call fail, and a Blob arrives as an empty
//     object: send `new Uint8Array(await blob.arrayBuffer())` instead.
//   - A failed call rejects with an `Error` whose message is `<CODE>: <detail>`. Only the message
//     survives the context bridge (no `code` property, no stack frames), so read the code with
//     `decodeIpcError(error)` from src/shared/ipc/core.ts, not with `errorCodeOf`, which looks at a
//     `code` property.
//   - A listener gets the payload and nothing else.
//   - `window.keyrec` and the namespaces under it are read-only.
declare global {
  interface Window {
    readonly keyrec: KeyrecApi
  }
}
