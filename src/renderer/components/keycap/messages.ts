import type keycap from '../../../../locales/en/keycap.json'

// Registers the `keycap` namespace (locales/{en,pt-BR}/keycap.json) with the typed `t()` of
// useT(), as src/shared/i18n/schema.ts describes. The file only has to be part of the renderer
// program, which anything under src/renderer is. Nothing imports it.
declare module '../../../shared/i18n/schema.ts' {
  interface MessageSchema {
    keycap: typeof keycap
  }
}
