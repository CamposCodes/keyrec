import {
  getCurrentInstance,
  onBeforeUnmount,
  shallowRef,
  watch,
  type Ref,
  type ShallowRef,
} from 'vue'
import type { PillGrowthAnswer } from '../../shared/ipc/recording'

// The room under the pill (DESIGN_SPEC 4.4, Jornadas 10 and 12), and under a panel (3.7: a panel's
// alerts show 12px under it, 328 wide). The pill's window is 280×48, so the ⋯ menu and the toasts,
// which show under the pill, would be cut off; a panel's window is the panel. This composable tells main how
// high they are (`recording.setPillSpace`): main grows the window to hold them and shrinks it back
// when they are gone (src/main/windows/popup.ts, "Room under the pill").
//
//   toasts  the ToastHost that App.vue puts under the pill. Its own height, so it counts every toast
//           and the gap between them, and a toast that is leaving until its fade-out ends: the window
//           shrinks after it.
//   menu    where the ⋯ menu of the pill opens: the pill's Surface. The menu is a popover that the
//           pill's view mounts while it is open; it is found from here (`.kr-menu` inside the scope,
//           watched with a MutationObserver), so the view does not have to say anything. App.vue
//           puts it where the design draws it, at its natural height.
//
// Both are measured with a ResizeObserver. Only a change is sent, and 0 for what goes (the menu
// closes, the pill becomes a panel, or the page unloads).
//
// Which way. Main answers each call with the way the window grows (`growth`): `down`, the design, or
// `up` for a pill in the lower half of its work area, whose menu and toasts App.vue then draws above
// it. The way has to be known before the window grows, or the page would draw the room on the wrong
// side for a frame. So when something opens (all was 0, and now something is not), the composable
// first asks with zeros, which changes nothing in main and answers the way the room would open from
// where the pill is now, and sends the height once the answer is in. Main decides the way at that
// moment too, from the same place, so the two agree; while it stays open the way does not change.

type PillSpaceBridge = Pick<Window['keyrec']['recording'], 'setPillSpace'>

interface PillSpaceTargets {
  readonly toasts: Readonly<Ref<HTMLElement | null | undefined>>
  readonly menuScope: Readonly<Ref<HTMLElement | null | undefined>>
}

export const PILL_MENU_SELECTOR = '.kr-menu'

/**
 * The height an element takes, transform left out: the menu opens scaled from 0.9 (Menu.vue, 2026-12-14),
 * and the box on screen of that first frame would give main a window 10% too short, which no resize
 * would correct (a transform is not a resize). `offsetHeight` is the layout height; the box on screen
 * covers what it rounds down.
 */
const heightOf = (element: Element | null | undefined): number => {
  if (element == null) return 0
  const layout = element instanceof HTMLElement ? element.offsetHeight : 0
  return Math.max(0, layout, Math.ceil(element.getBoundingClientRect().height))
}

export interface Space {
  readonly menu: number
  readonly toasts: number
}

const NOTHING: Space = { menu: 0, toasts: 0 }
const isNothing = (space: Space): boolean => space.menu === 0 && space.toasts === 0

export interface PillSpaceState {
  /** Which way the pill's window grows for the menu and the toasts, as main last said. */
  readonly growth: Readonly<ShallowRef<PillGrowthAnswer>>
  /**
   * What main last made room for, once it has (the answer is in): App.vue keeps a panel at its own
   * height above that room, and shows its alerts in it.
   */
  readonly room: Readonly<ShallowRef<Space>>
}

export function usePillSpace(
  targets: PillSpaceTargets,
  bridge: PillSpaceBridge = window.keyrec.recording,
): PillSpaceState {
  /** What main has been told, or is about to be told once the way is known. */
  let sent: Space = NOTHING
  /** A question with zeros is on its way: what opens is sent when its answer is in. */
  let asking = false
  let toastsElement: HTMLElement | null | undefined
  let menuElement: Element | null = null
  const growth = shallowRef<PillGrowthAnswer>('down')
  const room = shallowRef<Space>(NOTHING)

  const tell = (space: Space): Promise<void> =>
    bridge.setPillSpace(space).then(
      // A stand-in bridge (the component tests) answers nothing: the way stays what it was.
      (answer: { readonly growth?: PillGrowthAnswer } | undefined) => {
        if (answer?.growth !== undefined) growth.value = answer.growth
        room.value = space
      },
      () => undefined,
    )

  const send = (): void => {
    const next = { menu: heightOf(menuElement), toasts: heightOf(toastsElement) }
    if (next.menu === sent.menu && next.toasts === sent.toasts) return
    const opening = isNothing(sent) && !isNothing(next)
    sent = next
    // The answer to the question sends whatever is there by then.
    if (asking) return
    if (!opening) {
      void tell(next)
      return
    }
    asking = true
    void tell(NOTHING).then(() => {
      asking = false
      // If it closed again in the meantime, main never heard of it, and there is nothing to say.
      if (!isNothing(sent)) void tell(sent)
    })
  }

  const resizes = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(send)

  const stopToasts = watch(
    targets.toasts,
    (element) => {
      if (toastsElement != null) resizes?.unobserve(toastsElement)
      toastsElement = element
      if (element != null) resizes?.observe(element)
      send()
    },
    { immediate: true, flush: 'post' },
  )

  let mutations: MutationObserver | undefined
  const findMenu = (scope: HTMLElement | null | undefined): void => {
    const found = scope?.querySelector(PILL_MENU_SELECTOR) ?? null
    if (found === menuElement) return
    if (menuElement !== null) resizes?.unobserve(menuElement)
    menuElement = found
    if (found !== null) resizes?.observe(found)
    send()
  }
  const stopMenu = watch(
    targets.menuScope,
    (scope) => {
      mutations?.disconnect()
      mutations = undefined
      findMenu(scope)
      if (scope == null) return
      mutations = new MutationObserver(() => {
        findMenu(scope)
      })
      mutations.observe(scope, { childList: true, subtree: true })
    },
    { immediate: true, flush: 'post' },
  )

  if (getCurrentInstance()) {
    onBeforeUnmount(() => {
      stopToasts()
      stopMenu()
      mutations?.disconnect()
      resizes?.disconnect()
      toastsElement = undefined
      menuElement = null
      send()
    })
  }

  return { growth, room }
}
