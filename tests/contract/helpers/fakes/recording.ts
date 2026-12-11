import { defineDomainFake } from '../domain-fake'

export default defineDomainFake({
  scenarios: [
    {
      name: 'no recording popup owns the calling window',
      setup: () => undefined,
      expectedErrors: {
        'recording.command': ['IPC_E_SENDER'],
        'recording.chooseSource': ['IPC_E_SENDER'],
        'recording.openRecording': ['IPC_E_SENDER'],
        'recording.setMicMuted': ['IPC_E_SENDER'],
        'recording.setSystemMuted': ['IPC_E_SENDER'],
        'recording.setPillSpace': ['IPC_E_SENDER'],
        'recording.addMarker': ['IPC_E_SENDER'],
        'recording.discard': ['IPC_E_SENDER'],
      },
    },
  ],
})
