import { z } from 'zod'
import { defineContract, defineSamples } from './core'

// The `popup` IPC domain (UI-05): what a page may ask of the place of the pop-up window. Handlers:
// src/main/ipc/handlers/popup.ts.
//
//   popup.resetPosition   forgets every place a person dragged the pill to, on every display, and
//                         puts a visible pop-up back at the default of its form at once: a panel in
//                         the centre of the work area, the pill at the edge that `window.pillEdge`
//                         says. The tray's "Reset window position" does the same
//                         (src/main/windows/popup.ts, `resetPosition`).
//
// The places themselves (`window.positions` of the settings) are written by main only, never by a
// page: this is the one thing a page can do to them.
//
// The namespace is `popup`, not `window`: `window` is a key that `window.keyrec` must never have
// (tests/unit/security/ipc.test.ts, SEC-19), so `window.keyrec.window` cannot exist.

export const contract = defineContract({
  invoke: {
    'popup.resetPosition': { request: z.void(), response: z.void() },
  },
})

export const samples = defineSamples(contract, {
  'popup.resetPosition': {
    valid: [undefined],
    invalid: [null, {}, 'all', { displayId: '1' }],
  },
})

declare module './core' {
  interface IpcContracts {
    popup: typeof contract
  }
}
