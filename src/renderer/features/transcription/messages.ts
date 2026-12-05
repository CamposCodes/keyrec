import type transcription from '../../../../locales/en/transcription.json'
import type settings from '../../../../locales/en/settings.json'

// Registers the `transcription` and `settings` namespaces (locales/{en,pt-BR}/*.json) with the typed
// `t()` of useT(), as src/shared/i18n/schema.ts describes. Nothing imports it.
declare module '../../../shared/i18n/schema.ts' {
  interface MessageSchema {
    transcription: typeof transcription
    settings: typeof settings
  }
}
