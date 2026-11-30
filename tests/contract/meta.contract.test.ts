import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

// See the same two lines in ipc.contract.test.ts for why.
vi.hoisted(() => {
  process.env.ELECTRON_OVERRIDE_DIST_PATH ??= process.cwd()
})
vi.mock('electron', async () => (await import('./helpers/electron')).electronModule)

import { APP_ORIGIN } from '../../src/main/security/protocol'
import { createKeyrecBridge } from '../../src/preload/bridge'
import { KeyrecError } from '../../src/shared/errors'
import {
  buildRegistry,
  defineContract,
  defineSamples,
  IpcError,
  type HandlerSet,
} from '../../src/shared/ipc/core'
import { collectFakes, defineDomainFake } from './helpers/domain-fake'
import {
  checkEvents,
  checkRouting,
  expectedEvents,
  expectedRouting,
} from './helpers/dynamic-checks'
import { electronFake, electronModule, resetElectronFake } from './helpers/electron'
import {
  DEMO_FILE,
  demoContract,
  demoHandlerFiles,
  demoHandlers,
  demoInput,
  demoModules,
  demoSamples,
  demoSamplesWith,
  handlersOf,
  placeholderHandlers,
  quietFake,
} from './helpers/fixtures'
import {
  APP_URL,
  FakeIpcMain,
  FakeIpcRenderer,
  FOREIGN_FRAMES,
  FOREIGN_WINDOW_URL,
  startHarness,
} from './helpers/harness'
import { describeProblems, ofCheck, preview } from './helpers/problems'
import {
  checkHandlers,
  checkKeyTree,
  checkSampleExports,
  checkSchemas,
  keyTreeOf,
} from './helpers/static-checks'

// The tests of the IPC contract suite itself (TEST-05). A suite that has never failed has not been
// shown to work, so each check of ipc.contract.test.ts is run here on a fixture domain (helpers/
// fixtures.ts) with ONE defect put in, and must report exactly that defect. The correct domain comes
// first, as the control: it passes every check, so a defect test that fails has found the defect and
// not something that was wrong from the start.

const registry = buildRegistry({ [DEMO_FILE]: demoContract })

/** `window.keyrec` as the real bridge builds it for the `demo` contract. */
function demoBridge(): {
  bridge: Record<string, Record<string, unknown>>
  renderer: FakeIpcRenderer
} {
  const renderer = new FakeIpcRenderer(new FakeIpcMain())
  const bridge = createKeyrecBridge(registry, renderer) as unknown as Record<
    string,
    Record<string, unknown>
  >
  return { bridge, renderer }
}

describe('a correct domain', () => {
  it('passes every check, and the stats show that every sample was run', async () => {
    const input = demoInput({ fake: quietFake })

    expect(checkSchemas(input.modules)).toEqual([])
    expect(checkSampleExports(input.modules)).toEqual([])
    expect(await checkHandlers(input.modules, input.handlerFiles)).toEqual([])
    expect(checkKeyTree(registry, demoBridge().bridge)).toEqual([])

    const routing = await checkRouting(input, 'demo')
    expect(routing.problems).toEqual([])
    // Two channels: 3 valid and 7 invalid samples, and each channel is called from every foreign frame
    // with its first valid and its first invalid sample.
    expect(routing.stats).toEqual({
      scenarios: 1,
      channels: 2,
      valid: 3,
      invalid: 7,
      foreign: 2 * FOREIGN_FRAMES.length * 2,
      tolerated: 0,
    })
    const { tolerated, ...ran } = routing.stats
    expect(tolerated).toBe(0)
    expect(ran).toEqual(expectedRouting(input, 'demo'))

    const events = await checkEvents(input, 'demo')
    expect(events.problems).toEqual([])
    expect(events.stats).toEqual({ channels: 1, valid: 2, invalid: 3 })
    expect(events.stats).toEqual(expectedEvents(input, 'demo'))
  })

  it('has the key tree that the naming rules give: a method per invoke channel, on<Name> per event', () => {
    expect(keyTreeOf(demoBridge().bridge)).toEqual({ demo: ['echo', 'onTick', 'ping'] })
  })
})

describe('check 1, schemas', () => {
  it('reports a request that is not a zod schema, and an answer or a payload', () => {
    const contract = {
      kind: 'ipc-contract',
      invoke: {
        'demo.echo': { request: { parse: () => 1 }, response: z.string() },
        'demo.ping': { request: z.void(), response: 'void' },
      },
      events: { 'demo.tick': { payload: null } },
    }

    expect(describeProblems(checkSchemas(demoModules({ contract })))).toEqual([
      '[schemas] demo demo.echo: request is not a zod schema',
      '[schemas] demo demo.ping: response is not a zod schema',
      '[schemas] demo demo.tick: payload is not a zod schema',
    ])
  })

  it('reports a domain file that exports no contract', () => {
    expect(
      describeProblems(checkSchemas(demoModules({ contract: { invoke: {}, events: {} } }))),
    ).toEqual(['[schemas] demo *: export `contract` from defineContract({ invoke?, events? })'])
    expect(describeProblems(checkSchemas({ [DEMO_FILE]: {} }))).toHaveLength(1)
  })

  it('reports what makes the registry impossible to build: a channel two files declare', () => {
    const modules = {
      './a.ts': {
        contract: defineContract({ invoke: { 'x.y': { request: z.void(), response: z.void() } } }),
      },
      './b.ts': {
        contract: defineContract({ invoke: { 'x.y': { request: z.void(), response: z.void() } } }),
      },
    }

    expect(describeProblems(checkSchemas(modules))).toEqual([
      '[schemas] * *: ./b.ts: channel "x.y" is already declared by ./a.ts',
    ])
    // The checks that need the registry say that they could not run, instead of throwing.
    expect(describeProblems(checkSampleExports(modules))).toEqual([
      expect.stringContaining('[samples] * *: not checked, the contracts cannot be built'),
    ])
  })
})

describe('check 2, samples', () => {
  it('a domain without invalid samples fails the suite', () => {
    const samples = demoSamplesWith('demo.echo', { valid: [{ text: 'hello' }], invalid: [] })

    expect(describeProblems(checkSampleExports(demoModules({ samples })))).toEqual([
      '[samples] demo demo.echo: no-invalid-sample: add a payload it rejects',
    ])
  })

  it('reports a channel with no valid sample', () => {
    const samples = demoSamplesWith('demo.ping', { valid: [], invalid: [1] })

    expect(describeProblems(checkSampleExports(demoModules({ samples })))).toEqual([
      '[samples] demo demo.ping: no-valid-sample: add a payload it accepts',
    ])
  })

  it('reports a missing samples export, a channel without samples, and samples for no channel', () => {
    expect(describeProblems(checkSampleExports(demoModules({ samples: undefined })))).toEqual([
      '[samples] demo *: missing-samples-export: export `samples` from defineSamples(contract, { ... })',
    ])

    const withoutTick = Object.fromEntries(
      Object.entries(demoSamples).filter(([channel]) => channel !== 'demo.tick'),
    )
    expect(describeProblems(checkSampleExports(demoModules({ samples: withoutTick })))).toEqual([
      '[samples] demo demo.tick: missing-channel-samples: add { valid: [...], invalid: [...] }',
    ])

    expect(
      describeProblems(
        checkSampleExports(
          demoModules({ samples: demoSamplesWith('demo.nope', { valid: [1], invalid: [2] }) }),
        ),
      ),
    ).toEqual(['[samples] demo demo.nope: unknown-channel: no such channel in the contract'])
  })

  it('reports a valid sample that the schema rejects, and an invalid one that it accepts', () => {
    const samples = demoSamplesWith('demo.echo', {
      valid: [{ text: 'fine' }, { text: '' }],
      invalid: [{ text: 'this passes' }],
    })

    expect(describeProblems(checkSampleExports(demoModules({ samples })))).toEqual([
      expect.stringMatching(
        /^\[samples\] demo demo\.echo: valid-sample-rejected: valid\[1\]: text: /,
      ),
      '[samples] demo demo.echo: invalid-sample-accepted: invalid[0] passes the schema',
    ])
  })

  it('holds the samples of an event channel to its payload, which is the payload alone', () => {
    // Not `[event, payload]`, the pair that Electron's own listener gets: a listener of window.keyrec
    // receives the payload and nothing else, so that is what a sample is.
    const pair = demoSamplesWith('demo.tick', {
      valid: [[{ sender: 'ipcRenderer' }, { n: 1 }]],
      invalid: [{ n: 1.5 }],
    })

    expect(describeProblems(checkSampleExports(demoModules({ samples: pair })))).toEqual([
      expect.stringMatching(/^\[samples\] demo demo\.tick: valid-sample-rejected: valid\[0\]/),
    ])
  })

  it('reports an entry that is not { valid: [], invalid: [] }', () => {
    expect(
      describeProblems(
        checkSampleExports(demoModules({ samples: demoSamplesWith('demo.ping', 7) })),
      ),
    ).toEqual([
      '[samples] demo demo.ping: malformed-samples: expected { valid: unknown[], invalid: unknown[] }',
    ])
  })
})

describe('check 3, handlers', () => {
  it('a domain without a handler fails the suite', async () => {
    const withoutHandler: HandlerSet = {
      kind: 'ipc-handlers',
      handlers: { 'demo.echo': demoHandlers.handlers['demo.echo'] as never },
    }

    expect(
      describeProblems(await checkHandlers(demoModules(), demoHandlerFiles(withoutHandler))),
    ).toEqual([
      '[handlers] demo demo.ping: has no handler: add it to src/main/ipc/handlers/demo.ts',
    ])

    // No handler file at all: every invoke channel is without one, and the event channel needs none.
    expect(describeProblems(await checkHandlers(demoModules(), {}))).toEqual([
      '[handlers] demo demo.echo: has no handler: add it to src/main/ipc/handlers/demo.ts',
      '[handlers] demo demo.ping: has no handler: add it to src/main/ipc/handlers/demo.ts',
    ])
  })

  it('reports a handler file that has no contract', async () => {
    const files = {
      ...demoHandlerFiles(),
      './handlers/ghost.ts': () => Promise.resolve({ default: demoHandlers }),
    }

    expect(describeProblems(await checkHandlers(demoModules(), files))).toEqual([
      '[handlers] ghost *: ./handlers/ghost.ts has no contract: src/shared/ipc/ghost.ts is missing',
    ])
  })

  it('reports a handler for a channel that the contract does not declare, or that is an event', async () => {
    const extra: HandlerSet = {
      kind: 'ipc-handlers',
      handlers: {
        ...demoHandlers.handlers,
        'demo.nope': () => undefined,
        'demo.tick': () => undefined,
      },
    }

    expect(describeProblems(await checkHandlers(demoModules(), demoHandlerFiles(extra)))).toEqual([
      '[handlers] demo demo.nope: has a handler, but the contract does not declare it',
      '[handlers] demo demo.tick: has a handler, but it is an event channel',
    ])
  })

  it('reports a default export that is not defineHandlers(...), a handler that is not a function, and a module that fails to load', async () => {
    expect(
      describeProblems(
        await checkHandlers(demoModules(), demoHandlerFiles({ 'demo.echo': () => 1 })),
      ),
    ).toEqual([
      '[handlers] demo *: the default export must be defineHandlers(contract, { ... })',
      '[handlers] demo demo.echo: has no handler: add it to src/main/ipc/handlers/demo.ts',
      '[handlers] demo demo.ping: has no handler: add it to src/main/ipc/handlers/demo.ts',
    ])

    const notAFunction: HandlerSet = {
      kind: 'ipc-handlers',
      handlers: { ...demoHandlers.handlers, 'demo.ping': 'later' as never },
    }
    expect(
      describeProblems(await checkHandlers(demoModules(), demoHandlerFiles(notAFunction))),
    ).toEqual([
      '[handlers] demo demo.ping: the handler is not a function',
      '[handlers] demo demo.ping: has no handler: add it to src/main/ipc/handlers/demo.ts',
    ])

    const broken = {
      './handlers/demo.ts': () => Promise.reject(new Error('Cannot find module ./service')),
    }
    expect(describeProblems(await checkHandlers(demoModules(), broken))).toEqual([
      '[handlers] demo *: the handler module failed to load: Cannot find module ./service',
      '[handlers] demo demo.echo: has no handler: add it to src/main/ipc/handlers/demo.ts',
      '[handlers] demo demo.ping: has no handler: add it to src/main/ipc/handlers/demo.ts',
    ])
  })
})

describe('check 4, the key tree of window.keyrec', () => {
  it('a bridge with an extra key fails the suite', () => {
    const { bridge } = demoBridge()

    // A key in a namespace of the contract that no channel makes.
    const extraKey = { ...bridge, demo: { ...bridge['demo'], debug: () => undefined } }
    expect(describeProblems(checkKeyTree(registry, extraKey))).toEqual([
      '[key-tree] demo demo.debug: is exposed, but no channel of the contract makes it',
    ])

    // A namespace that no domain has: the `platform` that the ARCH-02 stub exposed.
    expect(describeProblems(checkKeyTree(registry, { ...bridge, platform: 'win32' }))).toEqual([
      '[key-tree] * platform: window.keyrec exposes it, but no contract has this namespace',
    ])
  })

  it('reports a key that is missing, a namespace that is missing, and a member that is not a function', () => {
    const { bridge } = demoBridge()
    const rest = Object.fromEntries(
      Object.entries(bridge['demo'] ?? {}).filter(([key]) => key !== 'echo'),
    )

    expect(describeProblems(checkKeyTree(registry, { demo: rest }))).toEqual([
      '[key-tree] demo demo.echo: is missing from window.keyrec',
    ])
    expect(describeProblems(checkKeyTree(registry, {}))).toEqual([
      '[key-tree] demo demo: is missing from window.keyrec',
    ])
    expect(
      describeProblems(
        checkKeyTree(registry, { demo: { ...bridge['demo'], ping: 'not a function' } }),
      ),
    ).toEqual(['[key-tree] demo demo.ping: is not a function'])
    expect(describeProblems(checkKeyTree(registry, 'window.keyrec'))).toEqual([
      '[key-tree] * window.keyrec: is not an object',
    ])
  })

  it('reports ipcRenderer, or one of its methods, reachable from the bridge', () => {
    const { bridge, renderer } = demoBridge()
    const leaked = { ...bridge, demo: { ...bridge['demo'], echo: renderer.invoke } }

    // Cloned into the bridge as `echo`, so it is the key tree that stays right and the secret that is found.
    expect(describeProblems(checkKeyTree(registry, leaked, [renderer.invoke]))).toEqual([
      '[key-tree] * window.keyrec: ipcRenderer (or one of its methods) is reachable from it',
    ])
    expect(checkKeyTree(registry, bridge, [renderer, renderer.invoke])).toEqual([])
  })

  it('reports a symbol key', () => {
    const { bridge } = demoBridge()

    expect(describeProblems(checkKeyTree(registry, { ...bridge, [Symbol('hidden')]: 1 }))).toEqual([
      '[key-tree] * window.keyrec: has a symbol key',
    ])
  })
})

describe('check 5, a call from a frame that is not an app page', () => {
  it('is refused with IPC_E_SENDER and logged, for a valid and an invalid payload, from every foreign frame', async () => {
    const { problems, stats } = await checkRouting(demoInput(), 'demo')

    expect(ofCheck(problems, 'sender')).toEqual([])
    expect(stats.foreign).toBe(2 * FOREIGN_FRAMES.length * 2)
  })

  it('reports a router that trusts a foreign page', async () => {
    // The router is the real one, so the defect is given to it as the origins it trusts: the frame of
    // a page at https://evil.test is then one of its own.
    const { problems } = await checkRouting(
      demoInput({ trustedOrigins: [APP_ORIGIN, 'https://evil.test'] }),
      'demo',
    )

    const sender = ofCheck(problems, 'sender')
    expect(sender.length).toBeGreaterThan(0)
    // Only that frame, on both channels, and the other seven frames are still refused.
    expect(sender.every((item) => item.detail.includes('from https://evil.test/page'))).toBe(true)
    expect(new Set(sender.map((item) => item.channel))).toEqual(new Set(['demo.echo', 'demo.ping']))
    expect(describeProblems(sender)).toContain(
      '[sender] demo demo.echo: a call with a valid payload from https://evil.test/page was answered, not IPC_E_SENDER',
    )
    expect(describeProblems(sender)).toContain(
      '[sender] demo demo.echo: a call with a valid payload from https://evil.test/page reached the handler',
    )
    expect(describeProblems(sender)).toContain(
      '[sender] demo demo.echo: a call with a valid payload from https://evil.test/page was not logged as IPC_E_SENDER',
    )
    // The checks of the app's own page are not touched by it.
    expect(ofCheck(problems, 'payload', 'response')).toEqual([])
  })

  it('names the frames it plays: not the app, near the app, a frame that is gone', () => {
    expect(FOREIGN_FRAMES).toContain(null)
    expect(FOREIGN_FRAMES).toContain('app://keyrec.evil.test/index.html')
    expect(FOREIGN_FRAMES).not.toContain(APP_URL)
    for (const frame of FOREIGN_FRAMES) {
      expect(frame === null || !frame.startsWith(`${APP_ORIGIN}/`)).toBe(true)
    }
  })
})

describe('the refusal of an invalid payload', () => {
  it('reports a schema that lets an invalid sample through to the handler', async () => {
    // `ping` takes anything, so the sample that the domain calls invalid reaches the handler.
    const contract = defineContract({
      invoke: {
        'demo.echo': demoContract.invoke['demo.echo'],
        'demo.ping': { request: z.unknown(), response: z.void() },
      },
      events: demoContract.events,
    })
    const samples = demoSamplesWith('demo.ping', { valid: [undefined], invalid: [1] })

    const { problems } = await checkRouting(
      demoInput({ modules: demoModules({ contract, samples }) }),
      'demo',
    )

    expect(describeProblems(ofCheck(problems, 'payload'))).toEqual([
      '[payload] demo demo.ping: invalid[0] 1 was answered, not IPC_E_PAYLOAD',
      '[payload] demo demo.ping: invalid[0] 1 reached the handler',
      '[payload] demo demo.ping: invalid[0] 1 was not logged as IPC_E_PAYLOAD',
    ])
    // The same sample is also reported where it belongs, by the samples check.
    expect(describeProblems(checkSampleExports(demoModules({ contract, samples })))).toEqual([
      '[samples] demo demo.ping: invalid-sample-accepted: invalid[0] passes the schema',
    ])
  })
})

describe('check 6, the response of a handler', () => {
  it('reports an answer that fails the response schema', async () => {
    const handlers = handlersOf(({ text }) => ({ text, length: 'long' }))

    const { problems } = await checkRouting(demoInput({ handlers }), 'demo')

    expect(describeProblems(ofCheck(problems, 'response'))).toEqual([
      expect.stringMatching(
        /^\[response\] demo demo\.echo: valid\[0\] \{ text: 'hello' \} was refused with IPC_E_RESPONSE: the answer fails the response schema \(.*length.*\)$/,
      ),
      expect.stringMatching(
        /^\[response\] demo demo\.echo: valid\[1\] .* was refused with IPC_E_RESPONSE/,
      ),
    ])
  })

  it('reports a handler that throws, and says that a service is probably not faked', async () => {
    const handlers = handlersOf(
      ({ text }) => ({ text, length: text.length }),
      () => {
        throw new Error('The library is not open')
      },
    )

    const { problems } = await checkRouting(demoInput({ handlers }), 'demo')

    expect(describeProblems(ofCheck(problems, 'response'))).toEqual([
      '[response] demo demo.ping: valid[0] undefined was refused with IPC_E_HANDLER: it threw "The library is not open". A service the handler uses is probably not faked: add a scenario to tests/contract/helpers/fakes/<domain>.ts',
    ])
  })

  it('reports a valid sample that a handler refuses with a code, unless the fake says the contract allows it', async () => {
    const handlers = handlersOf(
      ({ text }) => ({ text, length: text.length }),
      () => {
        throw new KeyrecError('STO_E_FILE_MISSING')
      },
    )

    const refused = await checkRouting(demoInput({ handlers }), 'demo')
    expect(describeProblems(ofCheck(refused.problems, 'response'))).toEqual([
      '[response] demo demo.ping: valid[0] undefined was refused with STO_E_FILE_MISSING',
    ])

    const declared = await checkRouting(
      demoInput({
        handlers,
        fake: defineDomainFake({
          scenarios: [
            {
              name: 'the recording is not there',
              setup: () => undefined,
              expectedErrors: { 'demo.ping': ['STO_E_FILE_MISSING'] },
            },
          ],
        }),
      }),
      'demo',
    )
    expect(declared.problems).toEqual([])
    expect(declared.stats.tolerated).toBe(1)
  })

  it('accepts an expected code only in the scenario that declares it', async () => {
    const handlers = handlersOf(
      ({ text }) => ({ text, length: text.length }),
      () => {
        throw new KeyrecError('STO_E_FILE_MISSING')
      },
    )
    const fake = defineDomainFake({
      scenarios: [
        {
          name: 'the recording is not there',
          setup: () => undefined,
          expectedErrors: { 'demo.ping': ['STO_E_FILE_MISSING'] },
        },
        { name: 'the recording is there', setup: () => undefined },
      ],
    })

    const { problems, stats } = await checkRouting(demoInput({ handlers, fake }), 'demo')

    expect(describeProblems(problems)).toEqual([
      '[response] demo demo.ping: (the recording is there) valid[0] undefined was refused with STO_E_FILE_MISSING',
    ])
    expect(stats.tolerated).toBe(1)
  })

  it('reports a handler that never answers, instead of waiting for the timeout of the test', async () => {
    const handlers = handlersOf(
      ({ text }) => ({ text, length: text.length }),
      () => new Promise(() => undefined),
    )

    const { problems } = await checkRouting(demoInput({ handlers, callTimeoutMs: 20 }), 'demo')

    expect(describeProblems(ofCheck(problems, 'response'))).toEqual([
      '[response] demo demo.ping: valid[0] undefined was refused with demo.ping did not answer within 20 ms',
    ])
  })

  it('reports an answer that was given by something other than the handler of the domain', async () => {
    // A handler file for the domain that has no handler for `ping` leaves the router answering
    // IPC_E_NO_HANDLER, which is a problem of its own (below) and not an answer.
    const partial: HandlerSet = {
      kind: 'ipc-handlers',
      handlers: { 'demo.echo': demoHandlers.handlers['demo.echo'] as never },
    }

    const { problems } = await checkRouting(demoInput({ handlers: partial }), 'demo')

    expect(describeProblems(ofCheck(problems, 'response'))).toEqual([
      '[response] demo demo.ping: valid[0] undefined was refused with IPC_E_NO_HANDLER. If the handler is a placeholder, say so with `notImplemented` in tests/contract/helpers/fakes/<domain>.ts',
    ])
  })
})

describe('a contract that lands before its handlers (IPC_E_NO_HANDLER)', () => {
  const placeholder = defineDomainFake({
    scenarios: quietFake.scenarios,
    notImplemented: { until: 'DEMO-10' },
  })

  it('is a problem for a domain that has not said so', async () => {
    const { problems } = await checkRouting(demoInput({ handlers: placeholderHandlers }), 'demo')

    expect(problems.map((item) => `${item.check} ${item.channel}`)).toEqual([
      'response demo.echo',
      'response demo.echo',
      'response demo.ping',
    ])
    expect(problems.every((item) => item.detail.includes('IPC_E_NO_HANDLER'))).toBe(true)
  })

  it('is accepted for a domain whose fake says it is not implemented, and counted', async () => {
    const { problems, stats } = await checkRouting(
      demoInput({ handlers: placeholderHandlers, fake: placeholder }),
      'demo',
    )

    expect(problems).toEqual([])
    expect(stats.tolerated).toBe(3)
  })

  it('does not let the payload or the sender checks off: they run before the placeholder is reached', async () => {
    const { problems, stats } = await checkRouting(
      demoInput({ handlers: placeholderHandlers, fake: placeholder }),
      'demo',
    )

    expect(problems).toEqual([])
    expect(stats.invalid).toBe(7)
    expect(stats.foreign).toBe(2 * FOREIGN_FRAMES.length * 2)
  })

  it('can be limited to the channels that are placeholders', async () => {
    const onlyEcho = defineDomainFake({
      scenarios: quietFake.scenarios,
      notImplemented: { until: 'DEMO-10', channels: ['demo.echo'] },
    })
    // `ping` has a real handler, and `echo` is still a placeholder.
    const handlers = handlersOf(placeholderHandlers.handlers['demo.echo'] as never)

    const { problems, stats } = await checkRouting(demoInput({ handlers, fake: onlyEcho }), 'demo')

    expect(problems).toEqual([])
    expect(stats.tolerated).toBe(2)
  })

  it('expires: a channel that answers while it is marked fails the suite, and says what to delete', async () => {
    const { problems } = await checkRouting(demoInput({ fake: placeholder }), 'demo')

    expect(describeProblems(problems)).toEqual([
      expect.stringContaining(
        "[response] demo demo.echo: valid[0] { text: 'hello' } was answered, so the placeholder is gone: delete `notImplemented` from tests/contract/helpers/fakes/demo.ts (it was for DEMO-10)",
      ),
      expect.stringContaining('[response] demo demo.echo: valid[1]'),
      expect.stringContaining(
        '[response] demo demo.ping: valid[0] undefined was answered, so the placeholder is gone',
      ),
    ])
  })

  it('is not a way to accept another answer than IPC_E_NO_HANDLER', async () => {
    const handlers = handlersOf(
      () => {
        throw new Error('the service is not there')
      },
      () => {
        throw new IpcError('IPC_E_NO_HANDLER', 'not yet')
      },
    )

    const { problems } = await checkRouting(demoInput({ handlers, fake: placeholder }), 'demo')

    expect(problems.map((item) => item.channel)).toEqual(['demo.echo', 'demo.echo'])
    expect(problems.every((item) => item.detail.includes('IPC_E_HANDLER'))).toBe(true)
  })
})

describe('the scenarios of a fake', () => {
  it('runs every channel under every scenario, each from a fresh setup that is torn down after it', async () => {
    const log: string[] = []
    const fake = defineDomainFake({
      scenarios: [
        {
          name: 'one',
          setup: () => {
            log.push('setup one')
            return () => {
              log.push('teardown one')
            }
          },
        },
        {
          name: 'two',
          setup: () => {
            log.push('setup two')
            return () => {
              log.push('teardown two')
            }
          },
        },
      ],
    })

    const { stats } = await checkRouting(demoInput({ fake }), 'demo')

    expect(log).toEqual([
      'setup one',
      'teardown one',
      'setup one',
      'teardown one',
      'setup two',
      'teardown two',
      'setup two',
      'teardown two',
    ])
    expect(stats.scenarios).toBe(2)
    expect(stats.channels).toBe(4)
    expect(stats.valid).toBe(6)
  })

  it('says which scenario a problem belongs to, when the domain has more than one', async () => {
    let state = 'one'
    const fake = defineDomainFake({
      scenarios: [
        {
          name: 'the service is there',
          setup: () => {
            state = 'there'
          },
        },
        {
          name: 'the service is gone',
          setup: () => {
            state = 'gone'
          },
        },
      ],
    })
    const handlers = handlersOf(({ text }) => {
      if (state === 'gone') throw new Error('the service is gone')
      return { text, length: text.length }
    })

    const { problems } = await checkRouting(demoInput({ handlers, fake }), 'demo')

    expect(problems.length).toBeGreaterThan(0)
    expect(problems.every((item) => item.detail.startsWith('(the service is gone) '))).toBe(true)
  })

  it('does not hide a scenario that cannot be set up: the suite fails', async () => {
    const fake = defineDomainFake({
      scenarios: [
        {
          name: 'broken',
          setup: () => {
            throw new Error('the memory database did not open')
          },
        },
      ],
    })

    await expect(checkRouting(demoInput({ fake }), 'demo')).rejects.toThrow(
      'the memory database did not open',
    )
  })

  it('tears a scenario down even when the channel under test fails', async () => {
    let torn = 0
    const fake = defineDomainFake({
      scenarios: [{ name: 'a', setup: () => () => void (torn += 1) }],
    })
    const handlers = handlersOf(() => {
      throw new Error('boom')
    })

    await checkRouting(demoInput({ handlers, fake }), 'demo')

    expect(torn).toBe(2)
  })

  it('collects the fake files by domain name, and refuses one that is not defineDomainFake(...)', () => {
    const fakes = collectFakes({
      './fakes/demo.ts': { default: quietFake },
      './fakes/capture-caps.ts': { default: quietFake },
    })

    expect([...fakes.keys()].sort()).toEqual(['capture-caps', 'demo'])
    expect(() => collectFakes({ './fakes/oops.ts': { default: { scenarios: [] } } })).toThrow(
      './fakes/oops.ts: the default export must be defineDomainFake({ scenarios: [...] })',
    )
    expect(() => collectFakes({ './fakes/oops.ts': {} })).toThrow(/defineDomainFake/)
    expect(() =>
      collectFakes({ './fakes/oops.ts': { default: { scenarios: [{ name: 'x' }] } } }),
    ).toThrow(/defineDomainFake/)
  })
})

describe('the events from main to a page', () => {
  it('reports a router that sends an event to a window that does not show the app', async () => {
    const input = demoInput({ trustedOrigins: [APP_ORIGIN, new URL(FOREIGN_WINDOW_URL).origin] })

    const { problems } = await checkEvents(input, 'demo')

    expect(describeProblems(problems)).toContain(
      '[events] demo demo.tick: valid[0] { n: 1 } reached 2 windows, not the one window that shows the app',
    )
    expect(describeProblems(problems)).toContain(
      '[events] demo demo.tick: valid[0] { n: 1 } was sent to a window that does not show the app',
    )
    expect(problems.every((item) => item.check === 'events')).toBe(true)
  })

  it('has no event to check in a domain that has none', async () => {
    const contract = defineContract({ invoke: { 'demo.ping': demoContract.invoke['demo.ping'] } })
    const samples = defineSamples(contract, { 'demo.ping': demoSamples['demo.ping'] })

    const report = await checkEvents(
      demoInput({ modules: demoModules({ contract, samples }) }),
      'demo',
    )

    expect(report).toEqual({ problems: [], stats: { channels: 0, valid: 0, invalid: 0 } })
  })

  it('delivers the payload alone, as a copy, to the listener of window.keyrec', async () => {
    const harness = await startHarness({ registry, handlerFiles: {} })
    try {
      const heard: unknown[][] = []
      const subscribe = harness.bridge['demo']?.['onTick']
      const unsubscribe = subscribe?.((...args: unknown[]) => heard.push(args)) as () => void
      const payload = { n: 5 }

      expect(harness.broadcast('demo.tick', payload)).toBe(1)

      expect(harness.appWindow.sent).toEqual([{ channel: 'demo.tick', args: [{ n: 5 }] }])
      expect(heard).toEqual([[{ n: 5 }]])
      // A structured clone: the page does not hold main's object.
      expect(heard[0]?.[0]).not.toBe(payload)
      expect(harness.foreignWindow.sent).toEqual([])
      unsubscribe()
      expect(harness.renderer.listenerCount('demo.tick')).toBe(0)
    } finally {
      harness.dispose()
    }
  })

  it('refuses an invalid payload without sending it, and logs IPC_E_EVENT', async () => {
    const harness = await startHarness({ registry, handlerFiles: {} })
    try {
      expect(harness.broadcast('demo.tick', { n: 1.5 })).toBe(0)

      expect(harness.appWindow.sent).toEqual([])
      expect(harness.logger.error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ code: 'IPC_E_EVENT', channel: 'demo.tick' }),
      )
    } finally {
      harness.dispose()
    }
  })
})

describe('the fakes of the suite', () => {
  it('FakeIpcRenderer sends the arguments and the answer as structured clones', async () => {
    const harness = await startHarness({ registry, handlerFiles: demoHandlerFiles() })
    try {
      const payload = { text: 'hello' }

      const answer = await harness.call('demo.echo', payload)

      expect(answer).toEqual({ text: 'hello', length: 5 })
      expect(harness.calls).toHaveLength(1)
      // The handler saw a copy, not the page's object.
      expect(harness.calls[0]?.payload).toEqual(payload)
      expect(harness.calls[0]?.payload).not.toBe(payload)
      expect(harness.calls[0]?.context).toEqual({
        channel: 'demo.echo',
        senderId: 7,
        senderUrl: APP_URL,
      })
    } finally {
      harness.dispose()
    }
  })

  it('refuses a payload that cannot cross, as Electron does', async () => {
    const harness = await startHarness({ registry, handlerFiles: demoHandlerFiles() })
    try {
      await expect(harness.call('demo.echo', { text: () => 'a function' })).rejects.toThrow(
        'demo.echo',
      )
      expect(harness.calls).toEqual([])
    } finally {
      harness.dispose()
    }
  })

  it('rejects with the message that Electron gives a failed call, which the bridge decodes', async () => {
    const harness = await startHarness({ registry, handlerFiles: demoHandlerFiles() })
    try {
      const failure: unknown = await harness
        .call('demo.echo', { text: '' })
        .catch((error: unknown) => error)

      expect(failure).toBeInstanceOf(IpcError)
      expect(failure).toMatchObject({ code: 'IPC_E_PAYLOAD' })
      // Electron's own wrapper is on what the fake renderer threw, and gone from what the page gets.
      expect((failure as Error).message).toMatch(/^IPC_E_PAYLOAD: demo\.echo: /)
    } finally {
      harness.dispose()
    }
  })

  it('fails a call for a channel that the bridge does not have', async () => {
    const harness = await startHarness({ registry, handlerFiles: demoHandlerFiles() })
    try {
      await expect(harness.call('demo.nope')).rejects.toThrow(
        'window.keyrec has no member for the channel demo.nope',
      )
    } finally {
      harness.dispose()
    }
  })

  it('FakeIpcMain refuses a second handler for a channel, as Electron does', () => {
    const main = new FakeIpcMain()
    main.handle('a.b', () => Promise.resolve(1))

    expect(() => {
      main.handle('a.b', () => Promise.resolve(2))
    }).toThrow("Attempted to register a second handler for 'a.b'")
    main.removeHandler('a.b')
    expect(main.listeners.size).toBe(0)
  })

  it('the electron fake has the members that the handlers use, and an inert stub for any other export', async () => {
    // `electron` is the fake here, through vi.mock: the same object that the domain fakes read.
    const mocked = await import('electron')

    expect(mocked.shell).toBe(electronFake.shell)
    expect(mocked.app).toBe(electronFake.app)
    expect(await mocked.shell.openPath('x')).toBe('')
    expect(mocked.app.commandLine.getSwitchValue('enable-features')).toBe('')

    // Not listed: an inert stub that answers undefined to a call and to `new`, and is not thenable.
    const Tray = electronModule['Tray'] as new (path: string) => { setToolTip(text: string): void }
    expect(Tray).toBeDefined()
    expect(() => {
      new Tray('icon.png').setToolTip('x')
    }).not.toThrow()
    expect('then' in electronModule).toBe(false)
    expect('__esModule' in electronModule).toBe(false)
    expect(preview(await Promise.resolve(electronModule)) !== '').toBe(true)
  })

  it('resetElectronFake puts every member back to its default', async () => {
    electronFake.shell.openPath.mockResolvedValue('could not open')
    electronFake.app.isPackaged = true
    electronFake.desktopCapturer.getSources.mockRejectedValue(new Error('no'))
    expect(await electronFake.shell.openPath('x')).toBe('could not open')

    resetElectronFake()

    expect(await electronFake.shell.openPath('x')).toBe('')
    expect(await electronFake.desktopCapturer.getSources({})).toEqual([])
    expect(electronFake.shell.openPath).toHaveBeenCalledTimes(1)
    expect(electronFake.app.isPackaged).toBe(false)
  })

  it('describeProblems and preview keep a message to one short line', () => {
    expect(
      describeProblems([{ check: 'samples', domain: 'a', channel: 'b.c', detail: 'x' }]),
    ).toEqual(['[samples] a b.c: x'])
    expect(
      preview({ bytes: new Uint8Array(100), text: 'x'.repeat(500), n: Number.NaN }).length,
    ).toBeLessThanOrEqual(140)
    expect(preview(undefined)).toBe('undefined')
  })
})
