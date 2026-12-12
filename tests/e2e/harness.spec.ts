import { execFile } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { inflateRawSync } from 'node:zlib'
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures/app'
import { repoRoot } from './fixtures/build'
import { fault } from './fixtures/faults'
import { traceMode, tracesAttempt } from './fixtures/trace'
import {
  FAKE_MIC_DBFS,
  FAKE_MIC_FILE,
  FAKE_VIDEO_BARS,
  FAKE_VIDEO_FILE,
  measureMic,
  sampleCameraBars,
} from './fixtures/media'

// The E2E harness, tested (TEST-03, docs/plan/05-test-strategy.md section 5.3): what the fixtures of
// tests/e2e/fixtures promise, shown with the real app. It is the sample spec of the task: the app
// starts on a profile of its own, the machine state can be read, a relaunch keeps the settings, and
// the fake microphone reads -20 dBFS. It runs on all three OSes, on Linux under xvfb.
//
// Nothing here tests a feature of the app. Where a feature is not there yet (the recording machine,
// the HotkeyManager, the tray), the spec checks the fixture against what is there and the feature's own
// task adds its scenario next to it: SM-02 (boot to idle) in TEST-10 reads `machine` for real, HK-01 to
// HK-06 in TEST-11 use `seams.hotkeys`, TR-01 to TR-05 use `seams.tray`.

const real = (path: string): string => realpathSync.native(path)
const run = promisify(execFile)

/** The text of one file of a zip archive (stored or deflated, no zip64): enough for a trace. */
function readZipText(file: string, name: string): string {
  const zip = readFileSync(file)
  let end = zip.length - 22
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end -= 1
  if (end < 0) throw new Error(`${file} is not a zip archive`)
  let at = zip.readUInt32LE(end + 16)
  for (let entry = 0; entry < zip.readUInt16LE(end + 10); entry += 1) {
    const method = zip.readUInt16LE(at + 10)
    const size = zip.readUInt32LE(at + 20)
    const nameLength = zip.readUInt16LE(at + 28)
    const extraLength = zip.readUInt16LE(at + 30)
    const commentLength = zip.readUInt16LE(at + 32)
    const header = zip.readUInt32LE(at + 42)
    if (zip.toString('utf8', at + 46, at + 46 + nameLength) === name) {
      const start = header + 30 + zip.readUInt16LE(header + 26) + zip.readUInt16LE(header + 28)
      const data = zip.subarray(start, start + size)
      return (method === 0 ? data : inflateRawSync(data)).toString('utf8')
    }
    at += 46 + nameLength + extraLength + commentLength
  }
  throw new Error(`${name} is not in ${file}`)
}

/** The part of `window.keyrec` that this spec uses (the contract is in src/shared/ipc). */
interface Keyrec {
  settings: {
    get(): Promise<{ general: { theme: string; countdownSec: number; language: string } }>
    set(patch: { general: { theme?: string; countdownSec?: number } }): Promise<unknown>
  }
  permissions: {
    status(): Promise<{
      platform: string
      screen: { status: string; action: string }
      microphone: { status: string; action: string }
    }>
  }
}

function readSettings(page: Page) {
  return page.evaluate(() => (Reflect.get(window, 'keyrec') as Keyrec).settings.get())
}

function changeSettings(page: Page, patch: Parameters<Keyrec['settings']['set']>[0]) {
  return page.evaluate(
    (change) => (Reflect.get(window, 'keyrec') as Keyrec).settings.set(change),
    patch,
  )
}

function readPermissions(page: Page) {
  return page.evaluate(() => (Reflect.get(window, 'keyrec') as Keyrec).permissions.status())
}

test.describe('the app of a test', () => {
  test('starts on the profile of the test, with its logs inside it', async ({
    app,
    userDataDir,
    seams,
    modelServer,
  }) => {
    const paths = await app.evaluate(({ app: electronApp }) => ({
      userData: electronApp.getPath('userData'),
      logs: electronApp.getPath('logs'),
    }))
    expect(real(paths.userData)).toBe(real(userDataDir))
    // Electron puts the logs of a macOS app in ~/Library/Logs, outside the profile. A test run moves
    // them (src/main/testing/early.ts), so that a failed test keeps them with the profile. The log
    // module may not have made the folder yet when the app reports that it is ready, hence the wait.
    await expect
      .poll(() => readFile(join(userDataDir, 'logs', 'keyrec.log'), 'utf8').catch(() => ''))
      .toContain('Logging started')
    expect(real(paths.logs)).toBe(join(real(userDataDir), 'logs'))

    // And the seams know the same profile, from the checked config of the run. The test said nothing,
    // so the config is the default of the harness: model downloads go to the fixture server, and main
    // reads the test's locale as the OS language list.
    expect(await app.evaluate(() => globalThis.__keyrecTest?.userDataDir)).toBe(userDataDir)
    expect(await seams.config()).toEqual({
      network: { modelBaseUrl: modelServer.url },
      systemLanguages: ['en-US'],
    })
  })

  test('is a test build, started with the seams and without any fake permission prompt', async ({
    app,
  }) => {
    const facts = await app.evaluate(({ app: electronApp }) => ({
      marker: globalThis.__keyrecTest?.seam,
      packaged: electronApp.isPackaged,
      fakeDevices: electronApp.commandLine.hasSwitch('use-fake-device-for-media-stream'),
      fakePrompt: electronApp.commandLine.hasSwitch('use-fake-ui-for-media-stream'),
      audioFile: electronApp.commandLine.getSwitchValue('use-file-for-fake-audio-capture'),
      videoFile: electronApp.commandLine.getSwitchValue('use-file-for-fake-video-capture'),
    }))
    expect(facts.marker).toBe('__KEYREC_TEST_SEAM__')
    expect(facts.packaged).toBe(false)
    expect(facts.fakeDevices).toBe(true)
    // The fake prompt would answer for the page and hide the app's own permission policy from the
    // test (docs/plan/CHANGE-REQUESTS.md, "From ARCH-10").
    expect(facts.fakePrompt).toBe(false)
    expect(real(facts.audioFile)).toBe(real(FAKE_MIC_FILE))
    expect(real(facts.videoFile)).toBe(real(FAKE_VIDEO_FILE))
  })

  test('follows the language, the theme and the motion of the config, not those of the machine', async ({
    app,
    popup,
  }) => {
    // The machine of a developer may be in Portuguese, in the dark and with animations on.
    expect(await app.evaluate(({ app: electronApp }) => electronApp.getLocale())).toBe('en-US')
    const page = await popup.evaluate(() => ({
      language: navigator.language,
      languages: navigator.languages[0],
      dark: matchMedia('(prefers-color-scheme: dark)').matches,
      reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
      theme: document.body.dataset['theme'],
    }))
    expect(page).toEqual({
      language: 'en-US',
      languages: 'en-US',
      dark: false,
      reduced: true,
      theme: 'light',
    })
  })

  test.describe('in Portuguese and in the dark', () => {
    test.use({ locale: 'pt-BR', colorScheme: 'dark', reducedMotion: 'no-preference' })

    test('follows the options of the test', async ({ app, popup }) => {
      expect(await app.evaluate(({ app: electronApp }) => electronApp.getLocale())).toBe('pt-BR')
      const page = await popup.evaluate(() => ({
        language: navigator.language,
        dark: matchMedia('(prefers-color-scheme: dark)').matches,
        reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
        theme: document.body.dataset['theme'],
      }))
      expect(page).toEqual({ language: 'pt-BR', dark: true, reduced: false, theme: 'dark' })
    })
  })

  test('stays alive when a test closes its last window', async ({ app }) => {
    // Electron ends the app when its last window closes through a listener of its own for
    // `window-all-closed`, which quits only while it is the only listener (lib/browser/init.ts). The
    // harness adds one (Run.launch in launch.ts), so a test may close every window it opens, and so
    // may the app: the count is 1 in an app without it. (Watching for the quit itself would take
    // seconds on a busy machine: a minimal app, its one window destroyed, quit after 5.6 s here.)
    expect(
      await app.evaluate(({ app: electronApp }) => electronApp.listenerCount('window-all-closed')),
    ).toBeGreaterThanOrEqual(2)
  })
})

test.describe('the DOM trace of the app', () => {
  test('holds the DOM of the pop-up, which the trace of the runner does not', async ({
    session,
    popup,
    trace,
  }, testInfo) => {
    // The trace of the app follows the `trace` option: with `--trace off` there is none to look at.
    test.skip(
      !tracesAttempt(traceMode(trace), testInfo.retry),
      'the trace option does not record this run',
    )
    await expect(popup.locator('#app > *').first()).toBeVisible()
    const path = testInfo.outputPath('app-trace.zip')

    // Closing the launch is what writes the trace.
    expect(await (await session.running()).close(path)).toBe(true)

    const types = readZipText(path, 'trace.trace')
      .split(/\r?\n/u)
      .filter((line) => line !== '')
      .map((line) => (JSON.parse(line) as { type: string }).type)
    // A trace that was started after the window had begun to load has the steps but not the DOM:
    // `startTracing` in launch.ts starts it first for that reason. (The pictures of the screencast
    // come when the window paints, which a busy machine may not do in time: not asserted.)
    expect(types).toContain('frame-snapshot')
  })
})

test.describe('the fake devices', () => {
  test('the microphone is a 1 kHz tone at -20 dBFS, which the meter reads within 1 dB', async ({
    popup,
  }) => {
    const { readings, sampleRate } = await measureMic(popup, { windows: 6 })
    expect(sampleRate).toBeGreaterThanOrEqual(8_000)
    expect(readings).toHaveLength(6)
    for (const reading of readings) {
      expect(
        Math.abs(reading.rms - FAKE_MIC_DBFS),
        `RMS ${String(reading.rms)}`,
      ).toBeLessThanOrEqual(1)
      expect(
        Math.abs(reading.peak - FAKE_MIC_DBFS),
        `peak ${String(reading.peak)}`,
      ).toBeLessThanOrEqual(1)
    }
  })

  test('the camera shows the colour bars of the generated video, not the pattern of Chromium', async ({
    popup,
  }) => {
    const colors = await sampleCameraBars(popup)
    expect(colors).toHaveLength(FAKE_VIDEO_BARS.length)
    colors.forEach((color, bar) => {
      const expected = FAKE_VIDEO_BARS[bar] ?? [0, 0, 0]
      // The video is YUV 4:2:0 and the page reads RGB: a few steps of rounding.
      for (const channel of [0, 1, 2]) {
        expect(
          Math.abs((color[channel] ?? -999) - (expected[channel] ?? 0)),
          `bar ${String(bar)}, channel ${String(channel)} of ${JSON.stringify(color)}`,
        ).toBeLessThanOrEqual(12)
      }
    })
  })
})

test.describe('the profile', () => {
  test('is the same after a relaunch, so the settings of the first run are in the second', async ({
    app,
    popup,
    relaunch,
    userDataDir,
  }) => {
    const defaults = await readSettings(popup)
    expect(defaults.general).toMatchObject({ theme: 'system', countdownSec: 3 })

    await changeSettings(popup, { general: { theme: 'dark', countdownSec: 5 } })
    const first = app.process()

    const second = await relaunch()

    expect(second.app.process().pid).not.toBe(first.pid)
    expect(first.exitCode).toBe(0)
    expect(
      real(await second.app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))),
    ).toBe(real(userDataDir))
    expect((await readSettings(second.popup)).general).toMatchObject({
      theme: 'dark',
      countdownSec: 5,
    })
  })

  test('survives a crash: a relaunch finds the app dead and starts it again', async ({
    app,
    popup,
    relaunch,
  }) => {
    await changeSettings(popup, { general: { countdownSec: 10 } })
    const child = app.process()
    child.kill('SIGKILL')
    await expect.poll(() => child.exitCode !== null || child.signalCode !== null).toBe(true)

    const second = await relaunch()

    expect((await readSettings(second.popup)).general.countdownSec).toBe(10)
  })

  test('takes a new config with a relaunch, and keeps the old one without it', async ({
    relaunch,
    seams,
  }) => {
    expect((await seams.config()).permissions).toBeUndefined()

    await relaunch({ testConfig: { permissions: { screen: 'denied' } } })
    expect((await seams.config()).permissions).toMatchObject({ screen: 'denied' })

    await relaunch()
    expect((await seams.config()).permissions).toMatchObject({ screen: 'denied' })
  })
})

test.describe('the machine', () => {
  test('is read from the data-state of the pop-up', async ({ popup, machine }) => {
    // The view host of the pop-up (UI-02, wave 6) puts the state of the recording machine on <body>.
    // It is not there yet, so this writes it the way that host will, to show the reading side:
    // `state()` and `waitFor()` follow the attribute, and a wait that runs out says what it waited for.
    // TEST-10 replaces it with the real thing (SM-02: boot to idle).
    await popup.evaluate(() => {
      document.body.dataset['state'] = 'idle'
    })
    expect(await machine.state()).toBe('idle')

    const waiting = machine.waitFor('recording')
    await popup.evaluate(() => {
      document.body.dataset['state'] = 'recording'
    })
    await waiting
    expect(await machine.state()).toBe('recording')

    await expect(machine.waitFor('done', { timeout: 300 })).rejects.toThrow(
      /waiting for the recording machine to be "done"/u,
    )
  })

  test('says why it cannot be read while the pop-up shows no state', async ({ popup, machine }) => {
    await popup.evaluate(() => {
      delete document.body.dataset['state']
    })
    await expect(machine.state()).rejects.toThrow(/no data-state attribute/u)
  })
})

test.describe('the seams', () => {
  test('are all on in a default run, but the clock and the capabilities, which a test asks for', async ({
    seams,
    modelServer,
  }) => {
    // 2 screens and 3 windows, as the picker will list them.
    expect(await seams.sources.list()).toHaveLength(5)
    // No dialog and no browser at start-up: either would hang a run that nobody watches.
    expect(await seams.dialogs.calls()).toEqual([])
    expect(await seams.shell.calls()).toEqual([])
    // Only this machine can be reached, and the model hosts are answered by the fixture server.
    const { redirects, allow } = await seams.network.describe()
    expect(Object.keys(redirects).sort()).toEqual(['*.hf.co', '*.huggingface.co', 'huggingface.co'])
    expect(new Set(Object.values(redirects))).toEqual(new Set([`${modelServer.url}/`]))
    expect(allow).toEqual([])
    expect(await seams.faults.list()).toEqual([])
    expect(await seams.binaries.status()).toEqual({
      'whisper-cli': 'applied',
      ffmpeg: 'applied',
      ffprobe: 'applied',
    })
    expect(await seams.hotkeys.bindings()).toMatchObject({ pause: 'CommandOrControl+Shift+P' })
    expect(Array.isArray(await seams.tray.snapshot())).toBe(true)

    await expect(seams.clock.speed()).rejects.toThrow(/clock seam is off/u)
    await expect(seams.capabilities.current()).rejects.toThrow(/capabilities seam is off/u)
  })

  test('record what the app asks the OS to do, instead of doing it: a link opens in no browser', async ({
    popup,
    seams,
  }) => {
    const url = 'https://github.com/CamposCodes/keyrec'
    await popup.evaluate((target) => {
      window.open(target)
    }, url)

    await expect
      .poll(async () => (await seams.shell.calls('openExternal')).map((call) => call.args[0]))
      .toEqual([url])
    expect((await seams.events({ seam: 'shell' })).map((event) => event.name)).toEqual([
      'openExternal',
    ])
  })

  test.describe('with the clock on', () => {
    test.use({ testConfig: { clock: { speed: 4 } } })

    test('are there when the config has a section for them', async ({ seams }) => {
      expect(await seams.clock.speed()).toBe(4)
    })
  })
})

test.describe('the model server', () => {
  test('answers a model download with ranges, and the network seam refuses every other host', async ({
    app,
    modelServer,
    seams,
    machine,
  }) => {
    // The downloader fetches once the app is up, never during its startup. Right after a fast launch
    // (the second one of a worker, say) `globalThis.Request` of the main process is not there yet and
    // `net.fetch` throws "Request is not a constructor", so the test asks when the app would.
    await machine.waitFor('idle')
    const path = '/ggerganov/whisper.cpp/resolve/abc123/ggml-tiny.bin'
    modelServer.serve(path, { body: Buffer.from('0123456789'.repeat(100)) })

    // The way the downloader asks (TRX-05): for the real address of the model, from where it left off.
    const answer = await app.evaluate(async ({ net }, url) => {
      const response = await net.fetch(url, { headers: { Range: 'bytes=990-' } })
      return {
        status: response.status,
        range: response.headers.get('content-range'),
        text: await response.text(),
      }
    }, `https://huggingface.co${path}`)
    expect(answer).toEqual({ status: 206, range: 'bytes 990-999/1000', text: '0123456789' })

    // The server saw the request on this machine, and the seam says it moved it there.
    expect(modelServer.requests).toEqual([
      expect.objectContaining({ method: 'GET', path, range: 'bytes=990-', status: 206, sent: 10 }),
    ])
    expect(await seams.network.requests()).toEqual([
      expect.objectContaining({
        url: `https://huggingface.co${path}`,
        action: 'rewrite',
        target: `${modelServer.url}${path}`,
      }),
    ])

    // Nothing else leaves the machine.
    const other = await app.evaluate(({ net }) =>
      net.fetch('https://example.com/').then(
        () => 'reached',
        () => 'refused',
      ),
    )
    expect(other).toBe('refused')
    expect(await seams.network.denied()).toEqual(['https://example.com/'])
  })
})

test.describe('permissions', () => {
  test.describe('with the screen denied', () => {
    test.use({ testConfig: { permissions: { screen: 'denied', mic: 'granted' } } })

    test('the app reads what the OS says, and sees the person change it', async ({
      popup,
      osPermissions,
    }) => {
      expect(await osPermissions.status('screen')).toBe('denied')
      expect(await osPermissions.status('mic')).toBe('granted')

      // The permission service of the app asks the OS, and the seam answers.
      const before = await readPermissions(popup)
      expect(before.platform).toBe('darwin')
      expect(before.screen).toEqual({ status: 'denied', action: 'settings' })
      expect(before.microphone.status).toBe('granted')

      await osPermissions.grant('screen')

      expect((await readPermissions(popup)).screen.status).toBe('granted')
      expect((await osPermissions.reads()).screen).toBeGreaterThanOrEqual(2)

      await osPermissions.revoke('mic')
      expect((await readPermissions(popup)).microphone.status).toBe('denied')
    })
  })
})

test.describe('the stub binaries', () => {
  test('take the mode a test gives them, and are recorded with the arguments they were run with', async ({
    stubs,
    seams,
    userDataDir,
  }) => {
    await stubs.whisper('crash')
    await stubs.ffmpeg('fail:remux')
    const launches = await seams.binaries.launches()
    expect(launches['whisper-cli'].mode).toBe('crash')
    expect(launches.ffmpeg.mode).toBe('fail:remux')
    expect(launches.ffprobe.mode).toBe('fail:remux')

    // Start them the way the app does, as `process.execPath` with ELECTRON_RUN_AS_NODE=1: it is the
    // command of the launch, and nothing but the app's own use of it is missing until the services of
    // the capture and transcription tasks exist. The environment of the stub carries STUB_CALLS_FILE,
    // which is what `stubs.calls()` reads.
    const start = (tool: 'ffmpeg' | 'ffprobe', args: string[]) => {
      const launch = launches[tool]
      return run(launch.command, [...launch.args, ...args], {
        env: { ...process.env, ...launch.env },
      })
    }
    const input = join(repoRoot, 'tests', 'fixtures', 'media', 'sample.webm')
    // A failing job ends with a code that is not 0, and execFile rejects with it.
    await expect(
      start('ffmpeg', ['-y', '-i', input, join(userDataDir, 'out.webm')]),
    ).rejects.toMatchObject({ stderr: expect.stringContaining('Invalid data') })

    await start('ffprobe', ['-version'])

    const calls = await stubs.calls()
    expect(calls.map((call) => call.tool)).toEqual(['ffmpeg', 'ffprobe'])
    expect(calls[0]).toMatchObject({ mode: 'fail:remux' })
    expect(calls[1]).toMatchObject({ mode: 'fail:remux', argv: ['-version'] })
    expect(await stubs.calls('ffprobe')).toHaveLength(1)

    await stubs.clearCalls()
    expect(await stubs.calls()).toEqual([])
    expect(await stubs.status()).toEqual({
      'whisper-cli': 'applied',
      ffmpeg: 'applied',
      ffprobe: 'applied',
    })
  })

  test.describe('from the config', () => {
    test.use({ testConfig: { binaries: { whisper: 'slow', ffmpeg: 'progress' } } })

    test('start in the mode the config names', async ({ seams }) => {
      const launches = await seams.binaries.launches()
      expect(launches['whisper-cli'].mode).toBe('slow')
      expect(launches.ffmpeg.mode).toBe('progress')
    })
  })
})

test.describe('faults', () => {
  test.use({ testConfig: { faults: [fault.lowDisk('50MB')] } })

  test('come from the config, and are added and removed while the app runs', async ({
    app,
    faults,
    userDataDir,
  }) => {
    expect(await faults.list()).toEqual(['statfs:free=52428800'])
    // The fault is live: whatever asks the disk how much is free is told 50 MB.
    const free = await app.evaluate((_electron, folder) => {
      const stats = process.getBuiltinModule('node:fs').statfsSync(folder)
      return stats.bavail * stats.bsize
    }, userDataDir)
    expect(free).toBe(50 * 1024 * 1024)

    expect(await faults.add(fault.enospcAtChunk(5))).toBe('enospc@chunk:5')
    expect(await faults.has('enospc')).toBe(true)
    expect(await faults.list()).toEqual(['statfs:free=52428800', 'enospc@chunk:5'])

    expect(await faults.remove('statfs')).toBe(1)
    expect(await faults.list()).toEqual(['enospc@chunk:5'])
    expect(await faults.remove()).toBe(1)
    expect(await faults.list()).toEqual([])
  })
})
