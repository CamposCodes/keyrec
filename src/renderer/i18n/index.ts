// The renderer's i18n (PKG-03): vue-i18n over the shared catalogs. In a component:
//
//   import { useFormat, useLocale, useT } from '../i18n'
//   const t = useT()                       // t('common.actions.cancel'): the key is type-checked
//   const format = useFormat()             // format.bytes(size), format.dateTime(date)
//
// `plugins/i18n.ts` installs the instance before the app mounts. See ../../shared/i18n/schema.ts
// for how a feature registers its own namespace so that `t` accepts its keys.

export { createAppI18n, getAppI18n, type AppI18n, type AppI18nOptions } from './i18n.ts'
export { useFormat } from './useFormat.ts'
export { useLocale } from './useLocale.ts'
export { useT } from './useT.ts'
