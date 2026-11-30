import { vi } from 'vitest'
import { setCaptureWindow, type CaptureWindow } from '../../../../src/main/capture/capture-window'
import { defineDomainFake } from '../domain-fake'

// The `recorder` domain (CAP-06): what the hidden capture window reports to main. Each handler hands
// the call to the controller (`getCaptureWindow()`) with the id of the sender, and the controller
// decides whether the sender is the capture window. `setCaptureWindow` replaces the controller with a
// stand-in that has the four calls the handlers make and accepts every sender, which is the state a
// capture window that is open and ready is in; what the real controller does with a chunk, a level, a
// notification or a reply is the job of src/main/capture/capture-window.test.ts and of the handler's
// own test, and a window that is not the capture window is the router's sender check here.

export default defineDomainFake({
  scenarios: [
    {
      name: 'a capture window that is open',
      setup() {
        const controller = {
          receiveChunk: vi.fn(),
          receiveLevels: vi.fn(),
          receiveNotification: vi.fn(),
          receiveReply: vi.fn(),
          dispose: vi.fn(),
        }
        setCaptureWindow(controller as unknown as CaptureWindow)
        return () => {
          setCaptureWindow(undefined)
        }
      },
    },
  ],
})
