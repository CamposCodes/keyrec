import type { KeyrecApi } from '../../shared/ipc/core'

// The bridge that stands in for `window.keyrec` when a page of the pop-up is opened without the
// preload: in a window that some code made by hand, or in the SEC-17 check that the built page runs
// from app:// (tests/e2e/security/app-protocol.spec.ts). Main would never open the pop-up so, but the
// page must not fall over: it mounts and shows its first state (`boot`), and says once, in the console,
// why it does nothing. Main writes console errors of a page to its log.
//
// Every call rejects with BRIDGE_MISSING_MESSAGE, every `on<Event>` listens to nothing and returns a
// stop that does nothing. The callers already treat a rejection as "no answer".

export const BRIDGE_MISSING_MESSAGE =
  'window.keyrec is missing: this page was opened without the KEYREC preload, so it cannot reach the app'

const isListener = (name: string): boolean => /^on[A-Z]/u.test(name)

function stop(): void {
  // Nothing to stop: nothing listens.
}

function namespace(): object {
  return new Proxy(
    {},
    {
      get(_target, name) {
        // Not a thenable, and no method for a symbol (a Vue or console probe).
        if (typeof name !== 'string' || name === 'then') return undefined
        if (isListener(name)) return () => stop
        return () => Promise.reject(new Error(BRIDGE_MISSING_MESSAGE))
      },
    },
  )
}

/** An inert `KeyrecApi`: see the header. */
export function createMissingBridge(): KeyrecApi {
  const namespaces = new Map<string, object>()
  return new Proxy(
    {},
    {
      get(_target, name) {
        if (typeof name !== 'string' || name === 'then') return undefined
        let found = namespaces.get(name)
        if (found === undefined) {
          found = namespace()
          namespaces.set(name, found)
        }
        return found
      },
    },
  ) as KeyrecApi
}

/**
 * `window.keyrec`, or, when the preload did not put it there, the inert stand-in, installed on
 * `window` once so that every reader gets it, with one console error that says why.
 */
export function ensureBridge(target: { keyrec?: KeyrecApi } = window): KeyrecApi {
  if (target.keyrec !== undefined) return target.keyrec
  const bridge = createMissingBridge()
  Object.defineProperty(target, 'keyrec', { value: bridge, enumerable: true })
  console.error(`[keyrec] ${BRIDGE_MISSING_MESSAGE}. The page shows its first state only.`)
  return bridge
}
