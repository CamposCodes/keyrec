import { createHash } from 'node:crypto'
import { basename } from 'node:path'
import { TEST_SEAM_MARKER } from '../marker'
import type { CallLog } from '../log'
import { Patches } from '../patch'

// The `tray` seam (docs/plan/05-test-strategy.md, sections 4.4 and 5.2): a test cannot look into
// the system tray, so the seam watches what the app puts there and shows it as data.
//
//   __keyrecTest.tray.snapshot()                 tooltip, title, icon and menu of each tray (TR-01, TR-02)
//   __keyrecTest.tray.click('start-stop')        clicks a menu item by id or label (TR-03)
//   __keyrecTest.tray.clickIcon('click')         a left click on the icon (the pop-up toggles)
//
// How it watches. The methods of `Tray.prototype` (`setImage`, `setToolTip`, `setTitle`,
// `setContextMenu`, `destroy`) are wrapped: each one still does its real work and then notes what it
// was given. The `Tray` class itself cannot be replaced (Electron exports it as a read-only getter),
// and a constructor cannot be watched from outside, so a tray is first seen at its first call of
// one of those methods: the owner (UI-08) sets the tooltip and the menu right after creating it, and
// calls `setImage` for the state it starts in, which is what makes the icon of every state show up.
// The menu is kept as the live object, so an item that the app enables or checks later is read as it
// is at `snapshot()` time.

export interface MenuItemLike {
  readonly id?: string
  readonly label?: string
  readonly type?: string
  readonly enabled?: boolean
  readonly visible?: boolean
  readonly checked?: boolean
  readonly accelerator?: unknown
  readonly role?: string
  readonly submenu?: { readonly items: readonly MenuItemLike[] } | null
  click?(...args: unknown[]): void
}

export interface MenuLike {
  readonly items: readonly MenuItemLike[]
}

/** The part of `Tray` (its prototype, and an instance of it) that the seam uses. */
export interface TrayLike {
  setImage(image: unknown): void
  setToolTip(toolTip: unknown): void
  setTitle(title: unknown, options?: unknown): void
  setContextMenu(menu: unknown): void
  destroy(): void
  emit(event: string, ...args: unknown[]): boolean
}

export interface ImageSnapshot {
  readonly kind: 'path' | 'image' | 'unknown'
  /** For a path: the file name. */
  readonly name?: string
  readonly width?: number
  readonly height?: number
  readonly empty?: boolean
  readonly template?: boolean
  /** The first 16 hex digits of the SHA-256 of the PNG: two states show the same icon or not. */
  readonly hash?: string
}

export interface MenuItemSnapshot {
  readonly id: string | null
  readonly label: string
  readonly type: string
  readonly enabled: boolean
  readonly visible: boolean
  readonly checked: boolean
  readonly accelerator: string | null
  readonly role: string | null
  readonly submenu: MenuItemSnapshot[] | null
}

export interface TraySnapshot {
  readonly index: number
  readonly tooltip: string | null
  readonly title: string | null
  readonly image: ImageSnapshot | null
  readonly menu: MenuItemSnapshot[] | null
}

interface TrayState {
  tooltip: string | null
  title: string | null
  image: ImageSnapshot | null
  menu: MenuLike | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function describeImage(image: unknown): ImageSnapshot {
  if (typeof image === 'string')
    return { kind: 'path', name: basename(image.replaceAll('\\', '/')) }
  if (!isRecord(image)) return { kind: 'unknown' }
  try {
    const size = (image['getSize'] as (() => { width: number; height: number }) | undefined)?.call(
      image,
    )
    const png = (image['toPNG'] as (() => Uint8Array) | undefined)?.call(image)
    const empty = (image['isEmpty'] as (() => boolean) | undefined)?.call(image)
    const template = (image['isTemplateImage'] as (() => boolean) | undefined)?.call(image)
    return {
      kind: 'image',
      ...(size === undefined ? {} : { width: size.width, height: size.height }),
      ...(empty === undefined ? {} : { empty }),
      ...(template === undefined ? {} : { template }),
      ...(png === undefined || png.length === 0
        ? {}
        : { hash: createHash('sha256').update(png).digest('hex').slice(0, 16) }),
    }
  } catch {
    return { kind: 'unknown' }
  }
}

export function describeMenu(menu: MenuLike): MenuItemSnapshot[] {
  return menu.items.map(describeItem)
}

function describeItem(item: MenuItemLike): MenuItemSnapshot {
  return {
    id: item.id !== undefined && item.id !== '' ? item.id : null,
    label: item.label ?? '',
    type: item.type ?? 'normal',
    enabled: item.enabled ?? true,
    visible: item.visible ?? true,
    checked: item.checked ?? false,
    accelerator: typeof item.accelerator === 'string' ? item.accelerator : null,
    role: item.role ?? null,
    submenu: item.submenu ? item.submenu.items.map(describeItem) : null,
  }
}

/** The first item (depth first) whose id or label is `target`. */
export function findMenuItem(
  items: readonly MenuItemLike[],
  target: string,
): MenuItemLike | undefined {
  for (const item of items) {
    if (item.id === target || (item.label !== undefined && item.label === target)) return item
    const found = item.submenu ? findMenuItem(item.submenu.items, target) : undefined
    if (found !== undefined) return found
  }
  return undefined
}

export interface TrayHandle {
  readonly tag: string
  /** Every tray that the app has used and not destroyed, in the order it was first seen. */
  snapshot(): TraySnapshot[]
  /** Clicks the menu item with this id or label, in the context menu of tray `index` (default 0). */
  click(target: string, index?: number): { id: string | null; label: string }
  /** What a person does to the icon: `click` (the default), `right-click` or `double-click`. */
  clickIcon(event?: 'click' | 'right-click' | 'double-click', index?: number): void
}

export interface InstalledTray {
  readonly handle: TrayHandle
  dispose(): void
}

export function installTraySeam(prototype: TrayLike, log: CallLog): InstalledTray {
  const patches = new Patches()
  const states = new Map<TrayLike, TrayState>()

  const stateOf = (tray: TrayLike): TrayState => {
    let state = states.get(tray)
    if (state === undefined) {
      state = { tooltip: null, title: null, image: null, menu: null }
      states.set(tray, state)
    }
    return state
  }

  // Each wrapper runs the real method first: when it throws, nothing was set and nothing is noted.
  const watch = (
    method: 'setImage' | 'setToolTip' | 'setTitle' | 'setContextMenu' | 'destroy',
    note: (state: TrayState, args: unknown[], tray: TrayLike) => void,
  ): void => {
    const original: (...args: unknown[]) => unknown = Reflect.get(prototype, method)
    patches.replace(prototype, method, function watched(this: TrayLike, ...args: unknown[]) {
      const result = Reflect.apply(original, this, args)
      note(stateOf(this), args, this)
      return result
    })
  }

  watch('setImage', (state, [image]) => {
    state.image = describeImage(image)
    log.record('tray', 'setImage', { image: state.image })
  })
  watch('setToolTip', (state, [tooltip]) => {
    state.tooltip = typeof tooltip === 'string' ? tooltip : null
    log.record('tray', 'setToolTip', { tooltip: state.tooltip })
  })
  watch('setTitle', (state, [title]) => {
    state.title = typeof title === 'string' ? title : null
    log.record('tray', 'setTitle', { title: state.title })
  })
  watch('setContextMenu', (state, [menu]) => {
    state.menu =
      isRecord(menu) && Array.isArray(menu['items']) ? (menu as unknown as MenuLike) : null
    log.record('tray', 'setContextMenu', {
      items: state.menu ? describeMenu(state.menu).length : 0,
    })
  })
  watch('destroy', (_state, _args, tray) => {
    states.delete(tray)
    log.record('tray', 'destroy')
  })

  const trayAt = (index: number): [TrayLike, TrayState] => {
    const entry = [...states.entries()][index]
    if (entry === undefined) {
      throw new Error(
        `There is no tray ${index}: the app has not used one yet (seen: ${states.size}). A tray shows up at its first setImage, setToolTip, setTitle or setContextMenu.`,
      )
    }
    return entry
  }

  return {
    handle: {
      tag: `${TEST_SEAM_MARKER}:tray`,
      snapshot: () =>
        [...states.values()].map((state, index) => ({
          index,
          tooltip: state.tooltip,
          title: state.title,
          image: state.image,
          menu: state.menu ? describeMenu(state.menu) : null,
        })),
      click(target, index = 0) {
        const [, state] = trayAt(index)
        const item = state.menu ? findMenuItem(state.menu.items, target) : undefined
        if (item === undefined) throw new Error(`The tray menu has no item "${target}"`)
        const described = describeItem(item)
        if (!described.enabled || described.type === 'separator' || item.click === undefined) {
          throw new Error(
            `The tray menu item "${target}" cannot be clicked (${described.enabled ? described.type : 'disabled'})`,
          )
        }
        log.record('tray', 'click', { target: described.label, id: described.id })
        item.click({}, undefined, undefined)
        return { id: described.id, label: described.label }
      },
      clickIcon(event = 'click', index = 0) {
        const [tray] = trayAt(index)
        log.record('tray', 'clickIcon', { event })
        tray.emit(event, {}, { x: 0, y: 0, width: 16, height: 16 })
      },
    },
    dispose() {
      patches.restoreAll()
      states.clear()
    },
  }
}
