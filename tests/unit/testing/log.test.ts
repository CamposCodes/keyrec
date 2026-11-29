import { describe, expect, it } from 'vitest'
import { CallLog, toJsonSafe } from '../../../src/main/testing/log'
import { Patches } from '../../../src/main/testing/patch'

describe('toJsonSafe', () => {
  it('keeps plain data as it is', () => {
    const value = { a: 1, b: 'two', c: [true, null, { d: 4 }], e: undefined }
    expect(toJsonSafe(value)).toEqual({ a: 1, b: 'two', c: [true, null, { d: 4 }], e: undefined })
  })

  it('describes what JSON cannot carry', () => {
    expect(toJsonSafe(() => 1)).toBe('[function]')
    expect(toJsonSafe(Symbol('s'))).toBe('Symbol(s)')
    expect(toJsonSafe(10n)).toBe('10')
    expect(toJsonSafe(Number.NaN)).toBe('NaN')
    expect(toJsonSafe(new Error('boom'))).toEqual({ name: 'Error', message: 'boom' })
    expect(toJsonSafe(new Uint8Array(3))).toBe('[Uint8Array of 3 bytes]')
  })

  it('names an object of another class instead of reading into it', () => {
    class BrowserWindowLike {
      readonly webContents = { secret: 1 }
    }
    expect(toJsonSafe({ window: new BrowserWindowLike() })).toEqual({
      window: '[BrowserWindowLike]',
    })
  })

  it('cuts a cycle and a very deep value', () => {
    const cyclic: Record<string, unknown> = { name: 'loop' }
    cyclic['self'] = cyclic
    expect(toJsonSafe(cyclic)).toEqual({ name: 'loop', self: '[circular]' })

    let deep: unknown = 'leaf'
    for (let level = 0; level < 20; level += 1) deep = { deep }
    expect(JSON.stringify(toJsonSafe(deep))).toContain('[too deep]')
  })

  it('shortens a long string and a long list', () => {
    expect(String(toJsonSafe('x'.repeat(5_000))).length).toBeLessThan(2_100)
    expect(
      (toJsonSafe(Array.from({ length: 1_000 }, (_, index) => index)) as number[]).length,
    ).toBe(200)
  })

  it('never throws, even for a getter that does', () => {
    const hostile = {
      get boom(): never {
        throw new Error('no')
      },
    }
    expect(() => toJsonSafe(hostile)).not.toThrow()
    expect(toJsonSafe(hostile)).toBe('[unreadable]')
  })

  it('is what survives JSON.stringify and JSON.parse unchanged', () => {
    const copy = toJsonSafe({ list: [1, 'a', { b: null }], note: 'x' })
    expect(JSON.parse(JSON.stringify(copy))).toEqual(copy)
  })
})

describe('CallLog', () => {
  it('numbers the entries in the order they were recorded', () => {
    const log = new CallLog(() => 1234)
    const first = log.record('shell', 'openExternal', { url: 'https://example.com' })
    const second = log.record('dialogs', 'showSaveDialog')
    expect([first.seq, second.seq]).toEqual([1, 2])
    expect(first).toMatchObject({ at: 1234, seam: 'shell', name: 'openExternal' })
  })

  it('filters by seam and by name', () => {
    const log = new CallLog()
    log.record('shell', 'openExternal')
    log.record('shell', 'openPath')
    log.record('tray', 'setImage')
    expect(log.list()).toHaveLength(3)
    expect(log.list({ seam: 'shell' })).toHaveLength(2)
    expect(log.list({ seam: 'shell', name: 'openPath' })).toHaveLength(1)
    expect(log.list({ name: 'setImage' })).toHaveLength(1)
  })

  it('copies the data, so that a later change does not rewrite history', () => {
    const log = new CallLog()
    const args = ['a']
    log.record('shell', 'openPath', { args })
    args.push('b')
    expect(log.list()[0]?.data).toEqual({ args: ['a'] })
  })

  it('clears one seam or all of them, and keeps counting', () => {
    const log = new CallLog()
    log.record('shell', 'a')
    log.record('tray', 'b')
    log.record('shell', 'c')
    log.clear('shell')
    expect(log.list().map((entry) => entry.name)).toEqual(['b'])
    log.clear()
    expect(log.list()).toEqual([])
    expect(log.record('tray', 'd').seq).toBe(4)
  })
})

describe('Patches', () => {
  it('replaces a function, hands back the original and puts it back', () => {
    const target = { greet: (name: string) => `hello ${name}` }
    const original = target.greet
    const patches = new Patches()
    const returned = patches.replace(target, 'greet', (name: string) => `hi ${name}`)
    expect(returned).toBe(original)
    expect(target.greet('x')).toBe('hi x')
    expect(patches.count).toBe(1)
    patches.restoreAll()
    expect(target.greet).toBe(original)
    expect(patches.count).toBe(0)
  })

  it('undoes in reverse order, so that two patches of one property unwind', () => {
    const target = { value: 'a' }
    const patches = new Patches()
    patches.replace(target, 'value', 'b')
    patches.replace(target, 'value', 'c')
    patches.restoreAll()
    expect(target.value).toBe('a')
  })

  it('removes a property that was inherited instead of leaving a copy on the object', () => {
    const proto = { shared: () => 'proto' }
    const target: { shared: () => string } = Object.create(proto) as { shared: () => string }
    const patches = new Patches()
    patches.replace(target, 'shared', () => 'patched')
    expect(Object.hasOwn(target, 'shared')).toBe(true)
    patches.restoreAll()
    expect(Object.hasOwn(target, 'shared')).toBe(false)
    expect(target.shared()).toBe('proto')
  })

  it('is safe to restore twice', () => {
    const target = { n: 1 }
    const patches = new Patches()
    patches.replace(target, 'n', 2)
    patches.restoreAll()
    expect(() => {
      patches.restoreAll()
    }).not.toThrow()
    expect(target.n).toBe(1)
  })
})
