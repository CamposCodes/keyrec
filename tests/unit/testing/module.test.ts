import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MainModule } from '../../../src/main/lifecycle'

const electron = vi.hoisted(() => ({
  userDataSwitch: { value: '' },
  app: {
    getPath: vi.fn(() => '/profiles/run'),
    getAppPath: vi.fn(() => '/the/app'),
    setPath: vi.fn(),
    setAppLogsPath: vi.fn(),
    commandLine: { appendSwitch: vi.fn(), getSwitchValue: vi.fn() },
  },
}))
vi.mock('electron', () => ({ app: electron.app }))

const installed = vi.hoisted(() => ({
  session: { dispose: vi.fn() },
  installOnElectron: vi.fn(),
}))
vi.mock('../../../src/main/testing/install', () => ({
  installOnElectron: installed.installOnElectron,
}))

// Vitest builds with `import.meta.env.MODE === 'test'`, which is what makes the module take its
// test-build branch here, as `npm run build:test` does. A production build takes the other one:
// tests/unit/testing/build.test.ts shows what is left of it.

let work: string
beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), 'keyrec-test02-module-'))
  vi.resetModules()
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  electron.app.commandLine.getSwitchValue.mockImplementation((name: string) =>
    name === 'user-data-dir' ? '/profiles/run' : '',
  )
  installed.installOnElectron.mockResolvedValue(installed.session)
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

async function loadModule(): Promise<MainModule> {
  return (await import('../../../src/main/modules/testing')).default
}

async function configFile(config: unknown): Promise<string> {
  const file = join(work, 'test-config.json')
  await writeFile(file, JSON.stringify(config))
  return file
}

describe('the testing module', () => {
  it('is a main module that comes before every other one', async () => {
    const module = await loadModule()
    expect(module.name).toBe('testing')
    // The log module takes -1000 so that it opens first and closes last. This one goes before it.
    expect(module.order).toBeLessThan(-1000)
    expect(module.init).toBeTypeOf('function')
    expect(module.ready).toBeTypeOf('function')
    expect(module.dispose).toBeTypeOf('function')
  })

  describe('without KEYREC_TEST_CONFIG', () => {
    it('does nothing in any phase', async () => {
      vi.stubEnv('KEYREC_TEST_CONFIG', '')
      const module = await loadModule()
      module.init?.()
      await module.ready?.()
      await module.dispose?.()

      expect(electron.app.commandLine.appendSwitch).not.toHaveBeenCalled()
      expect(electron.app.setPath).not.toHaveBeenCalled()
      expect(electron.app.setAppLogsPath).not.toHaveBeenCalled()
      expect(installed.installOnElectron).not.toHaveBeenCalled()
      expect(globalThis.__keyrecTest).toBeUndefined()
    })

    it('does not even read the environment variable name off a missing value', async () => {
      delete process.env['KEYREC_TEST_CONFIG']
      const module = await loadModule()
      module.init?.()
      await module.ready?.()
      expect(installed.installOnElectron).not.toHaveBeenCalled()
    })
  })

  describe('with KEYREC_TEST_CONFIG', () => {
    it('prepares the run in `init`, installs the seams in `ready`, and disposes them', async () => {
      vi.stubEnv('KEYREC_TEST_CONFIG', await configFile({ media: false }))
      const module = await loadModule()

      module.init?.()
      expect(electron.app.setAppLogsPath).toHaveBeenCalledWith(join('/profiles/run', 'logs'))
      expect(installed.installOnElectron).not.toHaveBeenCalled()

      await module.ready?.()
      expect(installed.installOnElectron).toHaveBeenCalledOnce()
      expect(installed.installOnElectron.mock.calls[0]?.[0]).toMatchObject({
        raw: { media: false },
        userDataDir: '/profiles/run',
        appPath: '/the/app',
      })

      await module.dispose?.()
      expect(installed.session.dispose).toHaveBeenCalledOnce()
      await module.dispose?.()
      expect(installed.session.dispose).toHaveBeenCalledOnce()
    })

    it('turns on the fake devices before Electron is ready, and never the fake prompt', async () => {
      vi.stubEnv('KEYREC_TEST_CONFIG', await configFile({}))
      const module = await loadModule()
      module.init?.()
      const names = electron.app.commandLine.appendSwitch.mock.calls.map(([name]) => String(name))
      expect(names).toContain('use-fake-device-for-media-stream')
      expect(names).not.toContain('use-fake-ui-for-media-stream')
    })

    it('stops the app, with the reason, when the config is not a file', async () => {
      vi.stubEnv('KEYREC_TEST_CONFIG', join(work, 'missing.json'))
      const module = await loadModule()
      expect(() => module.init?.()).toThrow(/could not be read as JSON/)
    })

    it('stops the app when there is no profile of its own, and touches nothing', async () => {
      vi.stubEnv('KEYREC_TEST_CONFIG', await configFile({}))
      electron.app.commandLine.getSwitchValue.mockReturnValue('')
      const module = await loadModule()
      expect(() => module.init?.()).toThrow(/Refusing to run the seams on the default profile/)
      expect(electron.app.setAppLogsPath).not.toHaveBeenCalled()
      expect(electron.app.commandLine.appendSwitch).not.toHaveBeenCalled()
    })

    it('does not install anything in `ready` when `init` found nothing to do', async () => {
      const module = await loadModule()
      vi.stubEnv('KEYREC_TEST_CONFIG', '')
      module.init?.()
      await module.ready?.()
      expect(installed.installOnElectron).not.toHaveBeenCalled()
    })

    it('lets the failure of the installation reach the lifecycle, which stops the app', async () => {
      vi.stubEnv('KEYREC_TEST_CONFIG', await configFile({ media: false }))
      installed.installOnElectron.mockRejectedValue(new Error('a seam could not start'))
      const module = await loadModule()
      module.init?.()
      await expect(module.ready?.()).rejects.toThrow('a seam could not start')
    })
  })
})
