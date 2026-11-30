import { afterEach, describe, expect, it, vi } from 'vitest'

// The page of the hidden capture window (CAP-06): capture.html loads this entry, which loads
// src/capture-renderer/main.ts, which starts the page with `window.keyrec`. The page's code is tested
// in src/capture-renderer; this checks that the two entry files are wired to it.

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('the entry of the capture page', () => {
  it('starts the page on import: it listens for commands and then says that it is ready', async () => {
    const calls: string[] = []
    const recorder = {
      chunk: () => Promise.resolve(),
      levels: () => Promise.resolve(),
      reply: () => Promise.resolve(),
      notify: (notification: { type: string }) => {
        calls.push(`notify:${notification.type}`)
        return Promise.resolve()
      },
      onCommand: () => {
        calls.push('onCommand')
        return () => undefined
      },
    }
    vi.stubGlobal('keyrec', { recorder, log: { rendererError: () => Promise.resolve() } })

    await import('./capture')

    expect(calls).toEqual(['onCommand', 'notify:ready'])
  })
})
