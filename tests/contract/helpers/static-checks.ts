import { z } from 'zod'
import type { HandlerFiles } from '../../../src/main/ipc/router'
import {
  buildRegistry,
  checkSamples,
  domainNameOfFile,
  expectedApiKeys,
  isHandlerSet,
  type Registry,
} from '../../../src/shared/ipc/core'
import { messageOf, problem, type Problem } from './problems'

// The checks that need no running code: what the domain files declare, what the handler files
// provide, and what the preload bridge exposes (docs/plan/05 section 6, checks 1 to 4). Each returns
// the problems it found and never throws for a defect of the thing under test.

/** The result of `import.meta.glob('src/shared/ipc/*.ts', { eager: true })`, by file path. */
export type DomainModules = Readonly<Record<string, unknown>>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function member(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined
}

/** The registry of `modules`, or the message of what makes it impossible to build. */
export function tryBuildRegistry(
  modules: DomainModules,
): { readonly registry: Registry } | { readonly failure: string } {
  const contracts: Record<string, unknown> = {}
  for (const [file, module] of Object.entries(modules)) contracts[file] = member(module, 'contract')
  try {
    return { registry: buildRegistry(contracts) }
  } catch (error) {
    return { failure: messageOf(error) }
  }
}

// ---------------------------------------------------------------------------------------------
// 1. Schemas
// ---------------------------------------------------------------------------------------------

/**
 * Check 1: every domain exports a contract, and the request and response of each invoke channel and
 * the payload of each event channel are zod schemas. Channel names, duplicate channels and clashing
 * `window.keyrec` keys are `buildRegistry`'s rules, and a violation is reported here too, so that
 * one failing check names it instead of the whole file failing to load.
 */
export function checkSchemas(modules: DomainModules): Problem[] {
  const problems: Problem[] = []
  for (const [file, module] of Object.entries(modules)) {
    const domain = domainNameOfFile(file)
    const contract = member(module, 'contract')
    if (!isRecord(contract) || contract['kind'] !== 'ipc-contract') {
      problems.push(
        problem(
          'schemas',
          domain,
          '*',
          'export `contract` from defineContract({ invoke?, events? })',
        ),
      )
      continue
    }
    const sections: [string, readonly string[]][] = [
      ['invoke', ['request', 'response']],
      ['events', ['payload']],
    ]
    for (const [section, parts] of sections) {
      const specs = contract[section]
      if (!isRecord(specs)) {
        problems.push(problem('schemas', domain, '*', `the contract has no \`${section}\` record`))
        continue
      }
      for (const [channel, spec] of Object.entries(specs)) {
        for (const part of parts) {
          if (!(member(spec, part) instanceof z.ZodType)) {
            problems.push(problem('schemas', domain, channel, `${part} is not a zod schema`))
          }
        }
      }
    }
  }
  if (problems.length === 0) {
    const built = tryBuildRegistry(modules)
    if ('failure' in built) problems.push(problem('schemas', '*', '*', built.failure))
  }
  return problems
}

// ---------------------------------------------------------------------------------------------
// 2. Samples
// ---------------------------------------------------------------------------------------------

/**
 * Check 2: every channel has samples, at least one valid and at least one invalid, every valid one
 * passes the schema and every invalid one fails it. For an invoke channel the samples are requests,
 * and for an event channel they are payloads (the payload alone: what `emit` takes and what a
 * listener receives, never an `[event, payload]` pair). This is `checkSamples` of src/shared/ipc/core.ts
 * with its answer shaped as the suite's problems.
 */
export function checkSampleExports(modules: DomainModules): Problem[] {
  const built = tryBuildRegistry(modules)
  if ('failure' in built) {
    return [
      problem('samples', '*', '*', `not checked, the contracts cannot be built: ${built.failure}`),
    ]
  }
  return checkSamples(modules).map((found) =>
    problem('samples', found.domain, found.channel, `${found.problem}: ${found.detail}`),
  )
}

// ---------------------------------------------------------------------------------------------
// 3. Handlers
// ---------------------------------------------------------------------------------------------

/**
 * Check 3: handler parity. Every invoke channel has a handler in `handlers/<domain>.ts`; every
 * handler file belongs to a domain, default-exports `defineHandlers(...)` and handles only invoke
 * channels of its own contract. (The router answers a channel without a handler with IPC_E_NO_HANDLER
 * and only warns, so a missing handler would otherwise surface in front of a person.)
 */
export async function checkHandlers(
  modules: DomainModules,
  handlerFiles: HandlerFiles,
): Promise<Problem[]> {
  const built = tryBuildRegistry(modules)
  if ('failure' in built) {
    return [
      problem('handlers', '*', '*', `not checked, the contracts cannot be built: ${built.failure}`),
    ]
  }
  const { registry } = built
  const problems: Problem[] = []
  const handled = new Map<string, Set<string>>()

  for (const file of Object.keys(handlerFiles).sort()) {
    const load = handlerFiles[file]
    if (load === undefined) continue
    const name = domainNameOfFile(file)
    const domain = registry.domains.get(name)
    if (domain === undefined) {
      problems.push(
        problem(
          'handlers',
          name,
          '*',
          `${file} has no contract: src/shared/ipc/${name}.ts is missing`,
        ),
      )
      continue
    }
    let exported: unknown
    try {
      exported = await load()
    } catch (error) {
      problems.push(
        problem('handlers', name, '*', `the handler module failed to load: ${messageOf(error)}`),
      )
      continue
    }
    const set = member(exported, 'default')
    if (!isHandlerSet(set)) {
      problems.push(
        problem(
          'handlers',
          name,
          '*',
          'the default export must be defineHandlers(contract, { ... })',
        ),
      )
      continue
    }
    const invoke = new Set(domain.invoke.map((info) => info.channel))
    const events = new Set(domain.events.map((info) => info.channel))
    const provided = new Set<string>()
    for (const [channel, handler] of Object.entries(set.handlers)) {
      if (!invoke.has(channel)) {
        const why = events.has(channel)
          ? 'it is an event channel'
          : 'the contract does not declare it'
        problems.push(problem('handlers', name, channel, `has a handler, but ${why}`))
      } else if (typeof handler !== 'function') {
        problems.push(problem('handlers', name, channel, 'the handler is not a function'))
      } else {
        provided.add(channel)
      }
    }
    handled.set(name, provided)
  }

  for (const domain of registry.domains.values()) {
    for (const info of domain.invoke) {
      if (handled.get(domain.name)?.has(info.channel) !== true) {
        problems.push(
          problem(
            'handlers',
            domain.name,
            info.channel,
            `has no handler: add it to src/main/ipc/handlers/${domain.name}.ts`,
          ),
        )
      }
    }
  }
  return problems
}

// ---------------------------------------------------------------------------------------------
// 4. The key tree of window.keyrec
// ---------------------------------------------------------------------------------------------

/** The own keys of every namespace of a bridge, sorted: the tree that `expectedApiKeys` lists. */
export function keyTreeOf(bridge: unknown): Record<string, string[]> {
  if (!isRecord(bridge)) return {}
  return Object.fromEntries(
    Object.entries(bridge).map(([namespace, members]) => [
      namespace,
      isRecord(members) ? Object.keys(members).sort() : [],
    ]),
  )
}

/** Whether `needle` can be reached from `value` by following own properties. */
function reaches(value: unknown, needle: unknown, seen = new Set<unknown>()): boolean {
  if (value === needle) return true
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return false
  if (seen.has(value)) return false
  seen.add(value)
  return Object.values(value).some((child: unknown) => reaches(child, needle, seen))
}

/**
 * Check 4: `window.keyrec` has exactly the keys that the contract gives it and nothing more. A key
 * that no channel makes, a namespace that no domain has (`platform`, `ipcRenderer`), a key that is
 * missing and a member that is not a function are all problems. `secrets` are values that must not be
 * reachable from the bridge at all (`ipcRenderer` and its methods).
 */
export function checkKeyTree(
  registry: Registry,
  bridge: unknown,
  secrets: readonly unknown[] = [],
): Problem[] {
  if (!isRecord(bridge)) return [problem('key-tree', '*', 'window.keyrec', 'is not an object')]
  const expected = expectedApiKeys(registry)
  const actual = keyTreeOf(bridge)
  const problems: Problem[] = []

  const ownerOf = (namespace: string): string => {
    for (const info of [...registry.invoke.values(), ...registry.events.values()]) {
      if (info.namespace === namespace) return info.domain
    }
    return '*'
  }

  for (const namespace of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
    const wanted = expected[namespace]
    const found = actual[namespace]
    if (wanted === undefined) {
      problems.push(
        problem(
          'key-tree',
          '*',
          namespace,
          'window.keyrec exposes it, but no contract has this namespace',
        ),
      )
      continue
    }
    const owner = ownerOf(namespace)
    if (found === undefined) {
      problems.push(problem('key-tree', owner, namespace, 'is missing from window.keyrec'))
      continue
    }
    for (const key of found.filter((candidate) => !wanted.includes(candidate))) {
      problems.push(
        problem(
          'key-tree',
          owner,
          `${namespace}.${key}`,
          'is exposed, but no channel of the contract makes it',
        ),
      )
    }
    for (const key of wanted.filter((candidate) => !found.includes(candidate))) {
      problems.push(
        problem('key-tree', owner, `${namespace}.${key}`, 'is missing from window.keyrec'),
      )
    }
    const members = bridge[namespace]
    if (!isRecord(members)) {
      problems.push(problem('key-tree', owner, namespace, 'is not an object'))
      continue
    }
    for (const [key, value] of Object.entries(members)) {
      if (typeof value !== 'function') {
        problems.push(problem('key-tree', owner, `${namespace}.${key}`, 'is not a function'))
      }
    }
  }

  if (Object.getOwnPropertySymbols(bridge).length > 0) {
    problems.push(problem('key-tree', '*', 'window.keyrec', 'has a symbol key'))
  }
  if (secrets.some((secret) => reaches(bridge, secret))) {
    problems.push(
      problem(
        'key-tree',
        '*',
        'window.keyrec',
        'ipcRenderer (or one of its methods) is reachable from it',
      ),
    )
  }
  return problems
}
