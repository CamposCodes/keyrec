import { isDeepStrictEqual } from 'node:util'
import type { z } from 'zod'
import type { HandlerFiles, IpcLogFields } from '../../../src/main/ipc/router'
import {
  buildRegistry,
  decodeIpcError,
  domainNameOfFile,
  type InvokeChannelInfo,
  type Registry,
} from '../../../src/shared/ipc/core'
import { NO_FAKE, type DomainFake, type Scenario } from './domain-fake'
import { FOREIGN_FRAMES, startHarness, type Harness, type HarnessOptions } from './harness'
import { messageOf, preview, problem, type CheckId, type Problem } from './problems'
import type { DomainModules } from './static-checks'

// The checks that run code: a page's call goes through the real preload bridge and the real router to
// the real handler file of the domain, over the fake services of the domain's scenarios (see
// domain-fake.ts and harness.ts). They cover checks 5 and 6 of docs/plan/05 section 6, the refusal of
// an invalid payload, and the events from main to the page.

export interface SuiteInput {
  /** The domain files, by path: `{ contract, samples }` each. */
  readonly modules: DomainModules
  /** The handler files, by path: a loader of `{ default: defineHandlers(...) }` each. */
  readonly handlerFiles: HandlerFiles
  /** The fakes, by domain name. A domain that is not in it runs with no fake services. */
  readonly fakes?: ReadonlyMap<string, DomainFake>
  /**
   * What the router under test trusts. Default: the app origin. Only a test of the suite itself sets
   * it, to show that the checks notice a router that lets a foreign page in.
   */
  readonly trustedOrigins?: readonly string[]
  /** How long a call may take before it counts as one that never answers. Only the suite's own tests change it. */
  readonly callTimeoutMs?: number
}

interface ChannelSamples {
  readonly valid: readonly unknown[]
  readonly invalid: readonly unknown[]
}

interface DomainSlice {
  readonly registry: Registry
  readonly handlerFiles: HandlerFiles
  readonly samples: ReadonlyMap<string, ChannelSamples>
  readonly fake: DomainFake
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The samples of a domain module, without the entries that are malformed: `checkSampleExports` reports those. */
function samplesOf(module: unknown): Map<string, ChannelSamples> {
  const found = new Map<string, ChannelSamples>()
  const samples = isRecord(module) ? module['samples'] : undefined
  if (!isRecord(samples)) return found
  for (const [channel, entry] of Object.entries(samples)) {
    if (isRecord(entry) && Array.isArray(entry['valid']) && Array.isArray(entry['invalid'])) {
      found.set(channel, {
        valid: entry['valid'] as unknown[],
        invalid: entry['invalid'] as unknown[],
      })
    }
  }
  return found
}

/** The registry, handler files, samples and fake of ONE domain: a router for it alone, as the handler tests have. */
function sliceOf(input: SuiteInput, domain: string): DomainSlice {
  const file = Object.keys(input.modules).find((key) => domainNameOfFile(key) === domain)
  if (file === undefined) throw new Error(`the suite has no domain "${domain}"`)
  const module = input.modules[file]
  const contract = isRecord(module) ? module['contract'] : undefined
  const handlerFiles: Record<string, () => Promise<unknown>> = {}
  for (const [key, load] of Object.entries(input.handlerFiles)) {
    if (domainNameOfFile(key) === domain) handlerFiles[key] = load
  }
  return {
    registry: buildRegistry({ [file]: contract }),
    handlerFiles,
    samples: samplesOf(module),
    fake: input.fakes?.get(domain) ?? NO_FAKE,
  }
}

/** The options of the harness that a suite input sets, and only those it sets. */
function tuning(input: SuiteInput): Pick<HarnessOptions, 'trustedOrigins' | 'callTimeoutMs'> {
  return {
    ...(input.trustedOrigins === undefined ? {} : { trustedOrigins: input.trustedOrigins }),
    ...(input.callTimeoutMs === undefined ? {} : { callTimeoutMs: input.callTimeoutMs }),
  }
}

type Outcome =
  { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: unknown }

async function settle(work: Promise<unknown>): Promise<Outcome> {
  try {
    return { ok: true, value: await work }
  } catch (error) {
    return { ok: false, error }
  }
}

async function withScenario<T>(scenario: Scenario, work: () => Promise<T>): Promise<T> {
  const teardown = await scenario.setup()
  try {
    return await work()
  } finally {
    if (typeof teardown === 'function') await teardown()
  }
}

function describeFrame(frame: string | null): string {
  if (frame === null) return 'a frame that is gone'
  return frame === '' ? 'a frame with no URL' : frame
}

function issuesOf(error: z.ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`)
    .join('; ')
}

/** Whether the router logged `code` for `channel` at `level` since the log was last cleared. */
function logged(harness: Harness, level: 'warn' | 'error', code: string, channel: string): boolean {
  return harness.logger[level].mock.calls.some(
    ([, fields]: [string, IpcLogFields?]) =>
      fields?.['code'] === code && fields['channel'] === channel,
  )
}

/** The codes the router logged since the log was last cleared, for a message. */
function loggedCodes(harness: Harness): string[] {
  const codes: string[] = []
  for (const level of ['warn', 'error'] as const) {
    for (const [, fields] of harness.logger[level].mock.calls as [string, IpcLogFields?][]) {
      const code = fields?.['code']
      codes.push(typeof code === 'string' ? code : 'a record with no code')
    }
  }
  return codes
}

function clearLog(harness: Harness): void {
  harness.logger.warn.mockClear()
  harness.logger.error.mockClear()
}

// ---------------------------------------------------------------------------------------------
// Invoke channels: sender (5), payload, response (6)
// ---------------------------------------------------------------------------------------------

/** What the routing checks ran, so that a test can tell a check that passed from one that did not run. */
export interface RoutingStats {
  /** Scenarios run, summed over the domain. */
  scenarios: number
  /** Channel runs: every invoke channel, once per scenario. */
  channels: number
  /** Valid samples sent, once per scenario. */
  valid: number
  /** Invalid samples sent, once per scenario. */
  invalid: number
  /** Calls made from a frame that is not an app page. */
  foreign: number
  /** Valid samples that ended in an answer the fake allows (IPC_E_NO_HANDLER of a placeholder, or an expected code). */
  tolerated: number
}

export interface RoutingReport {
  readonly problems: Problem[]
  readonly stats: RoutingStats
}

/**
 * What a complete run of `checkRouting` must have executed for `domain`, worked out from the samples
 * and the scenarios alone, so that a test can tell a check that passed from one that quietly skipped
 * its work (a channel whose samples were dropped, a scenario that was never run).
 */
export function expectedRouting(
  input: SuiteInput,
  domain: string,
): Omit<RoutingStats, 'tolerated'> {
  const { registry, samples, fake } = sliceOf(input, domain)
  const scenarios = fake.scenarios.length
  const expected = { scenarios, channels: 0, valid: 0, invalid: 0, foreign: 0 }
  for (const info of registry.invoke.values()) {
    const channelSamples = samples.get(info.channel)
    if (channelSamples === undefined) continue
    const probes =
      Math.min(1, channelSamples.valid.length) + Math.min(1, channelSamples.invalid.length)
    expected.channels += scenarios
    expected.valid += scenarios * channelSamples.valid.length
    expected.invalid += scenarios * channelSamples.invalid.length
    expected.foreign += scenarios * FOREIGN_FRAMES.length * probes
  }
  return expected
}

function isPlaceholder(fake: DomainFake, channel: string): boolean {
  const marker = fake.notImplemented
  return (
    marker !== undefined && (marker.channels === undefined || marker.channels.includes(channel))
  )
}

/**
 * Checks 5 and 6, and the refusal of an invalid payload, for every invoke channel of `domain`:
 *
 *  - `sender`    a call from a frame that is not an app page (and from none) is refused with
 *                IPC_E_SENDER and logged, for a valid payload and for an invalid one (the router must
 *                not tell a foreign frame what its schema says), and no handler runs
 *  - `payload`   every invalid sample is refused with IPC_E_PAYLOAD, logged, and no handler runs
 *  - `response`  every valid sample reaches the handler, which answers something that passes the
 *                response schema, with nothing logged as a failure. A placeholder handler (see
 *                `notImplemented` in domain-fake.ts) may answer IPC_E_NO_HANDLER instead.
 *
 * Each runs once per scenario of the domain's fake, and each channel starts from a freshly set up
 * scenario.
 */
export async function checkRouting(input: SuiteInput, domain: string): Promise<RoutingReport> {
  const { registry, handlerFiles, samples, fake } = sliceOf(input, domain)
  const problems: Problem[] = []
  const stats: RoutingStats = {
    scenarios: 0,
    channels: 0,
    valid: 0,
    invalid: 0,
    foreign: 0,
    tolerated: 0,
  }

  for (const scenario of fake.scenarios) {
    stats.scenarios += 1
    const tag = fake.scenarios.length > 1 ? `(${scenario.name}) ` : ''
    for (const info of registry.invoke.values()) {
      const channelSamples = samples.get(info.channel)
      // Without samples there is nothing to send: the samples check says so.
      if (channelSamples === undefined) continue
      stats.channels += 1
      const found = await withScenario(scenario, async () => {
        const harness = await startHarness({ registry, handlerFiles, ...tuning(input) })
        try {
          return await routeChannel({
            harness,
            info,
            samples: channelSamples,
            fake,
            scenario,
            domain,
            tag,
            stats,
          })
        } finally {
          harness.dispose()
        }
      })
      problems.push(...found)
    }
  }
  return { problems, stats }
}

interface RouteContext {
  readonly harness: Harness
  readonly info: InvokeChannelInfo
  readonly samples: ChannelSamples
  readonly fake: DomainFake
  readonly scenario: Scenario
  readonly domain: string
  readonly tag: string
  readonly stats: RoutingStats
}

async function routeChannel(context: RouteContext): Promise<Problem[]> {
  const { harness, info, samples, fake, scenario, domain, tag, stats } = context
  const { channel } = info
  const problems: Problem[] = []
  const add = (check: CheckId, detail: string): void => {
    problems.push(problem(check, domain, channel, `${tag}${detail}`))
  }
  const codeOf = (outcome: Outcome): string | undefined =>
    outcome.ok ? undefined : decodeIpcError(outcome.error)?.code
  const how = (outcome: Outcome): string =>
    outcome.ok ? 'was answered' : `was refused with ${codeOf(outcome) ?? messageOf(outcome.error)}`

  // Sender. The first valid and the first invalid payload, from every frame that is not the app.
  const probes: { readonly payload: unknown; readonly kind: string }[] = []
  if (samples.valid.length > 0) probes.push({ payload: samples.valid[0], kind: 'a valid payload' })
  if (samples.invalid.length > 0)
    probes.push({ payload: samples.invalid[0], kind: 'an invalid payload' })
  for (const frame of FOREIGN_FRAMES) {
    for (const probe of probes) {
      stats.foreign += 1
      const reached = harness.calls.length
      clearLog(harness)
      const outcome = await settle(harness.call(channel, probe.payload, frame))
      const from = `a call with ${probe.kind} from ${describeFrame(frame)}`
      if (codeOf(outcome) !== 'IPC_E_SENDER')
        add('sender', `${from} ${how(outcome)}, not IPC_E_SENDER`)
      if (harness.calls.length !== reached) add('sender', `${from} reached the handler`)
      if (!logged(harness, 'warn', 'IPC_E_SENDER', channel)) {
        add('sender', `${from} was not logged as IPC_E_SENDER`)
      }
    }
  }

  // Payload. Every invalid sample is refused by the router, before the handler.
  for (const [index, payload] of samples.invalid.entries()) {
    stats.invalid += 1
    const reached = harness.calls.length
    clearLog(harness)
    const outcome = await settle(harness.call(channel, payload))
    const sample = `invalid[${index}] ${preview(payload)}`
    if (codeOf(outcome) !== 'IPC_E_PAYLOAD')
      add('payload', `${sample} ${how(outcome)}, not IPC_E_PAYLOAD`)
    if (harness.calls.length !== reached) add('payload', `${sample} reached the handler`)
    if (!logged(harness, 'warn', 'IPC_E_PAYLOAD', channel)) {
      add('payload', `${sample} was not logged as IPC_E_PAYLOAD`)
    }
  }

  // Response. Every valid sample gets an answer that passes the response schema.
  const placeholder = isPlaceholder(fake, channel)
  const expected = scenario.expectedErrors?.[channel] ?? []
  for (const [index, payload] of samples.valid.entries()) {
    stats.valid += 1
    const reached = harness.calls.length
    clearLog(harness)
    const outcome = await settle(harness.call(channel, payload))
    const call = harness.calls.slice(reached).find((candidate) => candidate.channel === channel)
    const sample = `valid[${index}] ${preview(payload)}`

    if (outcome.ok) {
      if (placeholder) {
        add(
          'response',
          `${sample} was answered, so the placeholder is gone: delete \`notImplemented\` from tests/contract/helpers/fakes/${domain}.ts (it was for ${fake.notImplemented?.until ?? 'a later task'}) and fake what the handlers need`,
        )
      }
      if (call === undefined || !call.returned) {
        add('response', `${sample} was answered, but no handler of the domain answered it`)
      } else {
        const answer = info.response.safeParse(call.result)
        if (!answer.success) {
          add(
            'response',
            `${sample}: the handler returned ${preview(call.result)}, which fails the response schema (${issuesOf(answer.error)})`,
          )
        }
      }
      const codes = loggedCodes(harness)
      if (codes.length > 0)
        add('response', `${sample} was answered, but the router logged ${codes.join(', ')}`)
      continue
    }

    const code = codeOf(outcome)
    if (code === 'IPC_E_NO_HANDLER' && placeholder) {
      stats.tolerated += 1
    } else if (code !== undefined && (expected as readonly string[]).includes(code)) {
      stats.tolerated += 1
    } else {
      add('response', `${sample} ${how(outcome)}${explainFailure(code, harness, call?.threw)}`)
    }
  }
  return problems
}

/** What to add to "was refused with CODE" so that the message says what to do about it. */
function explainFailure(code: string | undefined, harness: Harness, threw: unknown): string {
  if (code === 'IPC_E_HANDLER') {
    const reason = threw === undefined ? '' : `: it threw "${messageOf(threw)}"`
    return `${reason}. A service the handler uses is probably not faked: add a scenario to tests/contract/helpers/fakes/<domain>.ts`
  }
  if (code === 'IPC_E_RESPONSE') {
    for (const [, fields] of harness.logger.error.mock.calls as [string, IpcLogFields?][]) {
      const issues = fields?.['issues']
      if (Array.isArray(issues))
        return `: the answer fails the response schema (${preview(issues)})`
    }
    return ': the answer fails the response schema'
  }
  if (code === 'IPC_E_NO_HANDLER') {
    return '. If the handler is a placeholder, say so with `notImplemented` in tests/contract/helpers/fakes/<domain>.ts'
  }
  return ''
}

// ---------------------------------------------------------------------------------------------
// Event channels
// ---------------------------------------------------------------------------------------------

export interface EventStats {
  /** Event channels run. */
  channels: number
  /** Valid payloads sent. */
  valid: number
  /** Invalid payloads sent. */
  invalid: number
}

export interface EventReport {
  readonly problems: Problem[]
  readonly stats: EventStats
}

/** What a complete run of `checkEvents` must have executed for `domain`. */
export function expectedEvents(input: SuiteInput, domain: string): EventStats {
  const { registry, samples } = sliceOf(input, domain)
  const expected: EventStats = { channels: 0, valid: 0, invalid: 0 }
  for (const info of registry.events.values()) {
    const channelSamples = samples.get(info.channel)
    if (channelSamples === undefined) continue
    expected.channels += 1
    expected.valid += channelSamples.valid.length
    expected.invalid += channelSamples.invalid.length
  }
  return expected
}

/**
 * The event channels of `domain`, in both directions at once: main sends with `router.broadcast`, and
 * the listener that a page gave `window.keyrec.<namespace>.on<Name>` is called. For every valid
 * payload sample:
 *
 *  - the window that shows the app is sent the channel and ONE argument, the payload (`send` of
 *    `webContents`), and a window that shows another page is sent nothing
 *  - the page's listener is called once, with the payload alone and no `IpcRendererEvent` in front
 *    (whose `sender` would hand over `ipcRenderer`)
 *
 * and for every invalid one: nothing is sent, and IPC_E_EVENT is logged. Unsubscribing stops delivery.
 * The samples of an event channel are the payload and nothing else.
 */
export async function checkEvents(input: SuiteInput, domain: string): Promise<EventReport> {
  const { registry, samples } = sliceOf(input, domain)
  const problems: Problem[] = []
  const stats: EventStats = { channels: 0, valid: 0, invalid: 0 }
  if (registry.events.size === 0) return { problems, stats }

  // The events need no handler, and the router only warns about a contract that has none.
  const harness = await startHarness({ registry, handlerFiles: {}, ...tuning(input) })
  try {
    for (const info of registry.events.values()) {
      const { channel } = info
      const channelSamples = samples.get(channel)
      if (channelSamples === undefined) continue
      stats.channels += 1
      const add = (detail: string): void => {
        problems.push(problem('events', domain, channel, detail))
      }

      const subscribe = harness.bridge[info.namespace]?.[info.listener]
      if (subscribe === undefined) {
        add(`window.keyrec.${info.namespace}.${info.listener} is not there`)
        continue
      }
      const heard: unknown[][] = []
      const unsubscribe = subscribe((...args: unknown[]) => {
        heard.push(args)
      }) as () => void
      if (harness.renderer.listenerCount(channel) !== 1) {
        add(
          `subscribing did not register one listener on ipcRenderer (${harness.renderer.listenerCount(channel)})`,
        )
      }

      for (const [index, payload] of channelSamples.valid.entries()) {
        stats.valid += 1
        const sample = `valid[${index}] ${preview(payload)}`
        const parsed = info.payload.safeParse(payload)
        if (!parsed.success) continue // the samples check reports a valid sample that does not parse
        clearLog(harness)
        const sentBefore = harness.appWindow.sent.length
        const heardBefore = heard.length
        const delivered = harness.broadcast(channel, payload)
        if (delivered !== 1) {
          add(`${sample} reached ${delivered} windows, not the one window that shows the app`)
        }
        const sent = harness.appWindow.sent.slice(sentBefore)
        const only = sent.length === 1 ? sent[0] : undefined
        if (only === undefined || only.channel !== channel) {
          add(`${sample} was not sent to the window that shows the app`)
        } else if (only.args.length !== 1) {
          add(
            `${sample} was sent with ${only.args.length} arguments: an event carries the payload alone`,
          )
        } else if (!isDeepStrictEqual(only.args[0], parsed.data)) {
          add(`${sample} was sent as ${preview(only.args[0])}, not as the parsed payload`)
        }
        if (harness.foreignWindow.sent.length > 0) {
          add(`${sample} was sent to a window that does not show the app`)
        }
        const received = heard.slice(heardBefore)
        if (received.length !== 1 || received[0]?.length !== 1) {
          add(
            `${sample} reached the page's listener as ${preview(received)}: one call with the payload alone`,
          )
        } else if (!isDeepStrictEqual(received[0][0], parsed.data)) {
          add(
            `${sample} reached the page's listener as ${preview(received[0][0])}, not as the parsed payload`,
          )
        }
        if (harness.logger.error.mock.calls.length > 0) {
          add(`${sample} was sent, but the router logged ${loggedCodes(harness).join(', ')}`)
        }
      }

      for (const [index, payload] of channelSamples.invalid.entries()) {
        stats.invalid += 1
        const sample = `invalid[${index}] ${preview(payload)}`
        clearLog(harness)
        const sentBefore = harness.appWindow.sent.length
        const heardBefore = heard.length
        const delivered = harness.broadcast(channel, payload)
        if (
          delivered !== 0 ||
          harness.appWindow.sent.length !== sentBefore ||
          heard.length !== heardBefore
        ) {
          add(`${sample} was sent`)
        }
        if (!logged(harness, 'error', 'IPC_E_EVENT', channel)) {
          add(`${sample} was refused without logging IPC_E_EVENT`)
        }
      }

      unsubscribe()
      if (harness.renderer.listenerCount(channel) !== 0)
        add('unsubscribing left a listener on ipcRenderer')
      const first = channelSamples.valid[0]
      if (channelSamples.valid.length > 0) {
        const heardBefore = heard.length
        harness.broadcast(channel, first)
        if (heard.length !== heardBefore) add('the listener was called after it unsubscribed')
      }
    }
  } finally {
    harness.dispose()
  }
  return { problems, stats }
}
