/**
 * Typed IPC core (ARCH-06): the contract vocabulary shared by main, preload and renderer.
 *
 * This file imports `zod` and nothing else: no Electron, no Node. `tsconfig.web.json` compiles it
 * for the renderer, and the sandboxed preload bundles it.
 *
 * ## One file per domain
 *
 * Every `src/shared/ipc/<domain>.ts` (kebab-case file name = the domain name) is a domain file.
 * `index.ts` finds them with a glob, so adding a domain never edits a core file. A domain file
 * exports `contract` and `samples` and declares its contract in `IpcContracts`:
 *
 *     import { z } from 'zod'
 *     import { defineContract, defineSamples } from './core'
 *
 *     export const contract = defineContract({
 *       invoke: {
 *         // renderer -> main, request/response. Both sides are validated by the router.
 *         'settings.get': { request: z.void(), response: settingsSchema },
 *         'settings.set': { request: settingsPatchSchema, response: settingsSchema },
 *       },
 *       events: {
 *         // main -> renderer push. The payload is validated before it is sent.
 *         'settings.changed': { payload: settingsSchema },
 *       },
 *     })
 *
 *     // Contract-suite hooks (docs/plan/05 section 6). Every channel needs at least one valid and
 *     // one invalid payload: the request for an invoke channel, the payload for an event channel.
 *     export const samples = defineSamples(contract, {
 *       'settings.get': { valid: [undefined], invalid: [1, {}] },
 *       'settings.set': { valid: [{ theme: 'dark' }], invalid: [{ theme: 'neon' }] },
 *       'settings.changed': { valid: [validSettings], invalid: [null] },
 *     })
 *
 *     // Types for the whole app (`KeyrecApi`, the typed `emit`). The key is the file name, quoted
 *     // when it has a hyphen (`'capture-caps': typeof contract`).
 *     declare module './core' {
 *       interface IpcContracts {
 *         settings: typeof contract
 *       }
 *     }
 *
 * The main-process handlers live in `src/main/ipc/handlers/<domain>.ts` (same file name) and
 * default-export `defineHandlers(contract, { 'settings.get': (payload, context) => ... })`. The
 * router has already validated the sender and parsed `payload`; `context` has the channel, the
 * sender's `WebContents.id` and the URL of the calling frame.
 *
 * Main sends an event with `emit('settings.changed', payload)` from `src/main/ipc/router.ts`. The
 * channel and the payload are checked by the compiler and again at run time.
 *
 * Domain files import `./core`, never `./index` (that would be a cycle). Renderer code that only
 * needs a helper (`decodeIpcError`) imports `core` and does not pull every contract in. `index.ts`
 * loads only the `contract` export, so `samples` (test data) stays out of the preload and renderer
 * bundles.
 *
 * ## Conventions
 *
 * - A channel is `<namespace>.<method>`: exactly two lowerCamelCase segments, unique across all
 *   domains. A domain file may hold several namespaces (`trx.ts` holds `trx.*` and `models.*`).
 *   The namespace and method become `window.keyrec.<namespace>.<method>(payload)`. An event
 *   channel `<namespace>.<name>` becomes `window.keyrec.<namespace>.on<Name>(listener)`, which
 *   returns an unsubscribe function (`eventListenerKey`).
 * - One payload per call. `request: z.void()` means "no argument". Prefer `z.strictObject`:
 *   zod strips unknown keys by default, and a strict schema rejects them instead.
 * - Do not use async refinements or transforms that change the shape: the schema runs on both
 *   sides of the wire and the handler receives the parsed (`z.output`) value.
 * - Request/response only (`invoke`/`handle`). There is no fire-and-forget channel: a notification
 *   from the renderer is an invoke that returns `z.void()`.
 * - The renderer never sends file paths for main to open. Main owns dialogs and returns ids.
 * - A failed call rejects with an `Error` whose message starts with a code (`IPC_E_*`, or a domain
 *   code such as `CAP_E_DISK` that a handler threw). Electron keeps only the message, so read the
 *   code with `decodeIpcError(error)`; a custom `code` property would not survive the context
 *   bridge either. An unexpected handler error is masked as `IPC_E_HANDLER`.
 *
 * ## Testing hooks (docs/plan/05 section 6)
 *
 * `buildRegistry` (contracts), `checkSamples` (contracts and samples of the real domain modules),
 * `expectedApiKeys` (the `window.keyrec` key tree), and, in `src/main/ipc/router.ts`,
 * `startIpcRouter({ registry, handlerFiles, ipc, logger, ... })` and `loadHandlers`, which run the
 * router against fake domains, a fake `ipcMain` and a fake logger.
 */
import { z } from 'zod'

// ---------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------

/**
 * Codes the IPC layer itself raises. Domain errors (`CAP_E_*`, `TRX_E_*`, `STO_E_*`) pass through
 * the router unchanged when `src/shared/errors.ts` (ARCH-20) has registered their code.
 *
 * - `IPC_E_SENDER`      the call came from a frame that is not an app page (or from no frame)
 * - `IPC_E_PAYLOAD`     the request failed its schema, or carried more than one argument
 * - `IPC_E_RESPONSE`    the handler returned something that fails the response schema
 * - `IPC_E_HANDLER`     the handler threw an error that carries no registered code
 * - `IPC_E_NO_HANDLER`  the contract declares the channel but no handler file implements it
 * - `IPC_E_EVENT`       main tried to emit an unknown event channel or an invalid payload
 *
 * The registry in `src/shared/errors.ts` (ARCH-20) lists the codes of every layer, these six
 * included. Adding a code means adding it there and here; both test suites fail if the lists differ.
 */
export const IPC_ERROR_CODES = [
  'IPC_E_SENDER',
  'IPC_E_PAYLOAD',
  'IPC_E_RESPONSE',
  'IPC_E_HANDLER',
  'IPC_E_NO_HANDLER',
  'IPC_E_EVENT',
] as const

export type IpcErrorCode = (typeof IPC_ERROR_CODES)[number]

// `<AREA>_E_<NAME>`, the format of every code in src/shared/errors.ts.
const ENCODED_ERROR = /\b([A-Z][A-Z0-9]*_E_[A-Z0-9_]+): ([\s\S]*)$/

/**
 * An error that crosses the IPC boundary. Electron keeps only `name` and `message` of an error
 * thrown by a handler, so the code is part of the message (`IPC_E_PAYLOAD: settings.set: ...`)
 * and `decodeIpcError` reads it back on the other side.
 */
export class IpcError extends Error {
  readonly code: string
  /** The message without the code prefix. */
  readonly detail: string

  constructor(code: string, detail: string, options?: ErrorOptions) {
    super(`${code}: ${detail}`, options)
    this.name = 'IpcError'
    this.code = code
    this.detail = detail
  }
}

export interface DecodedIpcError {
  readonly code: string
  readonly message: string
}

/**
 * Reads the code out of a rejected `invoke`. Handles the raw `IpcError` message and Electron's
 * wrapping (`Error invoking remote method 'x': IpcError: IPC_E_PAYLOAD: ...`). Returns
 * `undefined` for an error that carries no code.
 */
export function decodeIpcError(error: unknown): DecodedIpcError | undefined {
  let text: string | undefined
  if (error instanceof Error) text = error.message
  else if (typeof error === 'string') text = error
  if (text === undefined) return undefined
  const match = ENCODED_ERROR.exec(text)
  const code = match?.[1]
  const message = match?.[2]
  if (code === undefined || message === undefined) return undefined
  return { code, message }
}

// ---------------------------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------------------------

/** Any zod schema. */
export type AnySchema = z.ZodType

export interface InvokeSpec {
  readonly request: AnySchema
  readonly response: AnySchema
}

export interface EventSpec {
  readonly payload: AnySchema
}

// Keys are `<namespace>.<method>`. The type cannot say that, so `buildRegistry` checks the shape
// of every name at run time (`splitChannel`). Typing the keys as plain strings still makes the
// compiler check every value.
export type InvokeMap = { readonly [channel: string]: InvokeSpec }
export type EventMap = { readonly [channel: string]: EventSpec }

/** The part of a contract the type helpers look at. */
export interface ContractShape {
  readonly invoke: InvokeMap
  readonly events: EventMap
}

/** What `defineContract` returns. The `kind` brand lets the registry spot a wrong export. */
export interface Contract extends ContractShape {
  readonly kind: 'ipc-contract'
}

/** What a section left out of `defineContract` is: no channels. */
export type NoChannels = { readonly [K in never]: never }

/** Declares the channels of one domain. Pure: validation happens in `buildRegistry`. */
export function defineContract<
  const I extends InvokeMap = NoChannels,
  const E extends EventMap = NoChannels,
>(spec: {
  readonly invoke?: I
  readonly events?: E
}): { readonly kind: 'ipc-contract'; readonly invoke: I; readonly events: E } {
  return Object.freeze({
    kind: 'ipc-contract' as const,
    // An omitted section is the empty record, which is what `I` and `E` default to.
    invoke: spec.invoke ?? ({} as I),
    events: spec.events ?? ({} as E),
  })
}

// ---------------------------------------------------------------------------------------------
// Samples (contract-suite hooks, docs/plan/05 section 6)
// ---------------------------------------------------------------------------------------------

/** At least one payload the schema must accept and one it must reject. */
export interface ChannelSamples {
  readonly valid: readonly [unknown, ...unknown[]]
  readonly invalid: readonly [unknown, ...unknown[]]
}

/** One entry per channel of the contract, invoke and event channels alike. */
export type SamplesFor<C extends ContractShape> = {
  readonly [K in keyof C['invoke'] | keyof C['events']]: ChannelSamples
}

/** Type-checks that `samples` covers every channel of `contract`, and nothing else. */
export function defineSamples<const C extends ContractShape>(
  _contract: C,
  samples: SamplesFor<C>,
): SamplesFor<C> {
  return samples
}

export type SampleProblemKind =
  | 'missing-samples-export'
  | 'missing-channel-samples'
  | 'unknown-channel'
  | 'malformed-samples'
  | 'no-valid-sample'
  | 'no-invalid-sample'
  | 'valid-sample-rejected'
  | 'invalid-sample-accepted'

export interface SampleProblem {
  readonly domain: string
  /** Channel name, or `*` when the problem concerns the whole file. */
  readonly channel: string
  readonly problem: SampleProblemKind
  readonly detail: string
}

// ---------------------------------------------------------------------------------------------
// Handlers (main process)
// ---------------------------------------------------------------------------------------------

/** What a handler learns about the call. The router has already validated the sender. */
export interface HandlerContext {
  readonly channel: string
  /** `WebContents.id` of the window that called. `webContents.fromId(id)` gets the object. */
  readonly senderId: number
  /** URL of the frame that called, for a handler that serves one page only (such as capture). */
  readonly senderUrl: string
}

type ParsedRequest<S> = S extends InvokeSpec ? z.output<S['request']> : never
type ResponseValue<S> = S extends InvokeSpec ? z.input<S['response']> : never

/**
 * One function per invoke channel of the contract, no more and no fewer. The payload is the
 * parsed request (`z.output`); the return value is checked against the response schema.
 */
export type HandlerMap<C extends ContractShape> = {
  readonly [K in keyof C['invoke'] & string]: (
    payload: ParsedRequest<C['invoke'][K]>,
    context: HandlerContext,
  ) => ResponseValue<C['invoke'][K]> | Promise<ResponseValue<C['invoke'][K]>>
}

/** A handler with the payload type erased. The router only ever passes the parsed request. */
export type AnyHandler = (payload: never, context: HandlerContext) => unknown

/** What `defineHandlers` returns: the default export of a `handlers/<domain>.ts` file. */
export interface HandlerSet {
  readonly kind: 'ipc-handlers'
  readonly handlers: { readonly [channel: string]: AnyHandler }
}

/** Binds handlers to their contract so that every payload and return value is typed. */
export function defineHandlers<const C extends ContractShape>(
  _contract: C,
  handlers: HandlerMap<C>,
): HandlerSet {
  return Object.freeze({ kind: 'ipc-handlers' as const, handlers })
}

export function isHandlerSet(value: unknown): value is HandlerSet {
  return isRecord(value) && value['kind'] === 'ipc-handlers' && isRecord(value['handlers'])
}

// ---------------------------------------------------------------------------------------------
// Types for the whole app: every domain file adds itself to `IpcContracts`
// ---------------------------------------------------------------------------------------------

/**
 * Filled by declaration merging, one line per domain file (see the template at the top). The key
 * is the file name. This is what lets a glob-discovered set of domains stay fully typed.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- extended by each domain file
export interface IpcContracts {}

/** The contracts of every domain file. */
export type ContractUnion = Extract<IpcContracts[keyof IpcContracts], ContractShape>

// Every helper below distributes over the union, so only the contract that owns a channel answers.
type InvokeKeys<U extends ContractShape> = U extends unknown ? keyof U['invoke'] & string : never
type EventKeys<U extends ContractShape> = U extends unknown ? keyof U['events'] & string : never
type InvokeSpecOf<U extends ContractShape, C extends string> = U extends unknown
  ? C extends keyof U['invoke']
    ? U['invoke'][C]
    : never
  : never
type EventSpecOf<U extends ContractShape, C extends string> = U extends unknown
  ? C extends keyof U['events']
    ? U['events'][C]
    : never
  : never

type NamespaceOf<C extends string> = C extends `${infer N}.${string}` ? N : never
type MethodOf<C extends string, N extends string> = C extends `${N}.${infer M}` ? M : never

/** `settings.get`, `trx.start`, ... */
export type InvokeChannelName<U extends ContractShape = ContractUnion> = InvokeKeys<U>
/** `settings.changed`, `trx.progress`, ... */
export type EventChannelName<U extends ContractShape = ContractUnion> = EventKeys<U>

/** What a caller passes to the channel (`z.input` of the request). */
export type InvokeInput<C extends string, U extends ContractShape = ContractUnion> =
  InvokeSpecOf<U, C> extends infer S extends InvokeSpec ? z.input<S['request']> : never
/** What the caller gets back (`z.output` of the response). */
export type InvokeOutput<C extends string, U extends ContractShape = ContractUnion> =
  InvokeSpecOf<U, C> extends infer S extends InvokeSpec ? z.output<S['response']> : never
/** What main passes to `emit` (`z.input` of the payload). */
export type EventInput<C extends string, U extends ContractShape = ContractUnion> =
  EventSpecOf<U, C> extends infer S extends EventSpec ? z.input<S['payload']> : never
/** What a renderer listener receives (`z.output` of the payload). */
export type EventOutput<C extends string, U extends ContractShape = ContractUnion> =
  EventSpecOf<U, C> extends infer S extends EventSpec ? z.output<S['payload']> : never

type InvokeFunction<S extends InvokeSpec> = (
  ...args: undefined extends z.input<S['request']>
    ? [payload?: z.input<S['request']>]
    : [payload: z.input<S['request']>]
) => Promise<z.output<S['response']>>

type ListenFunction<S extends EventSpec> = (
  listener: (payload: z.output<S['payload']>) => void,
) => () => void

type Listener<M extends string> = `on${Capitalize<M>}`

/**
 * The shape of `window.keyrec`, derived from the contracts: `keyrec.<namespace>.<method>(payload)`
 * for invoke channels and `keyrec.<namespace>.on<Name>(listener)` for event channels. ARCH-12's
 * generated preload builds exactly this and `expectedApiKeys` lists its keys.
 */
export type KeyrecApi<U extends ContractShape = ContractUnion> = {
  readonly [N in NamespaceOf<InvokeKeys<U> | EventKeys<U>>]: {
    readonly [C in InvokeKeys<U> as MethodOf<C, N>]: InvokeFunction<
      Extract<InvokeSpecOf<U, C>, InvokeSpec>
    >
  } & {
    readonly [C in EventKeys<U> as Listener<MethodOf<C, N>>]: ListenFunction<
      Extract<EventSpecOf<U, C>, EventSpec>
    >
  }
}

// ---------------------------------------------------------------------------------------------
// Registry: the runtime view of all contracts
// ---------------------------------------------------------------------------------------------

export interface InvokeChannelInfo {
  readonly channel: string
  readonly domain: string
  readonly namespace: string
  readonly method: string
  readonly request: AnySchema
  readonly response: AnySchema
}

export interface EventChannelInfo {
  readonly channel: string
  readonly domain: string
  readonly namespace: string
  /** The part after the dot. */
  readonly method: string
  /** The `window.keyrec` key that subscribes: `on` + the capitalized method. */
  readonly listener: string
  readonly payload: AnySchema
}

export interface DomainInfo {
  readonly name: string
  /** The glob key the contract came from, for error messages. */
  readonly file: string
  readonly invoke: readonly InvokeChannelInfo[]
  readonly events: readonly EventChannelInfo[]
}

export interface Registry {
  /** By domain name, in name order. */
  readonly domains: ReadonlyMap<string, DomainInfo>
  /** By channel name, in domain then declaration order. */
  readonly invoke: ReadonlyMap<string, InvokeChannelInfo>
  readonly events: ReadonlyMap<string, EventChannelInfo>
}

const DOMAIN_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
const CHANNEL_NAME = /^([a-z][a-zA-Z0-9]*)\.([a-z][a-zA-Z0-9]*)$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** `./settings.ts` -> `settings`. Works on glob keys and on plain paths. */
export function domainNameOfFile(file: string): string {
  const base = file.slice(Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\')) + 1)
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(0, dot) : base
}

/** Splits `settings.get` into its namespace and method, or returns `undefined` if malformed. */
export function splitChannel(channel: string): { namespace: string; method: string } | undefined {
  const match = CHANNEL_NAME.exec(channel)
  const namespace = match?.[1]
  const method = match?.[2]
  return namespace === undefined || method === undefined ? undefined : { namespace, method }
}

/** `progress` -> `onProgress`: the `window.keyrec` key that subscribes to an event channel. */
export function eventListenerKey(method: string): string {
  return `on${method.charAt(0).toUpperCase()}${method.slice(1)}`
}

/**
 * Builds the registry from the `contract` export of every domain file. The keys are file paths
 * (`./settings.ts`), the values the exported contracts. Throws, naming the file, on anything that
 * would make the app ambiguous: a wrong export, a malformed or duplicate channel name, a value
 * that is not a zod schema, or an API key that two channels would share.
 */
export function buildRegistry(contracts: Readonly<Record<string, unknown>>): Registry {
  const domains = new Map<string, DomainInfo>()
  const invoke = new Map<string, InvokeChannelInfo>()
  const events = new Map<string, EventChannelInfo>()
  const channelOwners = new Map<string, string>()
  const apiKeyOwners = new Map<string, string>()

  const claimChannel = (file: string, channel: string): void => {
    const owner = channelOwners.get(channel)
    if (owner !== undefined) {
      throw new Error(`${file}: channel "${channel}" is already declared by ${owner}`)
    }
    channelOwners.set(channel, file)
  }
  const claimApiKey = (file: string, namespace: string, key: string, channel: string): void => {
    const id = `${namespace}.${key}`
    const owner = apiKeyOwners.get(id)
    if (owner !== undefined) {
      throw new Error(
        `${file}: channel "${channel}" would expose window.keyrec.${id}, which "${owner}" already uses`,
      )
    }
    apiKeyOwners.set(id, channel)
  }

  const files = Object.keys(contracts).sort()
  for (const file of files) {
    const name = domainNameOfFile(file)
    if (!DOMAIN_NAME.test(name)) {
      throw new Error(`${file}: "${name}" is not a valid domain name (kebab-case file name)`)
    }
    if (domains.has(name)) {
      throw new Error(`${file}: another file already defines the domain "${name}"`)
    }
    const contract = contracts[file]
    if (!isRecord(contract) || contract['kind'] !== 'ipc-contract') {
      throw new Error(
        `${file}: the \`contract\` export must come from defineContract({ invoke?, events? })`,
      )
    }
    const invokeSpecs = contract['invoke']
    const eventSpecs = contract['events']
    if (!isRecord(invokeSpecs) || !isRecord(eventSpecs)) {
      throw new Error(`${file}: the contract needs \`invoke\` and \`events\` records`)
    }

    const parse = (channel: string): { namespace: string; method: string } => {
      const parts = splitChannel(channel)
      if (parts === undefined) {
        throw new Error(
          `${file}: "${channel}" is not a channel name: use <namespace>.<method>, two lowerCamelCase words`,
        )
      }
      return parts
    }
    const requireSchema = (channel: string, part: string, value: unknown): AnySchema => {
      if (!(value instanceof z.ZodType)) {
        throw new Error(`${file}: "${channel}" ${part} must be a zod schema`)
      }
      return value
    }

    const invokeInfos: InvokeChannelInfo[] = []
    for (const [channel, spec] of Object.entries(invokeSpecs)) {
      const { namespace, method } = parse(channel)
      if (!isRecord(spec)) {
        throw new Error(`${file}: "${channel}" must be { request, response }`)
      }
      const info: InvokeChannelInfo = {
        channel,
        domain: name,
        namespace,
        method,
        request: requireSchema(channel, 'request', spec['request']),
        response: requireSchema(channel, 'response', spec['response']),
      }
      claimChannel(file, channel)
      claimApiKey(file, namespace, method, channel)
      invokeInfos.push(info)
    }

    const eventInfos: EventChannelInfo[] = []
    for (const [channel, spec] of Object.entries(eventSpecs)) {
      const { namespace, method } = parse(channel)
      if (!isRecord(spec)) {
        throw new Error(`${file}: "${channel}" must be { payload }`)
      }
      const listener = eventListenerKey(method)
      const info: EventChannelInfo = {
        channel,
        domain: name,
        namespace,
        method,
        listener,
        payload: requireSchema(channel, 'payload', spec['payload']),
      }
      claimChannel(file, channel)
      claimApiKey(file, namespace, listener, channel)
      eventInfos.push(info)
    }

    domains.set(name, { name, file, invoke: invokeInfos, events: eventInfos })
  }

  // Maps in domain order, so every consumer sees the same order whatever the glob returned.
  for (const domain of domains.values()) {
    for (const info of domain.invoke) invoke.set(info.channel, info)
    for (const info of domain.events) events.set(info.channel, info)
  }
  return { domains, invoke, events }
}

/**
 * The keys `window.keyrec` must expose, per namespace and sorted: the method of each invoke
 * channel and `on<Name>` of each event channel. The generated preload (ARCH-12) builds from the
 * same registry, and the contract suite compares the real key tree with this one.
 */
export function expectedApiKeys(registry: Registry): Record<string, string[]> {
  const tree: Record<string, string[]> = {}
  for (const info of registry.invoke.values()) (tree[info.namespace] ??= []).push(info.method)
  for (const info of registry.events.values()) (tree[info.namespace] ??= []).push(info.listener)
  return Object.fromEntries(
    Object.entries(tree)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([namespace, keys]) => [namespace, keys.sort()]),
  )
}

// ---------------------------------------------------------------------------------------------
// Contract-suite hook: do the samples exercise the schemas?
// ---------------------------------------------------------------------------------------------

function summarize(error: z.ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`)
    .join('; ')
}

function isSampleList(value: unknown): value is unknown[] {
  return Array.isArray(value)
}

/**
 * Checks the `contract` and `samples` exports of every domain module (the result of
 * `import.meta.glob('src/shared/ipc/*.ts', { eager: true })`, test files and `index`/`core`
 * excluded). Returns what is wrong and throws only when a contract cannot be built at all:
 *
 * - a channel without an entry in `samples`, or an entry for a channel that does not exist
 * - an entry without a valid or without an invalid payload
 * - a `valid` payload the schema rejects, or an `invalid` payload it accepts
 *
 * `valid` and `invalid` are payloads for the request schema of an invoke channel and for the
 * payload schema of an event channel. The typed `defineSamples` makes the first two impossible in
 * TypeScript; this is the check for the rest, and for modules that bypass the types.
 */
export function checkSamples(modules: Readonly<Record<string, unknown>>): SampleProblem[] {
  const contracts: Record<string, unknown> = {}
  const samplesByFile = new Map<string, unknown>()
  for (const [file, module] of Object.entries(modules)) {
    const exported: Record<string, unknown> = isRecord(module) ? module : {}
    contracts[file] = exported['contract']
    samplesByFile.set(file, exported['samples'])
  }
  const registry = buildRegistry(contracts)
  const problems: SampleProblem[] = []

  for (const domain of registry.domains.values()) {
    const add = (channel: string, problem: SampleProblemKind, detail: string): void => {
      problems.push({ domain: domain.name, channel, problem, detail })
    }
    const samples = samplesByFile.get(domain.file)
    if (!isRecord(samples)) {
      add('*', 'missing-samples-export', 'export `samples` from defineSamples(contract, { ... })')
      continue
    }

    const schemas = new Map<string, AnySchema>()
    for (const info of domain.invoke) schemas.set(info.channel, info.request)
    for (const info of domain.events) schemas.set(info.channel, info.payload)

    for (const channel of Object.keys(samples)) {
      if (!schemas.has(channel)) add(channel, 'unknown-channel', 'no such channel in the contract')
    }
    for (const [channel, schema] of schemas) {
      const entry = samples[channel]
      if (entry === undefined) {
        add(channel, 'missing-channel-samples', 'add { valid: [...], invalid: [...] }')
        continue
      }
      if (!isRecord(entry) || !isSampleList(entry['valid']) || !isSampleList(entry['invalid'])) {
        add(channel, 'malformed-samples', 'expected { valid: unknown[], invalid: unknown[] }')
        continue
      }
      if (entry['valid'].length === 0) add(channel, 'no-valid-sample', 'add a payload it accepts')
      if (entry['invalid'].length === 0)
        add(channel, 'no-invalid-sample', 'add a payload it rejects')
      entry['valid'].forEach((sample, index) => {
        const result = schema.safeParse(sample)
        if (!result.success) {
          add(channel, 'valid-sample-rejected', `valid[${index}]: ${summarize(result.error)}`)
        }
      })
      entry['invalid'].forEach((sample, index) => {
        if (schema.safeParse(sample).success) {
          add(channel, 'invalid-sample-accepted', `invalid[${index}] passes the schema`)
        }
      })
    }
  }
  return problems
}
