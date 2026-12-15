import { onBeforeUnmount, onMounted, watch, type Ref } from 'vue'
import { placePopup, type PopupAlign, type PopupSide, type Size } from './placement.ts'

/**
 * What Menu and Select share (UI-12): a pop-up that is open or not, and what that takes from the
 * page. While `open` is true:
 *
 *  - the pop-up goes to the top layer (the Popover API, `popover="manual"` in the template), so no
 *    `overflow: hidden` ancestor clips it, no `backdrop-filter` ancestor becomes its containing
 *    block, and no z-index fight is possible. Where the API is missing (jsdom) it is still a
 *    `position: fixed` box, which is all that the tests need;
 *  - it sits against the anchor, by placement.ts: below it or above, at its start or its end, never
 *    outside the window, and with a `max-height` when the room is smaller than the content. The
 *    position is written to the element's style from script (the CSSOM, which the CSP allows), at
 *    once, so a caller can focus the pop-up right after it opened. `data-side` and `data-align`
 *    say what was chosen;
 *  - it is placed again when the window is resized or the page scrolls, so that a pop-up that stays
 *    open follows its anchor. Its own scrolling does not count;
 *  - a press outside both the anchor and the pop-up calls `onOutside`, which is the owner's cue to
 *    close. The anchor is left out so that the click that closes a menu through its button is not
 *    pre-empted by this.
 *
 * The owner mounts the pop-up with `v-if="open"` and sets the two refs.
 */
export interface UsePopupOptions {
  readonly open: Readonly<Ref<boolean>>
  /** The element that opens the pop-up: the pop-up is placed against its box. */
  readonly anchor: Readonly<Ref<HTMLElement | null>>
  readonly popup: Readonly<Ref<HTMLElement | null>>
  readonly side?: Readonly<Ref<PopupSide>>
  readonly align?: Readonly<Ref<PopupAlign>>
  /** Make the pop-up at least as wide as its anchor, which is what the list of a select does. */
  readonly matchWidth?: boolean
  readonly onOutside?: (event: PointerEvent) => void
  /** Runs after every placement (opening, resize, scroll), once the pop-up is where it shows. */
  readonly onPlaced?: (popup: HTMLElement) => void
}

export interface UsePopup {
  /** Places the pop-up again. It runs on its own on resize and scroll. */
  reposition: () => void
}

/**
 * The size of the pop-up on the page, its transform left out. A Menu comes in scaled from 0.9
 * (Menu.vue, DESIGN_SPEC 2.8), and it is placed in that first frame: by its box on screen it would
 * be placed 10% too small, and once the scale reached 1 it would end 10% of its size past the edge
 * it lines up with (the end of its button, or the button it opens over). The computed width and
 * height are the size of the layout, fractions kept, and both pop-ups are `box-sizing: border-box`
 * (Menu.vue), so they hold the padding as the box does. Where nothing is laid out (jsdom) they are
 * not numbers, and the box on screen stands in.
 */
function layoutSize(popup: HTMLElement): Size {
  const box = popup.getBoundingClientRect()
  const style = getComputedStyle(popup)
  const width = Number.parseFloat(style.width)
  const height = Number.parseFloat(style.height)
  return {
    width: Number.isFinite(width) ? width : box.width,
    height: Number.isFinite(height) ? height : box.height,
  }
}

export function usePopup(options: UsePopupOptions): UsePopup {
  function reposition(): void {
    const anchor = options.anchor.value
    const popup = options.popup.value
    if (anchor === null || popup === null) return
    const anchorBox = anchor.getBoundingClientRect()
    if (options.matchWidth === true) popup.style.minInlineSize = `${String(anchorBox.width)}px`
    // The natural size: no height cap from an earlier placement, and room to be as wide as it likes.
    // Taking the cap off lets a scroller shrink its range, which the browser answers by moving the
    // scroll position, so the position is put back at the end.
    const scrolled = popup.scrollTop
    popup.style.maxHeight = ''
    popup.style.left = '0px'
    popup.style.top = '0px'
    const size = layoutSize(popup)
    const root = document.documentElement
    const placement = placePopup({
      anchor: anchorBox,
      popup: size,
      viewport: { width: root.clientWidth, height: root.clientHeight },
      side: options.side?.value,
      align: options.align?.value,
    })
    popup.style.left = `${String(placement.left)}px`
    popup.style.top = `${String(placement.top)}px`
    // Only a pop-up that is taller than its room is capped (and then scrolls). One that fits keeps
    // the cap of its own stylesheet, if it has one.
    if (size.height > placement.maxHeight)
      popup.style.maxHeight = `${String(placement.maxHeight)}px`
    popup.scrollTop = scrolled
    popup.dataset.side = placement.side
    popup.dataset.align = placement.align
    options.onPlaced?.(popup)
  }

  function onPointerDown(event: PointerEvent): void {
    const target = event.target
    if (!(target instanceof Node)) return
    if (options.popup.value?.contains(target) === true) return
    if (options.anchor.value?.contains(target) === true) return
    options.onOutside?.(event)
  }

  function onScroll(event: Event): void {
    // The list of a select scrolls inside itself: its anchor does not move.
    const target = event.target
    if (target instanceof Node && options.popup.value?.contains(target) === true) return
    reposition()
  }

  function onResize(): void {
    reposition()
  }

  let attached = false

  function attach(): void {
    if (attached) return
    attached = true
    try {
      options.popup.value?.showPopover()
    } catch {
      // No Popover API (jsdom), or the popup went away already.
    }
    reposition()
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
  }

  function detach(): void {
    if (!attached) return
    attached = false
    document.removeEventListener('pointerdown', onPointerDown, true)
    document.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('resize', onResize)
  }

  // After the DOM patch, so that the template refs hold the pop-up that `v-if` has just mounted.
  watch(
    options.open,
    (isOpen) => {
      if (isOpen) attach()
      else detach()
    },
    { flush: 'post' },
  )

  // Open from the start (a parent that binds `open` to true): the refs are set once mounted.
  onMounted(() => {
    if (options.open.value) attach()
  })

  onBeforeUnmount(detach)

  return { reposition }
}
