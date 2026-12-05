import { getCurrentInstance, onBeforeUnmount, watch, type Ref } from 'vue'

// The room under the pill (DESIGN_SPEC 4.4, Jornadas 10 and 12). The pill's window is 248×48, so the
// ⋯ menu and the toasts, which show under the pill, would be cut off. This composable tells main how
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

type PillSpaceBridge = Pick<Window['keyrec']['recording'], 'setPillSpace'>

interface PillSpaceTargets {
  readonly toasts: Readonly<Ref<HTMLElement | null | undefined>>
  readonly menuScope: Readonly<Ref<HTMLElement | null | undefined>>
}

export const PILL_MENU_SELECTOR = '.kr-menu'

const heightOf = (element: Element | null | undefined): number =>
  element == null ? 0 : Math.max(0, Math.ceil(element.getBoundingClientRect().height))

export function usePillSpace(
  targets: PillSpaceTargets,
  bridge: PillSpaceBridge = window.keyrec.recording,
): void {
  let sent = { menu: 0, toasts: 0 }
  let toastsElement: HTMLElement | null | undefined
  let menuElement: Element | null = null

  const send = (): void => {
    const next = { menu: heightOf(menuElement), toasts: heightOf(toastsElement) }
    if (next.menu === sent.menu && next.toasts === sent.toasts) return
    sent = next
    bridge.setPillSpace(next).catch(() => undefined)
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
}
