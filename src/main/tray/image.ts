import type { NativeImage } from 'electron'

type ImageFactory = { createEmpty(): NativeImage }

/** A display scale factor and the path of the PNG drawn for it. */
export type TrayRepresentation = readonly [scaleFactor: number, path: string]

/**
 * Builds a tray frame from its PNG at each scale (1x, 1.25x, 1.5x and 2x), so that Windows picks the
 * drawing made for the display scale instead of resizing another one. On macOS the image is a
 * template, so the menu bar tints it for light and dark mode; Windows and Linux show the PNG as it is.
 */
export function buildTrayImage(
  factory: ImageFactory,
  files: readonly TrayRepresentation[] | undefined,
  platform: NodeJS.Platform,
  read: (path: string) => Buffer,
): NativeImage {
  const image = factory.createEmpty()
  for (const [scaleFactor, path] of files ?? []) {
    image.addRepresentation({ scaleFactor, buffer: read(path) })
  }
  if (platform === 'darwin') image.setTemplateImage(true)
  return image
}
