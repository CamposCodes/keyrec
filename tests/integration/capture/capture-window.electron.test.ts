import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { registry } from '../../../src/shared/ipc'
import { expectedApiKeys } from '../../../src/shared/ipc/core'
import {
  electronAvailability,
  repoRoot,
  runHarness,
  type HarnessRun,
} from './capture-window/electron'
import type { ChunkSample, LevelSample, Outcome, RecordingResult } from './capture-window/results'
import { blocksOf, isMonotonic, parseWebm, type WebmReport } from './helpers/webm'

// CAP-06 in a REAL Electron: the capture window, the page that it loads, the preload bridge, the IPC
// router with its sender checks, and Chromium's media pipeline with a fake microphone. The scenarios
// run in one launch (./capture-window/harness.ts, which plays the part of the recording machine, and
// which has a fake screen: a window with a moving picture and a muted tone, captured as a frame);
// this file reads what they recorded and decides whether it is right.
//
//   the page               it loads, says it is ready, exposes the window.keyrec of the contract and
//                          nothing from Node
//   a whole recording      the microphone and the system audio are metered at -20 dBFS, chunks come
//                          about every second, a pause leaves a gap and not a hole, and the chunks make
//                          valid WebM streams (read by ./helpers/webm.ts), the screen is let go of
//   the other recordings   no system audio, the microphone alone, the system audio alone, the screen
//                          alone
//   what goes wrong        a source ends, the picker is cancelled, the handler refuses, the page
//                          throws, another page calls, the renderer process dies
//
// The test needs the Electron binary, and on Linux a display or xvfb-run (see ./capture-window/
// electron.ts). Without them it is skipped and says why; KEYREC_REQUIRE_ELECTRON=1 makes that a
// failure.
//
// What it does not claim. The machine that runs this may be busy, and the video side of a recording
// is the first to feel it: a starved VP9 pipeline falls behind the clock (20 s behind after ten
// minutes, seen on a machine that other work was using), and what is behind when the recorder stops
// is lost. So a short recording is checked for being a whole, ordered stream and not for how much
// video it holds. The 10-minute A/V drift of the acceptance criterion is measured by the `long`
// scenario, which runs when KEYREC_CAPTURE_DRIFT_SECONDS is set (the nightly run), on a machine that
// is not busy; it first checks that nothing was left behind, and only then reads the drift.

const availability = electronAvailability()
const required = process.env.KEYREC_REQUIRE_ELECTRON === '1'
const driftSeconds = Number(process.env.KEYREC_CAPTURE_DRIFT_SECONDS ?? '0')

/**
 * The fake screen's sound is captured as the "system audio" of a frame. That was seen working on
 * Windows. On the other systems it has not been run, so what is claimed of it there is only that it
 * reads right if it comes out live and not silent.
 */
const SYSTEM_AUDIO_SEEN_ON_THIS_OS = process.platform === 'win32'

/** The level of the fixture, in dBFS, and how far a reading may be from it. */
const FIXTURE_DBFS = -20
const TOLERANCE_DB = 1

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? Number.NaN)
    : ((sorted[middle - 1] ?? Number.NaN) + (sorted[middle] ?? Number.NaN)) / 2
}

/** The readings of a source that carry a signal (not the silence before the first block). */
function readings(
  levels: readonly LevelSample[],
  source: 'mic' | 'system',
  key: 'rms' | 'peak',
  phases?: readonly string[],
): number[] {
  return levels
    .filter((level) => phases === undefined || phases.includes(level.phase))
    .map((level) => level[source]?.[key])
    .filter((value): value is number => typeof value === 'number' && value > -90)
}

/** What a meter says, as text, for the message of a failed assertion. */
function describeReadings(values: readonly number[]): string {
  return values.length === 0
    ? 'no readings'
    : `n=${String(values.length)} min=${Math.min(...values).toFixed(2)} median=${median(values).toFixed(2)} max=${Math.max(...values).toFixed(2)}`
}

function expectAtFixture(values: readonly number[], what: string): void {
  expect(values.length, `${what}: no readings with a signal`).toBeGreaterThan(5)
  expect(median(values), `${what} (${describeReadings(values)})`).toBeGreaterThanOrEqual(
    FIXTURE_DBFS - TOLERANCE_DB,
  )
  expect(median(values), `${what} (${describeReadings(values)})`).toBeLessThanOrEqual(
    FIXTURE_DBFS + TOLERANCE_DB,
  )
  // Not one reading far off either, once the signal has started. The first reading can take in the
  // onset of the tone, which a slow runner shows a few dB low (Linux CI: -24 dB, the rest at -20).
  expect(Math.min(...values.slice(1)), `${what} (${describeReadings(values)})`).toBeGreaterThan(-23)
  expect(Math.max(...values), `${what} (${describeReadings(values)})`).toBeLessThan(-17)
}

/**
 * The time between one chunk of a track and the next, for the pairs that do not have the pause
 * between them (a pause is a gap on purpose). Times are on the clock of the scenario, in ms.
 */
function gapsOutside(
  chunks: readonly ChunkSample[],
  track: 'video' | 'audio',
  pause: { readonly from: number; readonly to: number },
): number[] {
  const times = chunks.filter((chunk) => chunk.track === track).map((chunk) => chunk.at)
  return times
    .slice(1)
    .map((time, index) => ({ from: times[index] ?? 0, gap: time - (times[index] ?? 0) }))
    .filter(({ from, gap }) => !(from < pause.to && from + gap > pause.from))
    .map(({ gap }) => gap)
}

/** When the pause was, on the clock of the chunks (which starts when `start` is called). */
function pauseOf(marks: RecordingResult['marks']): { from: number; to: number } {
  const start = marks.startCalled ?? 0
  return { from: (marks.pausedLocal ?? 0) - start, to: (marks.resumedLocal ?? 0) - start }
}

function read(path: string | undefined): WebmReport {
  if (path === undefined) throw new Error('the scenario wrote no such file')
  return parseWebm(readFileSync(path))
}

/**
 * A stream that is whole: a header, no problem found, not cut in the middle of an element, and with at
 * least `minClusters` clusters (a cluster is a second or so of a recording with a picture, and more
 * than a second of a recording with none).
 */
function expectWholeWebm(report: WebmReport, what: string, minClusters = 1): void {
  expect(report.header, `${what}: header`).toBe(true)
  expect(report.docType, `${what}: doc type`).toBe('webm')
  expect(report.problems, `${what}: problems`).toEqual([])
  expect(report.truncated, `${what}: truncated`).toBe(false)
  expect(report.clusters, `${what}: clusters`).toBeGreaterThanOrEqual(minClusters)
}

describe.skipIf(!availability.available)('the capture window in a real Electron (CAP-06)', () => {
  let run: HarnessRun | undefined

  beforeAll(
    async () => {
      if (!availability.available) return
      run = await runHarness(availability, driftSeconds > 0 ? { longSeconds: driftSeconds } : {})
      const timings = Object.entries(run.output.scenarios)
        .map(([name, result]) => `${name} ${String(result.ms)}`)
        .join(', ')
      console.info(
        `[keyrec] the capture harness ran in ${String(run.durationMs)} ms on Electron ${run.output.electron} (Chromium ${run.output.chromium}, ${run.output.platform}). Scenarios, in ms: ${timings}`,
      )
    },
    600_000 + driftSeconds * 1000,
  )

  afterAll(async () => {
    await run?.dispose()
  })

  /**
   * What a scenario recorded. A scenario that threw inside Electron fails here, with its stack. The
   * caller states the shape that the harness recorded, so the type parameter is the point.
   */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
  function scenario<T>(name: string): T {
    if (run === undefined) throw new Error('the harness did not run')
    const result = run.output.scenarios[name]
    if (result === undefined) {
      throw new Error(
        `The scenario "${name}" never ran.\n--- stdout ---\n${run.stdout}\n--- stderr ---\n${run.stderr}\n--- pages ---\n${run.output.pageEvents.join('\n')}`,
      )
    }
    if (!result.ok) {
      throw new Error(
        `The scenario "${name}" failed inside Electron:\n${result.error ?? ''}\n--- pages ---\n${run.output.pageEvents.join('\n')}`,
      )
    }
    return result.data as T
  }

  it('runs every scenario to the end, in the Electron of this repository, and exits cleanly', () => {
    expect(run?.output.aborted).toBeUndefined()
    expect(run?.output.finished).toBe(true)
    expect(run?.exitCode).toBe(0)
    const { version } = JSON.parse(
      readFileSync(join(repoRoot, 'node_modules', 'electron', 'package.json'), 'utf8'),
    ) as { version: string }
    expect(run?.output.electron).toBe(version)
    expect(Object.values(run?.output.scenarios ?? {}).filter((result) => !result.ok)).toEqual([])
  })

  describe('the page', () => {
    interface WarmUp {
      warmUpMs: number
      keyTree: string[]
      bridge: {
        hasRequire: boolean
        hasProcess: boolean
        hasIpcRenderer: boolean
        keyrecKeys: string[]
        url: string
      }
      windowVisible: boolean | null
      webContentsId: number | undefined
      pageId: number
      logs: string[]
    }

    it('loads from the app origin in a window that is never shown, and says that it is ready', () => {
      const data = scenario<WarmUp>('warmUp')
      expect(data.bridge.url).toBe('app://keyrec/capture.html')
      expect(data.windowVisible).toBe(false)
      // The window has an id that the display-media plan of CAP-05 can be bound to.
      expect(data.webContentsId).toBe(data.pageId)
      expect(data.warmUpMs).toBeLessThan(20_000)
    })

    it('exposes window.keyrec as the contract defines it, the recorder channels included', () => {
      const data = scenario<WarmUp>('warmUp')
      const keys = expectedApiKeys(registry)
      expect(data.keyTree).toEqual(keys['recorder'])
      expect(data.keyTree).toEqual(['chunk', 'levels', 'notify', 'onCommand', 'reply'])
      expect(data.bridge.keyrecKeys).toEqual(Object.keys(keys).sort())
    })

    it('has nothing of Node or Electron in it: no require, no process, no ipcRenderer', () => {
      const { bridge } = scenario<WarmUp>('warmUp')
      expect([bridge.hasRequire, bridge.hasProcess, bridge.hasIpcRenderer]).toEqual([
        false,
        false,
        false,
      ])
    })

    it('puts nothing in the log while it starts: no error, no warning', () => {
      expect(scenario<WarmUp>('warmUp').logs).toEqual([])
    })
  })

  describe('a whole recording (the screen, the microphone and the system audio, with a pause)', () => {
    const recording = (): RecordingResult => scenario<RecordingResult>('session')

    it('says what it opened: the screen with its size, the microphone, and the system audio', () => {
      const { prepared } = recording() as { prepared: Record<string, unknown> }
      expect(prepared).toMatchObject({
        video: {
          width: expect.any(Number) as number,
          height: expect.any(Number) as number,
          frameRate: expect.any(Number) as number,
        },
        mic: true,
        tracks: {
          video: { mimeType: 'video/webm;codecs=vp9,opus' },
          audio: { mimeType: 'audio/webm;codecs=opus' },
        },
      })
      if (SYSTEM_AUDIO_SEEN_ON_THIS_OS) expect(prepared.systemAudio).toBe('active')
    })

    it('asks the screen for its sound, and gets the video and the audio of the frame', () => {
      expect(recording().requests).toEqual([
        { videoRequested: true, audioRequested: true, answered: 'video+audio' },
      ])
    })

    it('meters the microphone and the system audio at the level of the fixture, -20 dBFS, within 1 dB', () => {
      const { levels } = recording()
      expectAtFixture(readings(levels, 'mic', 'rms', ['recording']), 'microphone RMS')
      expectAtFixture(readings(levels, 'mic', 'peak', ['recording']), 'microphone peak')
      const system = readings(levels, 'system', 'rms', ['recording'])
      if (SYSTEM_AUDIO_SEEN_ON_THIS_OS || system.length > 5) {
        expectAtFixture(system, 'system audio RMS')
        expectAtFixture(readings(levels, 'system', 'peak', ['recording']), 'system audio peak')
      }
    })

    it('meters before the recording starts, which is all that a microphone test needs', () => {
      const { levels, marks } = recording()
      const before = levels.filter((level) => level.phase === 'prepared')
      expect(before.length).toBeGreaterThan(10)
      // Every one of them is from before `start` was called: nothing records, and the levels move.
      expect(Math.max(...before.map((level) => level.at))).toBeLessThanOrEqual(
        marks.startCalled ?? 0,
      )
      expectAtFixture(readings(before, 'mic', 'rms'), 'microphone RMS before the recording')
    })

    it('sends readings at most 20 times a second, to the two meters together', () => {
      const times = recording().levels.map((level) => level.at)
      for (const start of times) {
        const inThatSecond = times.filter((time) => time >= start && time < start + 1000).length
        // The meter holds 20 a second; a few of main's readings may arrive together, late.
        expect(inThatSecond).toBeLessThanOrEqual(24)
      }
    })

    it('sends a chunk of the sound about every second', () => {
      const { chunks, marks } = recording()
      const audio = chunks.filter((chunk) => chunk.track === 'audio').map((chunk) => chunk.at)
      expect(audio.length).toBeGreaterThanOrEqual(5)
      // The first one comes within the second that a slice takes, and a little more.
      expect(audio[0]).toBeLessThan(2000)
      // The gaps that do not hold the pause are one slice long, give or take what a busy machine adds:
      // the median is the cadence, and the longest is only there to catch a chunk that was lost.
      const gaps = gapsOutside(chunks, 'audio', pauseOf(marks))
      expect(gaps.length).toBeGreaterThanOrEqual(3)
      expect(median(gaps)).toBeGreaterThan(800)
      expect(median(gaps)).toBeLessThan(1250)
      expect(Math.max(...gaps)).toBeLessThan(2500)
    })

    it('sends chunks of the screen too, and the first of them may be a single byte that the file needs', () => {
      const { chunks, marks } = recording()
      const video = chunks.filter((chunk) => chunk.track === 'video')
      expect(video.length).toBeGreaterThanOrEqual(4)
      // A VP9 encoder on a busy machine is the first to fall behind: what is asked is that the stream
      // goes on, a few slices apart at the most, and not that it keeps the cadence of the sound.
      expect(Math.max(...gapsOutside(chunks, 'video', pauseOf(marks)))).toBeLessThan(6000)
    })

    it('sends nothing while it is paused, and goes on after, on the same timeline', () => {
      const { chunks, marks } = recording()
      const { from: pauseFrom, to: pauseTo } = pauseOf(marks)
      expect(pauseTo - pauseFrom).toBeGreaterThan(1200)
      const during = chunks.filter(
        (chunk) =>
          chunk.track === 'audio' && chunk.at > pauseFrom + 250 && chunk.at < pauseTo - 250,
      )
      expect(during).toEqual([])
      expect(chunks.filter((chunk) => chunk.at > pauseTo).length).toBeGreaterThan(2)
      // The pause map of the manifest is made from these two times.
      expect(marks.resumedAt).toBeGreaterThan(marks.pausedAt ?? Number.POSITIVE_INFINITY)
      expect((marks.resumedAt ?? 0) - (marks.pausedAt ?? 0)).toBeGreaterThan(1200)
    })

    it('makes a whole WebM stream of the chunks of the screen, VP9 and Opus, in order', () => {
      const report = read(recording().files.video)
      expectWholeWebm(report, 'the screen recording', 3)
      expect(report.tracks.map((track) => track.codec).sort()).toEqual(['A_OPUS', 'V_VP9'])
      const video = blocksOf(report, 'video')
      const audio = blocksOf(report, 'audio')
      expect(video.length).toBeGreaterThan(5)
      expect(audio.length).toBeGreaterThan(30)
      expect(video[0]?.keyframe).toBe(true)
      // Nothing swapped, repeated or lost on the way from the page to the file.
      expect(isMonotonic(video)).toBe(true)
      expect(isMonotonic(audio)).toBe(true)
    })

    it('makes a whole WebM stream of the sound alone, whose length is that of the recording without the pause', () => {
      const { files, marks } = recording()
      const report = read(files.audio)
      expectWholeWebm(report, 'the sidecar', 3)
      expect(report.tracks.map((track) => track.codec)).toEqual(['A_OPUS'])
      const audio = blocksOf(report, 'audio')
      expect(isMonotonic(audio)).toBe(true)
      // The pause is not in the file: the timeline is continuous (docs/plan/02 section 4).
      const recorded =
        (marks.pausedLocal ?? 0) -
        (marks.startCalled ?? 0) +
        ((marks.stopped ?? 0) - (marks.resumedLocal ?? 0))
      const last = audio.at(-1)?.ms ?? 0
      expect(
        Math.abs(last - recorded),
        `the sidecar ends at ${String(last)} ms, ${String(recorded)} ms were recorded`,
      ).toBeLessThan(1000)
    })

    it('does not put the audio of the screen recording more than a slice from the sidecar', () => {
      const { files } = recording()
      const withVideo = blocksOf(read(files.video), 'audio')
      const sidecar = blocksOf(read(files.audio), 'audio')
      // Both record the same mix from the same instant. The file with a picture starts its audio when
      // its first frame is there, so it may begin a moment later, and it ends where the sidecar ends.
      expect(Math.abs((withVideo.at(-1)?.ms ?? 0) - (sidecar.at(-1)?.ms ?? 0))).toBeLessThan(600)
    })

    it('stops with everything sent, says that it is complete, lets go of the screen, and is idle', () => {
      const data = recording()
      expect(data.stopped.complete).toBe(true)
      expect(data.capturedWhileRecording).toBe(true)
      // The screen is not shared a moment longer than the recording.
      expect(data.capturedAfterStop).toBe(false)
      expect(data.stateAfterStop).toBe('idle')
      expect(data.failures).toEqual([])
      expect(data.ended).toEqual([])
      // `startedAt` and `stoppedAt` are wall clocks of the page, the second after the first.
      expect(data.stopped.stoppedAt).toBeGreaterThan(data.startedAt)
    })
  })

  describe('the other recordings', () => {
    it('goes on without the system audio when the handler gives none, and says that it is unavailable', () => {
      const data = scenario<RecordingResult>('systemUnavailable')
      expect(data.prepared).toMatchObject({ mic: true, systemAudio: 'unavailable' })
      expect(data.requests).toEqual([
        { videoRequested: true, audioRequested: true, answered: 'video' },
      ])
      // The microphone is metered and the system audio is not: there is nothing to meter.
      expect(data.levels.some((level) => level.mic !== undefined)).toBe(true)
      expect(data.levels.every((level) => level.system === undefined)).toBe(true)
      expectAtFixture(readings(data.levels, 'mic', 'rms', ['recording']), 'microphone RMS')
      expect(data.stopped.complete).toBe(true)
      expectWholeWebm(read(data.files.video), 'the screen recording')
    })

    it('records the microphone alone with the sidecar only, and asks the screen for nothing', () => {
      const data = scenario<RecordingResult>('micOnly')
      expect(data.prepared).toMatchObject({
        video: null,
        mic: true,
        systemAudio: 'off',
        tracks: { audio: { mimeType: 'audio/webm;codecs=opus' } },
      })
      expect(Object.keys((data.prepared as { tracks: object }).tracks)).toEqual(['audio'])
      expect(data.displayRequests).toBe(0)
      expect(data.chunks.every((chunk) => chunk.track === 'audio')).toBe(true)
      expect(Object.keys(data.files)).toEqual(['audio'])
      const report = read(data.files.audio)
      expectWholeWebm(report, 'the sidecar')
      expect(report.tracks.map((track) => track.type)).toEqual(['audio'])
      expectAtFixture(readings(data.levels, 'mic', 'rms', ['recording']), 'microphone RMS')
      expect(data.levels.every((level) => level.system === undefined)).toBe(true)
    })

    it('records the system audio alone, which still asks for a screen and lets go of it at once', () => {
      const data = scenario<RecordingResult>('systemOnly')
      expect(data.requests?.[0]).toMatchObject({ videoRequested: true, audioRequested: true })
      expect((data.prepared as { video: unknown }).video).toBeNull()
      expect((data.prepared as { mic: boolean }).mic).toBe(false)
      if (SYSTEM_AUDIO_SEEN_ON_THIS_OS) {
        expect((data.prepared as { systemAudio: string }).systemAudio).toBe('active')
      }
      if ((data.prepared as { systemAudio: string }).systemAudio === 'active') {
        expect(Object.keys((data.prepared as { tracks: object }).tracks)).toEqual(['audio'])
        expect(Object.keys(data.files)).toEqual(['audio'])
        expectWholeWebm(read(data.files.audio), 'the sidecar')
        expectAtFixture(readings(data.levels, 'system', 'rms', ['recording']), 'system audio RMS')
        expect(data.levels.every((level) => level.mic === undefined)).toBe(true)
      }
      expect(data.capturedAfterStop).toBe(false)
    })

    it('records the screen alone: no sound is asked for, no mixer is made, and nothing is metered', () => {
      const data = scenario<RecordingResult>('videoOnly')
      expect(data.prepared).toMatchObject({ video: { width: 160, height: 90 } })
      expect(data.requests).toEqual([
        { videoRequested: true, audioRequested: false, answered: 'video' },
      ])
      const { tracks } = data.prepared as { tracks: Record<string, { mimeType: string }> }
      expect(Object.keys(tracks)).toEqual(['video'])
      expect(tracks['video']?.mimeType).toBe('video/webm;codecs=vp9')
      expect(data.levels).toEqual([])
      expect(data.chunks.every((chunk) => chunk.track === 'video')).toBe(true)
      const report = read(data.files.video)
      expectWholeWebm(report, 'the screen recording')
      expect(report.tracks[0]).toMatchObject({ width: 160, height: 90 })
      expect(report.tracks.map((track) => track.type)).toEqual(['video'])
      expect(data.capturedAfterStop).toBe(false)
    })
  })

  describe('what goes wrong', () => {
    it('tells main when the screen that is shared goes away, and goes on with the microphone', () => {
      const data = scenario<RecordingResult>('trackEnded')
      const names = data.ended.map((entry) => entry.split('@')[0])
      expect(names).toContain('video')
      // The sound of the same window ends with it.
      if (SYSTEM_AUDIO_SEEN_ON_THIS_OS) expect(names).toContain('system')
      expect(names).not.toContain('mic')
      expect(data.failures).toEqual([])
      // The recording is not stopped for it: that is for the recording machine to decide. The
      // microphone is still metered after the screen has gone, and the stop that follows is whole.
      const endedAt = Number(data.ended[0]?.split('@')[1])
      const after = data.levels.filter(
        (level) => level.at > endedAt + 300 && level.mic !== undefined,
      )
      expect(readings(after, 'mic', 'rms').length).toBeGreaterThan(5)
      expect(data.stopped.complete).toBe(true)
      expectWholeWebm(read(data.files.video), 'the screen recording')
      expectWholeWebm(read(data.files.audio), 'the sidecar')
    })

    it('ends a prepare that waits at a picker when the capture is cancelled, and lets go of the screen that comes late', () => {
      const data = scenario<{
        prepare: Outcome
        cancelMs: number
        stateAfterCancel: string
        capturedAfterLateAnswer: boolean
        second: { tracks: object }
        capturedWhilePrepared: boolean
        capturedAfterSecondCancel: boolean
        stateAtEnd: string
        cancelledIsOurError: boolean
      }>('cancelAtPicker')
      expect(data.prepare).toMatchObject({ ok: false, name: 'CaptureCancelledError' })
      expect(data.cancelledIsOurError).toBe(true)
      // The cancel does not wait for the picker.
      expect(data.cancelMs).toBeLessThan(1500)
      expect(data.stateAfterCancel).toBe('idle')
      // The picker answered after all, and the page stopped what it got: nothing is captured.
      expect(data.capturedAfterLateAnswer).toBe(false)
      // The page is not wedged: a new prepare works, holds the screen, and a cancel lets it go.
      expect(Object.keys(data.second.tracks).sort()).toEqual(['audio', 'video'])
      expect(data.capturedWhilePrepared).toBe(true)
      expect(data.capturedAfterSecondCancel).toBe(false)
      expect(data.stateAtEnd).toBe('idle')
    })

    it('says that the screen was refused, with the code of a stream and the flag, when the handler says no', () => {
      const data = scenario<{
        prepare: Outcome
        state: string
        captured: boolean
        requests: { answered: string }[]
      }>('screenRefused')
      // `getDisplayMedia` rejects with an AbortError, which is not a permission (docs: CAP-05).
      expect(data.prepare).toMatchObject({
        ok: false,
        name: 'KeyrecError',
        code: 'CAP_E_STREAM',
        refused: true,
      })
      expect(data.prepare.message).toContain('AbortError')
      expect(data.prepare.message).toContain('refused')
      expect(data.requests.at(-1)?.answered).toBe('refused')
      expect(data.state).toBe('idle')
      expect(data.captured).toBe(false)
    })

    it('sends an uncaught error and an unhandled rejection of the page to the main log, with the page', () => {
      const { records } = scenario<{
        records: {
          level: string
          msg: string
          data?: Record<string, unknown>
          err?: Record<string, unknown>
        }[]
      }>('rendererError')
      expect(records).toHaveLength(2)
      expect(records[0]).toMatchObject({
        level: 'error',
        msg: 'Uncaught error in the renderer',
        data: { kind: 'error', page: '/capture.html' },
        err: { name: 'TypeError', message: 'capture page boom' },
      })
      expect(records[1]).toMatchObject({
        level: 'error',
        msg: 'Unhandled promise rejection in the renderer',
        data: { kind: 'unhandledrejection', page: '/capture.html' },
        err: { name: 'RangeError', message: 'capture page rejection' },
      })
    })

    it('refuses every call of the recorder channels that comes from a page that is not the capture window', () => {
      const { calls } = scenario<{ calls: Record<string, string> }>('foreignSender')
      expect(Object.keys(calls).sort()).toEqual(['chunk', 'levels', 'notify', 'reply'])
      for (const message of Object.values(calls)) {
        expect(message).toMatch(/^IPC_E_SENDER: only the capture window may call/u)
      }
    })

    it('reports a renderer that dies, fails what waits, and opens a new window for the next recording', () => {
      const data = scenario<{
        failures: { code?: string; message: string }[]
        stop: Outcome
        stateAfterCrash: string
        open: boolean
        again: { tracks: object }
        chunksBeforeCrash: number
      }>('crash')
      expect(data.chunksBeforeCrash).toBeGreaterThan(0)
      expect(data.failures).toEqual([
        { code: 'CAP_E_STREAM', message: 'The capture window stopped unexpectedly' },
      ])
      expect(data.stateAfterCrash).toBe('idle')
      expect(data.open).toBe(false)
      expect(data.stop.ok).toBe(false)
      expect(Object.keys(data.again.tracks)).toEqual(['audio'])
    })
  })

  describe.runIf(driftSeconds > 0)('a long recording (nightly)', () => {
    it(`keeps the audio and the video of the screen recording within 100 ms over ${String(driftSeconds)} s`, () => {
      const data = scenario<RecordingResult>('long')
      const report = read(data.files.video)
      expectWholeWebm(report, 'the long screen recording', Math.floor(driftSeconds / 2))
      const video = blocksOf(report, 'video')
      const audio = blocksOf(report, 'audio')
      const audioEnd = audio.at(-1)?.ms ?? 0
      const videoEnd = video.at(-1)?.ms ?? 0
      // How long the recording was, by the clock of the page. Without this a recording that stopped
      // early would pass: its two tracks would agree with each other.
      const recorded = data.marks.stoppedAtOffset ?? 0
      expect(recorded).toBeGreaterThanOrEqual(driftSeconds * 1000)

      // First, that nothing was left behind. A track that ends far before the recording does was
      // behind the clock: the machine could not keep up with it (the video encoder of a busy machine
      // is the first to fall behind), and what was still behind when the recorder stopped is lost.
      // That is not drift, and it has to be ruled out before drift can be read.
      const behind = (end: number): number => recorded - end
      expect(
        behind(audioEnd),
        `The audio of the file ends ${String(behind(audioEnd))} ms before the recording did.`,
      ).toBeLessThan(1000)
      expect(
        behind(videoEnd),
        `The video of the file ends ${String(behind(videoEnd))} ms before the recording did: the machine could not keep up with the encoder, which is not a difference of clocks.`,
      ).toBeLessThan(1000)

      // Then the drift: how far the two tracks moved apart between the start of the file and its end.
      // They do not start together (the first block of sound comes 40 to 60 ms after the first frame)
      // and do not end together (the last frames are still in the encoder when the recorder stops, 50
      // to 150 ms of them), and neither of those grows with the length of the recording. A clock that
      // runs faster than the other does: that is what is held to 100 ms.
      const startOffset = (audio[0]?.ms ?? 0) - (video[0]?.ms ?? 0)
      const endOffset = audioEnd - videoEnd
      const drift = endOffset - startOffset
      console.info(
        `[keyrec] A/V drift after ${String(recorded)} ms: ${String(drift)} ms (the audio is ${String(startOffset)} ms after the video at the start of the file and ${String(endOffset)} ms after it at the end). ` +
          `The audio ends ${String(behind(audioEnd))} ms before the recording and the video ${String(behind(videoEnd))} ms before it.`,
      )
      expect(
        Math.abs(drift),
        `The offset between audio and video moved by ${String(drift)} ms.`,
      ).toBeLessThan(100)
      expect(isMonotonic(video)).toBe(true)
      expect(isMonotonic(audio)).toBe(true)
    })
  })
})

it.skipIf(availability.available)(
  `needs a runnable Electron, and has none: ${availability.available ? '' : availability.reason}`,
  () => {
    expect(true).toBe(true)
  },
)

it.runIf(required && !availability.available)(
  'has the Electron that KEYREC_REQUIRE_ELECTRON=1 asks for',
  () => {
    throw new Error(availability.available ? '' : availability.reason)
  },
)
