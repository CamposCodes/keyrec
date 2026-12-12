// Numbers, sizes, durations and dates for a locale, built on `Intl` (docs/plan/04 section 5.5).
// The same functions serve the renderer, the main process (tray, dialogs) and tests, so a size or a
// date reads the same everywhere. Plain TypeScript, no Electron or Vue.

import type { Locale } from './locales.ts'

export interface Formatter {
  readonly locale: Locale
  /** `1842` is `1,842` in English and `1.842` in Portuguese. */
  number(value: number, options?: Intl.NumberFormatOptions): string
  /** A fraction as a whole percent: `0.64` is `64%`. */
  percent(fraction: number): string
  /**
   * A file size. Steps of 1024 with the unit names Windows and Linux show, so the whisper models
   * read as in the design (`75 MB`, `1.5 GB`): one decimal below 10, none from 10 up.
   * `{ up: true }` rounds up, never under the size: a model of 74.1 MB reads `75 MB` and one of
   * 141.1 MB `142 MB`, as the design draws them (DESIGN_SPEC 4.8, 4.9); a size that must fit says so.
   */
  bytes(bytes: number, options?: { readonly up?: boolean }): string
  /** A duration as a clock, `12:47` or `1:02:03`. Digits and colons are the same in every locale. */
  clock(milliseconds: number): string
  /** A duration or position as `hh:mm:ss`, `00:01:23`: the timer and the transcript timestamps. */
  timestamp(milliseconds: number): string
  /** A date, medium style unless `options` say otherwise. Local time zone by default. */
  date(value: Date | number, options?: Intl.DateTimeFormatOptions): string
  /** A date and a time, medium date and short time unless `options` say otherwise. */
  dateTime(value: Date | number, options?: Intl.DateTimeFormatOptions): string
  /** How long ago, or how far ahead, `value` is from `now`: `2 minutes ago`, `yesterday`. */
  relativeTime(value: Date | number, now?: Date | number): string
  /** A language's name in this locale, from its code: `pt` is `Portuguese` or `português`. */
  languageName(code: string): string
}

function memoize<T>(cache: Map<string, T>, key: string, create: () => T): T {
  let value = cache.get(key)
  if (value === undefined) {
    value = create()
    cache.set(key, value)
  }
  return value
}

const numberFormats = new Map<string, Intl.NumberFormat>()
const dateFormats = new Map<string, Intl.DateTimeFormat>()
const relativeFormats = new Map<string, Intl.RelativeTimeFormat>()
const displayNames = new Map<string, Intl.DisplayNames>()
const formatters = new Map<string, Formatter>()

function numberFormat(locale: Locale, options?: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale}|${JSON.stringify(options ?? null)}`
  return memoize(numberFormats, key, () => new Intl.NumberFormat(locale, options))
}

function dateFormat(locale: Locale, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`
  return memoize(dateFormats, key, () => new Intl.DateTimeFormat(locale, options))
}

function relativeFormat(locale: Locale): Intl.RelativeTimeFormat {
  return memoize(
    relativeFormats,
    locale,
    () => new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }),
  )
}

const BYTE_UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'] as const

function formatBytes(locale: Locale, bytes: number, up = false): string {
  let value = Number.isFinite(bytes) ? Math.max(0, bytes) : 0
  let unit = 0
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024
    unit += 1
  }
  let digits = unit === 0 || value >= 10 ? 0 : 1
  if (up) {
    const step = 10 ** digits
    value = Math.ceil(value * step - 1e-9) / step
  }
  // 1023.6 KB would print as "1,024 KB": show 1 MB instead.
  if (unit < BYTE_UNITS.length - 1 && Number(value.toFixed(digits)) >= 1024) {
    value /= 1024
    unit += 1
    digits = 1
  }
  return numberFormat(locale, {
    style: 'unit',
    unit: BYTE_UNITS[unit] ?? 'byte',
    unitDisplay: 'short',
    maximumFractionDigits: digits,
  }).format(value)
}

const pad = (value: number): string => String(value).padStart(2, '0')

function wholeSeconds(milliseconds: number): number {
  return Number.isFinite(milliseconds) ? Math.max(0, Math.floor(milliseconds / 1000)) : 0
}

function formatClock(milliseconds: number): string {
  const total = wholeSeconds(milliseconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  return hours > 0
    ? `${String(hours)}:${pad(minutes)}:${pad(seconds)}`
    : `${String(minutes)}:${pad(seconds)}`
}

function formatTimestamp(milliseconds: number): string {
  const total = wholeSeconds(milliseconds)
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`
}

const toMilliseconds = (value: Date | number): number =>
  value instanceof Date ? value.getTime() : value

const SECOND = 1
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const MONTH = 30 * DAY
const YEAR = 365 * DAY

function formatRelativeTime(locale: Locale, value: Date | number, now: Date | number): string {
  const target = toMilliseconds(value)
  const reference = toMilliseconds(now)
  if (!Number.isFinite(target) || !Number.isFinite(reference)) return ''
  const seconds = Math.round((target - reference) / 1000)
  const distance = Math.abs(seconds)
  let amount: number
  let unit: Intl.RelativeTimeFormatUnit
  if (distance < MINUTE) {
    amount = seconds
    unit = 'second'
  } else if (distance < HOUR) {
    amount = Math.round(seconds / MINUTE)
    unit = 'minute'
  } else if (distance < DAY) {
    amount = Math.round(seconds / HOUR)
    unit = 'hour'
  } else if (distance < MONTH) {
    amount = Math.round(seconds / DAY)
    unit = 'day'
  } else if (distance < YEAR) {
    amount = Math.round(seconds / MONTH)
    unit = 'month'
  } else {
    amount = Math.round(seconds / YEAR)
    unit = 'year'
  }
  // `-0` would read as "0 seconds ago" instead of "now".
  return relativeFormat(locale).format(amount === 0 ? 0 : amount, unit)
}

function formatDate(
  locale: Locale,
  value: Date | number,
  options: Intl.DateTimeFormatOptions,
): string {
  // A broken date in the library must not take a whole list down with a RangeError.
  return Number.isFinite(toMilliseconds(value)) ? dateFormat(locale, options).format(value) : ''
}

function formatLanguageName(locale: Locale, code: string): string {
  const names = memoize(
    displayNames,
    locale,
    () => new Intl.DisplayNames(locale, { type: 'language' }),
  )
  try {
    return names.of(code) ?? code
  } catch {
    // A code that is not a well-formed language tag throws a RangeError.
    return code
  }
}

/** The formatter for a locale. Formatters and the `Intl` objects behind them are cached. */
export function createFormatter(locale: Locale): Formatter {
  return memoize(formatters, locale, () => ({
    locale,
    number: (value, options) => numberFormat(locale, options).format(value),
    percent: (fraction) =>
      numberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(fraction),
    bytes: (bytes, options) => formatBytes(locale, bytes, options?.up === true),
    clock: formatClock,
    timestamp: formatTimestamp,
    date: (value, options) => formatDate(locale, value, options ?? { dateStyle: 'medium' }),
    dateTime: (value, options) =>
      formatDate(locale, value, options ?? { dateStyle: 'medium', timeStyle: 'short' }),
    relativeTime: (value, now = Date.now()) => formatRelativeTime(locale, value, now),
    languageName: (code) => formatLanguageName(locale, code),
  }))
}
