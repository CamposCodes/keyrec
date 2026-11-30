import '../renderer/styles/tokens.css'
import '../renderer/styles/global.css'
import { startOverlayPage } from './boot'

// Entry point of the region overlay window (CAP-08). The page is src/renderer/overlay.html, which loads
// src/renderer/overlay.ts, which imports this file: electron.vite.config.ts keeps every page next to the
// pop-up's and its script inside the renderer root, so the code lives here and the page has a one-line
// entry. The tokens and the global styles are the pop-up's own (src/renderer/styles): the fonts, the
// transparent page background and the colours that the overlay does not draw itself. Everything else
// is in ./boot.ts.
//
// A start that fails has been reported by `startOverlayPage`, and main gives up on a page that does not
// say it is ready (src/main/capture/region.ts), so there is nothing more to do with the error here.
startOverlayPage({ window, keyrec: window.keyrec }).catch(() => undefined)
