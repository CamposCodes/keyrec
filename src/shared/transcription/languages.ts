// The languages of whisper, without zod. src/shared/transcription/types.ts re-exports them with their
// schemas. A renderer imports this file: zod brings its run-time code-generation probe into a bundle,
// which the production CSP forbids (src/main/security/renderer-build.test.ts).

/**
 * The languages whisper.cpp knows (`g_lang` in src/whisper.cpp at the pinned tag: 100, the plan
 * said 99), in the order of their ids, so the position of a code is its language id. The names
 * are not here: the picker shows them with `Intl.DisplayNames`.
 */
// prettier-ignore
export const WHISPER_LANGUAGES = [
  'en', 'zh', 'de', 'es', 'ru', 'ko', 'fr', 'ja', 'pt', 'tr',
  'pl', 'ca', 'nl', 'ar', 'sv', 'it', 'id', 'hi', 'fi', 'vi',
  'he', 'uk', 'el', 'ms', 'cs', 'ro', 'da', 'hu', 'ta', 'no',
  'th', 'ur', 'hr', 'bg', 'lt', 'la', 'mi', 'ml', 'cy', 'sk',
  'te', 'fa', 'lv', 'bn', 'sr', 'az', 'sl', 'kn', 'et', 'mk',
  'br', 'eu', 'is', 'hy', 'ne', 'mn', 'bs', 'kk', 'sq', 'sw',
  'gl', 'mr', 'pa', 'si', 'km', 'sn', 'yo', 'so', 'af', 'oc',
  'ka', 'be', 'tg', 'sd', 'gu', 'am', 'yi', 'lo', 'uz', 'fo',
  'ht', 'ps', 'tk', 'nn', 'mt', 'sa', 'lb', 'my', 'bo', 'tl',
  'mg', 'as', 'tt', 'haw', 'ln', 'ha', 'ba', 'jw', 'su', 'yue',
] as const

/** A language whisper can decode: the code of one entry of `WHISPER_LANGUAGES`. */
export type WhisperLanguage = (typeof WHISPER_LANGUAGES)[number]

/**
 * Let whisper detect the language from the first 30 s (`-l auto`). Pass it always: the binary's own
 * default is English.
 */
export const LANGUAGE_AUTO = 'auto'
