import { z } from 'zod'
import { defineContract, defineSamples } from '../../../../../src/shared/ipc/core'

// Fixture domain with a kebab-case file name and two namespaces (`media`, `tools`), like `trx.ts`
// will hold `trx.*` and `models.*`. It has no handler file on purpose: the router must answer its
// channels with IPC_E_NO_HANDLER.

export const contract = defineContract({
  invoke: {
    'media.list': { request: z.void(), response: z.array(z.string()) },
    'tools.version': { request: z.void(), response: z.string() },
  },
  events: {
    'media.progress': { payload: z.number().min(0).max(100) },
  },
})

export const samples = defineSamples(contract, {
  'media.list': { valid: [undefined], invalid: [1] },
  'tools.version': { valid: [undefined], invalid: [''] },
  'media.progress': { valid: [0, 50.5, 100], invalid: [-1, 101, '5'] },
})
