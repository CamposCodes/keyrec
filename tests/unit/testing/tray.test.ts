import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { CallLog } from '../../../src/main/testing/log'
import {
  describeImage,
  describeMenu,
  findMenuItem,
  installTraySeam,
  type MenuItemLike,
  type MenuLike,
} from '../../../src/main/testing/seams/tray'

/** A `Tray` class of the kind Electron has: methods on the prototype, and it is an EventEmitter. */
function makeTrayClass() {
  const calls: string[] = []
  class FakeTray extends EventEmitter {
    setImage(image: unknown): void {
      calls.push(`setImage ${String(image)}`)
    }
    setToolTip(toolTip: string): void {
      calls.push(`setToolTip ${toolTip}`)
    }
    setTitle(title: string, options?: unknown): void {
      calls.push(`setTitle ${title} ${JSON.stringify(options)}`)
    }
    setContextMenu(menu: unknown): void {
      calls.push(`setContextMenu ${menu === null ? 'null' : 'menu'}`)
    }
    destroy(): void {
      calls.push('destroy')
    }
  }
  return { FakeTray, calls }
}

function item(
  fields: Partial<MenuItemLike> & { click?: (...args: unknown[]) => void },
): MenuItemLike {
  return { type: 'normal', enabled: true, visible: true, checked: false, ...fields }
}

function menu(...items: MenuItemLike[]): MenuLike {
  return { items }
}

function fakeImage(png: number[], size = { width: 16, height: 16 }, template = false) {
  return {
    getSize: () => size,
    toPNG: () => Uint8Array.from(png),
    isEmpty: () => png.length === 0,
    isTemplateImage: () => template,
  }
}

describe('describeImage', () => {
  it('names the file when the icon is a path', () => {
    expect(describeImage('/app/build/tray/recording.png')).toEqual({
      kind: 'path',
      name: 'recording.png',
    })
    expect(describeImage('C:\\app\\tray\\idle.ico')).toEqual({ kind: 'path', name: 'idle.ico' })
  })

  it('gives size, template flag and a hash of the pixels for an image', () => {
    const idle = describeImage(fakeImage([1, 2, 3], { width: 16, height: 16 }, true))
    const recording = describeImage(fakeImage([9, 9, 9]))
    expect(idle).toMatchObject({
      kind: 'image',
      width: 16,
      height: 16,
      empty: false,
      template: true,
    })
    expect(idle.hash).toMatch(/^[0-9a-f]{16}$/)
    expect(describeImage(fakeImage([1, 2, 3])).hash).toBe(idle.hash)
    expect(recording.hash).not.toBe(idle.hash)
  })

  it('does not break on something that is not an image', () => {
    expect(describeImage(42)).toEqual({ kind: 'unknown' })
    expect(describeImage(null)).toEqual({ kind: 'unknown' })
    expect(
      describeImage({
        getSize: () => {
          throw new Error('gone')
        },
      }),
    ).toEqual({ kind: 'unknown' })
  })
})

describe('the menu', () => {
  const start = item({
    id: 'start-stop',
    label: 'Start recording',
    accelerator: 'CommandOrControl+Shift+R',
  })
  const quit = item({ id: 'quit', label: 'Quit' })
  const recent = item({
    label: 'Recent',
    type: 'submenu',
    submenu: menu(
      item({ label: 'Talk.webm' }),
      item({ id: 'open-last', label: 'Open last transcript', enabled: false }),
    ),
  })

  it('describes every item, nested ones included', () => {
    expect(describeMenu(menu(start, item({ type: 'separator' }), recent))).toEqual([
      {
        id: 'start-stop',
        label: 'Start recording',
        type: 'normal',
        enabled: true,
        visible: true,
        checked: false,
        accelerator: 'CommandOrControl+Shift+R',
        role: null,
        submenu: null,
      },
      expect.objectContaining({ id: null, type: 'separator' }),
      expect.objectContaining({
        label: 'Recent',
        submenu: [
          expect.objectContaining({ label: 'Talk.webm' }),
          expect.objectContaining({ id: 'open-last', enabled: false }),
        ],
      }),
    ])
  })

  it('finds an item by id or by label, at any depth', () => {
    const items = [start, quit, recent]
    expect(findMenuItem(items, 'quit')).toBe(quit)
    expect(findMenuItem(items, 'Start recording')).toBe(start)
    expect(findMenuItem(items, 'open-last')?.label).toBe('Open last transcript')
    expect(findMenuItem(items, 'Talk.webm')?.label).toBe('Talk.webm')
    expect(findMenuItem(items, 'nothing')).toBeUndefined()
  })
})

describe('installTraySeam', () => {
  it('still does the real work of each method, with the same arguments', () => {
    const { FakeTray, calls } = makeTrayClass()
    installTraySeam(FakeTray.prototype, new CallLog())
    const tray = new FakeTray()
    tray.setImage('idle.png')
    tray.setToolTip('KEYREC')
    tray.setTitle('00:42', { fontType: 'monospacedDigit' })
    tray.setContextMenu(null)
    tray.destroy()
    expect(calls).toEqual([
      'setImage idle.png',
      'setToolTip KEYREC',
      'setTitle 00:42 {"fontType":"monospacedDigit"}',
      'setContextMenu null',
      'destroy',
    ])
  })

  it('shows the tooltip, title, icon and menu of a tray at its first call', () => {
    const { FakeTray } = makeTrayClass()
    const { handle } = installTraySeam(FakeTray.prototype, new CallLog())
    expect(handle.snapshot()).toEqual([])
    const tray = new FakeTray()
    tray.setImage(fakeImage([1, 2, 3]))
    tray.setToolTip('KEYREC - idle')
    tray.setTitle('')
    tray.setContextMenu(menu(item({ id: 'quit', label: 'Quit' })))
    const [snapshot] = handle.snapshot()
    expect(snapshot).toMatchObject({
      index: 0,
      tooltip: 'KEYREC - idle',
      title: '',
      image: { kind: 'image', width: 16, height: 16 },
      menu: [{ id: 'quit', label: 'Quit', enabled: true }],
    })
  })

  it('shows the icon of each state, so that a test can tell idle from recording', () => {
    const { FakeTray } = makeTrayClass()
    const { handle } = installTraySeam(FakeTray.prototype, new CallLog())
    const tray = new FakeTray()
    tray.setImage(fakeImage([1, 1, 1]))
    const idle = handle.snapshot()[0]?.image?.hash
    tray.setImage(fakeImage([2, 2, 2]))
    const recording = handle.snapshot()[0]?.image?.hash
    expect(idle).toBeDefined()
    expect(recording).toBeDefined()
    expect(recording).not.toBe(idle)
  })

  it('reads the menu as it is at snapshot time, not as it was when it was set', () => {
    const { FakeTray } = makeTrayClass()
    const { handle } = installTraySeam(FakeTray.prototype, new CallLog())
    const toggle = item({ id: 'start-stop', label: 'Start recording' }) as {
      -readonly [K in keyof MenuItemLike]: MenuItemLike[K]
    }
    const tray = new FakeTray()
    tray.setContextMenu(menu(toggle))
    expect(handle.snapshot()[0]?.menu?.[0]?.label).toBe('Start recording')
    toggle.label = 'Stop recording'
    toggle.enabled = false
    expect(handle.snapshot()[0]?.menu?.[0]).toMatchObject({
      label: 'Stop recording',
      enabled: false,
    })
  })

  it('keeps several trays apart, and forgets a destroyed one', () => {
    const { FakeTray } = makeTrayClass()
    const { handle } = installTraySeam(FakeTray.prototype, new CallLog())
    const first = new FakeTray()
    const second = new FakeTray()
    first.setToolTip('first')
    second.setToolTip('second')
    expect(handle.snapshot().map((snapshot) => snapshot.tooltip)).toEqual(['first', 'second'])
    first.destroy()
    expect(handle.snapshot().map((snapshot) => snapshot.tooltip)).toEqual(['second'])
  })

  it('clicks a menu item by id or label, with the arguments Electron passes', () => {
    const { FakeTray } = makeTrayClass()
    const { handle } = installTraySeam(FakeTray.prototype, new CallLog())
    const click = vi.fn()
    const tray = new FakeTray()
    tray.setContextMenu(menu(item({ id: 'start-stop', label: 'Start recording', click })))
    expect(handle.click('start-stop')).toEqual({ id: 'start-stop', label: 'Start recording' })
    expect(handle.click('Start recording').id).toBe('start-stop')
    expect(click).toHaveBeenCalledTimes(2)
    expect(click).toHaveBeenCalledWith({}, undefined, undefined)
  })

  it('refuses to click what a person could not: a missing, disabled or separator item', () => {
    const { FakeTray } = makeTrayClass()
    const { handle } = installTraySeam(FakeTray.prototype, new CallLog())
    const tray = new FakeTray()
    tray.setContextMenu(
      menu(
        item({ id: 'off', label: 'Pause', enabled: false, click: vi.fn() }),
        item({ type: 'separator', label: '' }),
        item({ id: 'no-handler', label: 'Nothing' }),
      ),
    )
    expect(() => handle.click('missing')).toThrow(/no item "missing"/)
    expect(() => handle.click('off')).toThrow(/disabled/)
    expect(() => handle.click('no-handler')).toThrow(/cannot be clicked/)
  })

  it('says so when no tray has been used yet', () => {
    const { FakeTray } = makeTrayClass()
    const { handle } = installTraySeam(FakeTray.prototype, new CallLog())
    expect(() => handle.click('x')).toThrow(/no tray 0/i)
    expect(() => {
      handle.clickIcon()
    }).toThrow(/no tray 0/i)
  })

  it('clicks the icon: the tray emits the event with the arguments of Electron', () => {
    const { FakeTray } = makeTrayClass()
    const { handle } = installTraySeam(FakeTray.prototype, new CallLog())
    const tray = new FakeTray()
    tray.setToolTip('KEYREC')
    const onClick = vi.fn()
    const onRight = vi.fn()
    tray.on('click', onClick)
    tray.on('right-click', onRight)
    handle.clickIcon()
    handle.clickIcon('right-click')
    expect(onClick).toHaveBeenCalledWith({}, { x: 0, y: 0, width: 16, height: 16 })
    expect(onRight).toHaveBeenCalledOnce()
  })

  it('does not note anything for a call that throws', () => {
    const { FakeTray } = makeTrayClass()
    FakeTray.prototype.setToolTip = (): void => {
      throw new Error('the tray is gone')
    }
    const { handle } = installTraySeam(FakeTray.prototype, new CallLog())
    const tray = new FakeTray()
    expect(() => {
      tray.setToolTip('x')
    }).toThrow('the tray is gone')
    expect(handle.snapshot()).toEqual([])
  })

  it('puts the prototype back', () => {
    const { FakeTray } = makeTrayClass()
    const before = {
      setImage: FakeTray.prototype.setImage,
      setToolTip: FakeTray.prototype.setToolTip,
      setTitle: FakeTray.prototype.setTitle,
      setContextMenu: FakeTray.prototype.setContextMenu,
      destroy: FakeTray.prototype.destroy,
    }
    const { dispose, handle } = installTraySeam(FakeTray.prototype, new CallLog())
    new FakeTray().setToolTip('x')
    dispose()
    expect({
      setImage: FakeTray.prototype.setImage,
      setToolTip: FakeTray.prototype.setToolTip,
      setTitle: FakeTray.prototype.setTitle,
      setContextMenu: FakeTray.prototype.setContextMenu,
      destroy: FakeTray.prototype.destroy,
    }).toEqual(before)
    expect(handle.snapshot()).toEqual([])
  })
})
