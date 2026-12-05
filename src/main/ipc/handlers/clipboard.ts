import { clipboard } from 'electron'
import { defineHandlers } from '../../../shared/ipc/core'
import { contract } from '../../../shared/ipc/clipboard'

export default defineHandlers(contract, {
  'clipboard.writeText': (text) => clipboard.writeText(text),
})
