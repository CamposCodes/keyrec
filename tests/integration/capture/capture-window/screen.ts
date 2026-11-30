import { BrowserWindow } from 'electron'

// A fake screen for the capture harness: a window that draws a counter that changes on every frame
// and plays a 1 kHz tone at -20 dBFS (peak 0.1) that nobody hears. The capture window records it
// through `getDisplayMedia`, as if it were a screen with something playing on the computer:
//
//  - the picture is the video, which changes all the time, so the recorder gets frames at the rate it
//    asks for (a still window would give it almost none, and the first chunk would come seconds late);
//  - the tone is the system audio. A frame can be captured with its audio (`audio: frame` in the
//    display-media handler), and that is the only system audio that a test can make: loopback of the
//    real output cannot be faked (docs/plan/05 section 5.3). The window is muted, so the tone does not
//    come out of the loudspeakers while it is captured (seen on Electron 45.5.0: a muted window is
//    still captured, at its full level).
//
// Closing the window ends the capture, which is how the harness makes a person "stop sharing".

const PAGE = `<!doctype html><title>fake screen</title>
<body style="margin:0"><canvas id="c" width="640" height="360"></canvas>
<script>
const g = document.getElementById('c').getContext('2d')
let n = 0
function frame() {
  g.fillStyle = 'hsl(' + ((n * 3) % 360) + ',60%,50%)'
  g.fillRect(0, 0, 640, 360)
  g.fillStyle = '#fff'
  g.font = '48px sans-serif'
  g.fillText(String(n++), 20, 80)
  requestAnimationFrame(frame)
}
frame()
const context = new AudioContext()
const tone = context.createOscillator()
const level = context.createGain()
tone.frequency.value = 1000
level.gain.value = 0.1
tone.connect(level)
level.connect(context.destination)
tone.start()
void context.resume()
</script>`

export interface FakeScreen {
  readonly window: BrowserWindow
  /** The thing to hand to the display-media handler as `video` and `audio`. */
  readonly frame: Electron.WebFrameMain
  /** The window is destroyed: the capture of it ends. */
  close(): void
  /** Whether something is capturing the window now. */
  isBeingCaptured(): boolean
}

export async function createFakeScreen(): Promise<FakeScreen> {
  const window = new BrowserWindow({
    show: false,
    width: 640,
    height: 360,
    webPreferences: {
      // The picture has to keep moving although nobody sees the window, and the tone has to start
      // although nobody clicked.
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  })
  window.webContents.setAudioMuted(true)
  await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`)
  return {
    window,
    frame: window.webContents.mainFrame,
    close() {
      if (!window.isDestroyed()) window.destroy()
    },
    isBeingCaptured() {
      return !window.isDestroyed() && window.webContents.isBeingCaptured()
    },
  }
}
