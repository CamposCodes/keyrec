import type importMessages from '../../../locales/en/import.json'

// Registers the `import` namespace (locales/{en,pt-BR}/import.json), the texts of the file dialog of
// the video import, with the typed `t()` of the main-process translator (src/shared/i18n/instance.ts).
declare module '../../shared/i18n/schema.ts' {
  interface MessageSchema {
    import: typeof importMessages
  }
}
