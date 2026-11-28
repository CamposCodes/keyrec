import { useTheme } from '../composables/useTheme'

// Starts the theme state before the app mounts (src/renderer/main.ts runs every file of this
// folder and waits for it). The first call reads the OS settings and puts `data-theme` and
// `data-theme-preference` on <html> and <body>, so the first frame is already in the right theme
// and the E2E tests can read the theme from the body (docs/plan/05 section 5.4). The composable
// itself lives in src/renderer/composables, which UI-01 owns.
export default function installTheme(): void {
  useTheme()
}
