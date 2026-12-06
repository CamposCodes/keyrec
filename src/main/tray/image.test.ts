import { describe, expect, it, vi } from 'vitest'
import { buildTrayImage } from './image'

vi.mock('electron', () => ({}))

function factory() {
  const image = { addRepresentation: vi.fn(), setTemplateImage: vi.fn() }
  return { image, factory: { createEmpty: () => image as never } }
}

const read = (path: string) => Buffer.from(path)

const FILES = [
  [1, 'a.png'],
  [1.25, 'a@1.25x.png'],
  [1.5, 'a@1.5x.png'],
  [2, 'a@2x.png'],
] as const

describe('buildTrayImage', () => {
  it('marks the image as a template on macOS', () => {
    const { image, factory: images } = factory()
    buildTrayImage(images, FILES, 'darwin', read)
    expect(image.setTemplateImage).toHaveBeenCalledWith(true)
    expect(image.addRepresentation).toHaveBeenCalledTimes(4)
  })

  it('leaves the image as it is on Windows, with one representation per scale', () => {
    const { image, factory: images } = factory()
    buildTrayImage(images, FILES, 'win32', read)
    expect(image.setTemplateImage).not.toHaveBeenCalled()
    FILES.forEach(([scaleFactor, path], index) => {
      expect(image.addRepresentation).toHaveBeenNthCalledWith(index + 1, {
        scaleFactor,
        buffer: Buffer.from(path),
      })
    })
  })
})
