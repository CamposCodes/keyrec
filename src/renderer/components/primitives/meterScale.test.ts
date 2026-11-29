import { describe, expect, it } from 'vitest'
import {
  METER_FLOOR_DBFS,
  PEAK_FALL_MS,
  PEAK_HOLD_MS,
  barZone,
  dbfsToLevel,
  levelToBars,
  type MeterBars,
  type MeterZone,
} from './meterScale'

const zonesOf = (bars: MeterBars): MeterZone[] =>
  Array.from({ length: bars }, (_, index) => barZone(index, bars))

const runs = (zones: readonly MeterZone[]): string =>
  ['low', 'mid', 'high']
    .map((zone) => `${zone} ${String(zones.filter((z) => z === zone).length)}`)
    .join(', ')

describe('dbfsToLevel', () => {
  it('maps the floor to 0 and full scale to 1, linear in dB between', () => {
    expect(METER_FLOOR_DBFS).toBe(-60)
    expect(dbfsToLevel(-60)).toBe(0)
    expect(dbfsToLevel(-30)).toBe(0.5)
    expect(dbfsToLevel(0)).toBe(1)
  })

  it('puts the -20 dBFS tone of the test fixtures at two thirds: 8 of 12 bars, the top of the green', () => {
    expect(dbfsToLevel(-20)).toBeCloseTo(2 / 3, 10)
    expect(levelToBars(dbfsToLevel(-20), 12)).toBe(8)
  })

  it('holds readings outside the scale to it, and unknown readings to silence', () => {
    expect(dbfsToLevel(-100)).toBe(0)
    expect(dbfsToLevel(-Infinity)).toBe(0)
    expect(dbfsToLevel(6)).toBe(1)
    expect(dbfsToLevel(Infinity)).toBe(1)
    expect(dbfsToLevel(Number.NaN)).toBe(0)
  })

  it('takes another floor', () => {
    expect(dbfsToLevel(-20, -40)).toBe(0.5)
    expect(dbfsToLevel(-45, -40)).toBe(0)
  })
})

describe('levelToBars', () => {
  it('lights none for silence and all of them at full scale', () => {
    expect(levelToBars(0, 12)).toBe(0)
    expect(levelToBars(1, 12)).toBe(12)
    expect(levelToBars(0, 8)).toBe(0)
    expect(levelToBars(1, 8)).toBe(8)
  })

  it('rounds to the nearest bar', () => {
    expect(levelToBars(0.04, 12)).toBe(0) // 0.48 of a bar
    expect(levelToBars(0.05, 12)).toBe(1) // 0.6 of a bar
    expect(levelToBars(0.5, 12)).toBe(6)
    expect(levelToBars(0.5, 8)).toBe(4)
    expect(levelToBars(0.93, 12)).toBe(11)
    expect(levelToBars(0.95, 12)).toBe(11)
    expect(levelToBars(0.96, 12)).toBe(12)
  })

  it('holds levels outside 0..1 to the scale, and NaN to silence', () => {
    expect(levelToBars(-3, 12)).toBe(0)
    expect(levelToBars(7, 12)).toBe(12)
    expect(levelToBars(Number.NaN, 12)).toBe(0)
  })
})

describe('barZone', () => {
  it('colours the 12 bars as the spec says: 1-8 green, 9-11 amber, 12 red', () => {
    expect(zonesOf(12)).toEqual([
      ...Array<MeterZone>(8).fill('low'),
      ...Array<MeterZone>(3).fill('mid'),
      'high',
    ])
  })

  it('colours the 8 bars of the pill as the prototype does: 1-5 green, 6-7 amber, 8 red', () => {
    expect(zonesOf(8)).toEqual([
      ...Array<MeterZone>(5).fill('low'),
      ...Array<MeterZone>(2).fill('mid'),
      'high',
    ])
    expect(runs(zonesOf(8))).toBe('low 5, mid 2, high 1')
  })

  it('never turns green again above an amber bar (the zones only go up)', () => {
    const rank = { low: 0, mid: 1, high: 2 } as const
    for (const bars of [8, 12] as const) {
      const ranks = zonesOf(bars).map((zone) => rank[zone])
      expect(ranks).toEqual([...ranks].sort((a, b) => a - b))
    }
  })
})

describe('the peak-hold timing', () => {
  it('holds the tick for 800 ms (DESIGN_SPEC 3.3) and then lets it fall every 100 ms', () => {
    expect(PEAK_HOLD_MS).toBe(800)
    expect(PEAK_FALL_MS).toBe(100)
  })
})
