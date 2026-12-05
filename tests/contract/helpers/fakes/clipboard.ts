import { defineDomainFake } from '../domain-fake'

// The `clipboard` domain (UI-07): main writes the text with Electron's clipboard, which the electron
// fake records. Nothing to set up.
export default defineDomainFake({
  scenarios: [{ name: 'writes text', setup: () => undefined }],
})
