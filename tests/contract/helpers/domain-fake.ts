import type { ErrorCode } from '../../../src/shared/errors'
import { domainNameOfFile } from '../../../src/shared/ipc/core'

// How a domain tells the contract suite (TEST-05) what its handlers need around them. The suite runs
// the real handler files through the real router, so whatever a handler reaches for (a settings
// service, the library, the OS permissions, `desktopCapturer`) has to be a fake while it runs
// (docs/plan/05 section 6, check 6: "handlers run with their services faked").
//
// A domain that needs nothing needs no file: the suite runs its handlers as they are. A domain that
// needs something adds ONE file, `tests/contract/helpers/fakes/<domain>.ts` (the file name is the
// domain name, as for `src/main/ipc/handlers/<domain>.ts`), and the suite finds it by a glob, so no
// existing file changes:
//
//     import { defineDomainFake } from '../domain-fake'
//
//     export default defineDomainFake({
//       scenarios: [
//         {
//           name: 'an empty library',
//           setup: () => {
//             setActiveLibrary(openLibrary({ path: MEMORY }))
//             return () => closeLibrary()        // what undoes it
//           },
//         },
//       ],
//     })
//
// What a fake installs must be a seam that the service already has (`setSettingsService`,
// `setPermissionsOverride`, `setActiveLibrary`, `setCaptureWindow`, `setCaptureCapabilitiesOverride`)
// or a member of the `electron` fake (helpers/electron.ts), never a change to the code under test.

/** What undoes a scenario: the suite calls it after the channel it was set up for. */
export type Teardown = () => void | Promise<void>

export interface Scenario {
  readonly name: string
  /**
   * Registered error codes that a valid sample may legitimately end in under THIS scenario, per
   * channel, for a scenario whose point is the failure (the library has no such recording, so that
   * `library.open` answers `STO_E_FILE_MISSING`, which the contract lists). Any other rejection of
   * a valid sample is a problem, and so is one of these in a scenario that did not declare it. Prefer a
   * scenario in which the sample succeeds, and keep the failing one as the extra.
   */
  readonly expectedErrors?: Readonly<Record<string, readonly ErrorCode[]>>
  /**
   * Installs the fake services. The suite calls it before EVERY channel, so each channel starts from
   * the same state and one channel's changes (a setting written, a poll started) never reach the
   * next. A scenario is one state of the faked world; a domain whose answer has several shapes (a
   * permission on macOS, on Windows and on Linux) lists one scenario for each, and every valid sample
   * is run under all of them. Returns what undoes it, or nothing when there is nothing to undo (which
   * is why `void` is in the union).
   */
  // eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- see the comment above
  setup(): void | Teardown | Promise<void | Teardown>
}

/** A domain that is a contract with placeholder handlers: its channels answer IPC_E_NO_HANDLER. */
export interface NotImplemented {
  /** The task that replaces the placeholder (`TRX-10`). It goes into the message that says to delete this. */
  readonly until: string
  /** The channels that are placeholders. Default: every invoke channel of the domain. */
  readonly channels?: readonly string[]
}

export interface DomainFake {
  /** At least one. A domain with no fake file runs one scenario that installs nothing. */
  readonly scenarios: readonly [Scenario, ...Scenario[]]
  /**
   * Channels whose handler is still a placeholder that answers IPC_E_NO_HANDLER (a contract that
   * lands before its service, such as `trx` before TRX-10). The suite accepts that answer for a valid
   * sample of these channels and nothing else. It is not a way to skip a domain: a payload that is
   * wrong and a sender that is foreign are refused by the router before the handler, and still
   * checked. And it expires: once a marked channel answers a valid sample, the suite fails and says
   * to delete the marker, so a placeholder that was replaced does not leave the check weakened.
   */
  readonly notImplemented?: NotImplemented
}

export function defineDomainFake(fake: DomainFake): DomainFake {
  return fake
}

/** The scenario of a domain that has no fake file: nothing is installed. */
export const NO_FAKE: DomainFake = {
  scenarios: [{ name: 'no fake services', setup: () => undefined }],
}

/**
 * The fakes by domain name, from the result of `import.meta.glob('./fakes/*.ts', { eager: true })`.
 * A file that does not default-export `defineDomainFake(...)` is an error, so a mistake shows up here
 * and not as a domain that quietly runs unfaked.
 */
export function collectFakes(modules: Readonly<Record<string, unknown>>): Map<string, DomainFake> {
  const fakes = new Map<string, DomainFake>()
  for (const [file, module] of Object.entries(modules)) {
    const fake: unknown =
      typeof module === 'object' && module !== null ? Reflect.get(module, 'default') : null
    if (!isDomainFake(fake)) {
      throw new Error(`${file}: the default export must be defineDomainFake({ scenarios: [...] })`)
    }
    fakes.set(domainNameOfFile(file), fake)
  }
  return fakes
}

function isDomainFake(value: unknown): value is DomainFake {
  if (typeof value !== 'object' || value === null) return false
  const scenarios: unknown = Reflect.get(value, 'scenarios')
  return (
    Array.isArray(scenarios) &&
    scenarios.length > 0 &&
    scenarios.every(
      (scenario: unknown) =>
        typeof scenario === 'object' &&
        scenario !== null &&
        typeof Reflect.get(scenario, 'name') === 'string' &&
        typeof Reflect.get(scenario, 'setup') === 'function',
    )
  )
}
