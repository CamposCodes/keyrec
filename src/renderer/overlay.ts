// Entry of the region overlay windows (CAP-08): the page is overlay.html, and the code that it runs is
// in src/overlay. electron.vite.config.ts makes every html file of this folder a page, and a page's
// script has to sit inside this folder, so this file only points to the real entry.
import '../overlay/main'
