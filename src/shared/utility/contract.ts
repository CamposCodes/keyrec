/**
 * The vocabulary of a utility process contract (ARCH-13): what the main process may ask a utility
 * process to do, and what the process may tell main while it works.
 *
 * This file imports `zod` types and nothing else: no Electron, no Node. Main (the spawner in
 * `src/main/utility/spawn.ts`) and the utility process (the runtime in `src/utility/runtime.ts`)
 * both import it, so they agree on every message by construction.
 *
 * ## One contract per utility process
 *
 *     // src/utility/transcriber/contract.ts
 *     export const transcriberContract = defineUtilityContract({
 *       requests: {
 *         // main -> process, request/response. Both sides validate the payload.
 *         ping: { request: z.strictObject({ echo: z.string() }), response: z.strictObject({ ... }) },
 *       },
 *       events: {
 *         // process -> main push, validated before it is sent and again when it arrives.
 *         progress: { payload: z.strictObject({ jobId: z.string(), pct: z.number() }) },
 *       },
 *     })
 *
 * The spawner takes the contract (`createUtilityProcess({ contract, ... })`) and gives back a
 * handle with `request('ping', ...)` and `onEvent('progress', ...)` typed from it. The process
 * implements it with `runUtilityProcess(contract, { handlers })`.
 *
 * ## Conventions (the same as the IPC contracts in `src/shared/ipc/core.ts`)
 *
 * - A name is lowerCamelCase: `ping`, `work`, `loadModel`.
 * - One payload per request. `request: z.void()` means "no argument". Prefer `z.strictObject`:
 *   zod strips unknown keys by default, and a strict schema rejects them instead.
 * - The schema runs on both sides of the wire and the receiver gets the parsed (`z.output`) value,
 *   so do not use transforms that change the shape: a value would be transformed twice.
 * - Payloads cross a MessagePort by structured clone. Plain data only: no functions, no class
 *   instances that must survive, no `Error` objects that carry a custom property (the runtime
 *   turns a handler's thrown error into text and a code on its own).
 * - Events are one-way. Anything that needs an answer is a request.
 */
import type { z } from 'zod'

/** Any zod schema. */
export type AnySchema = z.ZodType

export interface UtilityRequestSpec {
  readonly request: AnySchema
  readonly response: AnySchema
}

export interface UtilityEventSpec {
  readonly payload: AnySchema
}

// The keys are request and event names. The type cannot say "lowerCamelCase", so
// `defineUtilityContract` checks every name at run time. Typing them as plain strings still makes
// the compiler check every value.
export type UtilityRequestMap = { readonly [name: string]: UtilityRequestSpec }
export type UtilityEventMap = { readonly [name: string]: UtilityEventSpec }

/** The part of a contract that the type helpers look at. */
export interface UtilityContractShape {
  readonly requests: UtilityRequestMap
  readonly events: UtilityEventMap
}

/** What `defineUtilityContract` returns. The `kind` brand lets the runtime spot a wrong value. */
export interface UtilityContract extends UtilityContractShape {
  readonly kind: 'utility-contract'
}

/** What a section left out of `defineUtilityContract` is: no messages. */
export type NoMessages = { readonly [K in never]: never }

const MESSAGE_NAME = /^[a-z][a-zA-Z0-9]{0,63}$/

function assertNames(section: string, names: readonly string[]): void {
  for (const name of names) {
    if (!MESSAGE_NAME.test(name)) {
      throw new Error(
        `"${name}" is not a valid ${section} name: use lowerCamelCase letters and digits, at most 64 characters`,
      )
    }
  }
}

/**
 * Declares the messages of one utility process. Throws when a name is not lowerCamelCase, which
 * also rules out `__proto__`, so a name can never reach an inherited property of the maps.
 */
export function defineUtilityContract<
  const R extends UtilityRequestMap = NoMessages,
  const E extends UtilityEventMap = NoMessages,
>(spec: {
  readonly requests?: R
  readonly events?: E
}): { readonly kind: 'utility-contract'; readonly requests: R; readonly events: E } {
  // An omitted section is the empty record, which is what `R` and `E` default to.
  const requests = spec.requests ?? ({} as R)
  const events = spec.events ?? ({} as E)
  assertNames('request', Object.keys(requests))
  assertNames('event', Object.keys(events))
  return Object.freeze({ kind: 'utility-contract' as const, requests, events })
}

export function isUtilityContract(value: unknown): value is UtilityContract {
  return (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    value.kind === 'utility-contract' &&
    'requests' in value &&
    typeof value.requests === 'object' &&
    value.requests !== null &&
    'events' in value &&
    typeof value.events === 'object' &&
    value.events !== null
  )
}

// ---------------------------------------------------------------------------------------------
// Types derived from a contract
// ---------------------------------------------------------------------------------------------

export type RequestName<C extends UtilityContractShape> = keyof C['requests'] & string
export type EventName<C extends UtilityContractShape> = keyof C['events'] & string

/** What a caller in main passes to `request` (`z.input` of the request schema). */
export type RequestInput<C extends UtilityContractShape, T extends RequestName<C>> = z.input<
  C['requests'][T]['request']
>
/** What the handler in the process receives (`z.output` of the request schema). */
export type RequestParsed<C extends UtilityContractShape, T extends RequestName<C>> = z.output<
  C['requests'][T]['request']
>
/** What the handler returns (`z.input` of the response schema). */
export type ResponseInput<C extends UtilityContractShape, T extends RequestName<C>> = z.input<
  C['requests'][T]['response']
>
/** What the caller in main gets back (`z.output` of the response schema). */
export type RequestResult<C extends UtilityContractShape, T extends RequestName<C>> = z.output<
  C['requests'][T]['response']
>
/** What the process passes to `emit` (`z.input` of the payload schema). */
export type EventInput<C extends UtilityContractShape, T extends EventName<C>> = z.input<
  C['events'][T]['payload']
>
/** What a listener in main receives (`z.output` of the payload schema). */
export type EventPayload<C extends UtilityContractShape, T extends EventName<C>> = z.output<
  C['events'][T]['payload']
>
