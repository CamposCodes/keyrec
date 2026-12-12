import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TestConfigError } from '../../../src/main/testing/config'
import type { TestRun } from '../../../src/main/testing/early'
import {
  ffmpegApplier,
  installTestSeams,
  type InstallDeps,
} from '../../../src/main/testing/install'
import type { Applier, FfmpegApplier } from '../../../src/main/testing/seams/binaries'
import type { CapabilitiesOverride } from '../../../src/main/testing/seams/capabilities'
import type { PermissionsOverride } from '../../../src/main/testing/seams/permissions'

const APP_PATH = resolve(import.meta.dirname, '..', '..', '..')

let work: string
beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), 'keyrec-test02-install-'))
})
afterEach(async () => {
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const real = (): never => {
  throw new Error('the real thing was used')
}

/** Everything the installation replaces, as stand-ins that fail if the seam lets the real thing run. */
function world(config: unknown, extra: Partial<InstallDeps> = {}) {
  const dialog = {
    showSaveDialog: real,
    showSaveDialogSync: real,
    showOpenDialog: real,
    showOpenDialogSync: real,
    showMessageBox: real,
    showMessageBoxSync: real,
    showErrorBox: real,
  }
  const shell = {
    openExternal: real,
    openPath: real,
    showItemInFolder: real,
    trashItem: real,
  }
  const desktopCapturer = { getSources: real }
  const globalShortcut = {
    register: real,
    registerAll: real,
    isRegistered: real,
    unregister: real,
    unregisterAll: real,
    isSuspended: real,
    setSuspended: real,
  }
  const trayPrototype = {
    setImage: real,
    setToolTip: real,
    setTitle: real,
    setContextMenu: real,
    destroy: real,
    emit: real,
  }
  const sessionPrototype = { setDisplayMediaRequestHandler: real }
  const defaultProtocol = { handle: vi.fn(), unhandle: vi.fn() }
  const statfsHost = { statfs: real, statfsSync: real, promises: { statfs: real } }
  const timerHost = { setTimeout: real, setInterval: real }
  const fetchHost = { fetch: real as unknown as typeof fetch }

  const whisper = vi.fn<Applier>()
  const permissions = vi.fn<(override: PermissionsOverride | undefined) => void>()
  const capabilities = vi.fn<(override: CapabilitiesOverride | undefined) => void>()
  const unpublish = vi.fn()
  const publish = vi.fn<NonNullable<InstallDeps['publish']>>(() => unpublish)
  const warn = vi.fn()

  const run: TestRun = {
    configFile: 'test-config.json',
    raw: config,
    userDataDir: join(work, 'profile'),
    appPath: APP_PATH,
  }
  const deps: InstallDeps = {
    run,
    electron: {
      dialog,
      shell,
      desktopCapturer,
      nativeImage: { createFromBuffer: () => ({}), createEmpty: () => ({}) },
      globalShortcut,
      trayPrototype,
      sessionPrototype,
      defaultProtocol,
      onSessionCreated: () => () => undefined,
    },
    setWhisperOverride: whisper,
    setPermissionsOverride: permissions,
    setCapabilitiesOverride: capabilities,
    getCapabilities: () => ({ probed: true }),
    statfsHost,
    timerHosts: [timerHost],
    fetchHost,
    execPath: process.execPath,
    platform: 'win32',
    publish,
    warn,
    ...extra,
  }
  /** Every function the seams may replace, in a fixed order, to compare before and after. */
  const patchable = (): unknown[] => [
    ...Object.values(dialog),
    ...Object.values(shell),
    desktopCapturer.getSources,
    ...Object.values(globalShortcut),
    ...Object.values(trayPrototype),
    sessionPrototype.setDisplayMediaRequestHandler,
    statfsHost.statfs,
    statfsHost.statfsSync,
    statfsHost.promises.statfs,
    timerHost.setTimeout,
    timerHost.setInterval,
    fetchHost.fetch,
  ]
  return {
    deps,
    run,
    whisper,
    permissions,
    capabilities,
    publish,
    unpublish,
    warn,
    defaultProtocol,
    patchable,
    timerHost,
    dialog,
    shell,
  }
}

describe('installTestSeams', () => {
  it('skips the first-run model screen by default, asks for it on request, and lets go on dispose', () => {
    const setFirstModelOverride = vi.fn<(value: boolean | undefined) => void>()
    const skipped = installTestSeams(world({}, { setFirstModelOverride }).deps)
    expect(setFirstModelOverride).toHaveBeenLastCalledWith(false)
    skipped.dispose()
    expect(setFirstModelOverride).toHaveBeenLastCalledWith(undefined)

    setFirstModelOverride.mockClear()
    installTestSeams(
      world({ firstRun: { model: 'ask' } }, { setFirstModelOverride }).deps,
    ).dispose()
    expect(setFirstModelOverride.mock.calls).toEqual([[true], [undefined]])

    setFirstModelOverride.mockClear()
    installTestSeams(world({ firstRun: false }, { setFirstModelOverride }).deps).dispose()
    expect(setFirstModelOverride).not.toHaveBeenCalled()
  })

  it('fixes the OS language list of main only when the config names one, and lets go on dispose', () => {
    const setSystemLanguagesOverride = vi.fn<(languages: readonly string[] | undefined) => void>()
    installTestSeams(world({}, { setSystemLanguagesOverride }).deps).dispose()
    expect(setSystemLanguagesOverride).not.toHaveBeenCalled()

    installTestSeams(
      world({ systemLanguages: ['pt-BR', 'en-US'] }, { setSystemLanguagesOverride }).deps,
    ).dispose()
    expect(setSystemLanguagesOverride.mock.calls).toEqual([[['pt-BR', 'en-US']], [undefined]])
  })

  it('installs every seam with its defaults for an empty config, and publishes the bridge', () => {
    const w = world({})
    const session = installTestSeams(w.deps)
    const bridge = session.bridge
    expect(bridge.seam).toBe('__KEYREC_TEST_SEAM__')
    expect(bridge.version).toBe(1)
    expect(bridge.userDataDir).toBe(join(work, 'profile'))
    for (const name of [
      'faults',
      'binaries',
      'permissions',
      'sources',
      'dialogs',
      'shell',
      'hotkeys',
      'tray',
      'network',
    ] as const) {
      expect(bridge[name], name).toBeDefined()
    }
    expect(bridge.clock).toBeUndefined()
    expect(w.publish).toHaveBeenCalledWith(bridge)
    // What the seams replace is no longer the stand-in that throws. (Not the timers, which only a
    // `clock` section touches, and not `emit`, which the tray seam calls and does not replace.)
    const replaced = [
      ...Object.values(w.dialog),
      ...Object.values(w.shell),
      w.deps.electron.desktopCapturer.getSources,
      w.deps.electron.globalShortcut.register,
      w.deps.electron.globalShortcut.registerAll,
      w.deps.electron.globalShortcut.isRegistered,
      w.deps.electron.globalShortcut.unregister,
      w.deps.electron.globalShortcut.unregisterAll,
      w.deps.electron.trayPrototype.setImage,
      w.deps.electron.trayPrototype.setToolTip,
      w.deps.electron.trayPrototype.setTitle,
      w.deps.electron.trayPrototype.setContextMenu,
      w.deps.electron.trayPrototype.destroy,
      w.deps.electron.sessionPrototype.setDisplayMediaRequestHandler,
      w.deps.statfsHost.statfs,
      w.deps.statfsHost.statfsSync,
      w.deps.statfsHost.promises.statfs,
      w.deps.fetchHost.fetch,
    ]
    expect(replaced.filter((fn) => fn === real)).toEqual([])
    expect(w.timerHost.setTimeout).toBe(real)
  })

  it('gives a `false` seam no handle and leaves the thing it would replace alone', () => {
    const off = {
      binaries: false,
      permissions: false,
      sources: false,
      dialogs: false,
      shell: false,
      hotkeys: false,
      tray: false,
      network: false,
    }
    const w = world(off)
    const session = installTestSeams(w.deps)
    for (const name of [
      'binaries',
      'permissions',
      'sources',
      'dialogs',
      'shell',
      'hotkeys',
      'tray',
      'network',
    ] as const) {
      expect(session.bridge[name], name).toBeUndefined()
    }
    expect(w.whisper).not.toHaveBeenCalled()
    expect(w.permissions).not.toHaveBeenCalled()
    expect(w.defaultProtocol.handle).not.toHaveBeenCalled()
    // Only the faults seam patches something that it does not own: node:fs statfs (and fetch is untouched).
    expect(w.dialog.showSaveDialog).toBe(real)
    expect(w.shell.openExternal).toBe(real)
  })

  it('switches each seam off on its own', () => {
    for (const name of ['shell', 'dialogs', 'tray', 'hotkeys'] as const) {
      const w = world({ [name]: false })
      const session = installTestSeams(w.deps)
      expect(session.bridge[name], name).toBeUndefined()
      expect(session.bridge.faults).toBeDefined()
    }
  })

  it('installs the clock only when the config has a clock section', () => {
    const without = world({})
    installTestSeams(without.deps)
    expect(without.timerHost.setTimeout).toBe(real)

    const withClock = world({ clock: { speed: 20 } })
    const session = installTestSeams(withClock.deps)
    expect(withClock.timerHost.setTimeout).not.toBe(real)
    expect(session.bridge.clock?.speed()).toBe(20)

    const defaultSpeed = world({ clock: {} })
    expect(installTestSeams(defaultSpeed.deps).bridge.clock?.speed()).toBe(1)
  })

  it('refuses an invalid config before it patches anything', () => {
    const w = world({ clock: { speed: 0 } })
    const before = w.patchable()
    expect(() => installTestSeams(w.deps)).toThrow(TestConfigError)
    expect(w.patchable()).toEqual(before)
    expect(w.publish).not.toHaveBeenCalled()
  })

  describe('permissions', () => {
    function override(config: unknown, extra: Partial<InstallDeps> = {}): PermissionsOverride {
      const w = world(config, extra)
      installTestSeams(w.deps)
      const given = w.permissions.mock.calls[0]?.[0]
      if (given === undefined) throw new Error('no override')
      return given
    }

    it('behaves as macOS on every OS when the config has a permissions section', () => {
      expect(override({ permissions: { screen: 'denied' } }).platform).toBe('darwin')
      expect(override({ permissions: {} }).platform).toBe('darwin')
    })

    it('uses the real platform, and the statuses of that platform, when it has none', () => {
      expect(override({}).platform).toBe('win32')
      const linux = override({}, { platform: 'freebsd' })
      expect(linux.platform).toBe('linux')
      expect(linux.readMediaAccess?.('screen')).toBe('unknown')
      expect(override({}).readMediaAccess?.('screen')).toBe('granted')
    })

    it('takes the platform and the statuses of the config', () => {
      const given = override({
        permissions: {
          platform: 'linux',
          screen: 'denied',
          mic: { initial: 'denied', then: 'granted', afterPolls: 1 },
        },
      })
      expect(given.platform).toBe('linux')
      expect(given.readMediaAccess?.('screen')).toBe('denied')
      expect([
        given.readMediaAccess?.('microphone'),
        given.readMediaAccess?.('microphone'),
      ]).toEqual(['denied', 'granted'])
    })

    it('accepts `microphone` as another word for `mic`', () => {
      expect(
        override({ permissions: { microphone: 'restricted' } }).readMediaAccess?.('microphone'),
      ).toBe('restricted')
    })

    it('refuses both words at once', () => {
      const w = world({ permissions: { mic: 'granted', microphone: 'denied' } })
      expect(() => installTestSeams(w.deps)).toThrow(/mic or microphone, not both/)
    })
  })

  describe('capabilities', () => {
    it('is off unless the config has a capabilities section, because the probe only reads', () => {
      const w = world({})
      const session = installTestSeams(w.deps)
      expect(session.bridge.capabilities).toBeUndefined()
      expect(w.capabilities).not.toHaveBeenCalled()

      const off = world({ capabilities: false })
      expect(installTestSeams(off.deps).bridge.capabilities).toBeUndefined()
      expect(off.capabilities).not.toHaveBeenCalled()
    })

    it('fills the override of the probe from the config, and removes it on dispose', () => {
      const w = world({ capabilities: { platform: 'darwin', systemVersion: '14.2.1' } })
      const session = installTestSeams(w.deps)
      expect(w.capabilities).toHaveBeenCalledWith({ platform: 'darwin', systemVersion: '14.2.1' })
      expect(session.bridge.capabilities?.current()).toEqual({ probed: true })
      session.dispose()
      expect(w.capabilities).toHaveBeenLastCalledWith(undefined)
    })
  })

  describe('binaries', () => {
    it('resolves the stubs of tests/fixtures/bin and a calls file inside the profile', () => {
      const w = world({})
      const session = installTestSeams(w.deps)
      const binaries = session.bridge.binaries
      expect(binaries?.callsFile).toBe(join(work, 'profile', 'stub-calls.jsonl'))
      expect(existsSync(join(work, 'profile', 'stub-calls.jsonl'))).toBe(true)
      expect(binaries?.launches()['whisper-cli'].args).toEqual([
        join(APP_PATH, 'tests', 'fixtures', 'bin', 'whisper-cli-stub.mjs'),
      ])
      expect(w.whisper).toHaveBeenCalledWith(
        expect.objectContaining({
          command: process.execPath,
          env: expect.objectContaining({ STUB_MODE: 'ok' }) as unknown,
        }),
      )
    })

    it('gives ffprobe the choice of ffmpeg unless it has its own', () => {
      const shared = installTestSeams(world({ binaries: { ffmpeg: 'slow' } }).deps)
      expect(shared.bridge.binaries?.launches().ffprobe.mode).toBe('slow')
      const own = installTestSeams(world({ binaries: { ffmpeg: 'slow', ffprobe: 'ok' } }).deps)
      expect(own.bridge.binaries?.launches().ffprobe.mode).toBe('ok')
    })

    it('takes the modes, variables and paths of the config', () => {
      const w = world({
        binaries: {
          whisper: { mode: 'slow', env: { STUB_SLOW_MS: '40' } },
          callsFile: join(work, 'elsewhere', 'calls.jsonl'),
        },
      })
      const session = installTestSeams(w.deps)
      expect(w.whisper).toHaveBeenCalledWith(
        expect.objectContaining({
          env: expect.objectContaining({ STUB_MODE: 'slow', STUB_SLOW_MS: '40' }) as unknown,
        }),
      )
      expect(existsSync(join(work, 'elsewhere', 'calls.jsonl'))).toBe(true)
      expect(session.bridge.binaries?.callsFile).toBe(join(work, 'elsewhere', 'calls.jsonl'))
    })

    it('turns the ffmpeg stub into a failing one for an ffmpegFail fault of the config', () => {
      const ffmpeg = vi.fn<FfmpegApplier>()
      const w = world(
        { faults: ['ffmpegFail:recover'] },
        { ffmpegModule: { setFfmpegBinaryOverride: ffmpeg } },
      )
      installTestSeams(w.deps)
      const [pair] = ffmpeg.mock.calls[0] ?? []
      expect(pair?.ffmpeg?.env?.STUB_MODE).toBe('fail:recover')
      expect(pair?.ffprobe?.env?.STUB_MODE).toBe('ok')
    })

    it('warns, once, until src/main/ffmpeg/locate.ts has its setter', () => {
      const without = world({})
      installTestSeams(without.deps)
      expect(without.warn.mock.calls.map(([message]) => String(message))).toEqual([
        expect.stringMatching(/ffmpeg and ffprobe stubs are not used yet.*setFfmpegBinaryOverride/),
      ])

      const complete = world({}, { ffmpegModule: { setFfmpegBinaryOverride: vi.fn() } })
      const session = installTestSeams(complete.deps)
      expect(complete.warn).not.toHaveBeenCalled()
      expect(session.bridge.binaries?.status()).toEqual({
        'whisper-cli': 'applied',
        ffmpeg: 'applied',
        ffprobe: 'applied',
      })
    })

    it('stops when the stubs are not where it looks, and says binaries: false is the way out', () => {
      const w = world({ binaries: { stubsDir: join(work, 'none') } })
      expect(() => installTestSeams(w.deps)).toThrow(/binaries: false/)
    })
  })

  it('points a save dialog at a folder inside the profile unless the config names one', async () => {
    const w = world({})
    const session = installTestSeams(w.deps)
    expect(session.bridge.dialogs?.dir).toBe(join(work, 'profile', 'test-dialogs'))
    expect(await w.deps.electron.dialog.showSaveDialog({ defaultPath: 'x.srt' })).toEqual({
      canceled: false,
      filePath: join(work, 'profile', 'test-dialogs', 'x.srt'),
    })
  })

  it('sends the model host to the server of the config and refuses the rest', () => {
    const w = world({ network: { modelBaseUrl: 'http://127.0.0.1:8123', allow: ['ok.test'] } })
    const session = installTestSeams(w.deps)
    const policy = session.bridge.network?.describe()
    expect(policy?.redirects['huggingface.co']).toBe('http://127.0.0.1:8123/')
    expect(policy?.redirects['*.hf.co']).toBe('http://127.0.0.1:8123/')
    expect(policy?.allow).toEqual(['ok.test'])
    expect(w.defaultProtocol.handle).toHaveBeenCalledTimes(2)
  })

  it('starts the faults of the config and lets a test add one', () => {
    const w = world({ faults: ['enospc@chunk:3', 'stopTimeout'] })
    const session = installTestSeams(w.deps)
    expect(session.bridge.faults.list()).toEqual(['enospc@chunk:3', 'stopTimeout'])
    expect(session.bridge.faults.enospcChunk()).toBe(3)
    session.bridge.faults.add('trackEnded@500')
    expect(session.bridge.faults.trackEndedAfterMs()).toBe(500)
  })

  it('keeps one record of what the seams did, in order', async () => {
    const w = world({})
    const session = installTestSeams(w.deps)
    await w.deps.electron.shell.openExternal('https://github.com/CamposCodes/keyrec')
    await w.deps.electron.dialog.showMessageBox({ message: 'x' })
    const names = session.bridge.events().map((entry) => `${entry.seam}.${entry.name}`)
    expect(names.slice(-2)).toEqual(['shell.openExternal', 'dialogs.showMessageBox'])
    expect(session.bridge.events({ seam: 'shell' })).toHaveLength(1)
    session.bridge.clearEvents()
    expect(session.bridge.events()).toEqual([])
  })

  describe('dispose', () => {
    it('puts every replaced function back, clears the overrides and removes the bridge', () => {
      const w = world({ clock: { speed: 5 } })
      const before = w.patchable()
      const session = installTestSeams(w.deps)
      expect(w.patchable()).not.toEqual(before)
      session.dispose()
      expect(w.patchable()).toEqual(before)
      expect(w.whisper).toHaveBeenLastCalledWith(undefined)
      expect(w.permissions).toHaveBeenLastCalledWith(undefined)
      expect(w.unpublish).toHaveBeenCalledOnce()
      expect(w.defaultProtocol.unhandle).toHaveBeenCalledTimes(2)
    })

    it('is safe to call twice', () => {
      const w = world({})
      const session = installTestSeams(w.deps)
      session.dispose()
      expect(() => {
        session.dispose()
      }).not.toThrow()
      expect(w.unpublish).toHaveBeenCalledOnce()
    })
  })

  it('leaves nothing half installed when a seam fails to start', () => {
    // The stubs are looked for after the statfs fault and the clock have been installed.
    const w = world({ clock: { speed: 5 }, binaries: { stubsDir: join(work, 'none') } })
    const before = w.patchable()
    expect(() => installTestSeams(w.deps)).toThrow(/stub is not at/)
    expect(w.patchable()).toEqual(before)
    expect(w.publish).not.toHaveBeenCalled()
  })
})

describe('ffmpegApplier', () => {
  it('finds the setter of CAP-02 by its name', () => {
    const warn = vi.fn()
    const setter = vi.fn()
    expect(ffmpegApplier({ setFfmpegBinaryOverride: setter, other: 1 }, warn)).toBe(setter)
    expect(warn).not.toHaveBeenCalled()
  })

  it('has nothing to find while the module does not exist, and says nothing', () => {
    const warn = vi.fn()
    expect(ffmpegApplier(undefined, warn)).toBeUndefined()
    expect(warn).not.toHaveBeenCalled()
  })

  it('warns, naming the export, about a module that lacks it', () => {
    const warn = vi.fn()
    expect(ffmpegApplier({ setFfprobeBinaryOverride: vi.fn() }, warn)).toBeUndefined()
    expect(warn).toHaveBeenCalledOnce()
    expect(String(warn.mock.calls[0]?.[0])).toContain('setFfmpegBinaryOverride')
  })

  it('ignores an export that is not a function', () => {
    const warn = vi.fn()
    expect(ffmpegApplier({ setFfmpegBinaryOverride: 'no' }, warn)).toBeUndefined()
    expect(warn).toHaveBeenCalledOnce()
  })
})
