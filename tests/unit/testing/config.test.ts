import { describe, expect, it } from 'vitest'
import {
  PERMISSION_STATUS_VALUES,
  TestConfigError,
  parseTestConfig,
  testConfigSchema,
  type TestConfig,
} from '../../../src/main/testing/config'

describe('parseTestConfig', () => {
  it('accepts an empty config: every seam has its defaults', () => {
    expect(parseTestConfig({})).toEqual({})
  })

  it('accepts what the plan writes in a test', () => {
    const config: TestConfig = { permissions: { screen: 'denied', mic: 'granted' } }
    expect(parseTestConfig(config).permissions).toEqual({ screen: 'denied', mic: 'granted' })
  })

  it('accepts a full config', () => {
    const config: TestConfig = {
      userDataDir: '/tmp/profile',
      media: { audioFile: 'tone.wav', videoFile: 'bars.y4m' },
      binaries: {
        whisper: 'slow',
        ffmpeg: { mode: 'fail:remux', env: { STUB_SLOW_MS: '50' } },
        ffprobe: 'ok',
        callsFile: '/tmp/calls.jsonl',
        stubsDir: '/stubs',
      },
      permissions: {
        platform: 'win32',
        screen: { initial: 'denied', then: 'granted', afterPolls: 3 },
        microphone: 'not-determined',
        microphonePrompt: 'deny',
      },
      sources: { screens: 1, windows: 0 },
      faults: [
        'enospc@chunk:5',
        'statfs:free=50MB',
        'trackEnded@2000',
        'ffmpegFail:remux',
        'stopTimeout',
      ],
      clock: { speed: 10 },
      dialogs: {
        dir: '/tmp/d',
        save: { cancel: true },
        open: { paths: ['/a.wav'] },
        message: { response: 1 },
      },
      shell: {},
      hotkeys: { conflicts: ['CommandOrControl+Shift+P'] },
      tray: {},
      network: {
        modelBaseUrl: 'http://127.0.0.1:8123',
        redirects: { 'updates.example.com': 'http://localhost:9000' },
        allow: ['github.com'],
      },
    }
    expect(parseTestConfig(config)).toEqual(config)
  })

  it('lets a seam be switched off with false', () => {
    const config: TestConfig = {
      media: false,
      binaries: false,
      permissions: false,
      sources: false,
      clock: false,
      dialogs: false,
      shell: false,
      hotkeys: false,
      tray: false,
      network: false,
    }
    expect(parseTestConfig(config)).toEqual(config)
  })

  it('knows the statuses that Electron knows', () => {
    expect(PERMISSION_STATUS_VALUES).toEqual([
      'granted',
      'denied',
      'not-determined',
      'restricted',
      'unknown',
    ])
  })

  it.each([
    ['an unknown seam', { shel: {} }, /shel/],
    ['an unknown option', { shell: { record: true } }, /shell/],
    [
      'a status Electron does not have',
      { permissions: { screen: 'maybe' } },
      /permissions\.screen/,
    ],
    [
      'a plan that never changes',
      { permissions: { screen: { initial: 'denied', then: 'granted', afterPolls: 0 } } },
      /afterPolls/,
    ],
    [
      'a fault that is not one',
      { faults: ['enospc@chunk:2', 'meltdown'] },
      /faults\.1.*not a fault/s,
    ],
    ['chunks counted from 0', { faults: ['enospc@chunk:0'] }, /from 1/],
    [
      'a stub mode that does not exist',
      { binaries: { whisper: 'explode' } },
      /binaries\.whisper.*not a mode of the whisper-cli stub/s,
    ],
    [
      'an ffmpeg mode for the ffprobe stub that does not exist',
      { binaries: { ffprobe: 'crash' } },
      /binaries\.ffprobe/,
    ],
    ['a speed of 0', { clock: { speed: 0 } }, /clock\.speed/],
    [
      'an accelerator that is not one',
      { hotkeys: { conflicts: ['nope'] } },
      /not a valid Electron accelerator/,
    ],
    [
      'a model server on another machine',
      { network: { modelBaseUrl: 'https://models.example.com' } },
      /must point at this machine/,
    ],
    [
      'a model server that is not http',
      { network: { modelBaseUrl: 'ftp://127.0.0.1' } },
      /http or https/,
    ],
    [
      'a text that is not a URL',
      { network: { modelBaseUrl: 'localhost' } },
      /http or https|not a URL/,
    ],
    [
      'a redirect to another machine',
      { network: { redirects: { 'a.test': 'http://10.0.0.2' } } },
      /network\.redirects/,
    ],
    ['a negative button', { dialogs: { message: { response: -1 } } }, /dialogs\.message\.response/],
    ['too many screens', { sources: { screens: 100 } }, /sources\.screens/],
    ['an empty path', { userDataDir: '' }, /userDataDir/],
  ])('refuses %s', (_label, config, message) => {
    expect(() => parseTestConfig(config)).toThrow(message)
  })

  it('names every problem in one error, with the marker and where the config came from', () => {
    try {
      parseTestConfig({ clock: { speed: 0 }, faults: ['x'] }, '/config/test.json')
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(TestConfigError)
      const text = (error as Error).message
      expect(text).toContain('__KEYREC_TEST_SEAM__')
      expect(text).toContain('/config/test.json')
      expect(text).toContain('clock.speed')
      expect(text).toContain('faults.0')
    }
  })

  it('refuses something that is not an object', () => {
    for (const bad of [null, 5, 'text', []])
      expect(() => parseTestConfig(bad)).toThrow(TestConfigError)
  })

  it('has a schema that a test can reuse', () => {
    expect(testConfigSchema.safeParse({ tray: false }).success).toBe(true)
    expect(testConfigSchema.safeParse({ tray: true }).success).toBe(false)
  })
})
