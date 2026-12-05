import { describe, expect, it, vi } from 'vitest'
import { buildTrayImage } from './image'

vi.mock('electron', () => ({}))

function factory() {
  const image = { addRepresentation: vi.fn(), setTemplateImage: vi.fn() }
  return { image, factory: { createEmpty: () => image as never } }
}

const read = (path: string) => Buffer.from(path)

describe('buildTrayImage', () => {
  it('marks the image as a template on macOS', () => {
    const { image, factory: images } = factory()
    buildTrayImage(images, ['a.png', 'a@2x.png'], 'darwin', read)
    expect(image.setTemplateImage).toHaveBeenCalledWith(true)
    expect(image.addRepresentation).toHaveBeenCalledTimes(2)
  })

  it('leaves the image as it is on Windows', () => {
    const { image, factory: images } = factory()
    buildTrayImage(images, ['a.png', 'a@2x.png'], 'win32', read)
    expect(image.setTemplateImage).not.toHaveBeenCalled()
    expect(image.addRepresentation).toHaveBeenNthCalledWith(1, {
      scaleFactor: 1,
      buffer: Buffer.from('a.png'),
    })
    expect(image.addRepresentation).toHaveBeenNthCalledWith(2, {
      scaleFactor: 2,
      buffer: Buffer.from('a@2x.png'),
    })
  })
})
