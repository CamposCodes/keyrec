import type overlay from '../../locales/en/overlay.json'

// Registers the `overlay` namespace (locales/{en,pt-BR}/overlay.json) with the typed `t()` of useT(),
// as src/shared/i18n/schema.ts describes. The file only has to be part of the renderer program, which
// src/overlay is (tsconfig.web.json). Nothing imports it.
declare module '../shared/i18n/schema.ts' {
  interface MessageSchema {
    overlay: typeof overlay
  }
}
