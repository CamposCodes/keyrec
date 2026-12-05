import type { NativeImage } from 'electron'

type ImageFactory = { createEmpty(): NativeImage }

/**
 * Builds a tray frame from its 1x and 2x PNG. On macOS the image is a template, so the menu bar
 * tints it for light and dark mode; Windows and Linux show the PNG as it is.
 */
export function buildTrayImage(
  factory: ImageFactory,
  files: readonly [string, string] | undefined,
  platform: NodeJS.Platform,
  read: (path: string) => Buffer,
): NativeImage {
  const image = factory.createEmpty()
  if (files) {
    image.addRepresentation({ scaleFactor: 1, buffer: read(files[0]) })
    image.addRepresentation({ scaleFactor: 2, buffer: read(files[1]) })
  }
  if (platform === 'darwin') image.setTemplateImage(true)
  return image
}
