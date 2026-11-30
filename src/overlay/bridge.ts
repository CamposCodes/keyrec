import { inject, type InjectionKey } from 'vue'
import type { KeyrecApi } from '../shared/ipc/core'

// The page's way to main (CAP-08): `window.keyrec.overlay`, which the preload built from the contract
// in src/shared/ipc/overlay.ts. The page starter (./boot.ts) is given the whole bridge and provides this
// part of it to the components, so that they use the one it was given and not a global. A component
// mounted without a starter, as the tests of the components do, gets `window.keyrec.overlay`.

export type OverlayBridge = KeyrecApi['overlay']

export const OVERLAY_BRIDGE: InjectionKey<OverlayBridge> = Symbol('keyrec overlay bridge')

/** The bridge to main, for the setup function of a component. */
export function useOverlayBridge(): OverlayBridge {
  // The `true` makes the second argument a factory, which only runs when nothing was provided.
  return inject(OVERLAY_BRIDGE, () => window.keyrec.overlay, true)
}
