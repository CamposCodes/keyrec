// Shared i18n building blocks (PKG-03). `./instance.ts` and `./bundled.ts` are left out on purpose:
// they load every catalog when imported. See ./schema.ts for how translation keys are typed.

export * from './catalog.ts'
export * from './format.ts'
export * from './locales.ts'
export * from './message.ts'
export type { MessageSchema, TranslationKey } from './schema.ts'
export * from './translator.ts'
