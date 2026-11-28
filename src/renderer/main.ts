import { createApp, type App as VueApp } from 'vue'
import App from './App.vue'

// Entry point of the pop-up renderer. Nothing but ARCH-02 edits it, so features plug in through
// files in these two folders instead.

// Global stylesheets: every ./styles/*.css is loaded, in file-name order.
import.meta.glob('./styles/*.css', { eager: true })

// App setup: every ./plugins/*.ts default-exports `(app) => void | Promise<void>`. They run in
// file-name order and are awaited before the app mounts. Install vue-i18n, composables that
// need to start early and the like from there.
type AppSetup = (app: VueApp) => void | Promise<void>
const setups = import.meta.glob<{ default: AppSetup }>(
  ['./plugins/*.ts', '!./plugins/*.{test,spec}.ts', '!./plugins/*.d.ts'],
  { eager: true },
)

async function bootstrap(): Promise<void> {
  const app = createApp(App)
  for (const [file, setup] of Object.entries(setups)) {
    if (typeof setup.default !== 'function') {
      throw new TypeError(`${file}: the default export must be a function (app) => void`)
    }
    await setup.default(app)
  }
  app.mount('#app')
}

void bootstrap()
