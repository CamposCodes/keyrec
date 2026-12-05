import type capture from '../../../locales/en/capture.json'
import type errors from '../../../locales/en/errors.json'
import type views from '../../../locales/en/views.json'

// The namespaces of the pop-up's views (UI-06, UI-07): see src/shared/i18n/schema.ts.
declare module '../../shared/i18n/schema.ts' {
  interface MessageSchema {
    capture: typeof capture
    views: typeof views
    errors: typeof errors
  }
}

export {}
