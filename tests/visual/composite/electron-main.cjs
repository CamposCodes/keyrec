// Electron main of the composite story page (UI-12, tests/visual/composite). It opens one empty
// window and does nothing else: composite.spec.ts navigates that window to the story page, which a
// Vite dev server serves. The page is drawn by the Chromium of the app itself, so a baseline shows
// what a user sees. Plain CommonJS, because Electron runs this file directly and package.json has
// no "type". It is the same file as tests/visual/keycap/electron-main.cjs, kept next to its spec so
// that each story page stands on its own, with two additions for a developer's machine:
//
//  - KEYREC_VISUAL_HIDE_WINDOW=1 opens the window hidden (show: false). Chromium still paints it,
//    and Playwright still screenshots it, so a local run does not put a 1440x900 window over the
//    desktop. CI (xvfb) leaves it unset.
//  - A failure in this process exits quietly. Electron's own answer to an uncaught error in the main
//    process is a modal "A JavaScript error occurred" dialog, which nobody is there to close.
'use strict'

const { app, BrowserWindow } = require('electron')

process.on('uncaughtException', (error) => {
  process.stderr.write(`${String(error)}\n`)
  app.exit(1)
})

// Baselines are taken at device scale factor 1 (docs/plan/05 section 9). A window that sits behind
// another one must still paint, so occlusion tracking and background throttling are off.
app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
if (process.platform === 'linux') app.commandLine.appendSwitch('font-render-hinting', 'none')

void app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    useContentSize: true,
    show: process.env.KEYREC_VISUAL_HIDE_WINDOW !== '1',
    webPreferences: { sandbox: true, backgroundThrottling: false },
  })
  void win.loadURL('about:blank')
})

app.on('window-all-closed', () => {
  app.quit()
})
