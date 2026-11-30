import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

// The page of the region overlay windows (CAP-08): overlay.html loads this entry, which loads
// src/overlay/main.ts, which starts the page with `window.keyrec`. The page's code is tested in
// src/overlay; this checks that the two entry files are wired to it.

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
  document.body.innerHTML = ''
})

describe('the entry of the overlay page', () => {
  it('starts the page on import: it asks main what to draw, and mounts what it is told to', async () => {
    document.body.innerHTML = '<div id="app"></div>'
    const calls: string[] = []
    const overlay = {
      ready: () => {
        calls.push('ready')
        return Promise.resolve({
          mode: 'frame',
          locale: 'en',
          outline: { x: 10, y: 10, width: 100, height: 100 },
        })
      },
      begin: () => Promise.resolve(),
      confirm: () => Promise.resolve(),
      cancel: () => Promise.resolve(),
      onCommand: () => () => undefined,
    }
    vi.stubGlobal('keyrec', { overlay, log: { rendererError: () => Promise.resolve() } })

    await import('./overlay')
    // The page is started with an async call: let it finish.
    await vi.waitFor(() => {
      expect(document.querySelector('.kr-region__frame')).not.toBeNull()
    })
    await nextTick()

    expect(calls).toEqual(['ready'])
    expect(document.documentElement.lang).toBe('en')
  })

  it('does not throw when main refuses it: the error is reported, and the page stays empty', async () => {
    document.body.innerHTML = '<div id="app"></div>'
    const reports: unknown[] = []
    vi.stubGlobal('keyrec', {
      overlay: {
        ready: () => Promise.reject(new Error('IPC_E_SENDER: no')),
        begin: () => Promise.resolve(),
        confirm: () => Promise.resolve(),
        cancel: () => Promise.resolve(),
        onCommand: () => () => undefined,
      },
      log: {
        rendererError: (report: unknown) => {
          reports.push(report)
          return Promise.resolve()
        },
      },
    })

    await import('./overlay')
    await vi.waitFor(() => {
      expect(reports).toHaveLength(1)
    })
    expect(document.querySelector('.kr-region')).toBeNull()
  })
})
