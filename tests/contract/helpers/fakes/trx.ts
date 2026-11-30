import { defineDomainFake } from '../domain-fake'

// The `trx` domain (TRX-03). The contract landed in wave 3 and the service that answers it,
// TRX-10, lands in wave 6. Until then src/main/ipc/handlers/trx.ts is a placeholder in which every
// handler throws IPC_E_NO_HANDLER, so that the handler parity of the suite (a handler for every
// channel) holds and a caller learns the truth from the code (docs/plan/CHANGE-REQUESTS.md, "From
// TRX-03" and "From ARCH-06").
//
// `notImplemented` makes the suite accept that answer for a valid sample, and only that answer. The
// router still refuses a payload that is wrong and a sender that is foreign before the placeholder is
// reached, so those checks run on every trx channel. The marker expires by itself: the first channel
// whose handler answers a valid sample fails the suite, and the message says to delete it.
//
// TRX-10 replaces the handlers and this file: it needs a scenario that fakes the transcription
// service, the model downloader and the library (see fakes/library.ts and fakes/settings.ts), and no
// `notImplemented`.

export default defineDomainFake({
  scenarios: [{ name: 'placeholder handlers', setup: () => undefined }],
  notImplemented: { until: 'TRX-10' },
})
