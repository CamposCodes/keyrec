import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { z } from 'zod'
import { ERROR_REGISTRY } from '../../../src/shared/errors'
import { registry as realRegistry } from '../../../src/shared/ipc'
import {
  buildRegistry,
  checkSamples,
  decodeIpcError,
  defineContract,
  defineHandlers,
  defineSamples,
  domainNameOfFile,
  eventListenerKey,
  expectedApiKeys,
  IPC_ERROR_CODES,
  IpcError,
  isHandlerSet,
  splitChannel,
  type EventInput,
  type EventOutput,
  type HandlerContext,
  type HandlerMap,
  type InvokeChannelName,
  type InvokeInput,
  type InvokeOutput,
  type KeyrecApi,
} from '../../../src/shared/ipc/core'
import { contract as demo } from './fixtures/domains/demo'
import { contract as mediaTools } from './fixtures/domains/media-tools'

// The same glob index.ts uses, over fixture domain files: nothing in core.ts or index.ts changes
// when a domain file appears. `eager` + `import: 'contract'` is what index.ts does.
const fixtureContracts = import.meta.glob<unknown>('./fixtures/domains/*.ts', {
  eager: true,
  import: 'contract',
})
const fixtureModules = import.meta.glob<unknown>('./fixtures/domains/*.ts', { eager: true })

/** What `defineContract` returns, built by hand so that a test can break it. */
function rawContract(invoke: object = {}, events: object = {}): object {
  return { kind: 'ipc-contract', invoke, events }
}

const stringToVoid = { request: z.string(), response: z.void() }

describe('IpcError and decodeIpcError', () => {
  it('puts the code in the message, which is all Electron keeps', () => {
    const error = new IpcError('IPC_E_PAYLOAD', 'settings.set: theme: bad', { cause: 'x' })
    expect(error).toBeInstanceOf(Error)
    expect(error.name).toBe('IpcError')
    expect(error.code).toBe('IPC_E_PAYLOAD')
    expect(error.detail).toBe('settings.set: theme: bad')
    expect(error.message).toBe('IPC_E_PAYLOAD: settings.set: theme: bad')
    expect(error.cause).toBe('x')
  })

  it('reads the code back from the raw error', () => {
    const error = new IpcError('IPC_E_SENDER', 'the caller is not an app page')
    expect(decodeIpcError(error)).toEqual({
      code: 'IPC_E_SENDER',
      message: 'the caller is not an app page',
    })
  })

  it("reads the code back from Electron's wrapping of a rejected invoke", () => {
    // Recorded on Electron 45.5.0: only `name: message` of the thrown error survives, behind a
    // prefix, and the rejection is a plain `Error`.
    const wrapped = new Error(
      "Error invoking remote method 'settings.set': IpcError: IPC_E_PAYLOAD: settings.set: theme: bad",
    )
    expect(decodeIpcError(wrapped)).toEqual({
      code: 'IPC_E_PAYLOAD',
      message: 'settings.set: theme: bad',
    })
    const domain = new Error("Error invoking remote method 'x.y': KeyrecError: CAP_E_DISK: ENOSPC")
    expect(decodeIpcError(domain)).toEqual({ code: 'CAP_E_DISK', message: 'ENOSPC' })
  })

  it('accepts a string, keeps a multi-line detail, and takes the first code it finds', () => {
    expect(decodeIpcError('IPC_E_HANDLER: the handler failed')).toEqual({
      code: 'IPC_E_HANDLER',
      message: 'the handler failed',
    })
    expect(
      decodeIpcError(new Error('TRX_E_BAD_OUTPUT: line 1\nline 2: IPC_E_SENDER: later')),
    ).toEqual({
      code: 'TRX_E_BAD_OUTPUT',
      message: 'line 1\nline 2: IPC_E_SENDER: later',
    })
  })

  it('returns undefined when there is no code', () => {
    expect(decodeIpcError(new Error('plain'))).toBeUndefined()
    expect(
      decodeIpcError("Error invoking remote method 'x.y': Error: No handler registered"),
    ).toBeUndefined()
    expect(decodeIpcError('IPC_E_SENDER without a colon')).toBeUndefined()
    expect(decodeIpcError(undefined)).toBeUndefined()
    expect(decodeIpcError({ message: 'IPC_E_SENDER: x' })).toBeUndefined()
    expect(decodeIpcError(42)).toBeUndefined()
  })

  it('has the six IPC codes, unique and well formed', () => {
    expect(new Set(IPC_ERROR_CODES).size).toBe(IPC_ERROR_CODES.length)
    for (const code of IPC_ERROR_CODES) expect(code).toMatch(/^IPC_E_[A-Z_]+$/)
    expect([...IPC_ERROR_CODES].sort()).toEqual([
      'IPC_E_EVENT',
      'IPC_E_HANDLER',
      'IPC_E_NO_HANDLER',
      'IPC_E_PAYLOAD',
      'IPC_E_RESPONSE',
      'IPC_E_SENDER',
    ])
  })

  it('lists exactly the IPC codes of the shared error registry (src/shared/errors.ts)', () => {
    const registered = Object.keys(ERROR_REGISTRY).filter((code) => code.startsWith('IPC_E_'))
    expect(registered.sort()).toEqual([...IPC_ERROR_CODES].sort())
  })
})

describe('names', () => {
  it('derives the domain from the file name', () => {
    expect(domainNameOfFile('./settings.ts')).toBe('settings')
    expect(domainNameOfFile('./capture-caps.ts')).toBe('capture-caps')
    expect(domainNameOfFile('../../src/shared/ipc/trx.ts')).toBe('trx')
    expect(domainNameOfFile('C:\\app\\src\\library.ts')).toBe('library')
    expect(domainNameOfFile('plain')).toBe('plain')
  })

  it('splits a channel into namespace and method, and rejects anything else', () => {
    expect(splitChannel('settings.get')).toEqual({ namespace: 'settings', method: 'get' })
    expect(splitChannel('trx.cancelAll')).toEqual({ namespace: 'trx', method: 'cancelAll' })
    for (const bad of [
      '',
      'settings',
      'a.b.c',
      '.b',
      'a.',
      'Settings.get',
      'settings.Get',
      '1a.b',
      'a.1b',
      'a_b.c',
      'a.b-c',
      'a. b',
      '__proto__.x',
    ]) {
      expect(splitChannel(bad), bad).toBeUndefined()
    }
  })

  it('names the subscribe key of an event after its method', () => {
    expect(eventListenerKey('snapshot')).toBe('onSnapshot')
    expect(eventListenerKey('progress')).toBe('onProgress')
    expect(eventListenerKey('x')).toBe('onX')
  })
})

describe('defineContract, defineSamples and defineHandlers', () => {
  it('brands and freezes the contract, and fills an omitted section with no channels', () => {
    const onlyEvents = defineContract({ events: { 'a.b': { payload: z.string() } } })
    expect(onlyEvents.kind).toBe('ipc-contract')
    expect(onlyEvents.invoke).toEqual({})
    expect(Object.isFrozen(onlyEvents)).toBe(true)
    const onlyInvoke = defineContract({ invoke: { 'a.b': stringToVoid } })
    expect(onlyInvoke.events).toEqual({})
    expect(Object.keys(defineContract({}).invoke)).toEqual([])
  })

  it('binds handlers to a contract and brands the set', () => {
    const contract = defineContract({ invoke: { 'a.b': stringToVoid } })
    const set = defineHandlers(contract, { 'a.b': () => undefined })
    expect(set.kind).toBe('ipc-handlers')
    expect(Object.keys(set.handlers)).toEqual(['a.b'])
    expect(isHandlerSet(set)).toBe(true)
    for (const other of [
      undefined,
      null,
      {},
      { kind: 'ipc-handlers' },
      { handlers: {} },
      'x',
      [],
    ]) {
      expect(isHandlerSet(other)).toBe(false)
    }
  })

  it('refuses, at compile time, a contract or samples or handlers that do not fit', () => {
    const contract = defineContract({
      invoke: { 'a.b': { request: z.object({ n: z.number() }), response: z.string() } },
      events: { 'a.c': { payload: z.number() } },
    })

    // (The shape of a channel name, <namespace>.<method>, is checked at run time by buildRegistry.)
    // @ts-expect-error a request must be a zod schema
    defineContract({ invoke: { 'a.b': { request: 1, response: z.void() } } })

    // @ts-expect-error every channel needs an entry
    defineSamples(contract, { 'a.b': { valid: [{ n: 1 }], invalid: [1] } })
    // @ts-expect-error there is no such channel
    defineSamples(contract, { 'a.b': ok(), 'a.c': ok(), 'a.d': ok() })
    // @ts-expect-error at least one invalid sample
    defineSamples(contract, { 'a.b': { valid: [{ n: 1 }], invalid: [] }, 'a.c': ok() })
    // @ts-expect-error at least one valid sample
    defineSamples(contract, { 'a.b': { valid: [], invalid: [1] }, 'a.c': ok() })

    // @ts-expect-error every invoke channel needs a handler
    defineHandlers(contract, {})
    // @ts-expect-error an event channel is not an invoke channel
    defineHandlers(contract, { 'a.b': () => 'x', 'a.c': () => undefined })
    // @ts-expect-error the response is a string
    defineHandlers(contract, { 'a.b': () => 5 })
    // (The payload type of a handler is asserted with expectTypeOf below.)

    function ok(): { valid: [unknown]; invalid: [unknown] } {
      return { valid: [1], invalid: ['x'] }
    }
    expect(Object.keys(contract.invoke)).toEqual(['a.b'])
  })
})

describe('buildRegistry', () => {
  it('builds the registry from a glob of domain files, with no edit to the core', () => {
    const registry = buildRegistry(fixtureContracts)
    expect([...registry.domains.keys()]).toEqual(['demo', 'media-tools'])
    expect([...registry.invoke.keys()]).toEqual([
      'demo.echo',
      'demo.ping',
      'demo.run',
      'media.list',
      'tools.version',
    ])
    expect([...registry.events.keys()]).toEqual(['demo.tick', 'demo.reset', 'media.progress'])

    expect(registry.invoke.get('tools.version')).toMatchObject({
      channel: 'tools.version',
      domain: 'media-tools',
      namespace: 'tools',
      method: 'version',
    })
    expect(registry.events.get('media.progress')).toMatchObject({
      channel: 'media.progress',
      domain: 'media-tools',
      namespace: 'media',
      method: 'progress',
      listener: 'onProgress',
    })
    expect(registry.domains.get('demo')).toMatchObject({
      name: 'demo',
      file: './fixtures/domains/demo.ts',
    })
    expect(registry.domains.get('demo')?.invoke.map((info) => info.channel)).toEqual([
      'demo.echo',
      'demo.ping',
      'demo.run',
    ])
    // The schemas are the ones from the contract.
    expect(registry.invoke.get('demo.echo')?.request).toBe(demo.invoke['demo.echo'].request)
    expect(registry.events.get('media.progress')?.payload).toBe(
      mediaTools.events['media.progress'].payload,
    )
  })

  it('gives the same registry whatever order the glob returns', () => {
    const reversed = Object.fromEntries(Object.entries(fixtureContracts).reverse())
    const a = buildRegistry(fixtureContracts)
    const b = buildRegistry(reversed)
    expect([...b.invoke.keys()]).toEqual([...a.invoke.keys()])
    expect([...b.events.keys()]).toEqual([...a.events.keys()])
    expect([...b.domains.keys()]).toEqual([...a.domains.keys()])
  })

  it('accepts no domain at all', () => {
    const registry = buildRegistry({})
    expect(registry.domains.size + registry.invoke.size + registry.events.size).toBe(0)
  })

  it('lists the window.keyrec keys per namespace, sorted', () => {
    expect(expectedApiKeys(buildRegistry(fixtureContracts))).toEqual({
      demo: ['echo', 'onReset', 'onTick', 'ping', 'run'],
      media: ['list', 'onProgress'],
      tools: ['version'],
    })
    expect(expectedApiKeys(buildRegistry({}))).toEqual({})
  })

  it('rejects a file whose `contract` is not from defineContract, naming the file', () => {
    for (const value of [undefined, null, 42, {}, { invoke: {}, events: {} }, []]) {
      expect(() => buildRegistry({ './oops.ts': value })).toThrow(/\.\/oops\.ts: .*defineContract/)
    }
    expect(() => buildRegistry({ './oops.ts': { kind: 'ipc-contract' } })).toThrow(
      /\.\/oops\.ts: .*`invoke` and `events`/,
    )
    expect(() =>
      buildRegistry({ './oops.ts': { kind: 'ipc-contract', invoke: [], events: {} } }),
    ).toThrow(/`invoke` and `events`/)
  })

  it('rejects a file name that is not a kebab-case domain name', () => {
    for (const file of [
      './Settings.ts',
      './capture_caps.ts',
      './1abc.ts',
      './a--b.ts',
      './-a.ts',
    ]) {
      expect(() => buildRegistry({ [file]: rawContract() }), file).toThrow(
        /not a valid domain name/,
      )
    }
    expect(() => buildRegistry({ './a/x.ts': rawContract(), './b/x.ts': rawContract() })).toThrow(
      /another file already defines the domain "x"/,
    )
  })

  it('rejects a channel name that is not <namespace>.<method>', () => {
    for (const channel of ['oops', 'a.b.c', 'Upper.case', 'a.Upper', 'a.b-c', '']) {
      expect(
        () => buildRegistry({ './x.ts': rawContract({ [channel]: stringToVoid }) }),
        channel,
      ).toThrow(/\.\/x\.ts: ".*" is not a channel name/)
      expect(
        () => buildRegistry({ './x.ts': rawContract({}, { [channel]: { payload: z.string() } }) }),
        channel,
      ).toThrow(/is not a channel name/)
    }
  })

  it('rejects a spec that is not made of zod schemas', () => {
    const build = (invoke: object, events: object = {}): unknown =>
      buildRegistry({ './x.ts': rawContract(invoke, events) })
    expect(() => build({ 'a.b': { request: z.string() } })).toThrow(
      /"a\.b" response must be a zod schema/,
    )
    expect(() => build({ 'a.b': { request: 'string', response: z.void() } })).toThrow(
      /"a\.b" request must be a zod schema/,
    )
    expect(() => build({ 'a.b': { request: { parse: () => 1 }, response: z.void() } })).toThrow(
      /request must be a zod schema/,
    )
    expect(() => build({ 'a.b': 5 })).toThrow(/"a\.b" must be \{ request, response \}/)
    expect(() => build({}, { 'a.b': { payload: {} } })).toThrow(
      /"a\.b" payload must be a zod schema/,
    )
    expect(() => build({}, { 'a.b': null })).toThrow(/"a\.b" must be \{ payload \}/)
  })

  it('rejects a channel that two files, or one file, declare twice', () => {
    expect(() =>
      buildRegistry({
        './a.ts': rawContract({ 'x.y': stringToVoid }),
        './b.ts': rawContract({ 'x.y': stringToVoid }),
      }),
    ).toThrow(/\.\/b\.ts: channel "x\.y" is already declared by \.\/a\.ts/)
    // An invoke channel and an event channel share one namespace of names.
    expect(() =>
      buildRegistry({
        './a.ts': rawContract({ 'x.y': stringToVoid }, { 'x.y': { payload: z.string() } }),
      }),
    ).toThrow(/channel "x\.y" is already declared by \.\/a\.ts/)
  })

  it('rejects two channels that would become the same window.keyrec key', () => {
    // `x.progress` (event) subscribes as `onProgress`, which `x.onProgress` (invoke) already is.
    expect(() =>
      buildRegistry({
        './a.ts': rawContract(
          { 'x.onProgress': stringToVoid },
          { 'x.progress': { payload: z.number() } },
        ),
      }),
    ).toThrow(/would expose window\.keyrec\.x\.onProgress/)
  })
})

describe('checkSamples', () => {
  const channelSpec = { 'a.b': stringToVoid }
  const check = (samples: unknown, invoke: object = channelSpec, events: object = {}): string[] =>
    checkSamples({ './a.ts': { contract: rawContract(invoke, events), samples } }).map(
      (problem) => `${problem.channel}:${problem.problem}`,
    )

  it('finds nothing wrong with the fixture domains', () => {
    expect(checkSamples(fixtureModules)).toEqual([])
  })

  it('accepts samples that exercise a channel both ways', () => {
    expect(check({ 'a.b': { valid: ['x'], invalid: [1, null] } })).toEqual([])
  })

  it('reports a missing samples export, and a channel without samples', () => {
    expect(checkSamples({ './a.ts': { contract: rawContract(channelSpec) } })).toEqual([
      expect.objectContaining({ domain: 'a', channel: '*', problem: 'missing-samples-export' }),
    ])
    expect(check({})).toEqual(['a.b:missing-channel-samples'])
    expect(check(undefined)).toEqual(['*:missing-samples-export'])
  })

  it('reports samples for a channel that does not exist', () => {
    expect(
      check({ 'a.b': { valid: ['x'], invalid: [1] }, 'a.z': { valid: [1], invalid: [2] } }),
    ).toEqual(['a.z:unknown-channel'])
  })

  it('reports entries that are not { valid: [], invalid: [] }', () => {
    for (const entry of [
      5,
      null,
      [],
      { valid: 'x', invalid: [1] },
      { valid: ['x'] },
      { invalid: [1] },
    ]) {
      expect(check({ 'a.b': entry }), JSON.stringify(entry)).toEqual(['a.b:malformed-samples'])
    }
  })

  it('reports an empty valid list and an empty invalid list', () => {
    expect(check({ 'a.b': { valid: [], invalid: [1] } })).toEqual(['a.b:no-valid-sample'])
    expect(check({ 'a.b': { valid: ['x'], invalid: [] } })).toEqual(['a.b:no-invalid-sample'])
    expect(check({ 'a.b': { valid: [], invalid: [] } })).toEqual([
      'a.b:no-valid-sample',
      'a.b:no-invalid-sample',
    ])
  })

  it('reports a valid sample the schema rejects, and an invalid one it accepts', () => {
    const problems = checkSamples({
      './a.ts': {
        contract: rawContract(channelSpec),
        samples: { 'a.b': { valid: ['x', 7], invalid: [1, 'fine'] } },
      },
    })
    expect(problems).toEqual([
      expect.objectContaining({
        channel: 'a.b',
        problem: 'valid-sample-rejected',
        detail: expect.stringMatching(/^valid\[1\]: \(root\): /) as unknown,
      }),
      expect.objectContaining({
        channel: 'a.b',
        problem: 'invalid-sample-accepted',
        detail: 'invalid[1] passes the schema',
      }),
    ])
  })

  it('checks event channels against their payload schema', () => {
    const events = { 'a.tick': { payload: z.number().int() } }
    expect(check({ 'a.tick': { valid: [1, 2], invalid: [1.5, 'x'] } }, {}, events)).toEqual([])
    expect(check({ 'a.tick': { valid: [1.5], invalid: [2] } }, {}, events)).toEqual([
      'a.tick:valid-sample-rejected',
      'a.tick:invalid-sample-accepted',
    ])
    expect(check({}, {}, events)).toEqual(['a.tick:missing-channel-samples'])
  })

  it('throws, as buildRegistry does, when a contract cannot be built at all', () => {
    expect(() => checkSamples({ './a.ts': { contract: {} } })).toThrow(/defineContract/)
    expect(() => checkSamples({ './a.ts': 5 })).toThrow(/defineContract/)
  })
})

describe('the real domain files in src/shared/ipc', () => {
  const modules = import.meta.glob<unknown>(
    [
      '../../../src/shared/ipc/*.ts',
      '!../../../src/shared/ipc/index.ts',
      '!../../../src/shared/ipc/core.ts',
      '!../../../src/shared/ipc/*.{test,spec}.ts',
      '!../../../src/shared/ipc/*.d.ts',
    ],
    { eager: true },
  )
  const directory = fileURLToPath(new URL('../../../src/shared/ipc/', import.meta.url))
  const domainFiles = readdirSync(directory).filter(
    (file) =>
      file.endsWith('.ts') &&
      !['index.ts', 'core.ts'].includes(file) &&
      !/\.(test|spec|d)\.ts$/.test(file),
  )

  it('are all in the registry, and nothing else is', () => {
    expect([...realRegistry.domains.keys()].sort()).toEqual(
      domainFiles.map((file) => file.slice(0, -'.ts'.length)).sort(),
    )
    expect(Object.keys(modules).length).toBe(domainFiles.length)
  })

  it('export samples that exercise every channel (the contract-suite hook)', () => {
    expect(checkSamples(modules)).toEqual([])
  })

  it('add themselves to IpcContracts under their file name, so that KeyrecApi covers them', () => {
    for (const file of domainFiles) {
      const name = file.slice(0, -'.ts'.length)
      const text = readFileSync(join(directory, file), 'utf8')
      const key = name.includes('-') ? `['"]${name}['"]` : `['"]?${name}['"]?`
      expect(
        text,
        `${file} must contain: declare module './core' { interface IpcContracts { ${name}: typeof contract } }`,
      ).toMatch(
        new RegExp(
          `declare module '\\./core'[\\s\\S]*interface IpcContracts[\\s\\S]*${key}\\s*:\\s*typeof contract`,
        ),
      )
    }
  })
})

// ---------------------------------------------------------------------------------------------
// Types. These assertions are checked by `npm run typecheck`; at run time they do nothing.
// ---------------------------------------------------------------------------------------------

type Demo = typeof demo
type MediaTools = typeof mediaTools
// What `z.void()` is in a type. (`void` may only be written as a return type, so this is how.)
type Nothing = ReturnType<() => void>

describe('types derived from the contracts', () => {
  it('reach a real domain file through its declaration merging into IpcContracts', () => {
    // src/shared/ipc/log.ts (ARCH-20) is the first real domain. Nothing in core.ts or index.ts
    // names it: it joined `IpcContracts` by itself, so `KeyrecApi` and the typed `emit` know it.
    expectTypeOf<KeyrecApi>().toHaveProperty('log')
    expectTypeOf<KeyrecApi['log']>().toHaveProperty('rendererError')
    expectTypeOf<KeyrecApi['log']['rendererError']>().returns.toEqualTypeOf<Promise<Nothing>>()
    expectTypeOf<KeyrecApi['log']['rendererError']>().parameter(0).toHaveProperty('kind')
    expectTypeOf<'log.rendererError'>().toExtend<InvokeChannelName>()
    expect(realRegistry.invoke.has('log.rendererError')).toBe(true)
  })

  it('give the renderer a typed window.keyrec', () => {
    type Api = KeyrecApi<Demo | MediaTools>

    expectTypeOf<keyof Api>().toEqualTypeOf<'demo' | 'media' | 'tools'>()
    expectTypeOf<keyof Api['demo']>().toEqualTypeOf<
      'echo' | 'ping' | 'run' | 'onTick' | 'onReset'
    >()
    expectTypeOf<keyof Api['media']>().toEqualTypeOf<'list' | 'onProgress'>()
    expectTypeOf<keyof Api['tools']>().toEqualTypeOf<'version'>()

    expectTypeOf<Api['demo']['echo']>().toBeCallableWith({ text: 'x' })
    expectTypeOf<Api['demo']['echo']>().parameters.toEqualTypeOf<[payload: { text: string }]>()
    expectTypeOf<Api['demo']['echo']>().returns.toEqualTypeOf<
      Promise<{ text: string; length: number }>
    >()
    // A void request takes no argument.
    expectTypeOf<Api['demo']['ping']>().toBeCallableWith()
    expectTypeOf<Api['demo']['ping']>().returns.toEqualTypeOf<Promise<void>>()
    expectTypeOf<Api['tools']['version']>().returns.toEqualTypeOf<Promise<string>>()
    // An event is subscribed to with a listener and unsubscribed with the returned function.
    expectTypeOf<Api['demo']['onTick']>().toEqualTypeOf<
      (listener: (payload: { n: number }) => void) => () => void
    >()
    expectTypeOf<Api['media']['onProgress']>().toEqualTypeOf<
      (listener: (payload: number) => void) => () => void
    >()
    expectTypeOf<Api['demo']['onReset']>().toEqualTypeOf<
      (listener: (payload: Nothing) => void) => () => void
    >()
  })

  it('give each channel its input and output types', () => {
    expectTypeOf<InvokeInput<'demo.echo', Demo>>().toEqualTypeOf<{ text: string }>()
    expectTypeOf<InvokeInput<'demo.ping', Demo>>().toEqualTypeOf<Nothing>()
    expectTypeOf<InvokeOutput<'demo.echo', Demo>>().toEqualTypeOf<{
      text: string
      length: number
    }>()
    expectTypeOf<InvokeOutput<'media.list', MediaTools>>().toEqualTypeOf<string[]>()
    expectTypeOf<EventInput<'demo.tick', Demo>>().toEqualTypeOf<{ n: number }>()
    expectTypeOf<EventOutput<'media.progress', MediaTools>>().toEqualTypeOf<number>()
    // Looking a channel up in another contract finds nothing.
    expectTypeOf<InvokeInput<'media.list', Demo>>().toEqualTypeOf<never>()
  })

  it('type the handlers: parsed payload in, response input out', () => {
    type Handlers = HandlerMap<Demo>
    expectTypeOf<keyof Handlers>().toEqualTypeOf<'demo.echo' | 'demo.ping' | 'demo.run'>()
    expectTypeOf<Handlers['demo.echo']>().parameters.toEqualTypeOf<
      [payload: { text: string }, context: HandlerContext]
    >()
    expectTypeOf<Handlers['demo.echo']>().returns.toEqualTypeOf<
      { text: string; length: number } | Promise<{ text: string; length: number }>
    >()
    expectTypeOf<Handlers['demo.run']>().parameter(0).toEqualTypeOf<{
      mode: 'ok' | 'plain' | 'coded' | 'unregistered' | 'ipc' | 'string' | 'bad-response'
    }>()
  })

  it('use the input type where a schema transforms and the output type where it parses', () => {
    const contract = defineContract({
      invoke: {
        'a.count': {
          request: z.object({ n: z.string().transform((value) => value.length) }),
          response: z.object({ at: z.string().default('now') }),
        },
      },
    })
    type C = typeof contract
    expect(Object.keys(contract.invoke)).toEqual(['a.count'])
    // The caller sends the input shape, the handler receives the parsed one.
    expectTypeOf<InvokeInput<'a.count', C>>().toEqualTypeOf<{ n: string }>()
    expectTypeOf<HandlerMap<C>['a.count']>().parameter(0).toEqualTypeOf<{ n: number }>()
    // The handler may leave the defaulted key out, the caller always gets it.
    expectTypeOf<HandlerMap<C>['a.count']>().returns.toEqualTypeOf<
      { at?: string | undefined } | Promise<{ at?: string | undefined }>
    >()
    expectTypeOf<InvokeOutput<'a.count', C>>().toEqualTypeOf<{ at: string }>()
  })
})
