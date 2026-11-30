import { startCapturePage } from './boot'

// Entry point of the hidden capture window (CAP-06). The page is src/renderer/capture.html, which
// loads src/renderer/capture.ts, which imports this file: electron.vite.config.ts keeps every page
// next to the pop-up's and its script inside the renderer root, so the code lives here and the page
// has a one-line entry. Everything this does is in ./boot.ts.
startCapturePage({ window, keyrec: window.keyrec })
