import type { VideoQuality } from '../shared/capture/vocabulary'
import { CaptureError } from './errors'

// Codec negotiation (docs/plan/02 section 1): WebM, VP9 when the browser can encode it and VP8 when
// not, and Opus for the sound. H.264 is left out on purpose: the plan allows it only where hardware
// encoding is confirmed, and a page cannot tell. A track that has no video is Opus alone.
//
// Two recorders exist at most. `video` is the screen with the mixed audio when there is any (the
// recording the person watches), and `audio` is the audio-only sidecar of the mix, which
// transcription reads while the video is still being finished (docs/plan/02 section 5).

const VIDEO_WITH_AUDIO = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus'] as const
const VIDEO_ONLY = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8'] as const
const AUDIO_ONLY = ['audio/webm;codecs=opus'] as const

export interface MimeTypePlan {
  readonly video?: string
  readonly audio?: string
}

export interface WhatIsRecorded {
  /** There is a screen or window to record. */
  readonly video: boolean
  /** There is sound to record: the microphone, the system audio, or both mixed. */
  readonly audio: boolean
}

function firstSupported(
  candidates: readonly string[],
  isTypeSupported: (mimeType: string) => boolean,
): string | undefined {
  return candidates.find((mimeType) => isTypeSupported(mimeType))
}

/**
 * The mime type of each recorder that is needed. Throws `CAP_E_ENCODER` when this browser cannot
 * encode a track that is needed, which Chromium never does for these (an Electron build that was
 * made without them would).
 */
export function negotiateMimeTypes(
  needed: WhatIsRecorded,
  isTypeSupported: (mimeType: string) => boolean,
): MimeTypePlan {
  const plan: { video?: string; audio?: string } = {}
  if (needed.video) {
    const video = firstSupported(needed.audio ? VIDEO_WITH_AUDIO : VIDEO_ONLY, isTypeSupported)
    if (video === undefined) {
      throw new CaptureError(
        'CAP_E_ENCODER',
        'This browser cannot record video as WebM (VP9 or VP8)',
      )
    }
    plan.video = video
  }
  if (needed.audio) {
    const audio = firstSupported(AUDIO_ONLY, isTypeSupported)
    if (audio === undefined) {
      throw new CaptureError('CAP_E_ENCODER', 'This browser cannot record audio as WebM (Opus)')
    }
    plan.audio = audio
  }
  return plan
}

/** Opus at 128 kbit/s, for both recorders (docs/plan/02 section 1). */
export const AUDIO_BITS_PER_SECOND = 128_000

const MIN_VIDEO_BITS_PER_SECOND = 1_000_000
const MAX_VIDEO_BITS_PER_SECOND = 8_000_000

/** Bits per pixel and frame that a screen needs: text and flat colours compress very well. */
const VIDEO_BITS_PER_PIXEL = 0.04

/** The share of that figure that each Quality of Settings gets. `high` is all of it. */
export const QUALITY_FACTORS: Readonly<Record<VideoQuality, number>> = {
  high: 1,
  medium: 0.6,
  low: 0.35,
}

/**
 * The target bit rate of the video, from the size and the rate of the screen. A fixed number would
 * starve a 4K screen and waste disk on a small window. 1920x1080 at 30 fps comes to 2.5 Mbit/s, and
 * the range keeps a tiny window sharp and a huge screen from filling the disk. When the browser did
 * not say how big the screen is, the lower end is used. These are first figures: how they look on
 * real screens is for the capture matrix (CAP-14) to judge.
 */
export function videoBitsPerSecond(
  width: number | undefined,
  height: number | undefined,
  frameRate: number | undefined,
  quality: VideoQuality = 'high',
): number {
  if (width === undefined || height === undefined || frameRate === undefined) {
    return MIN_VIDEO_BITS_PER_SECOND
  }
  const wanted = Math.round(
    width * height * frameRate * VIDEO_BITS_PER_PIXEL * QUALITY_FACTORS[quality],
  )
  return Math.min(MAX_VIDEO_BITS_PER_SECOND, Math.max(MIN_VIDEO_BITS_PER_SECOND, wanted))
}
