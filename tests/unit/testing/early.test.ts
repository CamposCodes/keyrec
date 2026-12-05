import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_AUDIO_FIXTURE,
  DEFAULT_VIDEO_FIXTURE,
  TEST_CONFIG_VARIABLE,
  prepareTestRun,
  type EarlyApp,
} from '../../../src/main/testing/early'

const APP_PATH = resolve('/the/app')
const PROFILE = resolve('/profiles/run-1')
const AUDIO = resolve(APP_PATH, DEFAULT_AUDIO_FIXTURE)
const VIDEO = resolve(APP_PATH, DEFAULT_VIDEO_FIXTURE)

interface Harness {
  readonly app: EarlyApp
  readonly switches: [string, string | undefined][]
  readonly setPath: ReturnType<typeof vi.fn>
  readonly setAppLogsPath: ReturnType<typeof vi.fn>
  readonly readFile: ReturnType<typeof vi.fn>
  readonly warn: ReturnType<typeof vi.fn>
  readonly deps: Parameters<typeof prepareTestRun>[0]
}

function harness(options: {
  config?: unknown
  rawConfig?: string
  userDataSwitch?: string
  files?: string[]
  env?: Record<string, string | undefined>
}): Harness {
  const switches: [string, string | undefined][] = []
  let userData =
    options.userDataSwitch === undefined || options.userDataSwitch === ''
      ? resolve('/default/profile')
      : options.userDataSwitch
  const setPath = vi.fn((name: string, path: string) => {
    if (name === 'userData') userData = path
  })
  const setAppLogsPath = vi.fn()
  const app: EarlyApp = {
    getPath: () => userData,
    getAppPath: () => APP_PATH,
    setPath,
    setAppLogsPath,
    commandLine: {
      appendSwitch: (name, value) => {
        switches.push([name, value])
      },
      getSwitchValue: (name) => (name === 'user-data-dir' ? (options.userDataSwitch ?? '') : ''),
    },
  }
  const files = new Set(options.files ?? [AUDIO, VIDEO])
  const readFile = vi.fn(() => options.rawConfig ?? JSON.stringify(options.config ?? {}))
  const warn = vi.fn()
  return {
    app,
    switches,
    setPath,
    setAppLogsPath,
    readFile,
    warn,
    deps: {
      app,
      env: { [TEST_CONFIG_VARIABLE]: '/config/test.json', ...options.env },
      readFile,
      exists: (file) => files.has(file),
      warn,
    },
  }
}

describe('without KEYREC_TEST_CONFIG', () => {
  it.each([undefined, ''])('does nothing at all when the variable is %j', (value) => {
    const h = harness({ env: { [TEST_CONFIG_VARIABLE]: value } })
    expect(prepareTestRun(h.deps)).toBeUndefined()
    expect(h.readFile).not.toHaveBeenCalled()
    expect(h.switches).toEqual([])
    expect(h.setPath).not.toHaveBeenCalled()
    expect(h.setAppLogsPath).not.toHaveBeenCalled()
  })

  it('names the variable that turns the seams on', () => {
    expect(TEST_CONFIG_VARIABLE).toBe('KEYREC_TEST_CONFIG')
  })
})

describe('the config file', () => {
  it('is read from the path in the variable, and handed on unchecked', () => {
    const h = harness({ config: { shell: false }, userDataSwitch: PROFILE })
    const run = prepareTestRun(h.deps)
    expect(h.readFile).toHaveBeenCalledWith('/config/test.json')
    expect(run).toEqual({
      configFile: '/config/test.json',
      raw: { shell: false },
      userDataDir: PROFILE,
      appPath: APP_PATH,
    })
  })

  it('stops with the marker and the path when the file cannot be read as JSON', () => {
    const h = harness({ rawConfig: '{ not json', userDataSwitch: PROFILE })
    expect(() => prepareTestRun(h.deps)).toThrow(
      /__KEYREC_TEST_SEAM__.*\/config\/test\.json.*JSON/s,
    )
    const missing = harness({ userDataSwitch: PROFILE })
    missing.readFile.mockImplementation(() => {
      throw new Error('ENOENT: no such file')
    })
    expect(() => prepareTestRun(missing.deps)).toThrow(/ENOENT/)
  })

  it.each(['[]', '42', 'null', '"text"'])('must hold a JSON object, not %s', (rawConfig) => {
    expect(() => prepareTestRun(harness({ rawConfig, userDataSwitch: PROFILE }).deps)).toThrow(
      /must hold a JSON object/,
    )
  })

  it.each([
    [{ userDataDir: 5 }, /userDataDir must be a non-empty string/],
    [{ userDataDir: '' }, /userDataDir must be a non-empty string/],
    [{ media: 'yes' }, /media must be false or an object/],
    [{ media: { audioFile: 7 } }, /media\.audioFile must be a non-empty string/],
  ])('rejects the early fields %j', (config, message) => {
    expect(() => prepareTestRun(harness({ config, userDataSwitch: PROFILE }).deps)).toThrow(message)
  })
})

describe('the profile', () => {
  it('is the one of --user-data-dir, which Electron has applied already', () => {
    const h = harness({ userDataSwitch: PROFILE })
    const run = prepareTestRun(h.deps)
    expect(h.setPath).not.toHaveBeenCalledWith('userData', expect.anything())
    expect(run?.userDataDir).toBe(PROFILE)
  })

  it('holds the videos folder, so that no recording goes to the Videos folder of the person', () => {
    const h = harness({ userDataSwitch: PROFILE })
    prepareTestRun(h.deps)
    expect(h.setPath).toHaveBeenCalledWith('videos', join(PROFILE, 'Videos'))
  })

  it('is set from the config when there is no switch', () => {
    const h = harness({ config: { userDataDir: PROFILE } })
    const run = prepareTestRun(h.deps)
    expect(h.setPath).toHaveBeenCalledWith('userData', PROFILE)
    expect(run?.userDataDir).toBe(PROFILE)
  })

  it('refuses to run on the default profile, and says how to avoid it', () => {
    const h = harness({})
    expect(() => prepareTestRun(h.deps)).toThrow(
      /--user-data-dir=<folder>.*Refusing to run the seams on the default profile/s,
    )
    expect(h.setAppLogsPath).not.toHaveBeenCalled()
    expect(h.switches).toEqual([])
  })

  it('wants an absolute userDataDir', () => {
    expect(() => prepareTestRun(harness({ config: { userDataDir: 'relative/dir' } }).deps)).toThrow(
      /absolute path/,
    )
  })

  it('puts the logs inside it, which macOS would not do by itself', () => {
    const h = harness({ userDataSwitch: PROFILE })
    prepareTestRun(h.deps)
    expect(h.setAppLogsPath).toHaveBeenCalledOnce()
    expect(h.setAppLogsPath).toHaveBeenCalledWith(join(PROFILE, 'logs'))
  })
})

describe('the fake devices', () => {
  it('turns on Chromium`s fake devices and feeds them the tone and the bars', () => {
    const h = harness({ userDataSwitch: PROFILE })
    prepareTestRun(h.deps)
    expect(h.switches).toEqual([
      ['use-fake-device-for-media-stream', undefined],
      ['use-file-for-fake-audio-capture', AUDIO],
      ['use-file-for-fake-video-capture', VIDEO],
    ])
  })

  it('never turns on the fake permission prompt, which would answer for the app`s own policy', () => {
    const variants = [
      harness({ userDataSwitch: PROFILE }),
      harness({ userDataSwitch: PROFILE, config: { media: {} } }),
      harness({
        userDataSwitch: PROFILE,
        config: { media: { audioFile: 'a.wav' } },
        files: [resolve(APP_PATH, 'a.wav'), VIDEO],
      }),
      harness({ userDataSwitch: PROFILE, files: [] }),
      harness({ userDataSwitch: PROFILE, config: { media: false } }),
    ]
    for (const h of variants) {
      prepareTestRun(h.deps)
      expect(h.switches.map(([name]) => name)).not.toContain('use-fake-ui-for-media-stream')
    }
  })

  it('uses the files of the config, relative ones from the app folder', () => {
    const own = resolve('/elsewhere/own.wav')
    const h = harness({
      userDataSwitch: PROFILE,
      config: { media: { audioFile: own, videoFile: 'fixtures/own.y4m' } },
      files: [own, resolve(APP_PATH, 'fixtures/own.y4m')],
    })
    prepareTestRun(h.deps)
    expect(h.switches).toEqual([
      ['use-fake-device-for-media-stream', undefined],
      ['use-file-for-fake-audio-capture', own],
      ['use-file-for-fake-video-capture', resolve(APP_PATH, 'fixtures/own.y4m')],
    ])
  })

  it('goes on without the bars video when it was not generated yet, and says so', () => {
    const h = harness({ userDataSwitch: PROFILE, files: [AUDIO] })
    prepareTestRun(h.deps)
    expect(h.switches.map(([name]) => name)).toEqual([
      'use-fake-device-for-media-stream',
      'use-file-for-fake-audio-capture',
    ])
    expect(h.warn).toHaveBeenCalledWith(expect.stringContaining('bars-640x360-30.y4m'))
  })

  it('stops when a file that the config names does not exist', () => {
    const h = harness({
      userDataSwitch: PROFILE,
      config: { media: { audioFile: 'missing.wav' } },
      files: [],
    })
    expect(() => prepareTestRun(h.deps)).toThrow(/missing\.wav does not exist/)
  })

  it('leaves Chromium alone when the config says media: false', () => {
    const h = harness({ userDataSwitch: PROFILE, config: { media: false } })
    prepareTestRun(h.deps)
    expect(h.switches).toEqual([])
    expect(h.setAppLogsPath).toHaveBeenCalledOnce()
  })
})
