import type { CaptureCapabilities } from '../../shared/ipc/capture-caps'
import type { TranslationKey } from '../../shared/i18n/schema'
import type { TranslateFunction } from '../../shared/i18n/translator'

/**
 * Why the system audio cannot be recorded here, in words (UI-06, CHANGE-REQUESTS "From CAP-05"), or
 * null when it can (or the capabilities are not known yet).
 */
export function unavailableReason(
  t: TranslateFunction<TranslationKey>,
  caps: CaptureCapabilities | null,
): string | null {
  if (!caps || caps.systemAudio.available) return null
  const { reason, minOsVersion } = caps.systemAudio
  if (reason === 'os-too-old')
    return t('capture.unavailable.osTooOld', { version: minOsVersion ?? '13' })
  if (reason === 'os-version-unknown') return t('capture.unavailable.osVersionUnknown')
  return t('capture.unavailable.linuxLoopbackDisabled')
}
