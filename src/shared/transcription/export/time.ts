// Times of the exporters (TRX-08). Every position of a transcript is a whole number of
// milliseconds, and each format writes it its own way: SRT with a comma (`00:01:02,345`), VTT with
// a point (`00:01:02.345`), and the text and Markdown exports as the clock of the Done view, which
// shows the hours only once there is one (`01:02`, and `01:02:03` from an hour on, the same rule as
// the recording timer of docs/design/DESIGN_SPEC.md 3.2). Digits and separators are the same in
// every language, so nothing here depends on the locale.

const HOUR = 3_600_000
const MINUTE = 60_000
const SECOND = 1000

/** A whole, non-negative number of milliseconds; anything that is not a finite number is 0. */
function wholeMs(milliseconds: number): number {
  return Number.isFinite(milliseconds) ? Math.max(0, Math.round(milliseconds)) : 0
}

const pad = (value: number, width = 2): string => String(value).padStart(width, '0')

interface ClockParts {
  hours: number
  minutes: number
  seconds: number
  millis: number
}

function clockParts(milliseconds: number): ClockParts {
  const total = wholeMs(milliseconds)
  return {
    hours: Math.floor(total / HOUR),
    minutes: Math.floor(total / MINUTE) % 60,
    seconds: Math.floor(total / SECOND) % 60,
    millis: total % SECOND,
  }
}

function stamp(milliseconds: number, separator: ',' | '.'): string {
  const { hours, minutes, seconds, millis } = clockParts(milliseconds)
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}${separator}${pad(millis, 3)}`
}

/** `HH:MM:SS,mmm`, the timestamp of an SRT cue. The hours grow past two digits after 99 h. */
export function formatSrtTime(milliseconds: number): string {
  return stamp(milliseconds, ',')
}

/** `HH:MM:SS.mmm`, the timestamp of a WebVTT cue. */
export function formatVttTime(milliseconds: number): string {
  return stamp(milliseconds, '.')
}

/**
 * `MM:SS` below an hour and `HH:MM:SS` from an hour on, the seconds rounded down: the `[mm:ss]` of
 * the text and Markdown exports.
 */
export function formatClock(milliseconds: number): string {
  const { hours, minutes, seconds } = clockParts(milliseconds)
  return hours > 0
    ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`
}

/** `HH:MM:SS`, always with the hours: the duration in the front matter of the Markdown export. */
export function formatDuration(milliseconds: number): string {
  const { hours, minutes, seconds } = clockParts(milliseconds)
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
}
