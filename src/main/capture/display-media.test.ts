import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Always mock electron in unit tests: an unmocked import tries to download the binary. The app's
// controller (the last block) reads `session`, `webContents` and `desktopCapturer` when it runs, and
// the capability probe reads `app.commandLine`.
const electron = vi.hoisted(() => ({
  desktopCapturer: { getSources: vi.fn<(options: unknown) => Promise<unknown[]>>() },
  session: {
    defaultSession: { setDisplayMediaRequestHandler: vi.fn<(...args: unknown[]) => void>() },
  },
  webContents: { fromFrame: vi.fn<(frame: unknown) => { id: number } | undefined>() },
  app: {
    commandLine: {
      getSwitchValue: vi.fn<(name: string) => string>(() => ''),
      appendSwitch: vi.fn<(name: string, value?: string) => void>(),
    },
  },
}))

vi.mock('electron', () => electron)

import { KeyrecError } from '../../shared/errors'
import type { CaptureCapabilities } from '../../shared/ipc/capture-caps'
import { createMemoryLogger } from '../log'
import { createOriginMatcher } from '../security/permissions'
import { APP_ORIGIN } from '../security/protocol'
import { installSourcesSeam, type SessionLike } from '../testing/seams/sources'
import { CallLog } from '../testing/log'
import {
  probeCaptureCapabilities,
  setCaptureCapabilitiesOverride,
  type ProbeEnvironment,
} from './capabilities'
import {
  armDisplayMedia,
  DisplayMediaController,
  disposeDisplayMediaController,
  getDisplayMediaController,
  LEASE_TTL_MS,
  refusalFor,
  type DisplayMediaDeps,
  type DisplayMediaPlan,
  type DisplayMediaSession,
  type RefusalReason,
} from './display-media'
import { createSourceLister } from './sources'

// Unit tests of the display-media handler (CAP-05) with a fake session and fake requests. The
// behaviours of the real Electron that the code relies on (what `callback(null)` does to the page,
// that `{}` throws, that loopback gives a live audio track on Windows, that an iframe's request
// carries the iframe) were checked on 45.5.0 and are written at the top of display-media.ts; the real
// thing runs, through TEST-02's `sources` seam and on real sources, in
// tests/integration/capture/display-media.electron.test.ts.

type Handler = NonNullable<Parameters<DisplayMediaSession['setDisplayMediaRequestHandler']>[0]>

// ---------------------------------------------------------------------------------------------
// Machines
// ---------------------------------------------------------------------------------------------

function capabilitiesOf(overrides: Partial<ProbeEnvironment>): CaptureCapabilities {
  return probeCaptureCapabilities({
    platform: 'win32',
    systemVersion: '10.0.26200',
    env: {},
    commandLineSwitch: () => '',
    ...overrides,
  })
}

const WINDOWS = capabilitiesOf({})
const MAC_12 = capabilitiesOf({ platform: 'darwin', systemVersion: '12.7.6' })
const MAC_13 = capabilitiesOf({ platform: 'darwin', systemVersion: '13.6' })
const MAC_14 = capabilitiesOf({ platform: 'darwin', systemVersion: '14.4' })
const MAC_15 = capabilitiesOf({ platform: 'darwin', systemVersion: '15.1' })
const X11 = capabilitiesOf({ platform: 'linux', env: { DISPLAY: ':0' } })
const WAYLAND_ENV = { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' }
const WAYLAND = capabilitiesOf({ platform: 'linux', env: WAYLAND_ENV })

// ---------------------------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------------------------

// Which web contents owns a fake frame, as `webContents.fromFrame` would say.
const owners = new WeakMap<object, number>()

function frameOf(owner = 1, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const frame = {
    url: `${APP_ORIGIN}/capture.html`,
    parent: null,
    detached: false,
    isDestroyed: () => false,
    ...overrides,
  }
  owners.set(frame, owner)
  return frame
}

/** What Electron hands the handler for a page of the app that asks for a screen and audio. */
function requestOf(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    frame: frameOf(),
    securityOrigin: `${APP_ORIGIN}/`,
    videoRequested: true,
    audioRequested: true,
    userGesture: false,
    ...overrides,
  }
}

// ---------------------------------------------------------------------------------------------
// The controller on a fake session
// ---------------------------------------------------------------------------------------------

interface Setup {
  readonly controller: DisplayMediaController
  readonly session: {
    readonly setDisplayMediaRequestHandler: ReturnType<
      typeof vi.fn<DisplayMediaSession['setDisplayMediaRequestHandler']>
    >
  }
  readonly getSources: ReturnType<typeof vi.fn<DisplayMediaDeps['getSources']>>
  readonly memory: ReturnType<typeof createMemoryLogger>
  /** The handler that Electron holds now. */
  handler(): Handler
  /** The `useSystemPicker` of each registration, in order (`null`: the handler was cleared). */
  registrations(): (boolean | null)[]
  /** Asks the handler, and resolves with what it answered. */
  ask(request?: unknown): Promise<unknown>
}

function setup(
  options: { capabilities?: CaptureCapabilities; ttlMs?: number; install?: boolean } = {},
): Setup {
  const session = {
    setDisplayMediaRequestHandler: vi.fn<DisplayMediaSession['setDisplayMediaRequestHandler']>(),
  }
  const getSources = vi.fn<DisplayMediaDeps['getSources']>(() => Promise.resolve([]))
  const memory = createMemoryLogger('capture.display-media')
  const controller = new DisplayMediaController({
    session: () => session,
    getSources,
    capabilities: () => options.capabilities ?? WINDOWS,
    isAppOrigin: createOriginMatcher([APP_ORIGIN]),
    webContentsIdOf: (frame) =>
      typeof frame === 'object' && frame !== null ? owners.get(frame) : undefined,
    log: memory.logger,
    ...(options.ttlMs === undefined ? {} : { ttlMs: options.ttlMs }),
  })
  if (options.install !== false) controller.install()

  const handler = (): Handler => {
    const registered = session.setDisplayMediaRequestHandler.mock.calls.at(-1)?.[0]
    if (registered === undefined || registered === null) throw new Error('no handler registered')
    return registered
  }
  return {
    controller,
    session,
    getSources,
    memory,
    handler,
    registrations: () =>
      session.setDisplayMediaRequestHandler.mock.calls.map(([registered, opts]) =>
        registered === null ? null : (opts?.useSystemPicker ?? false),
      ),
    ask: (request = requestOf()) =>
      new Promise((resolve) => {
        handler()(request as never, (answer) => {
          resolve(answer)
        })
      }),
  }
}

const SCREEN = { id: 'screen:0:0', name: 'Screen 1' }
const WINDOW = { id: 'window:263156:0', name: 'Notes - Document' }
const PLAN: DisplayMediaPlan = { source: SCREEN, systemAudio: false }

function warnings(memory: Setup['memory']): string[] {
  return memory.records.filter((record) => record.level === 'warn').map((record) => record.msg)
}

beforeEach(() => {
  electron.desktopCapturer.getSources.mockReset()
  electron.session.defaultSession.setDisplayMediaRequestHandler.mockReset()
  electron.webContents.fromFrame.mockReset()
  electron.app.commandLine.getSwitchValue.mockReset().mockReturnValue('')
  electron.app.commandLine.appendSwitch.mockReset()
  setCaptureCapabilitiesOverride(undefined)
  // No dev server: the app origin is the only one (an empty value reads as none).
  vi.stubEnv('ELECTRON_RENDERER_URL', '')
})

afterEach(() => {
  disposeDisplayMediaController()
  setCaptureCapabilitiesOverride(undefined)
  vi.unstubAllEnvs()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------------------------
// Who may ask
// ---------------------------------------------------------------------------------------------

describe('refusalFor', () => {
  const checks = {
    isAppOrigin: createOriginMatcher([APP_ORIGIN]),
    webContentsIdOf: (frame: unknown): number | undefined =>
      typeof frame === 'object' && frame !== null ? owners.get(frame) : undefined,
  }

  const refused: [string, unknown, RefusalReason][] = [
    ['nothing', undefined, 'unreadable-request'],
    ['null', null, 'unreadable-request'],
    ['a number', 7, 'unreadable-request'],
    ['no frame', requestOf({ frame: undefined }), 'no-frame'],
    ['a frame that navigated away (null)', requestOf({ frame: null }), 'no-frame'],
    ['a frame that is not an object', requestOf({ frame: 'frame' }), 'no-frame'],
    [
      'a destroyed frame',
      requestOf({ frame: frameOf(1, { isDestroyed: () => true }) }),
      'no-frame',
    ],
    ['a detached frame', requestOf({ frame: frameOf(1, { detached: true }) }), 'no-frame'],
    [
      'a child frame, which would hand over the page that embeds it',
      requestOf({ frame: frameOf(1, { parent: frameOf(1) }) }),
      'not-main-frame',
    ],
    [
      'a frame with no parent property',
      requestOf({ frame: { url: `${APP_ORIGIN}/index.html`, isDestroyed: () => false } }),
      'not-main-frame',
    ],
    [
      'another security origin',
      requestOf({ securityOrigin: 'https://example.com/' }),
      'foreign-origin',
    ],
    ['no security origin', requestOf({ securityOrigin: undefined }), 'foreign-origin'],
    ['an opaque origin', requestOf({ securityOrigin: 'null' }), 'foreign-origin'],
    [
      'a frame on another origin',
      requestOf({ frame: frameOf(1, { url: 'https://example.com/capture.html' }) }),
      'foreign-origin',
    ],
    [
      'a frame with no URL (a window opened to about:blank)',
      requestOf({ frame: frameOf(1, { url: '' }) }),
      'foreign-origin',
    ],
    [
      'an app host with credentials',
      requestOf({ frame: frameOf(1, { url: 'app://keyrec@evil.test/index.html' }) }),
      'foreign-origin',
    ],
    ['no video asked for', requestOf({ videoRequested: false }), 'no-video'],
    ['a video flag that is not a boolean', requestOf({ videoRequested: 'true' }), 'no-video'],
  ]

  it.each(refused)('refuses %s', (_name, request, reason) => {
    expect(refusalFor(request, undefined, checks)).toBe(reason)
  })

  it('allows the main frame of an app page that asks for video, with or without audio', () => {
    expect(refusalFor(requestOf(), undefined, checks)).toBeUndefined()
    expect(refusalFor(requestOf({ audioRequested: false }), undefined, checks)).toBeUndefined()
    // The path and the trailing slash of the origin do not matter.
    expect(refusalFor(requestOf({ securityOrigin: APP_ORIGIN }), undefined, checks)).toBeUndefined()
  })

  it('refuses a request from another window than the one that was named, and one from no window', () => {
    expect(refusalFor(requestOf({ frame: frameOf(7) }), 7, checks)).toBeUndefined()
    expect(refusalFor(requestOf({ frame: frameOf(8) }), 7, checks)).toBe('wrong-window')
    expect(refusalFor(requestOf({ frame: frameOf(7) }), 8, checks)).toBe('wrong-window')
    const unowned = { url: `${APP_ORIGIN}/x.html`, parent: null, isDestroyed: () => false }
    expect(refusalFor(requestOf({ frame: unowned }), 7, checks)).toBe('wrong-window')
  })

  it('does not throw for a request that throws when it is read: it refuses', () => {
    const hostile = new Proxy(
      {},
      {
        get() {
          throw new Error('revoked')
        },
      },
    )
    expect(refusalFor(hostile, undefined, checks)).toBe('unreadable-request')
    const hostileFrame = requestOf({
      frame: new Proxy(
        {},
        {
          get() {
            throw new Error('revoked')
          },
        },
      ),
    })
    expect(refusalFor(hostileFrame, undefined, checks)).toBe('unreadable-request')
    const throwingDestroyed = requestOf({
      frame: frameOf(1, {
        isDestroyed: () => {
          throw new Error('Object has been destroyed')
        },
      }),
    })
    expect(refusalFor(throwingDestroyed, undefined, checks)).toBe('unreadable-request')
  })

  it('accepts the dev server as an app origin when it is given, and still not another', () => {
    const dev = {
      ...checks,
      isAppOrigin: createOriginMatcher([APP_ORIGIN, 'http://localhost:5173']),
    }
    const onDev = requestOf({
      securityOrigin: 'http://localhost:5173',
      frame: frameOf(1, { url: 'http://localhost:5173/capture.html' }),
    })
    expect(refusalFor(onDev, undefined, dev)).toBeUndefined()
    expect(refusalFor(onDev, undefined, checks)).toBe('foreign-origin')
    const elsewhere = requestOf({
      securityOrigin: 'http://localhost:9999',
      frame: frameOf(1, { url: 'http://localhost:9999/capture.html' }),
    })
    expect(refusalFor(elsewhere, undefined, dev)).toBe('foreign-origin')
  })
})

// ---------------------------------------------------------------------------------------------
// Installing
// ---------------------------------------------------------------------------------------------

describe('installing the handler', () => {
  it('registers one handler on the session, with Electron’s own picker off', () => {
    const { session, registrations } = setup()
    expect(session.setDisplayMediaRequestHandler).toHaveBeenCalledTimes(1)
    expect(registrations()).toEqual([false])
  })

  it('registers the same function again when it is installed again', () => {
    const { controller, session } = setup()
    const first = session.setDisplayMediaRequestHandler.mock.calls[0]?.[0]
    controller.install()
    expect(session.setDisplayMediaRequestHandler).toHaveBeenCalledTimes(2)
    expect(session.setDisplayMediaRequestHandler.mock.calls[1]?.[0]).toBe(first)
  })

  it('gives Electron’s default back when it is disposed, and refuses plans after that', () => {
    const { controller, registrations } = setup()
    controller.dispose()
    expect(registrations()).toEqual([false, null])
    expect(() => controller.arm(PLAN)).toThrow(
      expect.objectContaining({ code: 'CAP_E_STREAM' }) as Error,
    )
  })

  it('can be disposed without having been installed, and twice', () => {
    const { controller, session } = setup({ install: false })
    controller.dispose()
    controller.dispose()
    expect(session.setDisplayMediaRequestHandler).not.toHaveBeenCalled()
  })

  it('does not take a plan before it is installed', () => {
    const { controller } = setup({ install: false })
    const failure = (() => {
      try {
        controller.arm(PLAN)
      } catch (error) {
        return error
      }
      return undefined
    })()
    expect(failure).toBeInstanceOf(KeyrecError)
    expect(failure).toMatchObject({ code: 'CAP_E_STREAM', details: { stage: 'arm' } })
  })

  it('never touches the command line of Chromium', () => {
    // Linux v1 has no system audio (00-decisions.md): the loopback feature of PulseAudio stays off,
    // so `enable-features` is not written, and nothing here may replace what is in it.
    const { controller, ask } = setup({ capabilities: X11 })
    controller.arm({ source: SCREEN, systemAudio: true })
    return ask().then(() => {
      expect(electron.app.commandLine.appendSwitch).not.toHaveBeenCalled()
    })
  })
})

// ---------------------------------------------------------------------------------------------
// A source of our own picker
// ---------------------------------------------------------------------------------------------

describe('a plan with a source', () => {
  it('answers the request with the source, exactly in the shape that Electron takes', async () => {
    const { controller, ask } = setup()
    const lease = controller.arm(PLAN)
    expect(lease.mode).toBe('source')
    const answer = await ask()
    expect(answer).toStrictEqual({ video: { id: 'screen:0:0', name: 'Screen 1' } })
  })

  it('answers a window as it answers a screen', async () => {
    const { controller, ask } = setup()
    controller.arm({ source: WINDOW, systemAudio: false })
    expect(await ask()).toStrictEqual({ video: WINDOW })
  })

  it('answers once: a second request needs a new plan', async () => {
    const { controller, ask, memory } = setup()
    controller.arm(PLAN)
    expect(await ask()).not.toBeNull()
    expect(await ask()).toBeNull()
    expect(warnings(memory)).toContain('Refused a display-media request that nothing had asked for')
  })

  it('refuses a request when nothing was armed', async () => {
    const { ask, memory } = setup()
    expect(await ask()).toBeNull()
    expect(warnings(memory)).toEqual(['Refused a display-media request that nothing had asked for'])
  })

  it('uses the plan that was armed last', async () => {
    const { controller, ask } = setup()
    controller.arm(PLAN)
    controller.arm({ source: WINDOW, systemAudio: false })
    expect(await ask()).toStrictEqual({ video: WINDOW })
  })

  it('refuses the request after the plan is cancelled, and cancelling twice or late is fine', async () => {
    const { controller, ask } = setup()
    const lease = controller.arm(PLAN)
    lease.cancel()
    lease.cancel()
    expect(await ask()).toBeNull()
    const used = controller.arm(PLAN)
    await ask()
    used.cancel()
  })

  it('does not let a cancelled plan cancel the one that replaced it', async () => {
    const { controller, ask } = setup()
    const first = controller.arm(PLAN)
    controller.arm({ source: WINDOW, systemAudio: false })
    first.cancel()
    expect(await ask()).toStrictEqual({ video: WINDOW })
  })

  describe('expiry', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    it('ends a plan that nobody used, after the time it was given', async () => {
      const { controller, ask, memory } = setup()
      controller.arm(PLAN)
      await vi.advanceTimersByTimeAsync(LEASE_TTL_MS - 1)
      expect(await ask()).not.toBeNull()
      controller.arm(PLAN)
      await vi.advanceTimersByTimeAsync(LEASE_TTL_MS)
      expect(await ask()).toBeNull()
      expect(
        memory.records.some(
          (record) => record.msg === 'A display-media plan expired before the page asked for it',
        ),
      ).toBe(true)
    })

    it('starts the time again with a new plan', async () => {
      const { controller, ask } = setup()
      controller.arm(PLAN)
      await vi.advanceTimersByTimeAsync(LEASE_TTL_MS - 1000)
      controller.arm(PLAN)
      await vi.advanceTimersByTimeAsync(LEASE_TTL_MS - 1000)
      expect(await ask()).not.toBeNull()
    })

    it('has no timer left once the plan is used, cancelled or replaced', async () => {
      const { controller, ask } = setup()
      controller.arm(PLAN)
      await ask()
      expect(vi.getTimerCount()).toBe(0)
      controller.arm(PLAN).cancel()
      expect(vi.getTimerCount()).toBe(0)
      controller.arm(PLAN)
      controller.arm(PLAN)
      expect(vi.getTimerCount()).toBe(1)
      controller.dispose()
      expect(vi.getTimerCount()).toBe(0)
    })

    it('takes the time from the dependencies when they give one', async () => {
      const { controller, ask } = setup({ ttlMs: 50 })
      controller.arm(PLAN)
      await vi.advanceTimersByTimeAsync(51)
      expect(await ask()).toBeNull()
    })
  })

  describe('a plan that is not valid', () => {
    const invalid: [string, unknown][] = [
      ['an id that is not a source', { source: { id: 'tab:1:1', name: 'x' }, systemAudio: false }],
      ['a path as an id', { source: { id: '../../x', name: 'x' }, systemAudio: false }],
      ['a name that is not text', { source: { id: 'screen:0:0', name: 7 }, systemAudio: false }],
      ['no kind of audio', { source: SCREEN }],
      ['audio that is not a boolean', { source: SCREEN, systemAudio: 'yes' }],
      ['no kinds', { source: SCREEN, kinds: [], systemAudio: false }],
      ['a kind that does not exist', { source: SCREEN, kinds: ['tab'], systemAudio: false }],
      ['a window of 0', { source: SCREEN, systemAudio: false, webContentsId: 0 }],
      ['a window of 1.5', { source: SCREEN, systemAudio: false, webContentsId: 1.5 }],
      ['a negative window', { source: SCREEN, systemAudio: false, webContentsId: -1 }],
      ['an extra key', { source: SCREEN, systemAudio: false, path: 'C:\\Windows' }],
      ['an extra key in the source', { source: { ...SCREEN, appIcon: 1 }, systemAudio: false }],
      ['nothing', undefined],
    ]

    it.each(invalid)(
      'is refused: %s, with CAP_E_STREAM, leaving the old plan alone',
      async (_name, plan) => {
        const { controller, ask } = setup()
        controller.arm({ source: WINDOW, systemAudio: false })
        const failure = (() => {
          try {
            controller.arm(plan as DisplayMediaPlan)
          } catch (error) {
            return error
          }
          return undefined
        })()
        expect(failure).toBeInstanceOf(KeyrecError)
        expect(failure).toMatchObject({ code: 'CAP_E_STREAM', details: { stage: 'arm' } })
        expect(await ask()).toStrictEqual({ video: WINDOW })
      },
    )
  })
})

// ---------------------------------------------------------------------------------------------
// System audio, per capability
// ---------------------------------------------------------------------------------------------

describe('system audio', () => {
  const withAudio: DisplayMediaPlan = { source: SCREEN, systemAudio: true }

  it.each([
    ['Windows (WASAPI)', WINDOWS],
    ['macOS 13 (ScreenCaptureKit)', MAC_13],
    ['macOS 14.4 (the CoreAudio tap)', MAC_14],
    ['macOS 15', MAC_15],
  ])(
    'is part of the answer on %s, when the plan and the page ask for it',
    async (_name, capabilities) => {
      const { controller, ask } = setup({ capabilities })
      controller.arm(withAudio)
      expect(await ask()).toStrictEqual({ video: SCREEN, audio: 'loopback' })
    },
  )

  it.each([
    ['macOS before 13', MAC_12, 'os-too-old'],
    ['Linux on X11', X11, 'linux-loopback-disabled'],
  ])(
    'is not requested on %s: the probe says there is none',
    async (_name, capabilities, reason) => {
      const { controller, ask, memory } = setup({ capabilities })
      controller.arm(withAudio)
      const answer = await ask()
      expect(answer).not.toHaveProperty('audio')
      expect(
        memory.records.some(
          (record) =>
            record.msg === 'System audio was asked for and this machine has none' &&
            record.data?.['reason'] === reason,
        ),
      ).toBe(true)
    },
  )

  it('is not requested when the plan does not want it, even if the page asks for audio', async () => {
    const { controller, ask } = setup()
    controller.arm({ source: SCREEN, systemAudio: false })
    expect(await ask(requestOf({ audioRequested: true }))).toStrictEqual({ video: SCREEN })
  })

  it('is not requested when the page did not ask for audio, and that is a warning', async () => {
    const { controller, ask, memory } = setup()
    controller.arm(withAudio)
    expect(await ask(requestOf({ audioRequested: false }))).toStrictEqual({ video: SCREEN })
    expect(warnings(memory)).toEqual([
      'System audio was asked for but the page did not ask for audio',
    ])
  })

  it('follows the probe where Chromium’s loopback feature has been switched on by someone else', async () => {
    // Nothing in the app does this (Linux v1 has no system audio); the handler has no rule of its own.
    const switched = capabilitiesOf({
      platform: 'linux',
      env: { DISPLAY: ':0' },
      commandLineSwitch: (name) =>
        name === 'enable-features' ? 'PulseaudioLoopbackForScreenShare' : '',
    })
    const { controller, ask } = setup({ capabilities: switched })
    controller.arm(withAudio)
    expect(await ask()).toStrictEqual({ video: SCREEN, audio: 'loopback' })
  })
})

// ---------------------------------------------------------------------------------------------
// A refused request does not spend the plan
// ---------------------------------------------------------------------------------------------

describe('a request that is refused', () => {
  const refusedRequests: [string, () => unknown][] = [
    [
      'a frame that is not the main frame',
      () => requestOf({ frame: frameOf(1, { parent: frameOf(1) }) }),
    ],
    ['another origin', () => requestOf({ securityOrigin: 'https://example.com/' })],
    [
      'a frame on another origin',
      () => requestOf({ frame: frameOf(1, { url: 'https://example.com/' }) }),
    ],
    ['a destroyed frame', () => requestOf({ frame: frameOf(1, { isDestroyed: () => true }) })],
    ['a null frame', () => requestOf({ frame: null })],
    ['no video', () => requestOf({ videoRequested: false })],
    ['garbage', () => 'not a request'],
  ]

  it.each(refusedRequests)(
    'with %s gets null, and the next good request still gets the stream',
    async (_name, make) => {
      const { controller, ask, memory } = setup()
      controller.arm({ source: SCREEN, systemAudio: true })
      expect(await ask(make())).toBeNull()
      expect(warnings(memory)).toContain('Refused a display-media request')
      expect(await ask()).toStrictEqual({ video: SCREEN, audio: 'loopback' })
    },
  )

  it('is logged with the reason and the scheme and host of its origin, and nothing more of it', async () => {
    const { ask, memory, controller } = setup()
    controller.arm(PLAN)
    await ask(requestOf({ securityOrigin: 'https://example.com/secret/path?token=abc' }))
    const record = memory.records.find((entry) => entry.msg === 'Refused a display-media request')
    expect(record?.data).toEqual({ reason: 'foreign-origin', origin: 'https://example.com' })
  })

  it('is logged with no origin when it has none', async () => {
    const { ask, memory } = setup()
    await ask('not a request')
    const record = memory.records.find((entry) => entry.msg === 'Refused a display-media request')
    expect(record?.data).toEqual({ reason: 'unreadable-request', origin: '(none)' })
  })

  it('is logged with the scheme alone for an origin that has no host, and never with a user folder', async () => {
    const { ask, memory } = setup()
    await ask(requestOf({ securityOrigin: 'file:///C:/Users/someone/private/page.html' }))
    const record = memory.records.find((entry) => entry.msg === 'Refused a display-media request')
    expect(record?.data).toEqual({ reason: 'foreign-origin', origin: 'file:' })
  })
})

describe('a plan bound to one window', () => {
  it('gives the stream to that window only, and does not spend the plan on another', async () => {
    const { controller, ask, memory } = setup()
    controller.arm({ source: SCREEN, systemAudio: false, webContentsId: 7 })
    expect(await ask(requestOf({ frame: frameOf(8) }))).toBeNull()
    expect(memory.records.some((record) => record.data?.['reason'] === 'wrong-window')).toBe(true)
    expect(await ask(requestOf({ frame: frameOf(7) }))).toStrictEqual({ video: SCREEN })
  })

  it('does not bind a plan that names no window', async () => {
    const { controller, ask } = setup()
    controller.arm(PLAN)
    expect(await ask(requestOf({ frame: frameOf(42) }))).toStrictEqual({ video: SCREEN })
  })
})

// ---------------------------------------------------------------------------------------------
// The desktop portal (Wayland)
// ---------------------------------------------------------------------------------------------

describe('a Wayland session', () => {
  const PICKED = { id: 'screen:0:0', name: 'Screen 1' }

  it('asks the portal through getSources, with no thumbnails, and answers with the source it gives', async () => {
    const { controller, ask, getSources } = setup({ capabilities: WAYLAND })
    getSources.mockResolvedValue([PICKED])
    const lease = controller.arm({ systemAudio: false })
    expect(lease.mode).toBe('portal')
    expect(await ask()).toStrictEqual({ video: PICKED })
    expect(getSources).toHaveBeenCalledExactlyOnceWith({
      types: ['screen', 'window'],
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: false,
    })
  })

  it('offers only the kinds that the plan names', async () => {
    const { controller, ask, getSources } = setup({ capabilities: WAYLAND })
    getSources.mockResolvedValue([PICKED])
    controller.arm({ kinds: ['screen'], systemAudio: false })
    await ask()
    expect(getSources.mock.calls[0]?.[0].types).toEqual(['screen'])
  })

  it('uses the portal even when the plan names a source: it cannot be named outside its session', async () => {
    const { controller, ask, getSources } = setup({ capabilities: WAYLAND })
    getSources.mockResolvedValue([PICKED])
    expect(controller.arm({ source: WINDOW, systemAudio: false }).mode).toBe('portal')
    expect(await ask()).toStrictEqual({ video: PICKED })
  })

  it('refuses when the person cancels the portal, which rejects getSources', async () => {
    const { controller, ask, getSources, memory } = setup({ capabilities: WAYLAND })
    getSources.mockRejectedValue(new Error('Failed to get sources.'))
    controller.arm({ systemAudio: false })
    expect(await ask()).toBeNull()
    expect(
      memory.records.some((record) => record.msg === 'The portal picker was cancelled or failed'),
    ).toBe(true)
  })

  it('refuses when the portal gives no source', async () => {
    const { controller, ask, getSources, memory } = setup({ capabilities: WAYLAND })
    getSources.mockResolvedValue([])
    controller.arm({ systemAudio: false })
    expect(await ask()).toBeNull()
    expect(memory.records.some((record) => record.msg === 'The portal picker gave no source')).toBe(
      true,
    )
  })

  it('has no system audio, and does not ask for any', async () => {
    const { controller, ask, getSources } = setup({ capabilities: WAYLAND })
    getSources.mockResolvedValue([PICKED])
    controller.arm({ systemAudio: true })
    expect(await ask()).toStrictEqual({ video: PICKED })
  })

  it('refuses the answer of the portal when the plan was cancelled while the dialog was open', async () => {
    const { controller, ask, getSources, memory } = setup({ capabilities: WAYLAND })
    let pick: (sources: { id: string; name: string }[]) => void = () => undefined
    getSources.mockReturnValue(
      new Promise((resolve) => {
        pick = resolve
      }),
    )
    const lease = controller.arm({ systemAudio: false })
    const answer = ask()
    await Promise.resolve()
    lease.cancel()
    pick([PICKED])
    expect(await answer).toBeNull()
    expect(
      memory.records.some(
        (record) =>
          record.msg === 'A display-media plan was cancelled while its request was being answered',
      ),
    ).toBe(true)
  })

  it('does not let a plan armed during the dialog be spent by the request that is waiting', async () => {
    const { controller, ask, getSources } = setup({ capabilities: WAYLAND })
    let pick: (sources: { id: string; name: string }[]) => void = () => undefined
    getSources.mockReturnValueOnce(
      new Promise((resolve) => {
        pick = resolve
      }),
    )
    controller.arm({ systemAudio: false })
    const first = ask()
    await Promise.resolve()
    const second = controller.arm({ systemAudio: false })
    pick([PICKED])
    expect(await first).toStrictEqual({ video: PICKED })
    getSources.mockResolvedValue([{ id: 'screen:1:0', name: 'Screen 2' }])
    expect(await ask()).toStrictEqual({ video: { id: 'screen:1:0', name: 'Screen 2' } })
    second.cancel()
  })
})

// ---------------------------------------------------------------------------------------------
// macOS 15 and its own picker
// ---------------------------------------------------------------------------------------------

describe('the system picker', () => {
  it('is used for a plan with no source, by registering the handler with it for that plan', () => {
    const { controller, registrations } = setup({ capabilities: MAC_15 })
    const lease = controller.arm({ systemAudio: false })
    expect(lease.mode).toBe('system')
    expect(registrations()).toEqual([false, true])
  })

  it('goes back to our picker when the plan is cancelled, and when it expires', async () => {
    vi.useFakeTimers()
    const { controller, registrations } = setup({ capabilities: MAC_15 })
    controller.arm({ systemAudio: false }).cancel()
    expect(registrations()).toEqual([false, true, false])
    controller.arm({ systemAudio: false })
    await vi.advanceTimersByTimeAsync(LEASE_TTL_MS)
    expect(registrations()).toEqual([false, true, false, true, false])
  })

  it('is not used for a plan that names a source: our picker keeps its requests', async () => {
    const { controller, registrations, ask } = setup({ capabilities: MAC_15 })
    expect(controller.arm({ source: SCREEN, systemAudio: true }).mode).toBe('source')
    expect(registrations()).toEqual([false])
    expect(await ask()).toStrictEqual({ video: SCREEN, audio: 'loopback' })
  })

  it('goes back to our picker when a plan with a source replaces one that wanted the system’s', () => {
    const { controller, registrations } = setup({ capabilities: MAC_15 })
    controller.arm({ systemAudio: false })
    controller.arm(PLAN)
    expect(registrations()).toEqual([false, true, false])
  })

  it('refuses a request that reaches the handler anyway, because there is no source to give it', async () => {
    const { controller, ask, memory, registrations } = setup({ capabilities: MAC_15 })
    controller.arm({ systemAudio: false })
    expect(await ask()).toBeNull()
    expect(registrations()).toEqual([false, true, false])
    expect(warnings(memory)).toContain(
      'The system picker was asked for but the handler was called instead',
    )
  })

  it.each([
    ['Windows', WINDOWS],
    ['Linux on X11', X11],
    ['macOS 14', MAC_14],
  ])(
    'is an error to ask for on %s, where there is no picker of its own',
    async (_name, capabilities) => {
      const { controller, ask } = setup({ capabilities })
      controller.arm({ source: WINDOW, systemAudio: false })
      const failure = (() => {
        try {
          controller.arm({ systemAudio: false })
        } catch (error) {
          return error
        }
        return undefined
      })()
      expect(failure).toMatchObject({ code: 'CAP_E_STREAM', details: { stage: 'arm' } })
      // The plan that was there is still there.
      expect(await ask()).toStrictEqual({ video: WINDOW })
    },
  )
})

// ---------------------------------------------------------------------------------------------
// When Electron or the machine misbehaves
// ---------------------------------------------------------------------------------------------

describe('when answering goes wrong', () => {
  it('refuses, and logs the error with its code, when the probe throws', async () => {
    const memory = createMemoryLogger('capture.display-media')
    const session = {
      setDisplayMediaRequestHandler: vi.fn<DisplayMediaSession['setDisplayMediaRequestHandler']>(),
    }
    let broken = false
    const controller = new DisplayMediaController({
      session: () => session,
      getSources: () => Promise.resolve([]),
      capabilities: () => {
        if (broken) throw new Error('the probe failed')
        return WINDOWS
      },
      isAppOrigin: createOriginMatcher([APP_ORIGIN]),
      webContentsIdOf: () => undefined,
      log: memory.logger,
    })
    controller.install()
    controller.arm({ source: SCREEN, systemAudio: true })
    broken = true
    const registered = session.setDisplayMediaRequestHandler.mock.calls[0]?.[0]
    const answer = await new Promise((resolve) => {
      registered?.(requestOf() as never, (streams) => {
        resolve(streams)
      })
    })
    expect(answer).toBeNull()
    const record = memory.records.find(
      (entry) => entry.msg === 'Answering a display-media request failed',
    )
    expect(record?.code).toBe('CAP_E_STREAM')
  })

  it('answers with null after a callback that threw for the real answer, as Electron does for a gone frame', async () => {
    const { controller, handler } = setup()
    controller.arm(PLAN)
    const callback = vi
      .fn<(streams: unknown) => void>()
      .mockImplementationOnce(() => {
        throw new Error('The frame has been destroyed')
      })
      .mockImplementation(() => undefined)
    handler()(requestOf() as never, callback)
    await vi.waitFor(() => {
      expect(callback).toHaveBeenCalledTimes(2)
    })
    expect(callback.mock.calls[0]?.[0]).toStrictEqual({ video: SCREEN })
    expect(callback.mock.calls[1]?.[0]).toBeNull()
  })

  it('stops trying when even the refusal is not taken', async () => {
    const { handler, memory } = setup()
    const callback = vi.fn<(streams: unknown) => void>(() => {
      throw new Error('already answered')
    })
    handler()(requestOf() as never, callback)
    await vi.waitFor(() => {
      expect(callback).toHaveBeenCalledTimes(1)
    })
    expect(
      memory.records.some(
        (record) => record.msg === 'Electron did not accept the answer to a display-media request',
      ),
    ).toBe(true)
  })

  it('tries the refusal once more when the answer was not taken, and then leaves it', async () => {
    const { controller, handler } = setup()
    controller.arm(PLAN)
    const callback = vi.fn<(streams: unknown) => void>(() => {
      throw new Error('cannot answer')
    })
    handler()(requestOf() as never, callback)
    await vi.waitFor(() => {
      expect(callback).toHaveBeenCalledTimes(2)
    })
    expect(callback.mock.calls[1]?.[0]).toBeNull()
  })
})

// ---------------------------------------------------------------------------------------------
// With TEST-02's `sources` seam
// ---------------------------------------------------------------------------------------------

describe('with the `sources` seam of TEST-02', () => {
  // The seam wraps `setDisplayMediaRequestHandler` and `desktopCapturer.getSources`: the handler it
  // wraps is this one, on the fake sources it lists (`screen:90001:0`). Fakes stand in for Electron.
  function seamed(capabilities: CaptureCapabilities) {
    const original = vi.fn<(handler: unknown, options?: unknown) => void>()
    const session: SessionLike & DisplayMediaSession = {
      setDisplayMediaRequestHandler: original,
    }
    const capturer = { getSources: vi.fn<(options?: unknown) => Promise<unknown>>() }
    const images: unknown[] = []
    const installed = installSourcesSeam(
      { screens: 2, windows: 3 },
      {
        desktopCapturer: capturer,
        nativeImage: {
          createFromBuffer: (buffer) => {
            const image = {
              isEmpty: () => false,
              getSize: () => ({ width: 148, height: 83 }),
              resize: () => image,
              toJPEG: () => Buffer.from([0xff, 0xd8, buffer.length & 0xff]),
            }
            images.push(image)
            return image
          },
          createEmpty: () => ({ isEmpty: () => true }),
        },
        session,
        log: new CallLog(),
      },
    )
    const controller = new DisplayMediaController({
      session: () => session,
      getSources: (options) => capturer.getSources(options) as Promise<never>,
      capabilities: () => capabilities,
      isAppOrigin: createOriginMatcher([APP_ORIGIN]),
      webContentsIdOf: () => undefined,
      log: createMemoryLogger('capture.display-media').logger,
    })
    controller.install()
    return { installed, controller, session, original, capturer }
  }

  it('is registered through the wrapper, with the system picker turned off', () => {
    const { original } = seamed(WINDOWS)
    expect(original).toHaveBeenCalledTimes(1)
    expect(original.mock.calls[0]?.[1]).toEqual({ useSystemPicker: false })
  })

  it('has its fake source answered with the requesting frame, and its loopback dropped', async () => {
    const { controller, original, installed } = seamed(WINDOWS)
    controller.arm({ source: { id: 'screen:90001:0', name: 'Screen 1' }, systemAudio: true })
    const wrapped = original.mock.calls.at(-1)?.[0] as (
      request: unknown,
      callback: (streams: unknown) => void,
    ) => void
    const frame = frameOf()
    const answer = await new Promise((resolve) => {
      wrapped(requestOf({ frame }), resolve)
    })
    expect(answer).toStrictEqual({ video: frame })
    // The handler asked for the loopback, which is what Windows would get, and the seam took it out.
    expect(installed.handle.requests()).toEqual([
      expect.objectContaining({
        asked: { video: 'screen:90001:0', audio: 'loopback' },
        answered: { video: 'frame', audio: null },
      }),
    ])
  })

  it('asks for no loopback where the machine has none, as the unit of Linux v1 requires', async () => {
    const { controller, original, installed } = seamed(X11)
    controller.arm({
      source: { id: 'window:91001:0', name: 'Notes - Document' },
      systemAudio: true,
    })
    const wrapped = original.mock.calls.at(-1)?.[0] as (
      request: unknown,
      callback: (streams: unknown) => void,
    ) => void
    await new Promise((resolve) => {
      wrapped(requestOf(), resolve)
    })
    expect(installed.handle.requests()[0]?.asked).toEqual({ video: 'window:91001:0', audio: null })
  })

  it('goes through the portal on the fake sources, and the seam swaps what the portal picked', async () => {
    // The portal's `getSources` is the seam's: the fake screens first.
    const { controller, original } = seamed(WAYLAND)
    controller.arm({ systemAudio: false })
    const wrapped = original.mock.calls.at(-1)?.[0] as (
      request: unknown,
      callback: (streams: unknown) => void,
    ) => void
    const frame = frameOf()
    const answer = await new Promise((resolve) => {
      wrapped(requestOf({ frame }), resolve)
    })
    expect(answer).toStrictEqual({ video: frame })
  })

  it('lists the fake sources for the picker: ids of the real shape, and pictures that encode', async () => {
    const { capturer } = seamed(WINDOWS)
    const lister = createSourceLister({
      getSources: (options) => capturer.getSources(options) as Promise<never>,
      ownSourceIds: () => new Set<string>(),
      capabilities: () => WINDOWS,
      assertScreenAllowed: () => undefined,
      log: createMemoryLogger('capture.sources').logger,
    })
    // The seam replaced getSources on the fake capturer, so this is the seam's answer.
    const list = await lister.list({ thumbnails: true })
    expect(list.sources.map((source) => source.id)).toEqual([
      'screen:90001:0',
      'screen:90002:0',
      'window:91001:0',
      'window:91002:0',
      'window:91003:0',
    ])
    expect(list.sources.map((source) => source.name)).toEqual([
      'Screen 1',
      'Screen 2',
      'Notes - Document',
      'Browser - Docs',
      'Terminal',
    ])
    for (const source of list.sources) expect(source.thumbnail).toMatch(/^data:image\/jpeg;base64,/)
  })
})

// ---------------------------------------------------------------------------------------------
// The app's controller
// ---------------------------------------------------------------------------------------------

describe('the controller of this app', () => {
  function installOnDefaultSession(): (
    request: unknown,
    callback: (streams: unknown) => void,
  ) => void {
    getDisplayMediaController().install()
    const registered =
      electron.session.defaultSession.setDisplayMediaRequestHandler.mock.calls.at(-1)?.[0]
    if (typeof registered !== 'function') throw new Error('no handler registered')
    return registered as (request: unknown, callback: (streams: unknown) => void) => void
  }

  function answerOf(
    handler: (request: unknown, callback: (streams: unknown) => void) => void,
    request: unknown,
  ): Promise<unknown> {
    return new Promise((resolve) => {
      handler(request, resolve)
    })
  }

  beforeEach(() => {
    setCaptureCapabilitiesOverride({
      platform: 'win32',
      systemVersion: '10.0.26200',
      env: {},
      commandLineSwitch: () => '',
    })
  })

  it('is one controller, installed on the default session of Electron', () => {
    expect(getDisplayMediaController()).toBe(getDisplayMediaController())
    getDisplayMediaController().install()
    expect(electron.session.defaultSession.setDisplayMediaRequestHandler).toHaveBeenCalledWith(
      expect.any(Function),
      { useSystemPicker: false },
    )
  })

  it('arms through armDisplayMedia, and answers a page of the app from the probe of this machine', async () => {
    const handler = installOnDefaultSession()
    const lease = armDisplayMedia({ source: SCREEN, systemAudio: true })
    expect(lease.mode).toBe('source')
    expect(await answerOf(handler, requestOf())).toStrictEqual({ video: SCREEN, audio: 'loopback' })
  })

  it('refuses an armed plan to a page that is not the app’s, which the real origin check decides', async () => {
    const handler = installOnDefaultSession()
    armDisplayMedia(PLAN)
    expect(
      await answerOf(handler, requestOf({ securityOrigin: 'http://localhost:5173' })),
    ).toBeNull()
  })

  it('knows which window owns a frame from webContents.fromFrame', async () => {
    const handler = installOnDefaultSession()
    electron.webContents.fromFrame.mockReturnValueOnce({ id: 3 }).mockReturnValueOnce({ id: 4 })
    armDisplayMedia({ source: SCREEN, systemAudio: false, webContentsId: 4 })
    expect(await answerOf(handler, requestOf())).toBeNull()
    expect(await answerOf(handler, requestOf())).toStrictEqual({ video: SCREEN })
  })

  it('reads desktopCapturer when it is called, for the portal of a Wayland session', async () => {
    setCaptureCapabilitiesOverride({
      platform: 'linux',
      env: WAYLAND_ENV,
      commandLineSwitch: () => '',
    })
    const handler = installOnDefaultSession()
    electron.desktopCapturer.getSources.mockResolvedValue([{ id: 'screen:0:0', name: 'Screen 1' }])
    armDisplayMedia({ systemAudio: false })
    expect(await answerOf(handler, requestOf())).toStrictEqual({ video: SCREEN })
    expect(electron.desktopCapturer.getSources).toHaveBeenCalledWith({
      types: ['screen', 'window'],
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: false,
    })
  })

  it('takes the dev server as an app origin in development, and no other address', async () => {
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173')
    const handler = installOnDefaultSession()
    const onDev = requestOf({
      securityOrigin: 'http://localhost:5173',
      frame: frameOf(1, { url: 'http://localhost:5173/capture.html' }),
    })
    armDisplayMedia(PLAN)
    expect(await answerOf(handler, onDev)).toStrictEqual({ video: SCREEN })
    armDisplayMedia(PLAN)
    expect(
      await answerOf(
        handler,
        requestOf({
          securityOrigin: 'http://localhost:9999',
          frame: frameOf(1, { url: 'http://localhost:9999/capture.html' }),
        }),
      ),
    ).toBeNull()
  })

  it('puts Electron’s default back and forgets the controller when it is disposed', () => {
    const first = getDisplayMediaController()
    first.install()
    disposeDisplayMediaController()
    expect(electron.session.defaultSession.setDisplayMediaRequestHandler).toHaveBeenLastCalledWith(
      null,
    )
    expect(getDisplayMediaController()).not.toBe(first)
  })

  it('can be disposed when it was never made', () => {
    expect(() => {
      disposeDisplayMediaController()
    }).not.toThrow()
  })
})

// ---------------------------------------------------------------------------------------------
// What the code of CAP-05 does not do
// ---------------------------------------------------------------------------------------------

describe('the code of CAP-05', () => {
  const root = join(import.meta.dirname, '..', '..', '..')
  const files = [
    'src/main/capture/display-media.ts',
    'src/main/capture/sources.ts',
    'src/main/modules/display-media.ts',
    'src/main/ipc/handlers/capture-sources.ts',
    'src/shared/ipc/capture-sources.ts',
  ]

  function codeOf(file: string): string {
    return readFileSync(join(root, file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
  }

  it.each(files)('%s writes no switch of Chromium and turns on no Chromium feature', (file) => {
    // Linux v1 has no system audio (00-decisions.md): `enable-features` stays untouched, and
    // PulseaudioLoopbackForScreenShare is not turned on (a second `appendSwitch('enable-features')`
    // would also replace the first one's value).
    const code = codeOf(file)
    expect(code).not.toMatch(/appendSwitch|appendArgument/)
    expect(code).not.toMatch(/enable-features|disable-features/)
    expect(code).not.toMatch(/PulseaudioLoopbackForScreenShare/)
  })

  it.each(files)('%s does not reach Electron when it loads', (file) => {
    // Every Electron call sits inside a function, so that a test's mock of `electron` that lacks an
    // export can still load the handler files, and TEST-02's seam is seen at the time of the call.
    const code = codeOf(file)
    expect(code).not.toMatch(
      /^(?:const|let|var)\s+\w+\s*=\s*(?:desktopCapturer|session|webContents|BrowserWindow|app)\b/m,
    )
  })
})
