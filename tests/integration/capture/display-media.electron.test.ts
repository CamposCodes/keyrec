import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  electronAvailability,
  repoRoot,
  runHarness,
  type HarnessRun,
} from './display-media/electron'
import type { ListSummary, SeamRequest, StreamResult } from './display-media/results'

// CAP-05 integration test: the display-media handler and the source listing in a REAL Electron. The
// scenarios run in one Electron launch (tests/integration/capture/display-media/harness.ts); this
// file reads what they recorded and decides whether it is right.
//
//   with TEST-02's `sources` seam   hidden windows on pages of the app call `getDisplayMedia`, and the
//                                   handler answers from an armed plan: a fake source (`screen:90001:0`)
//                                   becomes a live video track, a refusal is an AbortError, and what
//                                   the handler asked Electron for (the loopback, per machine) is read
//                                   from the seam's record. Runs on every OS, with no screen.
//   on the real machine             only with KEYREC_REAL_CAPTURE=1: the screens and windows that the
//                                   machine has, their thumbnails, a live stream of a screen with the
//                                   loopback track on Windows, and a window. It needs a display (and an
//                                   audio device on Windows); nothing is recorded.
//
// The test needs the Electron binary, and on Linux a display or xvfb-run (see ./display-media/electron.ts).
// Without them it is skipped and says why; KEYREC_REQUIRE_ELECTRON=1 makes that a failure.

const availability = electronAvailability()
const required = process.env.KEYREC_REQUIRE_ELECTRON === '1'
const realCapture = process.env.KEYREC_REAL_CAPTURE === '1'

interface Streamed {
  readonly stream: StreamResult
  readonly requests: readonly SeamRequest[]
}

/** `video:live`, `audio:live`: what a stream is made of, as a person would list it. */
function tracksOf(stream: StreamResult, when: 'first' | 'later' = 'first'): string[] {
  return stream.ok ? stream[when].map((track) => `${track.kind}:${track.readyState}`) : []
}

function refusal(stream: StreamResult): string {
  return stream.ok ? 'a stream' : stream.name
}

function sizesOf(list: ListSummary): { width: number; height: number; bytes: number }[] {
  return list.sources.flatMap((source) => (source.thumbnail === null ? [] : [source.thumbnail]))
}

describe.skipIf(!availability.available)(
  'the display-media handler in a real Electron (CAP-05)',
  () => {
    let run: HarnessRun | undefined

    beforeAll(async () => {
      if (!availability.available) return
      run = await runHarness(availability, { realCapture })
      const scenarios = Object.entries(run.output.scenarios)
        .map(([name, result]) => `${name} ${String(result.ms)}`)
        .join(', ')
      const opened = run.output.timings
        .map((entry) => `${entry.label} ${String(entry.ms)}`)
        .join(', ')
      console.info(
        `[keyrec] the display-media harness ran in ${String(run.durationMs)} ms on Electron ${run.output.electron} (Node ${run.output.node}, ${run.output.platform}, real capture ${realCapture ? 'on' : 'off'}). Scenarios, in ms: ${scenarios}. Windows, in ms: ${opened}`,
      )
    }, 540_000)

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
          `The scenario "${name}" never ran.\n--- stdout ---\n${run.stdout}\n--- stderr ---\n${run.stderr}`,
        )
      }
      if (!result.ok)
        throw new Error(`The scenario "${name}" failed inside Electron:\n${result.error ?? ''}`)
      return result.data as T
    }

    function systemAudioAvailable(): boolean {
      const caps = run?.output.capabilities as { systemAudio: { available: boolean } } | undefined
      if (caps === undefined) throw new Error('the harness recorded no capabilities')
      return caps.systemAudio.available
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

    describe('with the `sources` seam of TEST-02 (a fake source becomes the requesting frame)', () => {
      it('gives a hidden app page a live video track for a fake screen, with no gesture and no screen', () => {
        const data = scenario<Streamed>('seamScreen')
        expect(data.stream.ok).toBe(true)
        expect(tracksOf(data.stream)).toEqual(['video:live'])
        // Still live 400 ms later.
        expect(tracksOf(data.stream, 'later')).toEqual(['video:live'])
      })

      it('asked Electron for exactly the source of the plan, and for the loopback only where the machine has it', () => {
        const [request, ...rest] = scenario<Streamed>('seamScreen').requests
        expect(rest).toEqual([])
        expect(request?.asked.video).toBe('screen:90001:0')
        // The plan asked for system audio and the page asked for audio: it is in the answer on Windows
        // and on macOS 13 and later, and not on Linux, where v1 has none (no loopback is requested and
        // the Chromium feature that would allow it is not turned on).
        expect(request?.asked.audio).toBe(systemAudioAvailable() ? 'loopback' : null)
        // The seam took the source and the loopback out: the page got its own frame, with no audio.
        expect(request?.answered).toEqual({ video: 'frame', audio: null })
      })

      it('gives a fake window as it gives a screen, with no audio when the plan has none', () => {
        const data = scenario<Streamed>('seamWindow')
        expect(tracksOf(data.stream)).toEqual(['video:live'])
        expect(data.requests[0]?.asked).toEqual({ video: 'window:91001:0', audio: null })
      })

      it('refuses a page when nothing was armed: the promise rejects with AbortError', () => {
        expect(refusal(scenario<{ stream: StreamResult }>('seamNotArmed').stream)).toBe(
          'AbortError',
        )
      })

      it('answers a plan once: the second request needs a new plan', () => {
        const data = scenario<{ first: StreamResult; second: StreamResult }>('seamTwice')
        expect(tracksOf(data.first)).toEqual(['video:live'])
        expect(refusal(data.second)).toBe('AbortError')
      })

      it('refuses the request of a plan that was cancelled', () => {
        expect(refusal(scenario<{ stream: StreamResult }>('seamCancelled').stream)).toBe(
          'AbortError',
        )
      })

      it('refuses the request of a plan that nobody used before it expired', () => {
        expect(refusal(scenario<{ stream: StreamResult }>('seamExpired').stream)).toBe('AbortError')
      })

      it('refuses an <iframe> of the app, which would capture the page that embeds it, and keeps the plan for the page', () => {
        const data = scenario<{
          frameUrl: string
          fromIframe: StreamResult
          fromPage: StreamResult
        }>('seamIframe')
        expect(data.frameUrl).toBe('app://keyrec/frame.html')
        expect(refusal(data.fromIframe)).toBe('AbortError')
        expect(tracksOf(data.fromPage)).toEqual(['video:live'])
      })

      it('gives a plan bound to a window to that window only, and keeps it for the right one', () => {
        const data = scenario<{ fromOther: StreamResult; fromBound: StreamResult }>(
          'seamWrongWindow',
        )
        expect(refusal(data.fromOther)).toBe('AbortError')
        expect(tracksOf(data.fromBound)).toEqual(['video:live'])
      })

      it('refuses a page that is not on the origin of the app, and keeps the plan for the app', () => {
        const data = scenario<{ fromForeign: StreamResult; fromApp: StreamResult }>(
          'seamForeignOrigin',
        )
        expect(refusal(data.fromForeign)).toBe('AbortError')
        expect(tracksOf(data.fromApp)).toEqual(['video:live'])
      })

      describe('what it asks Electron for on each machine', () => {
        interface MachineCase {
          name: string
          mode: string
          stream: StreamResult
          requests: SeamRequest[]
        }
        const cases = (): MachineCase[] => scenario<{ cases: MachineCase[] }>('seamMachines').cases

        it.each([
          ['windows', 'source', 'screen:90001:0', 'loopback'],
          ['macos-13', 'source', 'screen:90001:0', 'loopback'],
          // A source on macOS 15 stays with our own picker, and the loopback comes with it.
          ['macos-15', 'source', 'screen:90001:0', 'loopback'],
          // Linux v1: the plan asks for system audio, the machine has none, so no loopback is requested.
          ['linux-x11', 'source', 'screen:90001:0', null],
          // A Wayland session goes through the portal: the first fake screen is "the one the person picked".
          ['linux-wayland', 'portal', 'screen:90001:0', null],
        ])('%s: mode %s, video %s, audio %s', (name, mode, video, audio) => {
          const found = cases().find((item) => item.name === name)
          expect(found?.mode).toBe(mode)
          expect(tracksOf(found?.stream ?? { ok: false, name: 'missing', message: '' })).toEqual([
            'video:live',
          ])
          expect(found?.requests).toHaveLength(1)
          expect(found?.requests[0]?.asked).toEqual({ video, audio })
        })
      })
    })

    describe('the source listing, with the fake sources of the seam', () => {
      interface Lists {
        all: ListSummary
        screens: ListSummary
        names: ListSummary
        wayland: ListSummary
      }

      it('lists two screens and three windows with their ids, kinds and thumbnails inside 148 by 84', () => {
        const { all } = scenario<Lists>('seamList')
        expect(all.picker).toBe('app')
        expect(all.sources.map((source) => `${source.kind} ${source.id}`)).toEqual([
          'screen screen:90001:0',
          'screen screen:90002:0',
          'window window:91001:0',
          'window window:91002:0',
          'window window:91003:0',
        ])
        expect(all.sources.filter((source) => source.hasDisplayId)).toHaveLength(2)
        const sizes = sizesOf(all)
        expect(sizes).toHaveLength(5)
        for (const size of sizes) {
          expect(size.width).toBeGreaterThan(0)
          expect(size.width).toBeLessThanOrEqual(148)
          expect(size.height).toBeGreaterThan(0)
          expect(size.height).toBeLessThanOrEqual(84)
          // A JPEG as a data URL, well under what the contract allows.
          expect(size.bytes).toBeLessThan(49_152)
        }
      })

      it('lists only the kind that was asked for, and no thumbnail when the names come first', () => {
        const { screens, names } = scenario<Lists>('seamList')
        expect(screens.sources.map((source) => source.kind)).toEqual(['screen', 'screen'])
        expect(names.sources).toHaveLength(5)
        expect(sizesOf(names)).toEqual([])
      })

      it('does not list on a Wayland session: the portal has its own picker', () => {
        expect(scenario<Lists>('seamList').wayland).toMatchObject({ picker: 'portal', sources: [] })
      })
    })

    describe.skipIf(!realCapture)(
      'on the real screens and windows of this machine (KEYREC_REAL_CAPTURE=1)',
      () => {
        it('lists the screens, with thumbnails inside the box and the names first when asked', () => {
          const data = scenario<{ all: ListSummary; screens: ListSummary }>('realList')
          expect(data.all.picker).toBe('app')
          expect(
            data.all.sources.filter((source) => source.kind === 'screen').length,
          ).toBeGreaterThan(0)
          for (const size of sizesOf(data.all)) {
            expect(size.width).toBeLessThanOrEqual(148)
            expect(size.height).toBeLessThanOrEqual(84)
          }
          expect(sizesOf(data.screens)).toEqual([])
        })

        it('gives a live video track for a real screen, and on Windows a live loopback track with it', () => {
          const data = scenario<{ mode: string; stream: StreamResult }>('realScreen')
          expect(data.mode).toBe('source')
          expect(data.stream.ok).toBe(true)
          expect(tracksOf(data.stream)).toContain('video:live')
          expect(tracksOf(data.stream, 'later')).toContain('video:live')
          if (run?.output.platform === 'win32') {
            expect(tracksOf(data.stream)).toContain('audio:live')
            expect(tracksOf(data.stream, 'later')).toContain('audio:live')
          } else if (run?.output.platform === 'linux') {
            // Linux v1 has no system audio: none was requested.
            expect(tracksOf(data.stream).filter((track) => track.startsWith('audio'))).toEqual([])
          }
        })

        it('gives a live video track for a real window', () => {
          const data = scenario<{ skipped?: string; stream?: StreamResult }>('realWindow')
          if (data.stream === undefined) return
          expect(data.stream.ok).toBe(true)
          expect(tracksOf(data.stream)).toEqual(['video:live'])
        })

        it('refuses a page when nothing was armed, and an <iframe> of the app even with a plan', () => {
          expect(refusal(scenario<{ stream: StreamResult }>('realNotArmed').stream)).toBe(
            'AbortError',
          )
          const data = scenario<{ fromIframe: StreamResult; fromPage: StreamResult }>('realIframe')
          expect(refusal(data.fromIframe)).toBe('AbortError')
          expect(tracksOf(data.fromPage)).toContain('video:live')
        })
      },
    )
  },
)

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
