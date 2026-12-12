import { describe, expect, it } from 'vitest'
import { createFormatter } from './format.ts'

const KiB = 1024
const MiB = 1024 * KiB
const GiB = 1024 * MiB

// ICU versions differ in the kind of space they put in a time ("9:41 PM"), so compare with one.
const plain = (text: string): string => text.replaceAll(/\s+/g, ' ')

const en = createFormatter('en')
const pt = createFormatter('pt-BR')

describe('createFormatter', () => {
  it('returns the same formatter for the same locale', () => {
    expect(createFormatter('en')).toBe(en)
    expect(en.locale).toBe('en')
    expect(pt.locale).toBe('pt-BR')
  })
})

describe('number and percent', () => {
  it('groups and separates digits the way the locale does', () => {
    expect(en.number(1842)).toBe('1,842')
    expect(pt.number(1842)).toBe('1.842')
    expect(en.number(1.5)).toBe('1.5')
    expect(pt.number(1.5)).toBe('1,5')
  })

  it('takes Intl options', () => {
    expect(en.number(0.5, { style: 'percent' })).toBe('50%')
    expect(pt.number(3.14159, { maximumFractionDigits: 2 })).toBe('3,14')
  })

  it('prints a fraction as a whole percent', () => {
    expect(en.percent(0.64)).toBe('64%')
    expect(pt.percent(0.64)).toBe('64%')
    expect(en.percent(0.644)).toBe('64%')
    expect(en.percent(1)).toBe('100%')
  })
})

describe('bytes', () => {
  it('uses one decimal below 10 and none from 10, with the locale decimal mark', () => {
    expect(en.bytes(75 * MiB)).toBe('75 MB')
    expect(en.bytes(142 * MiB)).toBe('142 MB')
    expect(en.bytes(466 * MiB)).toBe('466 MB')
    expect(en.bytes(1.5 * GiB)).toBe('1.5 GB')
    expect(pt.bytes(1.5 * GiB)).toBe('1,5 GB')
    expect(en.bytes(2.9 * GiB)).toBe('2.9 GB')
    expect(en.bytes(9.96 * MiB)).toBe('10 MB')
  })

  it('rounds a model size up when asked, as the design draws it (75, 142 and 466 MB)', () => {
    expect(en.bytes(77_691_713)).toBe('74 MB')
    expect(en.bytes(77_691_713, { up: true })).toBe('75 MB')
    expect(en.bytes(147_951_465, { up: true })).toBe('142 MB')
    expect(en.bytes(487_601_967, { up: true })).toBe('466 MB')
    expect(en.bytes(142 * MiB, { up: true })).toBe('142 MB')
    expect(en.bytes(1.46 * GiB, { up: true })).toBe('1.5 GB')
    expect(pt.bytes(2.81 * GiB, { up: true })).toBe('2,9 GB')
    expect(en.bytes(1023.2 * MiB, { up: true })).toBe('1 GB')
  })

  it('steps up by 1024', () => {
    expect(en.bytes(1023)).toContain('1,023')
    expect(en.bytes(KiB)).toBe('1 kB')
    expect(en.bytes(1536)).toBe('1.5 kB')
    expect(en.bytes(MiB)).toBe('1 MB')
    expect(en.bytes(GiB)).toBe('1 GB')
    expect(en.bytes(1024 * GiB)).toBe('1 TB')
    expect(en.bytes(5000 * 1024 * GiB)).toContain('5,000')
  })

  it('does not print 1,024 of a unit at a rounding boundary', () => {
    expect(en.bytes(1023.6 * KiB)).toBe('1 MB')
    expect(en.bytes(1023.6 * MiB)).toBe('1 GB')
  })

  it('treats a size that makes no sense as zero', () => {
    expect(en.bytes(0)).toMatch(/^0 /)
    expect(en.bytes(-5)).toMatch(/^0 /)
    expect(en.bytes(Number.NaN)).toMatch(/^0 /)
    expect(en.bytes(Number.POSITIVE_INFINITY)).toMatch(/^0 /)
  })
})

describe('clock and timestamp', () => {
  it('prints a clock without leading zeros for hours or minutes', () => {
    expect(en.clock(0)).toBe('0:00')
    expect(en.clock(38_000)).toBe('0:38')
    expect(en.clock(767_000)).toBe('12:47')
    expect(en.clock(3_723_000)).toBe('1:02:03')
    expect(en.clock(36_000_000)).toBe('10:00:00')
  })

  it('prints a timestamp as hh:mm:ss', () => {
    expect(en.timestamp(0)).toBe('00:00:00')
    expect(en.timestamp(83_000)).toBe('00:01:23')
    expect(en.timestamp(3_723_000)).toBe('01:02:03')
  })

  it('drops the fraction of a second and clamps what makes no sense', () => {
    expect(en.clock(59_999)).toBe('0:59')
    expect(en.timestamp(1_999)).toBe('00:00:01')
    expect(en.clock(-1000)).toBe('0:00')
    expect(en.timestamp(Number.NaN)).toBe('00:00:00')
  })

  it('reads the same in every locale', () => {
    expect(pt.clock(767_000)).toBe(en.clock(767_000))
    expect(pt.timestamp(83_000)).toBe(en.timestamp(83_000))
  })
})

describe('date and dateTime', () => {
  const moment = new Date(Date.UTC(2026, 10, 27, 21, 41, 5))

  it('prints a medium date in the locale', () => {
    expect(en.date(moment, { dateStyle: 'medium', timeZone: 'UTC' })).toBe('Nov 27, 2026')
    expect(plain(pt.date(moment, { dateStyle: 'medium', timeZone: 'UTC' }))).toMatch(
      /^27 de nov\.? de 2026$/,
    )
  })

  it('prints a date and a short time, in the locale clock', () => {
    const options = { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' } as const
    expect(plain(en.dateTime(moment, options))).toMatch(/^Nov 27, 2026,? 9:41 PM$/)
    expect(plain(pt.dateTime(moment, options))).toMatch(/^27 de nov\.? de 2026,? 21:41$/)
  })

  it('accepts a timestamp in milliseconds and has a default style', () => {
    expect(en.dateTime(moment.getTime())).toContain('2026')
    expect(en.date(moment.getTime())).toContain('2026')
  })

  it('prints nothing for an invalid date instead of throwing', () => {
    expect(en.date(Number.NaN)).toBe('')
    expect(en.dateTime(new Date('nope'))).toBe('')
  })
})

describe('relativeTime', () => {
  const now = Date.UTC(2026, 10, 27, 12, 0, 0)
  const at = (seconds: number): number => now + seconds * 1000

  it('reads in English', () => {
    expect(en.relativeTime(now, now)).toBe('now')
    expect(en.relativeTime(at(-30), now)).toBe('30 seconds ago')
    expect(en.relativeTime(at(-300), now)).toBe('5 minutes ago')
    expect(en.relativeTime(at(120), now)).toBe('in 2 minutes')
    expect(en.relativeTime(at(-3 * 3600), now)).toBe('3 hours ago')
    expect(en.relativeTime(at(-86_400), now)).toBe('yesterday')
    expect(en.relativeTime(at(-3 * 86_400), now)).toBe('3 days ago')
    expect(en.relativeTime(at(-45 * 86_400), now)).toBe('last month')
    expect(en.relativeTime(at(-400 * 86_400), now)).toBe('last year')
  })

  it('reads in Portuguese', () => {
    expect(pt.relativeTime(now, now)).toBe('agora')
    expect(pt.relativeTime(at(-300), now)).toBe('há 5 minutos')
    expect(pt.relativeTime(at(120), now)).toBe('em 2 minutos')
    expect(pt.relativeTime(at(-86_400), now)).toBe('ontem')
  })

  it('takes Date objects, and defaults `now` to the clock', () => {
    expect(en.relativeTime(new Date(at(-300)), new Date(now))).toBe('5 minutes ago')
    expect(en.relativeTime(Date.now())).toBe('now')
  })

  it('prints nothing for an invalid date', () => {
    expect(en.relativeTime(Number.NaN, now)).toBe('')
  })
})

describe('languageName', () => {
  it('names a language in the locale', () => {
    expect(en.languageName('pt')).toBe('Portuguese')
    expect(pt.languageName('pt')).toBe('português')
    expect(en.languageName('en')).toBe('English')
    expect(pt.languageName('en')).toBe('inglês')
  })

  it('gives back a code it cannot name', () => {
    expect(en.languageName('not a code!')).toBe('not a code!')
  })
})
