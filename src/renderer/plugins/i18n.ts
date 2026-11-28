import type { App } from 'vue'
import { getAppI18n } from '../i18n'

// Installs vue-i18n before the app mounts (src/renderer/main.ts runs every file of this folder).
// The implementation lives in src/renderer/i18n, which PKG-03 owns.
export default function installI18n(app: App): void {
  getAppI18n().install(app)
}
