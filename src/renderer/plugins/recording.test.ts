import { createApp } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import type { RecordingSnapshot } from '../../shared/ipc/recording'
import installRecording, { BOOT_SNAPSHOT } from './recording'

afterEach(() => {
  vi.unstubAllGlobals()
  delete document.body.dataset.state
})

it('keeps a newer event when the initial request resolves late', async () => {
  const boot: RecordingSnapshot = BOOT_SNAPSHOT
  const unsubscribe = vi.fn()
  vi.stubGlobal('keyrec', {
    recording: {
      onChanged(listener: (snapshot: RecordingSnapshot) => void) {
        listener({ ...boot, revision: 1, state: 'permissions' })
        return unsubscribe
      },
      getSnapshot: () => Promise.resolve(boot),
    },
  })
  const app = createApp({ render: () => null })
  await installRecording(app)
  app.mount(document.createElement('div'))
  expect(document.body.dataset.state).toBe('permissions')
  app.unmount()
  expect(unsubscribe).toHaveBeenCalledOnce()
})
