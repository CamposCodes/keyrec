import { defineHandlers, IpcError } from '../../../../../src/shared/ipc/core'
import { contract } from '../domains/demo'

// Fixture handler file: the default export of `handlers/<domain>.ts`. It records what the router
// hands it, so a test can assert on the parsed payload and the context.

export const calls: { channel: string; payload: unknown; context: unknown }[] = []

export default defineHandlers(contract, {
  'demo.echo': (payload, context) => {
    calls.push({ channel: 'demo.echo', payload, context })
    // `extra` is not in the response schema: the router must strip it. A variable, because a
    // fresh object literal with an extra key does not compile.
    const result = { text: payload.text, length: payload.text.length, extra: 'removed' }
    return result
  },
  'demo.ping': (payload, context) => {
    calls.push({ channel: 'demo.ping', payload, context })
  },
  'demo.run': async (payload, context) => {
    calls.push({ channel: 'demo.run', payload, context })
    await Promise.resolve()
    switch (payload.mode) {
      case 'ok':
        return { ok: true as const }
      case 'plain':
        throw new Error('plain boom: C:\\Users\\someone\\secret.txt')
      case 'coded':
        // A code registered in src/shared/errors.ts (CAP_E_DISK, docs/plan/02 section 8).
        throw Object.assign(new Error('ENOSPC at chunk 42'), { code: 'CAP_E_DISK' })
      case 'unregistered':
        throw Object.assign(new Error('not in the registry'), { code: 'ZZZ_E_UNKNOWN' })
      case 'ipc':
        throw new IpcError('IPC_E_PAYLOAD', 'demo.run: rejected by the handler')
      case 'string':
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- the case under test
        throw 'a string, not an Error'
      case 'bad-response':
        // The type says `{ ok: true }`; a handler written in JS, or with a cast, can disagree.
        return { ok: false } as unknown as { ok: true }
    }
  },
})
