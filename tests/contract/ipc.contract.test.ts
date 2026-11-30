import { describe, expect, it, vi } from 'vitest'

// An import made from inside node_modules (electron-store, electron-updater) is not reached by a mock
// of `electron`, because Vitest loads those natively, and the npm package of Electron downloads its
// binary when it is missing. With ELECTRON_OVERRIDE_DIST_PATH set it answers a path and downloads
// nothing. `vi.hoisted` runs before the imports below, as the settings integration test does.
vi.hoisted(() => {
  process.env.ELECTRON_OVERRIDE_DIST_PATH ??= process.cwd()
})

// Always mock electron in unit tests: an unmocked import tries to download the binary. The factory
// imports the fake itself because `vi.mock` is hoisted above the imports of this file.
vi.mock('electron', async () => (await import('./helpers/electron')).electronModule)

import { startIpcRouter } from '../../src/main/ipc/router'
import { APP_ORIGIN } from '../../src/main/security/protocol'
import { createKeyrecBridge } from '../../src/preload/bridge'
import { registry as appRegistry } from '../../src/shared/ipc'
import { domainNameOfFile, expectedApiKeys } from '../../src/shared/ipc/core'
import { collectFakes } from './helpers/domain-fake'
import {
  checkEvents,
  checkRouting,
  expectedEvents,
  expectedRouting,
  type EventReport,
  type RoutingReport,
  type SuiteInput,
} from './helpers/dynamic-checks'
import { FakeIpcMain, FakeIpcRenderer } from './helpers/harness'
import { describeProblems, ofCheck, type Problem } from './helpers/problems'
import {
  checkHandlers,
  checkKeyTree,
  checkSampleExports,
  checkSchemas,
  keyTreeOf,
  tryBuildRegistry,
} from './helpers/static-checks'

// The IPC contract suite (TEST-05, docs/plan/05-test-strategy.md section 6). It finds every domain by
// the same glob as the registry and the router (src/shared/ipc/*.ts and src/main/ipc/handlers/*.ts),
// so a new domain is tested the day it lands, with no edit here, and runs for each channel:
//
//   1. request and response schemas exist and are zod schemas
//   2. every `valid` sample parses and every `invalid` one fails (a channel with no invalid sample fails)
//   3. a handler exists for every invoke channel, and none exists without a contract
//   4. the preload bridge exposes exactly the contract's channels under `window.keyrec`, nothing more
//   5. the router refuses a call from a frame that is not an app page, and logs IPC_E_SENDER
//   6. the answer of the handler for a valid sample parses against the response schema
//
// plus the refusal of an invalid payload (IPC_E_PAYLOAD, before any handler) and the events. A call
// goes through the real preload bridge, the real router and the real handler file, with only
// `ipcMain`/`ipcRenderer`, Electron and the services behind the handlers faked (helpers/harness.ts).
//
// Rules for a domain, which a failing check here explains:
//
//   - `samples` (src/shared/ipc/<domain>.ts) has valid and invalid entries for every channel. For an
//     invoke channel an entry is a REQUEST; for an event channel it is the PAYLOAD ALONE, which is what
//     `emit` takes and what a listener of `window.keyrec` receives.
//   - A handler that needs a service gets a fake in tests/contract/helpers/fakes/<domain>.ts (see
//     helpers/domain-fake.ts). That file is the domain owner's: the suite finds it by a glob.
//   - A contract that lands before its handlers has placeholder handlers that throw IPC_E_NO_HANDLER
//     and a `notImplemented` marker in its fake file, which expires by itself (trx, until TRX-10).
//
// The checks are functions that return problems (helpers/*-checks.ts), and meta.contract.test.ts runs
// them on fixture domains with a defect put in on purpose, which is how this suite is shown to fail.

const modules = import.meta.glob<unknown>(
  [
    '../../src/shared/ipc/*.ts',
    '!../../src/shared/ipc/index.ts',
    '!../../src/shared/ipc/core.ts',
    '!../../src/shared/ipc/*.{test,spec}.ts',
    '!../../src/shared/ipc/*.d.ts',
  ],
  { eager: true },
)

// Lazy, as the router has them. A glob that matched a test or a declaration file would make the
// router load it as a handler, so the exclusions are the router's own.
const handlerFiles = import.meta.glob<unknown>([
  '../../src/main/ipc/handlers/*.ts',
  '!../../src/main/ipc/handlers/*.{test,spec}.ts',
  '!../../src/main/ipc/handlers/*.d.ts',
])

const fakes = collectFakes(import.meta.glob<unknown>('./helpers/fakes/*.ts', { eager: true }))

const input: SuiteInput = { modules, handlerFiles, fakes }
const domains = Object.keys(modules)
  .map((file) => domainNameOfFile(file))
  .sort()

// The static checks look at every domain at once, so they run once.
const staticProblems = {
  schemas: checkSchemas(modules),
  samples: checkSampleExports(modules),
  handlers: await checkHandlers(modules, handlerFiles),
}

// The routing and event checks run code, so each domain's run starts when a test first asks for it.
const routingRuns = new Map<string, Promise<RoutingReport>>()
const eventRuns = new Map<string, Promise<EventReport>>()

function routingOf(domain: string): Promise<RoutingReport> {
  let run = routingRuns.get(domain)
  if (run === undefined) {
    run = checkRouting(input, domain)
    routingRuns.set(domain, run)
  }
  return run
}

function eventsOf(domain: string): Promise<EventReport> {
  let run = eventRuns.get(domain)
  if (run === undefined) {
    run = checkEvents(input, domain)
    eventRuns.set(domain, run)
  }
  return run
}

const forDomain = (problems: readonly Problem[], domain: string): string[] =>
  describeProblems(problems.filter((item) => item.domain === domain))

/** What belongs to no domain of the contract: a handler file with no contract, a registry that cannot be built. */
function homeless(check: keyof typeof staticProblems): string[] {
  return describeProblems(
    ofCheck(staticProblems[check], check).filter((item) => !domains.includes(item.domain)),
  )
}

describe('the IPC contract suite', () => {
  describe('the app', () => {
    it('has a contract and samples for every file in src/shared/ipc, and the registry of the preload and the router agrees', () => {
      expect(domains.length).toBeGreaterThan(0)
      const built = tryBuildRegistry(modules)
      expect('registry' in built).toBe(true)
      if (!('registry' in built)) return

      expect([...appRegistry.domains.keys()].sort()).toEqual(domains)
      expect([...appRegistry.invoke.keys()]).toEqual([...built.registry.invoke.keys()])
      expect([...appRegistry.events.keys()]).toEqual([...built.registry.events.keys()])
      expect(appRegistry.invoke.size + appRegistry.events.size).toBeGreaterThan(0)
    })

    it('has nothing wrong that no domain owns (a contract that cannot be built, a handler file with no contract)', () => {
      expect(homeless('schemas')).toEqual([])
      expect(homeless('samples')).toEqual([])
      expect(homeless('handlers')).toEqual([])
    })

    it('keeps a fake file only for a domain that exists', () => {
      for (const name of fakes.keys()) {
        expect(domains, `tests/contract/helpers/fakes/${name}.ts has no domain`).toContain(name)
      }
    })

    it('exposes exactly the keys of the contract under window.keyrec, nothing more, and not ipcRenderer', () => {
      const main = new FakeIpcMain()
      const renderer = new FakeIpcRenderer(main)
      const bridge = createKeyrecBridge(appRegistry, renderer)

      expect(
        describeProblems(
          checkKeyTree(appRegistry, bridge, [
            main,
            renderer,
            renderer.invoke,
            renderer.on,
            renderer.once,
            renderer.emit,
            renderer.removeListener,
            renderer.removeAllListeners,
          ]),
        ),
      ).toEqual([])
      // The same, as a tree, which is what a failure reads best as.
      expect(keyTreeOf(bridge)).toEqual(expectedApiKeys(appRegistry))
      expect(Object.keys(bridge)).not.toContain('platform')
      expect(Object.keys(bridge)).not.toContain('ipcRenderer')
    })

    it('keeps the names that the Permissions view and the recording machine call, and allows more', () => {
      // docs/plan/CHANGE-REQUESTS.md, "From ARCH-14": the keys of `window.keyrec.permissions`. They are
      // the contract's, and the check above is what keeps the bridge equal to it, so this is only a pin
      // on the names that other tasks (UI-07, CAP-09) already use: renaming one is a breaking change.
      // It is not a list of everything: a new channel is not a failure here.
      const bridge = createKeyrecBridge(appRegistry, new FakeIpcRenderer(new FakeIpcMain()))

      expect(keyTreeOf(bridge)['permissions']).toEqual(
        expect.arrayContaining([
          'onChanged',
          'openSettings',
          'relaunch',
          'request',
          'startPolling',
          'status',
          'stopPolling',
        ]),
      )
    })

    it('starts the router with every domain and every handler file, and answers every invoke channel', async () => {
      const main = new FakeIpcMain()
      const logger = { warn: vi.fn(), error: vi.fn() }

      const router = await startIpcRouter({
        registry: appRegistry,
        handlerFiles,
        ipc: main,
        logger,
        trustedOrigins: [APP_ORIGIN],
        windows: () => [],
      })
      try {
        const channels = [...appRegistry.invoke.keys()]
        expect(router.channels).toEqual(channels)
        expect([...main.listeners.keys()].sort()).toEqual([...channels].sort())
        // The router warns, and names the channels, about a contract that has no handler. Nothing
        // else is logged when it starts.
        expect(logger.warn.mock.calls).toEqual([])
        expect(logger.error.mock.calls).toEqual([])
      } finally {
        router.dispose()
      }
      expect(main.listeners.size).toBe(0)
    })
  })

  describe.each(domains)('domain %s', (domain) => {
    it('has request, response and payload schemas that are zod schemas (check 1)', () => {
      expect(forDomain(staticProblems.schemas, domain)).toEqual([])
    })

    it('has valid and invalid samples for every channel, and the schemas agree with them (check 2)', () => {
      expect(forDomain(staticProblems.samples, domain)).toEqual([])
    })

    it('has a handler for every invoke channel, and none without a contract (check 3)', () => {
      expect(forDomain(staticProblems.handlers, domain)).toEqual([])
    })

    it('refuses a call from a frame that is not an app page with IPC_E_SENDER, and logs it (check 5)', async () => {
      const { problems } = await routingOf(domain)

      expect(describeProblems(ofCheck(problems, 'sender'))).toEqual([])
    })

    it('refuses every invalid sample with IPC_E_PAYLOAD, before any handler runs', async () => {
      const { problems } = await routingOf(domain)

      expect(describeProblems(ofCheck(problems, 'payload'))).toEqual([])
    })

    it('answers every valid sample with a response that passes the response schema (check 6)', async () => {
      const { problems } = await routingOf(domain)

      expect(describeProblems(ofCheck(problems, 'response'))).toEqual([])
    })

    it('sends every event as its payload alone, to the app window only, and refuses an invalid one', async () => {
      const { problems } = await eventsOf(domain)

      expect(describeProblems(ofCheck(problems, 'events'))).toEqual([])
    })

    it('ran every sample under every scenario, so that a pass is not a skipped check', async () => {
      const { stats } = await routingOf(domain)
      const { tolerated, ...ran } = stats

      expect(ran).toEqual(expectedRouting(input, domain))
      expect((await eventsOf(domain)).stats).toEqual(expectedEvents(input, domain))
      // An answer that is only tolerated (a placeholder handler) is for the domain's fake to declare.
      const fake = fakes.get(domain)
      const declared =
        fake?.notImplemented !== undefined ||
        fake?.scenarios.some((scenario) => scenario.expectedErrors !== undefined) === true
      if (!declared) {
        expect(tolerated, `${domain} answered with a code that its fake did not declare`).toBe(0)
      }
      // A domain marked `notImplemented` (trx, until TRX-10) is tolerated for its placeholders, and the
      // marker is not a dead letter: every valid sample of a domain that is marked whole answered
      // IPC_E_NO_HANDLER. (One that is marked in part names its channels, and is checked by the
      // response check that fails for a marked channel that answers.)
      if (fake?.notImplemented !== undefined) {
        expect(tolerated, `${domain} is marked notImplemented`).toBeGreaterThan(0)
        if (fake.notImplemented.channels === undefined) expect(tolerated).toBe(ran.valid)
      }
    })
  })
})
