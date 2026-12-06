// Builds the tray icons (UI-08) from the vector source in docs/design/icones/svg/ (written by
// docs/design/icones/icones.py, MARCA.md §3):
//
//   python docs/design/icones/icones.py
//   node_modules/electron/dist/electron build/tray/generate-tray-icons.cjs
//
// Every frame is written at the four Windows tray scales, each from its own pixel-grid drawing:
// 16 px (100%, `name.png`), 20 px (125%, `name@1.25x.png`), 24 px (150%, `name@1.5x.png`) and
// 32 px (200%, `name@2x.png`). src/main/tray/assets.ts lists them for nativeImage.
//
//   tray-closed       white key, no LED (pop-up hidden)
//   tray-open         red key, no LED (pop-up shown, at rest)
//   tray-recording-0  red key, LED lit;  tray-recording-1  LED dimmed (the 1.6 s blink: two frames)
//   tray-transcribing-0..3  the loading arc at 0, 90, 180 and 270 degrees (4 frames a second)
//
// Not run by npm scripts or CI: the generated files are committed.
const { app } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { SOURCES, createRenderer } = require('../icons/raster.cjs')

const OUT = __dirname
const SCALES = [
  [16, ''],
  [20, '@1.25x'],
  [24, '@1.5x'],
  [32, '@2x'],
]

const source = (state, size) => readFileSync(join(SOURCES, `tray-${state}-${size}.svg`), 'utf8')

function frames(size) {
  const recording = source('recording', size)
  const dim = recording
    .replace('id="led-halo"', 'id="led-halo" fill-opacity=".13"')
    .replace('id="led"', 'id="led" fill-opacity=".15"')
  const transcribing = source('transcribing', size)
  const [, cx, cy] = /id="arc" data-cx="([\d.]+)" data-cy="([\d.]+)"/.exec(transcribing)
  const spin = (deg) =>
    transcribing.replace('id="arc"', `id="arc" transform="rotate(${deg} ${cx} ${cy})"`)
  return {
    'tray-closed': source('closed', size),
    'tray-open': source('open', size),
    'tray-recording-0': recording,
    'tray-recording-1': dim,
    'tray-transcribing-0': spin(0),
    'tray-transcribing-1': spin(90),
    'tray-transcribing-2': spin(180),
    'tray-transcribing-3': spin(270),
  }
}

app.whenReady().then(async () => {
  try {
    const render = createRenderer()
    for (const [size, suffix] of SCALES) {
      for (const [name, svg] of Object.entries(frames(size))) {
        writeFileSync(join(OUT, `${name}${suffix}.png`), await render(svg, size))
      }
      console.log('wrote', size, 'px')
    }
  } catch (err) {
    console.error(err)
    process.exitCode = 1
  } finally {
    app.exit(process.exitCode ?? 0)
  }
})
