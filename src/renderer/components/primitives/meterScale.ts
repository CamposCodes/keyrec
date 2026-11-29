/**
 * The scale of the LevelMeter (UI-04, DESIGN_SPEC 3.3): from a level to lit bars, which bar is
 * green, amber or red, and the timing of the peak-hold tick. Plain functions, no Vue.
 */

/** Bars of the full meter (12) and of the merged meter in the recording pill (8). */
export type MeterBars = 8 | 12

/** Which colour a bar carries when it is lit. */
export type MeterZone = 'low' | 'mid' | 'high'

/** The quietest signal the bars show, in dBFS. Anything below it leaves every bar off. */
export const METER_FLOOR_DBFS = -60

/** The peak-hold tick stays 800 ms (DESIGN_SPEC 3.3), then falls one bar every 100 ms. */
export const PEAK_HOLD_MS = 800
export const PEAK_FALL_MS = 100

function clamp01(value: number): number {
  return Number.isNaN(value) ? 0 : Math.min(1, Math.max(0, value))
}

/**
 * A reading in dBFS (what the capture meter sends: `{ rms, peak }`, 0 is full scale) as a level from
 * 0 to 1, linear in dB between the floor and 0 dBFS. A -20 dBFS tone sits at two thirds of the
 * scale, which is the top of the green bars.
 */
export function dbfsToLevel(dbfs: number, floorDbfs: number = METER_FLOOR_DBFS): number {
  return clamp01((dbfs - floorDbfs) / -floorDbfs)
}

/** How many bars a level lights: 0 for silence, `bars` at full scale. */
export function levelToBars(level: number, bars: MeterBars): number {
  return Math.round(clamp01(level) * bars)
}

/**
 * The colour of a bar (`index` counts from 0). The zones follow the 12-bar spec, bars 1 to 8
 * green, 9 to 11 amber and 12 red, as positions on the scale: green up to two thirds, amber up to
 * 11/12, red above. The 8-bar pill meter then comes out as the prototype draws it: bars 1 to 5
 * green, 6 and 7 amber, 8 red. A bar belongs to the zone of its centre.
 */
export function barZone(index: number, bars: MeterBars): MeterZone {
  const centre = (index + 0.5) / bars
  if (centre >= 11 / 12) return 'high'
  if (centre >= 8 / 12) return 'mid'
  return 'low'
}
