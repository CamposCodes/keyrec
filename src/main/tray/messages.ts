import type tray from '../../../locales/en/tray.json'

// Registers the `tray` namespace (locales/{en,pt-BR}/tray.json) with the typed `t()` of the
// main-process translator (src/shared/i18n/instance.ts), as src/shared/i18n/schema.ts describes.
declare module '../../shared/i18n/schema.ts' {
  interface MessageSchema {
    tray: typeof tray
  }
}
