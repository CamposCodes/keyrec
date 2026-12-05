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
      },
    },
  ],
})
