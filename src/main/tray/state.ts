import type { RECORDING_STATES } from '../../shared/machine/states'

export type RecordingState = (typeof RECORDING_STATES)[number]

// What the tray icon shows (docs/design/MARCA.md section 3), from the state of the recording
// machine and whether the pop-up is on screen:
//
//   closed        white key, no LED: the app is in the background, the pop-up is hidden
//   open          red key, no LED: the pop-up is shown, at rest
//   recording     red key, LED blinking (1.6 s); steady while paused and with reduced motion
//   transcribing  red key with the loading arc turning in place of the LED (4 frames a second)

export const TRAY_ICON_STATES = ['closed', 'open', 'recording', 'transcribing'] as const
export type TrayIconState = (typeof TRAY_ICON_STATES)[number]

/** The machine states in which something is being recorded (the LED exists only then). */
const RECORDING: ReadonlySet<RecordingState> = new Set([
  'recording',
  'paused',
  'stopping',
  'finalizing',
])

export function trayIconState(state: RecordingState, popupVisible: boolean): TrayIconState {
  if (RECORDING.has(state)) return 'recording'
  // The arc of work: a transcription, and the import of a video and its compact copy (DESIGN_SPEC 5).
  if (state === 'transcribing' || state === 'importing' || state === 'compressing') {
    return 'transcribing'
  }
  return popupVisible ? 'open' : 'closed'
}

/** Which frames an icon state cycles through, and how long each one stays. */
export interface IconAnimation {
  readonly frames: readonly string[]
  /** Milliseconds per frame; 0 for a still icon. */
  readonly frameMs: number
}

/** The LED blinks with a 1.6 s period (duration-pulse): lit and dimmed for 800 ms each. */
export const BLINK_FRAME_MS = 800
/** The loading arc: four quarter turns a second, never faster (plan 04 section 3.2). */
export const SPIN_FRAME_MS = 250

export function iconAnimation(
  icon: TrayIconState,
  options: { readonly paused: boolean; readonly reducedMotion: boolean },
): IconAnimation {
  switch (icon) {
    case 'closed':
      return { frames: ['tray-closed'], frameMs: 0 }
    case 'open':
      return { frames: ['tray-open'], frameMs: 0 }
    case 'recording':
      return options.paused || options.reducedMotion
        ? { frames: ['tray-recording-0'], frameMs: 0 }
        : { frames: ['tray-recording-0', 'tray-recording-1'], frameMs: BLINK_FRAME_MS }
    case 'transcribing':
      return options.reducedMotion
        ? { frames: ['tray-transcribing-0'], frameMs: 0 }
        : {
            frames: [
              'tray-transcribing-0',
              'tray-transcribing-1',
              'tray-transcribing-2',
              'tray-transcribing-3',
            ],
            frameMs: SPIN_FRAME_MS,
          }
  }
}

/** `hh:mm:ss` of a duration, for the elapsed title next to the icon on macOS. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`
}
