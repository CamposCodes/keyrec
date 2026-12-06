// Builds every application icon file in this folder (ARCH-15) from the vector source in
// docs/design/icones/svg/ (written by docs/design/icones/icones.py, MARCA.md §4):
//
//   python docs/design/icones/icones.py
//   node_modules/electron/dist/electron build/icons/generate-icons.cjs
//
// Sizes up to 32 px come from the pixel-grid drawings (app-icon-16/20/24/32.svg), 40 to 64 px from
// the master at a medium optical size (app-icon-medium.svg: larger, bolder c), 96 px and up from the
// 1024 master (app-icon.svg). Each size is rendered from the vector, never scaled from a bitmap.
//
//   icon.png            1024x1024 master
//   icon.ico            Windows exe, installer and uninstaller: 16, 20, 24, 32, 40, 48, 64, 128, 256
//   icon.icns           macOS: PNG chunks icp4..ic14
//   linux/<N>x<N>.png   Linux hicolor set, the naming electron-builder expects for `linux.icon`
//
// The NSIS installer is one-click, so it shows no wizard pages (no header or sidebar bitmaps): its
// icon, the uninstaller's and the progress window's header icon all default to win.icon.
//
// Not run by npm scripts or CI: the generated files are committed.
const { app } = require('electron')
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { SOURCES, createRenderer, ico, icns } = require('./raster.cjs')

const OUT = __dirname
const SMALL = [16, 20, 24, 32]
const MEDIUM = [40, 48, 64]
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256]
const ICNS_SIZES = [16, 32, 64, 128, 256, 512, 1024]
const LINUX_SIZES = [16, 24, 32, 48, 64, 96, 128, 256, 512]

const source = (name) => readFileSync(join(SOURCES, name), 'utf8')

app.whenReady().then(async () => {
  try {
    const render = createRenderer()
    const master = source('app-icon.svg')
    const medium = source('app-icon-medium.svg')
    const pngs = new Map()
    const all = new Set([...ICO_SIZES, ...ICNS_SIZES, ...LINUX_SIZES])
    for (const size of [...all].sort((a, b) => a - b)) {
      const svg = SMALL.includes(size)
        ? source(`app-icon-${size}.svg`)
        : MEDIUM.includes(size)
          ? medium
          : master
      pngs.set(size, await render(svg, size))
    }
    writeFileSync(join(OUT, 'icon.png'), pngs.get(1024))
    writeFileSync(
      join(OUT, 'icon.ico'),
      ico(ICO_SIZES.map((size) => ({ size, data: pngs.get(size) }))),
    )
    writeFileSync(join(OUT, 'icon.icns'), icns(pngs))
    mkdirSync(join(OUT, 'linux'), { recursive: true })
    for (const size of LINUX_SIZES)
      writeFileSync(join(OUT, 'linux', `${size}x${size}.png`), pngs.get(size))
    console.log(
      'wrote icon.png, icon.ico',
      ICO_SIZES.join('/'),
      'icon.icns, linux/',
      LINUX_SIZES.join('/'),
    )
  } catch (err) {
    console.error(err)
    process.exitCode = 1
  } finally {
    app.exit(process.exitCode ?? 0)
  }
})
