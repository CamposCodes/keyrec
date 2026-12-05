import fs from 'node:fs'
import { KeyrecError } from '../../shared/errors'
import { createLogger } from '../log/logger'

const MIB = 1024 * 1024
const log = createLogger('capture.disk')

async function availableBytes(directory: string): Promise<number> {
  const { bavail, bsize } = await fs.promises.statfs(directory)
  return bavail * bsize
}

export async function checkRecordingSpace(directory: string): Promise<void> {
  if ((await availableBytes(directory)) < 500 * MIB) throw new KeyrecError('CAP_E_DISK_LOW')
}

export function monitorRecordingSpace(directory: string, stop: () => void): () => void {
  let active = true
  let timer: NodeJS.Timeout
  const schedule = () => {
    timer = setTimeout(() => {
      void check()
    }, 10_000)
  }
  const check = async () => {
    try {
      const free = await availableBytes(directory)
      if (!active) return
      if (free < 200 * MIB) {
        stop()
        return
      }
    } catch (err) {
      if (active) log.warn('Could not read recording volume space', { err })
    }
    if (active) schedule()
  }
  schedule()
  return () => {
    active = false
    clearTimeout(timer)
  }
}
