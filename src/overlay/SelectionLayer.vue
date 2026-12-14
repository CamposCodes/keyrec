<!--
  The selection (CAP-08, DESIGN_SPEC 4.2): a full-screen crosshair over the screen, and a box that the
  person drags out. The page is one of the overlay windows that main opens, one for each display
  (src/main/capture/region.ts), or, in a Wayland session, one window with a still frame of the screen
  in it, which is what the person selects on (`setup.mode` is "still").

    drag outside the box    a new box. A click without a drag makes a box of 320x180.
    drag inside the box     moves it.         drag a handle or an edge    resizes it.
    arrow keys              move the box by 1 DIP, or 10 with Shift. With Alt they resize it instead
                            (the right and bottom edges), so that it can be done with no pointer.
    Enter, or a double click    confirm.          Escape, or a right click    cancel.
    the bar of the box          DONE confirms, esc cancels (a click, or Space on the focused cap).

  The bar (point 10, 2026-12-14) is the pill of the app hung from the box: the popup's material and
  border, the size in DM Mono, the small esc cap and the DONE cap of Sources. The hint at the top of
  the window is the same material, with the keys as mini caps. Both follow the light or dark theme of
  the system; the lines of the box and the crosshair stay white and black over any screen.

  The page measures in DIP of its window and says what it selected ("this rectangle"). It does not say
  which display it is on or how big a pixel is: main knows its own window and display, and makes the
  region from the rectangle (src/main/capture/region.ts). The size in the bar shows the same arithmetic, from
  the same functions (src/shared/capture/region.ts), so that it shows what will be recorded: physical
  pixels, on even numbers.

  Only one display has a selection at a time. When the pointer goes down here, main tells the pages of
  the other displays to clear theirs (`overlay.begin`, and the `clear` command).

  No static style attribute (the policy has none: docs/plan/05 and ARCH-08): the positions are bound.
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import Keycap from '../renderer/components/keycap/Keycap.vue'
import { useT } from '../renderer/i18n/index.ts'
import {
  containFit,
  displayRectToCaptureRegion,
  isRecordable,
  MIN_REGION_PX,
  stillRectToCaptureRegion,
  viewportRectToContentRect,
  type CaptureRegion,
  type Point,
  type Rect,
  type Size,
} from '../shared/capture/region'
import type { OverlayCancelReason, OverlaySetup } from '../shared/ipc/overlay'
import { useOverlayBridge } from './bridge'
import {
  barAnchor,
  barPlacement,
  beginDrag,
  clampInside,
  CLICK_SIZE,
  cursorFor,
  defaultBox,
  dragTo,
  HANDLES,
  INITIAL_SIZE,
  isArrowKey,
  isClick,
  nudge,
  targetAt,
  type Drag,
  type Target,
} from './selection'

type SelectionSetup = Extract<OverlaySetup, { mode: 'select' | 'still' }>

const props = defineProps<{ setup: SelectionSetup }>()

const t = useT()

const overlay = useOverlayBridge()

// ---------------------------------------------------------------------------------------------
// What the page is laid out in
// ---------------------------------------------------------------------------------------------

function readViewport(): Size {
  return { width: window.innerWidth, height: window.innerHeight }
}

const viewport = ref<Size>(readViewport())

/** The still frame, when the selection is made on one. */
const still = computed(() => (props.setup.mode === 'still' ? props.setup.still : undefined))

/** Where the picture is in the window: the biggest copy that fits, centred. */
const fit = computed(() => {
  const frame = still.value
  return frame === undefined
    ? undefined
    : containFit(viewport.value, { width: frame.width, height: frame.height })
})

/** Where a box may be: the whole window, or the picture of a still frame. */
const bounds = computed<Rect>(
  () => fit.value ?? { x: 0, y: 0, width: viewport.value.width, height: viewport.value.height },
)

const scaleFactor = computed(() => (props.setup.mode === 'select' ? props.setup.scaleFactor : 1))

// A still frame is shown through an object URL, which has to be revoked when the page goes.
const stillUrl = shallowRef<string | undefined>(undefined)

function makeStillUrl(): void {
  const frame = still.value
  if (frame === undefined) return
  stillUrl.value = URL.createObjectURL(new Blob([frame.bytes], { type: frame.mimeType }))
}

function dropStillUrl(): void {
  if (stillUrl.value !== undefined) URL.revokeObjectURL(stillUrl.value)
  stillUrl.value = undefined
}

const stillStyle = computed(() => {
  const placed = fit.value
  return placed === undefined
    ? undefined
    : {
        left: `${placed.x}px`,
        top: `${placed.y}px`,
        width: `${placed.width}px`,
        height: `${placed.height}px`,
      }
})

// ---------------------------------------------------------------------------------------------
// The selection
// ---------------------------------------------------------------------------------------------

/** The box, in DIP of the window. Replaced as a whole, never edited, so it needs no deep reactivity. */
const rect = shallowRef<Rect | null>(null)

/** What would be recorded for a box: physical pixels on even numbers, the same as main will make. */
function regionOf(box: Rect): CaptureRegion {
  const frame = still.value
  const placed = fit.value
  if (frame !== undefined && placed !== undefined) {
    return stillRectToCaptureRegion(
      { width: frame.width, height: frame.height },
      viewportRectToContentRect(box, placed),
    )
  }
  return displayRectToCaptureRegion(
    {
      id: 0,
      width: viewport.value.width,
      height: viewport.value.height,
      scaleFactor: scaleFactor.value,
    },
    box,
  )
}

const region = computed(() => (rect.value === null ? undefined : regionOf(rect.value)))

const valid = computed(() => region.value !== undefined && isRecordable(region.value))

const chipText = computed(() =>
  region.value === undefined ? '' : `${region.value.width} × ${region.value.height}`,
)

const placement = computed(() =>
  rect.value === null ? undefined : barPlacement(rect.value, bounds.value),
)

const barClasses = computed(() => ({
  'kr-region__bar--above': placement.value?.vertical === 'above',
  'kr-region__bar--inside': placement.value?.vertical === 'inside',
  'kr-region__bar--start': placement.value?.horizontal === 'start',
}))

/** The bar hangs from a corner of the box: placed at it, and pulled back by its own size. */
const barStyle = computed(() => {
  const box = rect.value
  const where = placement.value
  if (box === null || where === undefined) return undefined
  const anchor = barAnchor(box, where)
  return {
    left: `${anchor.x}px`,
    top: `${anchor.y}px`,
    transform: `translate(${anchor.fromEnd ? '-100%' : '0'}, ${anchor.fromBottom ? '-100%' : '0'})`,
  }
})

const boxStyle = computed(() => {
  const box = rect.value
  return box === null
    ? undefined
    : {
        left: `${box.x}px`,
        top: `${box.y}px`,
        width: `${box.width}px`,
        height: `${box.height}px`,
      }
})

// ---------------------------------------------------------------------------------------------
// The pointer
// ---------------------------------------------------------------------------------------------

const root = ref<HTMLElement | null>(null)

/** The crosshair is where the pointer is, while it is over this window. */
const pointer = shallowRef<Point | null>(null)
const hover = ref<Target>('outside')
const dragging = ref(false)
let drag: Drag | null = null

const cursorClass = computed(() => {
  if (dragging.value && drag !== null && drag.kind === 'create') return 'kr-region--crosshair'
  return `kr-region--${cursorFor(hover.value)}`
})

function pointOf(event: PointerEvent): Point {
  return { x: event.clientX, y: event.clientY }
}

function capture(pointerId: number): void {
  try {
    root.value?.setPointerCapture(pointerId)
  } catch {
    // The pointer is already gone: the drag ends with the next event that comes.
  }
}

function release(pointerId: number): void {
  try {
    root.value?.releasePointerCapture(pointerId)
  } catch {
    // Not captured, or already released.
  }
}

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0 || drag !== null) return
  const point = pointOf(event)
  drag = beginDrag(rect.value, point, bounds.value)
  dragging.value = true
  pointer.value = point
  capture(event.pointerId)
  // This display has the selection now: the others lose theirs.
  void overlay.begin()
  if (drag.kind === 'create') rect.value = dragTo(drag, point, bounds.value)
}

function onPointerMove(event: PointerEvent): void {
  const point = pointOf(event)
  pointer.value = point
  if (drag !== null) {
    rect.value = dragTo(drag, point, bounds.value)
    return
  }
  hover.value = rect.value === null ? 'outside' : targetAt(rect.value, point)
}

function endDrag(event: PointerEvent, cancelled: boolean): void {
  const ended = drag
  if (ended === null) return
  drag = null
  dragging.value = false
  release(event.pointerId)
  const box = rect.value
  if (ended.kind === 'create' && box !== null) {
    if (cancelled) {
      rect.value = null
      return
    }
    // A click without a drag: a box of a useful size, with its corner where the click was.
    if (isClick(box)) rect.value = defaultBox(bounds.value, CLICK_SIZE, pointOf(event))
  }
  announceSize()
}

function onPointerUp(event: PointerEvent): void {
  endDrag(event, false)
}

function onPointerCancel(event: PointerEvent): void {
  endDrag(event, true)
}

function onPointerLeave(): void {
  // While the pointer is captured it keeps being reported, and it has not left.
  if (drag === null) pointer.value = null
}

// ---------------------------------------------------------------------------------------------
// The keyboard, and saying what happened
// ---------------------------------------------------------------------------------------------

const announcement = ref('')

function announce(message: string): void {
  announcement.value = message
}

function announceSize(): void {
  const made = region.value
  if (made === undefined) return
  announce(
    valid.value
      ? t('overlay.announce.size', { width: made.width, height: made.height })
      : t('overlay.announce.tooSmall', { min: MIN_REGION_PX }),
  )
}

function confirm(): void {
  const box = rect.value
  if (box === null || !valid.value) {
    // Nothing to confirm yet, or too small to record: Enter does nothing but say why.
    announce(
      box === null
        ? t('overlay.announce.start')
        : t('overlay.announce.tooSmall', { min: MIN_REGION_PX }),
    )
    return
  }
  // Plain objects: a reactive proxy cannot cross the context bridge.
  void overlay.confirm({
    rect: { x: box.x, y: box.y, width: box.width, height: box.height },
    viewport: { width: viewport.value.width, height: viewport.value.height },
  })
}

function cancel(reason: OverlayCancelReason): void {
  void overlay.cancel({ reason })
}

/** Whether a key went to one of the caps of the bar, which Enter and Space press themselves. */
function fromBarCap(event: KeyboardEvent): boolean {
  return event.target instanceof Element && event.target.closest('.kr-region__bar button') !== null
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' && fromBarCap(event)) {
    // Enter on esc cancels and Enter on DONE confirms: the cap's own click does it.
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    if (!event.repeat) confirm()
  } else if (event.key === 'Escape') {
    event.preventDefault()
    cancel('escape')
  } else if (isArrowKey(event.key) && rect.value !== null) {
    event.preventDefault()
    rect.value = nudge(
      rect.value,
      event.key,
      { shift: event.shiftKey, alt: event.altKey },
      bounds.value,
    )
    announceSize()
  }
}

function onResize(): void {
  viewport.value = readViewport()
  if (rect.value !== null) rect.value = clampInside(rect.value, bounds.value)
}

function onCommand(): void {
  // Another display began a selection.
  drag = null
  dragging.value = false
  hover.value = 'outside'
  rect.value = null
}

// ---------------------------------------------------------------------------------------------
// Life
// ---------------------------------------------------------------------------------------------

let unsubscribe: (() => void) | undefined

onMounted(() => {
  makeStillUrl()
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('resize', onResize)
  unsubscribe = overlay.onCommand(onCommand)
  if (props.setup.initialBox) rect.value = defaultBox(bounds.value, INITIAL_SIZE)
  announce(t('overlay.announce.start'))
  // Keys go to the window that has the focus, and the page takes it as it opens.
  root.value?.focus()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('resize', onResize)
  unsubscribe?.()
  unsubscribe = undefined
  dropStillUrl()
})
</script>

<template>
  <main
    ref="root"
    data-testid="region-overlay"
    class="kr-region"
    :class="[cursorClass, { 'kr-region--still': still !== undefined }]"
    tabindex="-1"
    :aria-label="t('overlay.label')"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerCancel"
    @pointerleave="onPointerLeave"
    @dblclick="confirm"
    @contextmenu.prevent="cancel('pointer')"
  >
    <img
      v-if="stillUrl !== undefined"
      data-testid="region-still"
      class="kr-region__still"
      :src="stillUrl"
      :style="stillStyle"
      alt=""
      draggable="false"
    />
    <div class="kr-region__scrim" aria-hidden="true"></div>
    <template v-if="pointer !== null">
      <i
        data-testid="region-line-h"
        class="kr-region__line kr-region__line--h"
        :style="{ top: `${pointer.y}px` }"
      ></i>
      <i
        data-testid="region-line-v"
        class="kr-region__line kr-region__line--v"
        :style="{ left: `${pointer.x}px` }"
      ></i>
    </template>
    <div
      v-if="rect !== null"
      data-testid="region-box"
      class="kr-region__box"
      :style="boxStyle"
      aria-hidden="true"
    >
      <i
        v-for="handle in HANDLES"
        :key="handle"
        class="kr-region__handle"
        :class="`kr-region__handle--${handle}`"
      ></i>
    </div>
    <div
      v-if="rect !== null"
      data-testid="region-bar"
      class="kr-region__bar"
      :class="barClasses"
      :style="barStyle"
      role="group"
      :aria-label="t('overlay.bar.label')"
      @pointerdown.stop
      @dblclick.stop
    >
      <span
        data-testid="region-chip"
        class="kr-region__chip"
        :class="{ 'kr-region__chip--invalid': !valid }"
        >{{ chipText }}</span
      >
      <i class="kr-region__divider" aria-hidden="true"></i>
      <Keycap
        size="sm"
        compact
        data-testid="region-cancel"
        :aria-label="t('overlay.bar.cancel')"
        aria-keyshortcuts="Escape"
        @click="cancel('pointer')"
        >{{ t('overlay.hint.escKey') }}</Keycap
      >
      <Keycap
        size="act"
        data-testid="region-confirm"
        :disabled="!valid"
        aria-keyshortcuts="Enter"
        @click="confirm"
        >{{ t('overlay.bar.done') }}</Keycap
      >
    </div>
    <p data-testid="region-hint" class="kr-region__hint" aria-hidden="true">
      <span>{{ t('overlay.hint.drag') }}</span>
      <span>·</span>
      <span class="kr-region__key"
        ><Keycap size="sm" decorative>{{ t('overlay.hint.enterKey') }}</Keycap></span
      >
      <span>{{ t('overlay.hint.confirm') }}</span>
      <span>·</span>
      <span class="kr-region__key"
        ><Keycap size="sm" decorative>{{ t('overlay.hint.escKey') }}</Keycap></span
      >
      <span>{{ t('overlay.hint.cancel') }}</span>
    </p>
    <p class="sr-only" role="status" aria-live="polite">{{ announcement }}</p>
  </main>
</template>
