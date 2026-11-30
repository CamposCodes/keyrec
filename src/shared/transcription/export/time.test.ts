import { describe, expect, it } from 'vitest'
import { formatClock, formatDuration, formatSrtTime, formatVttTime } from './time'

// The four ways the exporters write a position in time (TRX-08).

describe('formatSrtTime and formatVttTime', () => {
  it.each([
    [0, '00:00:00,000'],
    [1, '00:00:00,001'],
    [999, '00:00:00,999'],
    [1000, '00:00:01,000'],
    [62_345, '00:01:02,345'],
    [3_599_999, '00:59:59,999'],
    [3_600_000, '01:00:00,000'],
    [45_296_789, '12:34:56,789'],
    [359_999_999, '99:59:59,999'],
  ])('writes %i ms as %s in SRT and with a point in WebVTT', (milliseconds, srt) => {
    expect(formatSrtTime(milliseconds)).toBe(srt)
    expect(formatVttTime(milliseconds)).toBe(srt.replace(',', '.'))
  })

  it('lets the hours grow past two digits instead of wrapping', () => {
    expect(formatSrtTime(360_000_000)).toBe('100:00:00,000')
    expect(formatVttTime(3_600_000_000)).toBe('1000:00:00.000')
  })

  it('rounds a fraction of a millisecond, and takes a negative or a non-number as 0', () => {
    expect(formatSrtTime(1.4)).toBe('00:00:00,001')
    expect(formatSrtTime(1.6)).toBe('00:00:00,002')
    expect(formatSrtTime(-5)).toBe('00:00:00,000')
    expect(formatSrtTime(Number.NaN)).toBe('00:00:00,000')
    expect(formatVttTime(Number.POSITIVE_INFINITY)).toBe('00:00:00.000')
  })
})

describe('formatClock', () => {
  it.each([
    [0, '00:00'],
    [999, '00:00'],
    [1000, '00:01'],
    [59_999, '00:59'],
    [60_000, '01:00'],
    [754_000, '12:34'],
    [3_599_999, '59:59'],
  ])('writes %i ms as %s: no hours below an hour, and the seconds rounded down', (ms, clock) => {
    expect(formatClock(ms)).toBe(clock)
  })

  it.each([
    [3_600_000, '01:00:00'],
    [3_723_000, '01:02:03'],
    [36_000_000, '10:00:00'],
    [360_000_000, '100:00:00'],
  ])('writes %i ms as %s: the hours show from one hour on', (ms, clock) => {
    expect(formatClock(ms)).toBe(clock)
  })
})

describe('formatDuration', () => {
  it.each([
    [0, '00:00:00'],
    [754_000, '00:12:34'],
    [3_661_999, '01:01:01'],
  ])('writes %i ms as %s, hours always there', (ms, duration) => {
    expect(formatDuration(ms)).toBe(duration)
  })
})
