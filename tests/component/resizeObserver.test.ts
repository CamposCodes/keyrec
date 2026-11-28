import { afterEach, describe, expect, it, vi } from 'vitest'
import { installResizeObserver, type ResizeObserverStub } from './helpers/resizeObserver'

let stub: ResizeObserverStub | undefined

afterEach(() => {
  stub?.restore()
  stub = undefined
})

describe('installResizeObserver', () => {
  it('adds ResizeObserver to a window that has none, and removes it again', () => {
    expect('ResizeObserver' in window).toBe(false)

    stub = installResizeObserver()
    expect(typeof window.ResizeObserver).toBe('function')

    stub.restore()
    expect('ResizeObserver' in window).toBe(false)
  })

  it('reports a size to the callback of every observer that watches the target', () => {
    stub = installResizeObserver()
    const first = vi.fn()
    const second = vi.fn()
    const target = document.createElement('div')
    new ResizeObserver(first).observe(target)
    new ResizeObserver(second).observe(target)

    stub.resize(target, { width: 320, height: 260 })

    for (const callback of [first, second]) {
      expect(callback).toHaveBeenCalledOnce()
      const [entries, observer] = callback.mock.calls[0] as [ResizeObserverEntry[], ResizeObserver]
      expect(entries).toHaveLength(1)
      expect(entries[0]?.target).toBe(target)
      expect(entries[0]?.contentRect).toMatchObject({ width: 320, height: 260, right: 320 })
      expect(entries[0]?.contentBoxSize[0]).toEqual({ inlineSize: 320, blockSize: 260 })
      expect(observer).toBeInstanceOf(Object)
    }
    expect(stub.observers).toHaveLength(2)
  })

  it('stays silent for a target nobody observes, after unobserve and after disconnect', () => {
    stub = installResizeObserver()
    const callback = vi.fn()
    const observer = new ResizeObserver(callback)
    const watched = document.createElement('div')
    const dropped = document.createElement('div')
    const other = document.createElement('div')
    observer.observe(watched)
    observer.observe(dropped)
    observer.unobserve(dropped)

    stub.resize(other, { width: 1, height: 1 })
    stub.resize(dropped, { width: 1, height: 1 })
    expect(callback).not.toHaveBeenCalled()

    observer.disconnect()
    stub.resize(watched, { width: 1, height: 1 })
    expect(callback).not.toHaveBeenCalled()
  })

  it('puts back a ResizeObserver that was there before', () => {
    const original = vi.fn()
    Object.defineProperty(window, 'ResizeObserver', {
      configurable: true,
      writable: true,
      value: original,
    })

    stub = installResizeObserver()
    expect(window.ResizeObserver).not.toBe(original)
    stub.restore()

    expect(window.ResizeObserver).toBe(original)
    Reflect.deleteProperty(window, 'ResizeObserver')
  })
})
