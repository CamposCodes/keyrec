import type composite from '../../../../locales/en/composite.json'

// Registers the `composite` namespace (locales/{en,pt-BR}/composite.json) with the typed `t()` of
// useT(), as src/shared/i18n/schema.ts describes. The file only has to be part of the renderer
// program, which anything under src/renderer is. Nothing imports it.
declare module '../../../shared/i18n/schema.ts' {
  interface MessageSchema {
    composite: typeof composite
  }
}
