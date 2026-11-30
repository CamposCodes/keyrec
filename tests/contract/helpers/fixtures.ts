import { z } from 'zod'
import type { HandlerFiles } from '../../../src/main/ipc/router'
import {
  defineContract,
  defineHandlers,
  defineSamples,
  IpcError,
  type HandlerSet,
} from '../../../src/shared/ipc/core'
import { defineDomainFake, type DomainFake } from './domain-fake'
import type { SuiteInput } from './dynamic-checks'
import type { DomainModules } from './static-checks'

// Fixture domains for the tests of the suite itself (meta.contract.test.ts). `demo` is written the
// way a real `src/shared/ipc/<domain>.ts` and `src/main/ipc/handlers/<domain>.ts` are, and passes every
// check. A test takes it, changes one thing (drops the invalid samples of a channel, a handler, a key of
// the bridge) and shows that the check which owns that thing reports it, and only it.

export const demoContract = defineContract({
  invoke: {
    'demo.echo': {
      request: z.strictObject({ text: z.string().min(1) }),
      response: z.strictObject({ text: z.string(), length: z.int() }),
    },
    // No argument and no answer.
    'demo.ping': { request: z.void(), response: z.void() },
  },
  events: {
    'demo.tick': { payload: z.strictObject({ n: z.int() }) },
  },
})

export const demoSamples = defineSamples(demoContract, {
  'demo.echo': {
    valid: [{ text: 'hello' }, { text: 'olá, mundo' }],
    invalid: [{ text: '' }, { text: 'x', extra: 1 }, 'hello', undefined],
  },
  'demo.ping': { valid: [undefined], invalid: [null, 0, {}] },
  'demo.tick': { valid: [{ n: 1 }, { n: -3 }], invalid: [{ n: 1.5 }, { n: '1' }, undefined] },
})

export const demoHandlers: HandlerSet = defineHandlers(demoContract, {
  'demo.echo': ({ text }) => ({ text, length: text.length }),
  'demo.ping': () => undefined,
})

/** The file path the domain would have, as `import.meta.glob` gives it. */
export const DEMO_FILE = './demo.ts'
export const DEMO_HANDLER_FILE = './handlers/demo.ts'

/** The domain modules of a suite that has the `demo` domain, with whatever is replaced. */
export function demoModules(
  replace: { contract?: unknown; samples?: unknown } = {},
): DomainModules {
  return {
    [DEMO_FILE]: {
      contract: 'contract' in replace ? replace.contract : demoContract,
      samples: 'samples' in replace ? replace.samples : demoSamples,
    },
  }
}

/** The handler files of a suite that has the `demo` domain: `handlers` is the default export of the file. */
export function demoHandlerFiles(handlers: unknown = demoHandlers): HandlerFiles {
  return { [DEMO_HANDLER_FILE]: () => Promise.resolve({ default: handlers }) }
}

/** A suite input over the `demo` domain, correct unless `replace` says otherwise. */
export function demoInput(
  replace: {
    modules?: DomainModules
    handlers?: unknown
    fake?: DomainFake
    trustedOrigins?: readonly string[]
    callTimeoutMs?: number
  } = {},
): SuiteInput {
  return {
    modules: replace.modules ?? demoModules(),
    handlerFiles: demoHandlerFiles(replace.handlers),
    fakes: replace.fake === undefined ? new Map() : new Map([['demo', replace.fake]]),
    ...(replace.trustedOrigins === undefined ? {} : { trustedOrigins: replace.trustedOrigins }),
    ...(replace.callTimeoutMs === undefined ? {} : { callTimeoutMs: replace.callTimeoutMs }),
  }
}

/** The samples of `demoSamples`, with the entry of one channel replaced. */
export function demoSamplesWith(channel: string, entry: unknown): Record<string, unknown> {
  return { ...demoSamples, [channel]: entry }
}

/** Handlers for the `demo` contract that answer with `echo` and `ping` of the caller's choice. */
export function handlersOf(
  echo: (payload: { text: string }) => unknown,
  ping: () => unknown = () => undefined,
): HandlerSet {
  return {
    kind: 'ipc-handlers',
    handlers: { 'demo.echo': echo, 'demo.ping': ping },
  }
}

/** A placeholder handler set, as `src/main/ipc/handlers/trx.ts` is: every channel is not implemented yet. */
export const placeholderHandlers: HandlerSet = handlersOf(
  () => {
    throw new IpcError('IPC_E_NO_HANDLER', 'demo.echo is not implemented yet')
  },
  () => {
    throw new IpcError('IPC_E_NO_HANDLER', 'demo.ping is not implemented yet')
  },
)

/** A fake with one scenario that does nothing. */
export const quietFake = defineDomainFake({
  scenarios: [{ name: 'nothing to fake', setup: () => undefined }],
})
