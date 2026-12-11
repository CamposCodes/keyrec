import type { CaptureSource } from '../../shared/ipc/capture-sources'
import type { RecordingRegion } from '../../shared/ipc/recording'
import type { SourceRegionPreview } from '../components/composite/types'

/** The screen the preview estimates with, for a region that does not name its display. */
export interface EstimatedScreen {
  /** `window.screen` size, in DIP. */
  readonly width: number
  readonly height: number
  /** `window.devicePixelRatio`. */
  readonly ratio: number
}

/**
 * The preview P1 of a kept region (DESIGN_SPEC 4.2): the display tile it is drawn on and the area
 * as fractions of that display.
 *
 * A region that names its display (`displayId`, `displayWidth`, `displayHeight`) goes on the tile
 * of that display, in that display's shape. A region from before those fields, or whose display is
 * not listed any more, falls back to the estimate: the first screen listed, sized as the screen the
 * window is on.
 */
export function regionPreviewOf(
  area: RecordingRegion,
  sources: readonly CaptureSource[],
  screen: EstimatedScreen,
): SourceRegionPreview | null {
  const screens = sources.filter((item) => item.kind === 'screen')
  const { displayId, displayWidth, displayHeight } = area
  const known =
    displayId !== undefined && displayId !== null && displayWidth && displayHeight
      ? screens.find((item) => item.displayId === String(displayId))
      : undefined
  const tile = known ?? screens[0]
  if (tile === undefined) return null
  const pixels =
    known && displayWidth && displayHeight
      ? { width: displayWidth, height: displayHeight }
      : { width: screen.width * (screen.ratio || 1), height: screen.height * (screen.ratio || 1) }
  const width = Math.max(pixels.width, area.x + area.width, 1)
  const height = Math.max(pixels.height, area.y + area.height, 1)
  return {
    tileId: tile.id,
    x: area.x / width,
    y: area.y / height,
    width: area.width / width,
    height: area.height / height,
    aspect: width / height,
    size: `${String(area.width)} × ${String(area.height)}`,
  }
}
