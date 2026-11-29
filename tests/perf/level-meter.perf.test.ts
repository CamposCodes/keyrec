// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'
import { defineComponent, h, nextTick } from 'vue'
import LevelMeter from '../../src/renderer/components/primitives/LevelMeter.vue'

// The frame budget of the LevelMeter (UI-04): "Meter at 30 fps without jank".
//
// At 30 fps a frame is 33.3 ms. The capture meter sends at most 20 readings a second (CAP-04) and
// the screens that show one hold at most three meters: the two 12-bar meters of Idle and Sources, or
// the 8-bar meter of the pill. This drives three meters at once with a new reading each, 300 frames
// (ten seconds at 30 fps), one after the other as fast as they go, and times what one frame costs
// the main thread: the parent renders, the meters render, and the DOM is patched. That is the part
// of a frame that a component can add; painting a few 3 px bars comes on top and is measured in
// Chromium (see the report of the task).
//
// The signal is the worst case for the component: every reading is new and lights a different
// number of bars, and it jumps instead of drifting. jsdom's DOM is slower than Chromium's, so the
// numbers here are an upper bound.
//
// Not part of `npm test`: run it with `npx vitest run --config tests/perf/vitest.config.mjs`.

const FPS = 30
const FRAME_BUDGET_MS = 1000 / FPS
const FRAMES = 300
const WARM_UP_FRAMES = 30

// Two limits. The typical update (the median) may use an eighth of a frame, which leaves the rest
// of the 33 ms for painting, the page around the meters and everything else the window does. The
// 95th percentile has to fit in one whole frame, so that fewer than one update in twenty can drop a
// frame. A tighter p95 limit fails on a loaded runner: the first run after a cold start, a garbage
// collection or another process on the machine each put one slow frame in the tail. The maximum is
// logged and not asserted for the same reason.
const MEDIAN_LIMIT_MS = FRAME_BUDGET_MS / 8
const P95_LIMIT_MS = FRAME_BUDGET_MS

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: { primitives: { levelMeter: { label: 'Audio level', muted: 'Muted' } } } },
})

/** A small deterministic generator: the same readings on every run and every machine. */
function lcg(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x1_0000_0000
  }
}

const Screen = defineComponent({
  props: {
    mic: { type: Number, default: 0 },
    system: { type: Number, default: 0 },
    pill: { type: Number, default: 0 },
  },
  render() {
    return h('div', [
      h(LevelMeter, { level: this.mic, label: 'Microphone level' }),
      h(LevelMeter, { level: this.system, label: 'System audio level' }),
      h(LevelMeter, { level: this.pill, bars: 8, label: 'Audio level' }),
    ])
  },
})

function percentile(sorted: readonly number[], fraction: number): number {
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)
  return sorted[index] ?? Number.NaN
}

describe('LevelMeter frame budget', () => {
  it(`updates three meters well inside a ${String(FPS)} fps frame: median under an eighth, p95 under one`, async () => {
    const random = lcg(20261128)
    const wrapper = mount(Screen, { global: { plugins: [i18n] } })

    const costs: number[] = []
    for (let frame = 0; frame < WARM_UP_FRAMES + FRAMES; frame += 1) {
      const props = { mic: random(), system: random(), pill: random() }
      const start = performance.now()
      await wrapper.setProps(props)
      const cost = performance.now() - start
      if (frame >= WARM_UP_FRAMES) costs.push(cost)
    }
    // Let every pending peak-hold timer settle, and leave none running.
    await nextTick()
    wrapper.unmount()

    const sorted = [...costs].sort((a, b) => a - b)
    const median = percentile(sorted, 0.5)
    const p95 = percentile(sorted, 0.95)
    const max = sorted.at(-1) ?? Number.NaN
    const mean = costs.reduce((sum, cost) => sum + cost, 0) / costs.length
    console.info(
      `LevelMeter x3, ${String(FRAMES)} frames: mean ${mean.toFixed(3)} ms, median ${median.toFixed(3)} ms, ` +
        `p95 ${p95.toFixed(3)} ms, max ${max.toFixed(3)} ms (frame budget ${FRAME_BUDGET_MS.toFixed(1)} ms at ${String(FPS)} fps; ` +
        `p95 uses ${((p95 / FRAME_BUDGET_MS) * 100).toFixed(1)}% of it)`,
    )

    expect(costs).toHaveLength(FRAMES)
    expect(median).toBeLessThanOrEqual(MEDIAN_LIMIT_MS)
    expect(p95).toBeLessThanOrEqual(P95_LIMIT_MS)
  })
})
