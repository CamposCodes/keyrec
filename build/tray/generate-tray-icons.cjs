/* eslint-disable */
// Builds the tray icons (UI-08) from the design source, docs/design/design-system/project/assets/Logos/tray-*.svg
// (docs/design/MARCA.md section 3). Run with Electron, which renders the SVGs with the Sora font:
//
//   node_modules/electron/dist/electron build/tray/generate-tray-icons.cjs
//
// Writes, next to this script, one PNG per state frame at 1x (16 px) and 2x (32 px, the `@2x` name
// that nativeImage picks on a HiDPI display), and a Windows ICO (16 and 32 px) of the static states:
//
//   tray-closed       white key, no LED (pop-up hidden)
//   tray-open         red key, no LED (pop-up shown, at rest)
//   tray-recording-0  red key, LED lit;  tray-recording-1  LED dimmed (the 1.6 s blink: two frames)
//   tray-transcribing-0..3  the loading arc at 0, 90, 180 and 270 degrees (4 frames a second)
//
// Not run by npm scripts or CI: the generated files are committed.
const { app, BrowserWindow } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { pathToFileURL } = require('node:url')

const ROOT = resolve(__dirname, '..', '..')
const LOGOS = join(ROOT, 'docs/design/design-system/project/assets/Logos')
const FONT = pathToFileURL(
  join(ROOT, 'src/renderer/assets/fonts/sora-latin-wght-normal.woff2'),
).href
const OUT = __dirname

function source(name) {
  // The animations are frozen into frames below, so the SMIL elements are dropped.
  return readFileSync(join(LOGOS, `tray-${name}.svg`), 'utf8')
    .replace(/<animate[^>]*\/>/g, '')
    .replace(/<animateTransform[^>]*\/>/g, '')
}

function frames() {
  const recording = source('recording')
  const dim = recording
    .replace(/(<circle[^>]*?)opacity="\.55"/, '$1opacity=".08"')
    .replace(/(<circle cx="11" cy="4.6" r="1.2" fill="#FFFFFF")/, '$1 opacity=".15"')
  const transcribing = source('transcribing')
  const spin = (deg) =>
    transcribing.replace('<path d="M11.2 3', `<path transform="rotate(${deg} 11.2 4.8)" d="M11.2 3`)
  return {
    'tray-closed': source('closed'),
    'tray-open': source('open'),
    'tray-recording-0': recording,
    'tray-recording-1': dim,
    'tray-transcribing-0': spin(0),
    'tray-transcribing-1': spin(90),
    'tray-transcribing-2': spin(180),
    'tray-transcribing-3': spin(270),
  }
}

function page(svg, size) {
  const sized = svg.replace('width="16" height="16"', `width="${size}" height="${size}"`)
  return (
    '<!doctype html><html><head><style>' +
    `@font-face{font-family:Sora;src:url("${FONT}") format("woff2");font-weight:100 800}` +
    'html,body{margin:0;background:transparent;overflow:hidden}svg{display:block}' +
    `</style></head><body>${sized}</body></html>`
  )
}

function ico(pngs) {
  // ICO with PNG entries (Vista and later read them).
  const header = Buffer.alloc(6 + 16 * pngs.length)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(pngs.length, 4)
  let offset = header.length
  pngs.forEach(({ size, data }, i) => {
    const at = 6 + 16 * i
    header.writeUInt8(size >= 256 ? 0 : size, at)
    header.writeUInt8(size >= 256 ? 0 : size, at + 1)
    header.writeUInt16LE(1, at + 4)
    header.writeUInt16LE(32, at + 6)
    header.writeUInt32LE(data.length, at + 8)
    header.writeUInt32LE(offset, at + 12)
    offset += data.length
  })
  return Buffer.concat([header, ...pngs.map((p) => p.data)])
}

async function render(win, svg, size) {
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page(svg, size))}`)
  await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)')
  await new Promise((r) => setTimeout(r, 150))
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size })
  return image.resize({ width: size, height: size, quality: 'best' }).toPNG()
}

app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({
      show: false,
      width: 64,
      height: 64,
      transparent: true,
      frame: false,
      webPreferences: { offscreen: true, sandbox: true, zoomFactor: 1 },
    })
    const all = frames()
    for (const [name, svg] of Object.entries(all)) {
      const one = await render(win, svg, 16)
      const two = await render(win, svg, 32)
      writeFileSync(join(OUT, `${name}.png`), one)
      writeFileSync(join(OUT, `${name}@2x.png`), two)
      if (name === 'tray-closed' || name === 'tray-open') {
        writeFileSync(
          join(OUT, `${name}.ico`),
          ico([
            { size: 16, data: one },
            { size: 32, data: two },
          ]),
        )
      }
      console.log('wrote', name)
    }
  } catch (err) {
    console.error(err)
    process.exitCode = 1
  } finally {
    app.exit(process.exitCode ?? 0)
  }
})
