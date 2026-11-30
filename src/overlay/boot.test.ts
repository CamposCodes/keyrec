import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createContractKeyrec } from '../../tests/component/helpers/fakeKeyrec'
import type { RendererErrorReport } from '../shared/errors'
import type { OverlaySetup } from '../shared/ipc/overlay'
import { startOverlayPage } from './boot'
import { frameSetup, selectSetup, setViewport, type ViewportStub } from './overlay.testkit'

// Starting the overlay page (CAP-08): the order of what it does, the errors it forwards, the language it
// is made in, and what it mounts for each mode.

let viewport: ViewportStub
let previousLang: string

beforeEach(() => {
  viewport = setViewport(1280, 800)
  previousLang = document.documentElement.lang
  document.body.innerHTML = '<div id="app"></div>'
})

afterEach(() => {
  viewport.restore()
  document.documentElement.lang = previousLang
  document.body.innerHTML = ''
})

/**
 * A window for the page to catch errors on that is not the real one: an error event on the real window
 * that nobody listens to is an uncaught exception to Vitest. It has the path that the page is at.
 */
function fakeWindow(): EventTarget & { readonly location: { readonly pathname: string } } {
  return Object.assign(new EventTarget(), { location: { pathname: '/overlay.html' } })
}

function errorEvent(error: unknown, message = 'an error'): Event {
  return Object.assign(new Event('error'), { error, message })
}

function rig(setup: OverlaySetup | Error) {
  const reports: RendererErrorReport[] = []
  const calls: string[] = []
  const fake = createContractKeyrec({
    overlay: {
      ready: () => {
        calls.push('ready')
        return setup instanceof Error ? Promise.reject(setup) : Promise.resolve(setup)
      },
    },
    log: {
      rendererError: (report: RendererErrorReport) => {
        reports.push(report)
        return Promise.resolve()
      },
    },
  })
  return { keyrec: fake.keyrec, fake, reports, calls, window: fakeWindow() }
}

describe('starting the page', () => {
  it('asks main what to draw, and mounts the selection for a live display', async () => {
    const { keyrec, calls, window } = rig(selectSetup())
    const page = await startOverlayPage({ window, keyrec })
    expect(calls).toEqual(['ready'])
    await nextTick()
    expect(document.querySelector('#app .kr-region')).not.toBeNull()
    expect(document.querySelector('.kr-region__box')).not.toBeNull()
    page.dispose()
  })

  it('gives the components the bridge that it was started with, and not the global one', async () => {
    const { keyrec, fake, window } = rig(selectSetup())
    const page = await startOverlayPage({ window, keyrec })
    await nextTick()
    // The component subscribed to the commands of main through that bridge.
    expect(fake.listenerCount('overlay.onCommand')).toBe(1)
    page.dispose()
    expect(fake.listenerCount('overlay.onCommand')).toBe(0)
  })

  it('mounts the frame for a recording, and no selection', async () => {
    const { keyrec, window } = rig(frameSetup())
    const page = await startOverlayPage({ window, keyrec })
    expect(document.querySelector('.kr-region__frame')).not.toBeNull()
    expect(document.querySelector('.kr-region__hint')).toBeNull()
    page.dispose()
  })

  it('is made in the language that main says, and says it on the page', async () => {
    const { keyrec, window } = rig(selectSetup({ locale: 'pt-BR' }))
    const page = await startOverlayPage({ window, keyrec })
    expect(document.documentElement.lang).toBe('pt-BR')
    expect(document.querySelector('main')?.getAttribute('aria-label')).toBe('Seleção de região')
    page.dispose()
  })

  it('mounts at the element that it is given', async () => {
    document.body.innerHTML = '<section id="elsewhere"></section>'
    const { keyrec, window } = rig(frameSetup())
    const mountPoint = document.querySelector('#elsewhere')
    if (mountPoint === null) throw new Error('no mount point')
    const page = await startOverlayPage({ window, keyrec, mountPoint })
    expect(document.querySelector('#elsewhere .kr-region--frame')).not.toBeNull()
    page.dispose()
  })

  it('removes the app when it is disposed, and stops forwarding errors', async () => {
    const { keyrec, reports, window } = rig(frameSetup())
    const page = await startOverlayPage({ window, keyrec })
    page.dispose()
    expect(document.querySelector('.kr-region')).toBeNull()
    window.dispatchEvent(errorEvent(new Error('after the page')))
    expect(reports).toEqual([])
  })
})

describe('the errors of the page', () => {
  it('are forwarded to the main log from the page itself, with the path of the page', async () => {
    const { keyrec, reports, window } = rig(frameSetup())
    const page = await startOverlayPage({ window, keyrec })
    window.dispatchEvent(errorEvent(new TypeError('boom'), 'boom'))
    expect(reports).toHaveLength(1)
    expect(reports[0]).toMatchObject({
      kind: 'error',
      name: 'TypeError',
      message: 'boom',
      page: '/overlay.html',
    })
    page.dispose()
  })

  it('include an error of Vue, reported as one', async () => {
    const { keyrec, reports, window } = rig(frameSetup())
    const page = await startOverlayPage({ window, keyrec })
    const handler = page.app.config.errorHandler
    expect(handler).toBeTypeOf('function')
    handler?.(new RangeError('in a component'), null, 'setup function')
    expect(reports).toHaveLength(1)
    expect(reports[0]).toMatchObject({
      kind: 'vue',
      name: 'RangeError',
      message: 'in a component',
      info: 'setup function',
    })
    page.dispose()
  })

  it('are reported, and the start fails, when main does not answer ready', async () => {
    const { keyrec, reports, window } = rig(
      new Error('IPC_E_SENDER: only the region overlay windows may call'),
    )
    await expect(startOverlayPage({ window, keyrec })).rejects.toThrow(/IPC_E_SENDER/u)
    expect(reports).toHaveLength(1)
    expect(reports[0]).toMatchObject({ kind: 'error', info: 'overlay start' })
    // Nothing was mounted, and nothing listens any more.
    expect(document.querySelector('.kr-region')).toBeNull()
    window.dispatchEvent(errorEvent(new Error('later')))
    expect(reports).toHaveLength(1)
  })

  it('does not let a failure to report an error raise another', async () => {
    const reportSpy = vi.fn(() => Promise.reject(new Error('no ipc')))
    const fake = createContractKeyrec({
      overlay: { ready: () => Promise.resolve(frameSetup()) },
      log: { rendererError: reportSpy },
    })
    const target = fakeWindow()
    const page = await startOverlayPage({ window: target, keyrec: fake.keyrec })
    expect(() => {
      target.dispatchEvent(errorEvent(new Error('x')))
    }).not.toThrow()
    expect(reportSpy).toHaveBeenCalledTimes(1)
    page.dispose()
  })
})
