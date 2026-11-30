import type { Page } from '@playwright/test'
import { join } from 'node:path'
import { LevelWindow, type LevelReading } from '../../../src/capture-renderer/audio/meter-core'
import { repoRoot } from './build'

// The fake camera and microphone of a test run (TEST-03, docs/plan/05-test-strategy.md section 5.3),
// and what a test needs to read them back.
//
// How the devices get there. The app does it itself in a test run: src/main/testing/early.ts, in the
// `init` phase of the app and before Chromium reads its switches, appends
//   --use-fake-device-for-media-stream
//   --use-file-for-fake-audio-capture=tests/fixtures/media/tone-1k-minus20dbfs-48k.wav
//   --use-file-for-fake-video-capture=tests/fixtures/media/bars-640x360-30.y4m
// (`testConfig.media` names other files, or `media: false` leaves the real devices). It never adds
// --use-fake-ui-for-media-stream: that switch answers the permission prompt for the page, which would
// hide the app's own permission policy (src/main/security/permissions.ts) from the test
// (docs/plan/CHANGE-REQUESTS.md, "From ARCH-10"). A page that asks for the microphone is let through
// by that policy, because it is the app's own origin, and not by the harness.
//
// The two files. The tone is committed. The bars video is 31 MB, so it is generated on demand:
// global-setup.ts has it written before the first test (the command of scripts/test-fixtures/gen-media.mjs,
// which is `ensureFixtures`), and an app that started with the video missing would get Chromium's own
// pattern (a green screen with a moving ball) without a word.

/** The fake microphone: 10 s of a 1 kHz sine at -20 dBFS, 48 kHz mono, played in a loop. */
export const FAKE_MIC_FILE = join(
  repoRoot,
  'tests',
  'fixtures',
  'media',
  'tone-1k-minus20dbfs-48k.wav',
)
/** The level of the fake microphone, as the meter reads it (sine-calibrated RMS and peak). */
export const FAKE_MIC_DBFS = -20

/** The fake camera and screen: 3 s of 75% colour bars with a frame counter, 640x360 at 30 fps. */
export const FAKE_VIDEO_FILE = join(repoRoot, 'tests', 'fixtures', 'media', 'bars-640x360-30.y4m')
export const FAKE_VIDEO_SIZE = { width: 640, height: 360 } as const

/** The eight bars of the fake video from left to right, as 8-bit RGB: white, yellow, cyan, green... */
export const FAKE_VIDEO_BARS: readonly (readonly [number, number, number])[] = [
  [191, 191, 191],
  [191, 191, 0],
  [0, 191, 191],
  [0, 191, 0],
  [191, 0, 191],
  [191, 0, 0],
  [0, 0, 191],
  [0, 0, 0],
]

export interface MicReading {
  readonly sampleRate: number
  /** One reading for every window of samples that was captured, in dBFS. */
  readonly readings: readonly LevelReading[]
}

/**
 * Opens the microphone in `page` (the fake one, in a test run), takes `windows` stretches of its
 * signal and measures each the way the app's meter does (src/capture-renderer/audio/meter-core.ts:
 * sine-calibrated RMS, so that a sine at -20 dBFS reads -20, and the largest sample as the peak).
 *
 * The stretches come from an AnalyserNode, which a page can make on its own: the meter's
 * AudioWorklet is a file of the capture window and is not in a page of the pop-up. The processing
 * that Chromium puts on a microphone by default (echo cancellation, noise suppression, automatic
 * gain) is off, as the capture code switches it off too: it would change the level of a steady tone.
 */
export async function measureMic(
  page: Page,
  options: { windows?: number } = {},
): Promise<MicReading> {
  const { windows = 6 } = options
  const capture = await page.evaluate(async (count) => {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
      },
    })
    const context = new AudioContext()
    try {
      if (context.state !== 'running') await context.resume()
      const analyser = context.createAnalyser()
      analyser.fftSize = 2048
      context.createMediaStreamSource(stream).connect(analyser)
      const samples = new Float32Array(analyser.fftSize)
      const taken: number[][] = []
      // The first stretch of a new stream can still be silent: let the device fill the buffers.
      await new Promise((resolve) => setTimeout(resolve, 400))
      for (let index = 0; index < count; index += 1) {
        await new Promise((resolve) => setTimeout(resolve, 120))
        analyser.getFloatTimeDomainData(samples)
        taken.push(Array.from(samples))
      }
      return { sampleRate: context.sampleRate, windows: taken }
    } finally {
      for (const track of stream.getTracks()) track.stop()
      await context.close()
    }
  }, windows)

  const readings = capture.windows.map((samples) => {
    const reading = new LevelWindow(samples.length).push([Float32Array.from(samples)])
    if (reading === undefined) throw new Error('a window of samples gave no reading')
    return reading
  })
  return { sampleRate: capture.sampleRate, readings }
}

/**
 * Opens the camera in `page` (the fake one: the bars video) and reads the colour of the middle of
 * each of the eight bars from one frame, as 8-bit RGB. Compare with `FAKE_VIDEO_BARS`, allowing a few
 * steps for the YUV to RGB conversion.
 */
export async function sampleCameraBars(page: Page): Promise<number[][]> {
  return page.evaluate(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 640, height: 360 },
    })
    try {
      const video = document.createElement('video')
      video.muted = true
      video.srcObject = stream
      await video.play()
      // A frame has been decoded when the callback runs.
      await new Promise<void>((resolve) => {
        video.requestVideoFrameCallback(() => {
          resolve()
        })
      })
      const canvas = document.createElement('canvas')
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (context === null) throw new Error('no 2d canvas')
      context.drawImage(video, 0, 0)
      const row = Math.round(canvas.height / 4)
      const colors: number[][] = []
      for (let bar = 0; bar < 8; bar += 1) {
        const column = Math.round(((bar + 0.5) * canvas.width) / 8)
        const { data } = context.getImageData(column, row, 1, 1)
        colors.push([data[0] ?? -1, data[1] ?? -1, data[2] ?? -1])
      }
      return colors
    } finally {
      for (const track of stream.getTracks()) track.stop()
    }
  })
}
