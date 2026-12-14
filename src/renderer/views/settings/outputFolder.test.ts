import { describe, expect, it } from 'vitest'
import { splitFolder } from './outputFolder'

describe('splitFolder', () => {
  it.each([
    ['/Users/ana/Movies/KEYREC', 'KEYREC', '/Users/ana/Movies'],
    ['C:\\Users\\ana\\Videos\\KEYREC', 'KEYREC', 'C:\\Users\\ana\\Videos'],
    ['C:\\Users\\ana\\Videos\\KEYREC\\', 'KEYREC', 'C:\\Users\\ana\\Videos'],
    ['/Volumes/Work/KEYREC/', 'KEYREC', '/Volumes/Work'],
    ['/KEYREC', 'KEYREC', '/'],
    ['D:\\KEYREC', 'KEYREC', 'D:\\'],
    ['\\\\server\\share\\KEYREC', 'KEYREC', '\\\\server\\share'],
    ['KEYREC', 'KEYREC', ''],
    ['/', '/', ''],
    ['C:\\', 'C:\\', ''],
  ])('splits %s into %s and %s', (path, name, parent) => {
    expect(splitFolder(path)).toEqual({ name, parent })
  })
})
