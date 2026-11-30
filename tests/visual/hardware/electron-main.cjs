// Electron main of the hardware story page (UI-03b, tests/visual/hardware). It opens one empty
// window and does nothing else: hardware.spec.ts navigates that window to the story page, which a
// Vite dev server serves. The page is drawn by the Chromium of the app itself, so a baseline shows
// what a user sees. Plain CommonJS, because Electron runs this file directly and package.json has
// no "type". It is the same file as tests/visual/keycap/electron-main.cjs, kept next to its spec so
// that each story page stands on its own.
'use strict'

const { app, BrowserWindow } = require('electron')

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
    webPreferences: { sandbox: true, backgroundThrottling: false },
  })
  void win.loadURL('about:blank')
})

app.on('window-all-closed', () => {
  app.quit()
})
