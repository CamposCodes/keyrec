import type { ModelInfo } from '../../../shared/transcription/types'

// What the model manager shows (DESIGN_SPEC 4.8): the five models of the design, in its order, each
// with its one-word note, and the state of the control at the end of its row.

/** The rows of the settings screen. A model chosen elsewhere that is not one of them is added. */
export const SETTINGS_MODELS = ['tiny', 'base', 'small', 'medium', 'large-v3'] as const
export type SettingsModel = (typeof SETTINGS_MODELS)[number]

export function isSettingsModel(name: string): name is SettingsModel {
  return (SETTINGS_MODELS as readonly string[]).includes(name)
}

/** The models to list, in order: the design's five, then the chosen one when it is another. */
export function visibleModels(all: readonly ModelInfo[], selected: string): ModelInfo[] {
  const byName = new Map(all.map((model) => [model.name, model]))
  const rows = SETTINGS_MODELS.flatMap((name) => {
    const model = byName.get(name)
    return model ? [model] : []
  })
  const chosen = byName.get(selected)
  if (chosen && !isSettingsModel(selected)) rows.push(chosen)
  return rows
}

/**
 * The control at the end of a row:
 *   ok        downloaded: the OK cap, green-glass (and the row can be chosen)
 *   get       not on disk, or a download that stopped (resumable) or failed: the GET cap
 *   download  downloading: the bar, the percent and the cancel ✕
 */
export type ModelRowState = 'ok' | 'get' | 'download'

export function rowState(model: ModelInfo): ModelRowState {
  if (model.status === 'installed') return 'ok'
  if (model.status === 'downloading') return 'download'
  return 'get'
}

/** Percent (0 to 100, whole) of a download, from the latest progress event or what is on disk. */
export function downloadPercent(
  model: ModelInfo,
  progress?: { readonly bytes: number; readonly total: number },
): number {
  const bytes = progress?.bytes ?? model.downloadedBytes
  const total = progress?.total ?? model.bytes
  if (total <= 0) return 0
  return Math.max(0, Math.min(100, Math.floor((bytes / total) * 100)))
}

/** Models whose name says they decode English only (`.en`) and the turbo ones cannot translate. */
export function canTranslate(name: string): boolean {
  return !name.includes('.en') && !name.includes('turbo')
}
