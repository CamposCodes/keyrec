import type primitives from '../../../../locales/en/primitives.json'

// Registers the `primitives` namespace (locales/{en,pt-BR}/primitives.json) with the typed `t()` of
// useT(), as src/shared/i18n/schema.ts describes. The file only has to be part of the renderer
// program, which anything under src/renderer is. Nothing imports it.
declare module '../../../shared/i18n/schema.ts' {
  interface MessageSchema {
    primitives: typeof primitives
  }
}
