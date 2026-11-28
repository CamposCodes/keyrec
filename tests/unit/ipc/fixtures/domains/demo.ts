import { z } from 'zod'
import { defineContract, defineSamples } from '../../../../../src/shared/ipc/core'

// Fixture domain for the ARCH-06 tests: written exactly the way a real `src/shared/ipc/<domain>.ts`
// is, except that it does not add itself to `IpcContracts` (that would leak into the app's types).

export const contract = defineContract({
  invoke: {
    // A normal channel. The request is strict, the response is not, so the router's response
    // parsing visibly strips an extra key.
    'demo.echo': {
      request: z.strictObject({ text: z.string().min(1) }),
      response: z.object({ text: z.string(), length: z.number().int() }),
    },
    // No argument, no result.
    'demo.ping': { request: z.void(), response: z.void() },
    // Lets a test steer what the handler does.
    'demo.run': {
      request: z.strictObject({
        mode: z.enum(['ok', 'plain', 'coded', 'unregistered', 'ipc', 'string', 'bad-response']),
      }),
      response: z.strictObject({ ok: z.literal(true) }),
    },
  },
  events: {
    'demo.tick': { payload: z.strictObject({ n: z.number().int() }) },
    'demo.reset': { payload: z.void() },
  },
})

export const samples = defineSamples(contract, {
  'demo.echo': {
    valid: [{ text: 'hello' }],
    invalid: [{ text: '' }, { text: 'x', extra: 1 }, 'hello', null],
  },
  'demo.ping': { valid: [undefined], invalid: [null, 0, {}] },
  'demo.run': { valid: [{ mode: 'ok' }], invalid: [{ mode: 'nope' }, {}, undefined] },
  'demo.tick': { valid: [{ n: 1 }], invalid: [{ n: 1.5 }, { n: '1' }, undefined] },
  'demo.reset': { valid: [undefined], invalid: [null, 1] },
})
