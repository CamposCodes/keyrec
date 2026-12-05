import { z } from 'zod'
import { defineContract, defineSamples } from './core'

// The `clipboard` IPC domain (UI-07): the COPY cap of Done puts the transcript on the clipboard
// through main, because the page's own clipboard API is denied by the permission policy. Text only,
// capped so that one call cannot push an unbounded string across the bridge.

/** About 4 MiB of UTF-16: hours of transcript. */
export const CLIPBOARD_MAX_LENGTH = 2_000_000

export const contract = defineContract({
  invoke: {
    'clipboard.writeText': {
      request: z.string().max(CLIPBOARD_MAX_LENGTH),
      response: z.void(),
    },
  },
})

export const samples = defineSamples(contract, {
  'clipboard.writeText': {
    valid: ['', 'Bom dia a todos.'],
    invalid: [undefined, null, 7, { text: 'x' }, 'x'.repeat(CLIPBOARD_MAX_LENGTH + 1)],
  },
})

declare module './core' {
  interface IpcContracts {
    clipboard: typeof contract
  }
}
