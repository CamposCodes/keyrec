/* eslint-disable */
// Shared by build/icons/generate-icons.cjs and build/tray/generate-tray-icons.cjs: renders an SVG to
// a PNG of an exact pixel size with Chromium (an offscreen Electron window), and packs PNGs into the
// ICO and ICNS containers. Not run by npm scripts or CI.
const { app, BrowserWindow } = require('electron')
const { join, resolve } = require('node:path')

const ROOT = resolve(__dirname, '..', '..')
const SOURCES = join(ROOT, 'docs/design/icones/svg')

// Software rendering: the same pixels on every machine, and no GPU process to fail a capture.
app.disableHardwareAcceleration()

function page(svg, size) {
  const sized = svg.replace(/width="\d+" height="\d+"/, `width="${size}" height="${size}"`)
  return (
    '<!doctype html><html><head><style>' +
    'html,body{margin:0;background:transparent;overflow:hidden}svg{display:block}' +
    `</style></head><body>${sized}</body></html>`
  )
}

function createRenderer() {
  const win = new BrowserWindow({
    show: false,
    width: 1024,
    height: 1024,
    transparent: true,
    frame: false,
    // The 1024 px master is taller than most screens; without this the window is clamped to the screen.
    enableLargerThanScreen: true,
    useContentSize: true,
    webPreferences: { offscreen: true, sandbox: true, zoomFactor: 1 },
  })
  win.setContentSize(1024, 1024)
  return async function render(svg, size) {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page(svg, size))}`)
    let image
    for (let attempt = 1; ; attempt++) {
      await new Promise((r) => setTimeout(r, 120 * attempt))
      try {
        image = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size })
        break
      } catch (err) {
        if (attempt === 4) throw err
      }
    }
    const { width, height } = image.getSize()
    // capturePage is in device pixels; the offscreen window renders at a scale factor of 1.
    if (width !== size || height !== size)
      throw new Error(`rendered ${width}x${height}, wanted ${size}`)
    return image.toPNG()
  }
}

/** ICO with PNG entries (Windows Vista and later), the same layout the previous generator wrote. */
function ico(entries) {
  const header = Buffer.alloc(6 + 16 * entries.length)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(entries.length, 4)
  let offset = header.length
  entries.forEach(({ size, data }, i) => {
    const at = 6 + 16 * i
    header.writeUInt8(size >= 256 ? 0 : size, at)
    header.writeUInt8(size >= 256 ? 0 : size, at + 1)
    header.writeUInt16LE(1, at + 4)
    header.writeUInt16LE(32, at + 6)
    header.writeUInt32LE(data.length, at + 8)
    header.writeUInt32LE(offset, at + 12)
    offset += data.length
  })
  return Buffer.concat([header, ...entries.map((e) => e.data)])
}

/** ICNS made of PNG chunks, the layout `iconutil` writes. `pngs` maps pixel size to PNG bytes. */
function icns(pngs) {
  const chunks = [
    ['icp4', 16],
    ['icp5', 32],
    ['icp6', 64],
    ['ic07', 128],
    ['ic08', 256],
    ['ic09', 512],
    ['ic10', 1024],
    ['ic11', 32],
    ['ic12', 64],
    ['ic13', 256],
    ['ic14', 512],
  ].map(([type, size]) => {
    const data = pngs.get(size)
    const head = Buffer.alloc(8)
    head.write(type, 0, 'ascii')
    head.writeUInt32BE(8 + data.length, 4)
    return Buffer.concat([head, data])
  })
  const body = Buffer.concat(chunks)
  const head = Buffer.alloc(8)
  head.write('icns', 0, 'ascii')
  head.writeUInt32BE(8 + body.length, 4)
  return Buffer.concat([head, body])
}

module.exports = { ROOT, SOURCES, createRenderer, ico, icns }
