<!--
  Menu (UI-12): a pop-up list of commands that opens from a button (DESIGN_SPEC 3.6, the design
  system's Menu and MenuItem): the recording pill's "..." (mute, marker, discard), the device of an
  audio channel.

  <Menu v-model:open="open" :items="items" label="Recording options" align="end" @select="run">
    <template #trigger="{ attrs }">
      <IconButton v-bind="attrs" label="More"><Icon name="more" /></IconButton>
    </template>
  </Menu>

  items    the entries, in order (types.ts): a command (`{ id, label, icon?, shortcut?, disabled? }`),
           an on-off entry or one of a group (`type: 'checkbox' | 'radio'` with `checked`), and
           `{ type: 'separator' }`. Whoever owns the menu keeps `checked` up to date
  label    the accessible name of the menu. Required
  side     the side of the button the menu opens on first: bottom (default) or top
  align    the edge of the button that it lines up with first: start (default) or end. When the
           menu does not fit there it flips (placement.ts), so a menu at the edge of the window
           still opens inside it
  open     v-model:open, optional: the menu keeps its own state when no one binds it
  select   the id of the entry that was chosen; the menu closes after it
  #trigger the button that opens it. Bind `attrs` to it: aria-haspopup, aria-expanded, aria-controls
           and the click and keyboard handlers. `open` says whether the menu is open. The slot goes
           in a wrapper that is as big as the button, which is what the menu is placed against

  Keyboard (the WAI-ARIA menu button pattern). On the button: Enter, Space and Down open the menu
  on its first entry, Up on its last. In the menu: Down and Up move (and wrap), Home and End jump,
  a letter goes to the next entry that starts with it (more letters narrow it down), Enter and Space
  choose, Escape closes and gives the focus back to the button, Tab closes and moves on from the
  button. Disabled entries are skipped. The pointer opens the menu with nothing chosen: moving over
  an entry highlights it, which is moving the focus to it, so there is one highlight at a time.

  The highlighted entry is filled with the grey of a hovered row of the app's lists (`surface.sunken`,
  2026-12-14), in the text colour; it was the `focus` blue in white. The shortcut on the right is a
  hint for the eyes: it is aria-hidden, and `keyshortcuts` says it to assistive technology.

  Motion (DESIGN_SPEC 2.8, 3.6, 2026-12-14). The menu comes out of its button and goes back into it:
  scale and opacity about the centre of the button (`--kr-menu-origin`, written once it is placed,
  wherever that is: under the button, over it, or where the pill puts it), over duration.fast with
  easing.out, and back in duration.instant with easing.in. Reduced motion: a fade, no scale. A menu
  on its way back is closed already: inert, and out of the accessibility tree.

  The menu is a `popover` in the top layer, placed by usePopup.ts. It cannot leave its window: the
  recording pill is 48px tall, so a menu from the pill needs a window that is taller while it is open.
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, toRef, useId, watch } from 'vue'
import Icon from './Icon.vue'
import type { IconName } from './icons.ts'
import type { PopupAlign, PopupSide } from './placement.ts'
import { createTypeBuffer, findTypeahead } from './typeahead.ts'
import type { MenuEntry } from './types.ts'
import { usePopup } from './usePopup.ts'

const props = withDefaults(
  defineProps<{
    items: readonly MenuEntry[]
    label: string
    side?: PopupSide
    align?: PopupAlign
  }>(),
  { side: 'bottom', align: 'start' },
)
const open = defineModel<boolean>('open', { default: false })
const emit = defineEmits<{ select: [id: string] }>()

const menuId = useId()
const anchor = ref<HTMLElement | null>(null)
const popup = ref<HTMLElement | null>(null)

usePopup({
  open,
  anchor,
  popup,
  side: toRef(props, 'side'),
  align: toRef(props, 'align'),
  onOutside: () => {
    close(false)
  },
  onPlaced: aimAtTrigger,
})

/**
 * Where the menu comes out of and goes back into: the centre of its button, in the menu's own box.
 * The menu's place is its layout box (`offsetLeft`/`offsetTop` of a fixed box, which leave its
 * transform out), so a menu caught in the middle of its scale still aims at the button. It holds
 * wherever the menu went, above or under the button, and where a host's rules put it (the pill's ⋯
 * menu, which App.vue places under or over the pill).
 */
function aimAtTrigger(menu: HTMLElement): void {
  const button = anchor.value?.getBoundingClientRect()
  if (button === undefined) return
  const x = Math.round(button.left + button.width / 2 - menu.offsetLeft)
  const y = Math.round(button.top + button.height / 2 - menu.offsetTop)
  menu.style.setProperty('--kr-menu-origin', `${String(x)}px ${String(y)}px`)
}

/**
 * A menu that closes is closed at once, though it stays on screen while it goes back into its button
 * (duration.instant): out of the accessibility tree, so that the menu another button opens meanwhile
 * is the one menu there, and inert, so that a press on what is fading chooses nothing.
 */
function retire(menu: Element): void {
  if (!(menu instanceof HTMLElement)) return
  menu.setAttribute('inert', '')
  menu.setAttribute('aria-hidden', 'true')
}

// ---------------------------------------------------------------------------------------------
// the entries, as the template draws them
// ---------------------------------------------------------------------------------------------

type ItemRole = 'menuitem' | 'menuitemcheckbox' | 'menuitemradio'

interface Row {
  readonly key: string
  readonly separator: boolean
  readonly id: string
  readonly label: string
  readonly role: ItemRole
  readonly checked: boolean | undefined
  /** The ✓ at the right, in the place of a shortcut hint, instead of a column at the left. */
  readonly checkAtEnd: boolean
  readonly icon: IconName | undefined
  readonly shortcut: string | undefined
  readonly keyshortcuts: string | undefined
  readonly disabled: boolean
}

const rows = computed<Row[]>(() =>
  props.items.map((entry, index): Row => {
    if (entry.type === 'separator') {
      return {
        key: `separator-${String(index)}`,
        separator: true,
        id: '',
        label: '',
        role: 'menuitem',
        checked: undefined,
        checkAtEnd: false,
        icon: undefined,
        shortcut: undefined,
        keyshortcuts: undefined,
        disabled: true,
      }
    }
    // Only the on-off and radio entries have `checked`, which narrows the union where `type` cannot.
    if ('checked' in entry) {
      return {
        key: entry.id,
        separator: false,
        id: entry.id,
        label: entry.label,
        role: entry.type === 'checkbox' ? 'menuitemcheckbox' : 'menuitemradio',
        checked: entry.checked,
        checkAtEnd: entry.checkAt === 'end',
        icon: undefined,
        shortcut: entry.shortcut,
        keyshortcuts: entry.keyshortcuts,
        disabled: entry.disabled === true,
      }
    }
    return {
      key: entry.id,
      separator: false,
      id: entry.id,
      label: entry.label,
      role: 'menuitem',
      checked: undefined,
      checkAtEnd: false,
      icon: entry.icon,
      shortcut: entry.shortcut,
      keyshortcuts: entry.keyshortcuts,
      disabled: entry.disabled === true,
    }
  }),
)

// With one on-off entry or radio entry in the menu, every entry gets the column of the check mark,
// so that the labels line up.
// An entry whose ✓ sits at the right (`checkAt: 'end'`) needs no column.
const hasChecks = computed(() =>
  rows.value.some((row) => row.checked !== undefined && !row.checkAtEnd),
)

// ---------------------------------------------------------------------------------------------
// focus
// ---------------------------------------------------------------------------------------------

const ITEM = '.kr-menu__item:not([aria-disabled="true"])'

function enabledItems(): HTMLElement[] {
  return popup.value === null ? [] : [...popup.value.querySelectorAll<HTMLElement>(ITEM)]
}

function focusTrigger(): void {
  anchor.value?.querySelector<HTMLElement>('[aria-haspopup]')?.focus()
}

/** Where the focus goes when the menu opens: an entry, or the menu itself (a pointer opened it). */
type Landing = 'first' | 'last' | 'menu'
let landing: Landing = 'menu'

function land(): void {
  const items = enabledItems()
  const target = landing === 'first' ? items[0] : landing === 'last' ? items.at(-1) : undefined
  ;(target ?? popup.value)?.focus({ preventScroll: true })
  landing = 'menu'
}

onMounted(() => {
  if (open.value) land()
})

// After usePopup's own watcher (same flush, created first), so that the menu is placed and shown.
watch(
  open,
  (isOpen) => {
    if (isOpen) land()
  },
  { flush: 'post' },
)

function move(step: 1 | -1): void {
  const items = enabledItems()
  if (items.length === 0) return
  const current = items.findIndex((item) => item === document.activeElement)
  const next =
    current === -1
      ? step === 1
        ? 0
        : items.length - 1
      : (current + step + items.length) % items.length
  items[next]?.focus({ preventScroll: true })
}

const buffer = createTypeBuffer()

onBeforeUnmount(buffer.clear)

/** A letter goes to the next entry that starts with what has been typed in the last half second. */
function typeahead(character: string): void {
  const typed = buffer.add(character)
  const items = enabledItems()
  const current = items.findIndex((item) => item === document.activeElement)
  const labels = items.map((item) => item.querySelector('.kr-menu__label')?.textContent ?? null)
  items[findTypeahead(labels, typed, current)]?.focus({ preventScroll: true })
}

// ---------------------------------------------------------------------------------------------
// opening and closing
// ---------------------------------------------------------------------------------------------

function openMenu(where: Landing): void {
  landing = where
  open.value = true
}

function close(restoreFocus: boolean): void {
  if (!open.value) return
  open.value = false
  if (restoreFocus) focusTrigger()
}

function onTriggerClick(event: MouseEvent): void {
  if (open.value) {
    close(false)
    return
  }
  // A click from the keyboard or from assistive technology has no position (`detail` is 0).
  openMenu(event.detail === 0 ? 'first' : 'menu')
}

function onTriggerKeydown(event: KeyboardEvent): void {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    openMenu(event.key === 'ArrowDown' ? 'first' : 'last')
  } else if (event.key === 'Escape' && open.value) {
    event.preventDefault()
    event.stopPropagation()
    close(true)
  }
}

const triggerAttrs = computed(() => ({
  'aria-haspopup': 'menu' as const,
  'aria-expanded': open.value,
  'aria-controls': open.value ? menuId : undefined,
  onClick: onTriggerClick,
  onKeydown: onTriggerKeydown,
}))

function onMenuKeydown(event: KeyboardEvent): void {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault()
      move(1)
      break
    case 'ArrowUp':
      event.preventDefault()
      move(-1)
      break
    case 'Home':
      event.preventDefault()
      enabledItems()[0]?.focus({ preventScroll: true })
      break
    case 'End':
      event.preventDefault()
      enabledItems().at(-1)?.focus({ preventScroll: true })
      break
    case 'Escape':
      event.preventDefault()
      event.stopPropagation()
      close(true)
      break
    case 'Tab':
      // The focus goes back to the button first, so that Tab moves on from there. Not prevented.
      focusTrigger()
      close(false)
      break
    default:
      // A space chooses the entry, unless a word is being typed: then it is part of the word.
      if (event.key.length === 1 && (event.key !== ' ' || buffer.current() !== '')) {
        event.preventDefault()
        typeahead(event.key)
      }
  }
}

function choose(row: Row, event: MouseEvent): void {
  if (row.disabled) return
  // A choice from the keys (no pointer position): if the owner opens the menu again at once (the
  // languages after "Re-transcribe"), the focus lands on the first entry, as a key opening does.
  if (event.detail === 0) landing = 'first'
  emit('select', row.id)
  close(true)
}

// Moving over an entry moves the focus to it, so the pointer and the keys share one highlight. An
// entry that is disabled takes the highlight away instead. It listens to pointermove, not
// pointerenter: a menu that opens under a pointer standing still gets a pointerenter, and that must
// not take the focus from the first entry of a keyboard opening.
function onItemEnter(event: PointerEvent): void {
  const item = event.currentTarget
  if (!(item instanceof HTMLElement) || item === document.activeElement) return
  if (item.getAttribute('aria-disabled') === 'true') popup.value?.focus({ preventScroll: true })
  else item.focus({ preventScroll: true })
}

// Leaving the menu clears the highlight (the focus goes to the menu itself) when a pointer set it.
function onMenuLeave(): void {
  if (popup.value?.contains(document.activeElement) === true) {
    popup.value.focus({ preventScroll: true })
  }
}
</script>

<template>
  <span ref="anchor" class="kr-menu-anchor">
    <slot name="trigger" :attrs="triggerAttrs" :open="open" />
    <Transition name="kr-menu-pop" @before-leave="retire">
      <div
        v-if="open"
        :id="menuId"
        ref="popup"
        class="kr-menu kr-menu--pop"
        role="menu"
        popover="manual"
        tabindex="-1"
        :aria-label="label"
        @keydown="onMenuKeydown"
        @pointerleave="onMenuLeave"
      >
        <template v-for="row in rows" :key="row.key">
          <div v-if="row.separator" class="kr-menu__separator" role="separator" />
          <button
            v-else
            type="button"
            class="kr-menu__item"
            :role="row.role"
            tabindex="-1"
            :aria-checked="row.checked"
            :aria-disabled="row.disabled ? 'true' : undefined"
            :aria-keyshortcuts="row.keyshortcuts"
            @click="choose(row, $event)"
            @pointermove="onItemEnter"
          >
            <span v-if="hasChecks" class="kr-menu__check" aria-hidden="true">
              <Icon v-if="row.checked === true" name="check" :size="14" />
            </span>
            <Icon v-if="row.icon !== undefined" class="kr-menu__icon" :name="row.icon" :size="14" />
            <span class="kr-menu__label">{{ row.label }}</span>
            <span v-if="row.checkAtEnd" class="kr-menu__check-end" aria-hidden="true">
              <Icon v-if="row.checked === true" name="check" :size="13" />
            </span>
            <span v-if="row.shortcut !== undefined" class="kr-menu__shortcut" aria-hidden="true">{{
              row.shortcut
            }}</span>
          </button>
        </template>
      </div>
    </Transition>
  </span>
</template>

<style>
/* The wrapper is as big as the button that the slot holds: the menu is placed against its box. */
.kr-menu-anchor {
  display: inline-flex;
  flex: none;
}

/*
 * The surface of a pop-up list, shared by Menu and by the list of Select (which imports this file for
 * these rules). DESIGN_SPEC 3.6: surface.raised, radius.md, shadow.menu, 4px padding, minimum width
 * 180. The prototype blurs it as well; the surface is opaque, so a blur would show nothing.
 *
 * It is a `popover` in the top layer, so the UA stylesheet gives it `inset: 0; margin: auto; border;
 * overflow: auto; width and height fit-content`. usePopup.ts writes left, top and max-height from
 * the anchor, and the position starts at 0 until it has. No `display` here: a popover that is not
 * shown must stay display: none.
 */
.kr-menu {
  position: fixed;
  inset: auto;
  left: 0;
  top: 0;
  box-sizing: border-box;
  min-inline-size: 180px;
  /* The width of the panel's content: a long label is cut, the menu never leaves the window. */
  max-inline-size: calc(var(--size-popup-width) - 2 * var(--space-6));
  margin: 0;
  padding: var(--space-2);
  border: 0;
  border-radius: var(--radius-md);
  overflow-x: hidden;
  overflow-y: auto;
  background: var(--surface-raised);
  color: var(--text-primary);
  font: var(--type-body);
  letter-spacing: var(--type-body-tracking);
  box-shadow: var(--shadow-menu);
  outline: var(--outline-contrast);
  outline-offset: -1px;
  /* The window around a pop-up is a drag region: a press on the list must not move the window. */
  -webkit-app-region: no-drag;
  /* The system enters (DESIGN_SPEC 2.8): a fade and a short slide from the side it grew from. */
  animation: kr-popup-in var(--duration-base) var(--ease-out) both;
}

.kr-menu[data-side='top'] {
  animation-name: kr-popup-in-up;
}

.kr-menu:focus {
  /* No focus ring on the list itself (its entries light up instead), but the contrast outline of
     prefers-contrast and forced colors stays: a menu opened by a pointer has the focus. */
  outline: var(--outline-contrast);
}

/* A long list (the languages of a Select) scrolls with the thin scrollbar of the transcript: 6px and
   a thumb, nothing else. Only the -webkit- parts can say 6px: scrollbar-width would switch them off. */
.kr-menu::-webkit-scrollbar {
  inline-size: 6px;
}

.kr-menu::-webkit-scrollbar-track {
  background: transparent;
}

.kr-menu::-webkit-scrollbar-thumb {
  border-radius: 3px;
  background: var(--scrollbar-thumb);
}

@keyframes kr-popup-in {
  from {
    opacity: 0;
    transform: translateY(var(--shift-toast));
  }
}

@keyframes kr-popup-in-up {
  from {
    opacity: 0;
    transform: translateY(calc(var(--shift-toast) * -1));
  }
}

/*
 * A Menu comes out of its button and goes back into it (DESIGN_SPEC 2.8 and 3.6, 2026-12-14): scale
 * and opacity about the centre of the button, which Menu.vue writes to --kr-menu-origin once the menu
 * is placed. In over duration.fast with easing.out, out over duration.instant with easing.in (leaving
 * is quicker than arriving). The list of a Select keeps the slide above.
 */
.kr-menu.kr-menu--pop {
  transform-origin: var(--kr-menu-origin, top left);
  animation: none;
}

.kr-menu-pop-enter-active {
  transition:
    opacity var(--duration-fast) var(--ease-out),
    transform var(--duration-fast) var(--ease-out);
}

.kr-menu-pop-leave-active {
  transition:
    opacity var(--duration-instant) var(--ease-in),
    transform var(--duration-instant) var(--ease-in);
}

.kr-menu-pop-enter-from,
.kr-menu-pop-leave-to {
  opacity: 0;
  transform: scale(0.9);
}

/* An entry: 26px, radius.sm, 8px of side padding, type.body (DESIGN_SPEC 3.6). */
.kr-menu__item {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  box-sizing: border-box;
  inline-size: 100%;
  block-size: 26px;
  margin: 0;
  padding: 0 var(--space-4);
  border: 0;
  border-radius: var(--radius-sm);
  background: none;
  color: inherit;
  font: inherit;
  letter-spacing: inherit;
  text-align: start;
  white-space: nowrap;
  cursor: default;
}

.kr-menu__label {
  min-inline-size: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.kr-menu__icon {
  color: var(--text-secondary);
}

.kr-menu__check {
  display: grid;
  flex: none;
  place-items: center;
  inline-size: 14px;
}

/* A ✓ at the right (DESIGN_SPEC 3.6, "Keep controls open"): 13px, where a hint would sit, only
   while checked. */
.kr-menu__check-end {
  display: grid;
  flex: none;
  place-items: center;
  inline-size: 13px;
  margin-inline-start: auto;
}

/* The hint on the right: type.mono in text-secondary (DESIGN_SPEC 6, v1.1: small text stays at AA). */
.kr-menu__shortcut {
  margin-inline-start: auto;
  padding-inline-start: var(--space-5);
  color: var(--text-secondary);
  font: var(--type-mono);
  letter-spacing: var(--type-mono-tracking);
}

/* Disabled: the tertiary color, and no highlight (the pointer does not focus it). */
.kr-menu__item[aria-disabled='true'] {
  color: var(--text-tertiary);
}

/*
 * The highlighted entry, whether the pointer or the keys put it there: the grey of a hovered row of
 * the app's lists (`surface.sunken`, as IconButton and the device of a channel), in the text colour;
 * the icon and the shortcut stay text.secondary (DESIGN_SPEC 3.6, 2026-12-14; it was the focus blue
 * in white). It is the :focus of the entry, not :hover, so that the pointer and the keys cannot light
 * two entries at once. The default outline is not wanted: the fill is the ring.
 */
.kr-menu__item:focus {
  outline: none;
  background: var(--surface-sunken);
  color: var(--text-primary);
}

/* 1px hairline with 4px above and below (DESIGN_SPEC 3.6). A border and no background: Windows High
   Contrast keeps the one and replaces the other. */
.kr-menu__separator {
  block-size: 0;
  margin: var(--space-2) 0;
  border-block-start: 1px solid var(--border-hairline);
}

@media (prefers-reduced-motion: reduce) {
  .kr-menu {
    animation-duration: var(--duration-fade);
    animation-timing-function: linear;
  }

  /* No scale: the menu fades in and out over 120ms, linear (DESIGN_SPEC 6). */
  .kr-menu-pop-enter-active,
  .kr-menu-pop-leave-active {
    transition: opacity var(--duration-fade) linear;
  }

  .kr-menu-pop-enter-from,
  .kr-menu-pop-leave-to {
    transform: none;
  }
}

/* Windows High Contrast drops shadows and backgrounds: the list gets a border, and the highlighted
   entry the selection colors, which are system colors and therefore kept. */
@media (forced-colors: active) {
  .kr-menu {
    border: 1px solid ButtonBorder;
  }

  .kr-menu__item:focus {
    background: Highlight;
    color: HighlightText;
    forced-color-adjust: none;
  }

  .kr-menu__item[aria-disabled='true'] {
    color: GrayText;
  }
}
</style>
