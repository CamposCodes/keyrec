import type common from '../../../locales/en/common.json'

/**
 * The shape of the English catalog, which is the source of every translation key: one property per
 * namespace file in `locales/en/`. `t` of the main-process translator (./translator.ts) and the
 * renderer's `useT()` (src/renderer/i18n/useT.ts) take their keys from it, so a mistyped or
 * removed key is a compile error. (vue-i18n's own `t` and `$t` accept any string.)
 *
 * `common` is declared here. A feature that adds `locales/en/<namespace>.json` registers it from
 * one of its own files, so nobody edits this one. The file must be part of the program that uses
 * the namespace (anything under src/renderer for the renderer, src/main for main):
 *
 *   // src/renderer/views/capture-messages.ts
 *   import type capture from '../../../locales/en/capture.json'
 *
 *   declare module '../../shared/i18n/schema.ts' {
 *     interface MessageSchema {
 *       capture: typeof capture
 *     }
 *   }
 *
 * Until a namespace is registered its keys are not accepted by `t()`. `npm run check:i18n` keeps
 * every other locale in step with `en`, so only `en` needs to be typed.
 */
export interface MessageSchema {
  common: typeof common
}

/** `a.b.c` paths to the messages (the string leaves) of a message object. */
type MessageKeys<Tree, Prefix extends string = ''> = {
  [Name in keyof Tree & string]: Tree[Name] extends string
    ? `${Prefix}${Name}`
    : Tree[Name] extends object
      ? MessageKeys<Tree[Name], `${Prefix}${Name}.`>
      : never
}[keyof Tree & string]

/** Every key `t()` accepts, namespace first: `common.actions.cancel`. */
export type TranslationKey = MessageKeys<MessageSchema>
