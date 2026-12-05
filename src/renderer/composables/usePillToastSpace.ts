import { getCurrentInstance, onBeforeUnmount, watch, type Ref } from 'vue'

// The toasts under the pill (Jornada 12, "Toast 280 sob a pílula"). The pill's window is 248×48, so a
// toast drawn under the pill would be cut off. App.vue puts a ToastHost there, and this composable
// tells main how high it is (`recording.setToastSpace`): main grows the window to hold it and shrinks
// it back when the toasts are gone (src/main/windows/popup.ts, "Toasts under the pill").
//
// The height is the host's own, measured with a ResizeObserver, so it counts every toast and the gap
// between them, and a toast that is leaving until its fade-out ends: the window shrinks after it. Only
// a change is sent, and 0 when the host goes (the pill became a panel, or the page unloads).

type ToastSpaceBridge = Pick<Window['keyrec']['recording'], 'setToastSpace'>

export function usePillToastSpace(
  host: Readonly<Ref<HTMLElement | null | undefined>>,
  bridge: ToastSpaceBridge = window.keyrec.recording,
): void {
  let sent = 0
  const send = (height: number): void => {
    const next = Math.max(0, Math.ceil(height))
    if (next === sent) return
    sent = next
    bridge.setToastSpace({ height: next }).catch(() => undefined)
  }

  let observer: ResizeObserver | undefined
  const stopWatching = watch(
    host,
    (element) => {
      observer?.disconnect()
      observer = undefined
      if (element == null) {
        send(0)
        return
      }
      send(element.getBoundingClientRect().height)
      if (typeof ResizeObserver === 'undefined') return
      observer = new ResizeObserver(() => {
        send(element.getBoundingClientRect().height)
      })
      observer.observe(element)
    },
    { immediate: true, flush: 'post' },
  )

  if (getCurrentInstance()) {
    onBeforeUnmount(() => {
      stopWatching()
      observer?.disconnect()
      observer = undefined
      send(0)
    })
  }
}
