// Entry of the hidden capture window (CAP-06): the page is capture.html, and the code that it runs is
// in src/capture-renderer. electron.vite.config.ts makes every html file of this folder a page, and a
// page's script has to sit inside this folder, so this file only points to the real entry.
import '../capture-renderer/main'
