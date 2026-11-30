import { z } from 'zod'
import { SUPPORTED_LOCALES } from '../i18n/locales'
import { defineContract, defineSamples } from './core'

// The `overlay` IPC domain (CAP-08): the conversation between main and the region overlay pages, the
// full-screen windows on which a person drags out the part of the screen to record (docs/plan/02
// section 6, DESIGN_SPEC 4.2), and the thin frame that is drawn around that part during a recording.
// Main side: src/main/capture/region.ts (the controller that the recording machine, CAP-09, uses) and
// src/main/ipc/handlers/overlay.ts. Page side: src/overlay. This file is imported by main, the
// preload and, for its TYPES only, the page: the page keeps zod out of its bundle (the production
// policy has no 'unsafe-eval' and zod probes for it, see src/capture-renderer/errors.ts), and its
// numbers come from src/shared/capture/region.ts, which imports nothing.
//
// Nobody else calls these channels. The handlers check that the caller is one of the overlay windows
// that main opened (`context.senderId`), so the pop-up, which is an app page too, gets IPC_E_SENDER.
//
// How a page and main talk
//
//   page -> main   `overlay.ready`    the page is up and asks what to draw. The answer is its setup,
//                                     which says which of the three modes it is in (below). It is a
//                                     call with an answer, and not an event that main pushes, so that
//                                     there is no race between the page loading and main sending.
//                  `overlay.begin`    the person started a selection on THIS display (the pointer
//                                     went down). Main tells the overlays of the other displays to
//                                     `clear`: there is one selection at a time, on one display.
//                  `overlay.confirm`  Enter, or a double click: this rectangle. It is in the
//                                     page's own units, DIP of the window, and main does the
//                                     arithmetic (it knows the display, and the page does not
//                                     decide what is recorded). `viewport` is the size of the window's
//                                     content as the page saw it, for a still frame to be laid out the
//                                     same way on both sides.
//                  `overlay.cancel`   Escape, or a right click.
//   main -> page   `overlay.command`  one event: `clear`, drop the selection you have.
//
// The three modes of a page, from its setup
//
//   select  a window that covers one display, transparent, over the live screen. The person drags a
//           rectangle out. `scaleFactor` is that display's physical pixels per DIP, and is what the
//           size chip of the page is measured with. `initialBox` says to start with a default box in
//           the middle: it is set on one display only, the one the pointer is on.
//   still   a Wayland session. A client cannot place its windows or keep them on top there, so the
//           window is an ordinary full-screen one with a still frame of the screen in it, and the
//           person selects on that. The picture is `still` (a PNG, a JPEG or a WebP) and `width` by
//           `height` are the pixels of the screen it was grabbed from, which is what the region is
//           measured in.
//   frame   during a recording: a click-through window with only the line around the region, in
//           `outline` (the border box of the line, DIP of the window).
//
// What crosses, and how (the same rules as the recorder domain, src/shared/ipc/recorder.ts)
//  - `still.bytes` is a `Uint8Array`: main reads it from the capture window and the page turns it
//    into a Blob for an <img>. A page cannot read files.
//  - Coordinates are numbers in DIP, finite and bounded, and never a path or a display id: a page is
//    not trusted to say which display it is on, main knows from the window.

/** The two ways a person leaves a selection without confirming it. */
export const OVERLAY_CANCEL_REASONS = ['escape', 'pointer'] as const

export type OverlayCancelReason = (typeof OVERLAY_CANCEL_REASONS)[number]

/** The picture formats a still frame can be in, which an <img> shows. */
export const STILL_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const

export type StillMimeType = (typeof STILL_MIME_TYPES)[number]

/** The most bytes a still frame may hold. A 4K PNG of a busy screen is about 10 MB. */
export const MAX_STILL_BYTES = 64 * 1024 * 1024

/** The longest side of a still frame, in pixels. */
export const MAX_STILL_SIDE = 16_384

/** Far above any desktop, and finite: it only keeps a broken page from sending something absurd. */
const MAX_DIP = 1_000_000

const coordinateSchema = z.number().min(-MAX_DIP).max(MAX_DIP)

/** A rectangle in DIP, relative to the top-left of a window's content. */
export const overlayRectSchema = z.strictObject({
  x: coordinateSchema,
  y: coordinateSchema,
  width: z.number().min(0).max(MAX_DIP),
  height: z.number().min(0).max(MAX_DIP),
})

export type OverlayRect = z.infer<typeof overlayRectSchema>

/** The size of a window's content in DIP, as the page measured it. */
export const viewportSchema = z.strictObject({
  width: z.number().positive().max(MAX_DIP),
  height: z.number().positive().max(MAX_DIP),
})

export type OverlayViewport = z.infer<typeof viewportSchema>

const localeSchema = z.enum(SUPPORTED_LOCALES)

export const stillFrameSchema = z.strictObject({
  mimeType: z.enum(STILL_MIME_TYPES),
  /** The pixels of the screen that the picture was grabbed from. */
  width: z.int().positive().max(MAX_STILL_SIDE),
  height: z.int().positive().max(MAX_STILL_SIDE),
  bytes: z
    .instanceof(Uint8Array)
    .refine((bytes) => bytes.byteLength > 0 && bytes.byteLength <= MAX_STILL_BYTES, {
      error: 'is empty, or too large for a still frame',
    }),
})

export type OverlayStillFrame = z.infer<typeof stillFrameSchema>

/**
 * What a page draws, by mode (see the top of this file). `locale` is the language of the app, which
 * main knows from the settings: the page has no business reading the settings for it.
 */
export const overlaySetupSchema = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('select'),
    locale: localeSchema,
    scaleFactor: z.number().min(0.25).max(16),
    initialBox: z.boolean(),
  }),
  z.strictObject({
    mode: z.literal('still'),
    locale: localeSchema,
    still: stillFrameSchema,
    initialBox: z.boolean(),
  }),
  z.strictObject({
    mode: z.literal('frame'),
    locale: localeSchema,
    outline: overlayRectSchema,
  }),
])

export type OverlaySetup = z.infer<typeof overlaySetupSchema>

export type OverlayMode = OverlaySetup['mode']

/** What main tells a page to do. */
export const overlayCommandSchema = z.discriminatedUnion('type', [
  // Another display began a selection: this one's is gone.
  z.strictObject({ type: z.literal('clear') }),
])

export type OverlayCommand = z.infer<typeof overlayCommandSchema>

export const overlayConfirmSchema = z.strictObject({
  rect: overlayRectSchema,
  viewport: viewportSchema,
})

export type OverlayConfirm = z.infer<typeof overlayConfirmSchema>

export const overlayCancelSchema = z.strictObject({ reason: z.enum(OVERLAY_CANCEL_REASONS) })

export const contract = defineContract({
  invoke: {
    'overlay.ready': { request: z.void(), response: overlaySetupSchema },
    // The other three report, and answer with nothing, the way a call that only reports does in this
    // IPC (there is no fire-and-forget channel).
    'overlay.begin': { request: z.void(), response: z.void() },
    'overlay.confirm': { request: overlayConfirmSchema, response: z.void() },
    'overlay.cancel': { request: overlayCancelSchema, response: z.void() },
  },
  events: {
    // Sent to one overlay window (`emitTo`), never broadcast.
    'overlay.command': { payload: overlayCommandSchema },
  },
})

// Contract-suite hooks (docs/plan/05 section 6).
const validRect = { x: 120, y: 80.5, width: 640, height: 360 }
const validViewport = { width: 1920, height: 1080 }

export const samples = defineSamples(contract, {
  'overlay.ready': {
    valid: [undefined],
    invalid: [null, 1, {}, 'ready'],
  },
  'overlay.begin': {
    valid: [undefined],
    invalid: [null, 1, {}, true],
  },
  'overlay.confirm': {
    valid: [
      { rect: validRect, viewport: validViewport },
      // A selection on the edge of the window, at the origin, with no area yet.
      { rect: { x: 0, y: 0, width: 0, height: 0 }, viewport: { width: 800, height: 600 } },
      { rect: { x: -3, y: -3, width: 10, height: 10 }, viewport: { width: 800, height: 600 } },
    ],
    invalid: [
      undefined,
      null,
      {},
      { rect: validRect },
      { viewport: validViewport },
      { rect: { ...validRect, width: -1 }, viewport: validViewport },
      { rect: { ...validRect, x: Number.NaN }, viewport: validViewport },
      { rect: { ...validRect, y: Number.POSITIVE_INFINITY }, viewport: validViewport },
      { rect: { x: 1, y: 1 }, viewport: validViewport },
      { rect: { ...validRect, displayId: 2 }, viewport: validViewport },
      { rect: validRect, viewport: { width: 0, height: 1080 } },
      { rect: validRect, viewport: validViewport, display: 1 },
      { rect: [120, 80, 640, 360], viewport: validViewport },
    ],
  },
  'overlay.cancel': {
    valid: [{ reason: 'escape' }, { reason: 'pointer' }],
    invalid: [undefined, null, {}, { reason: 'timeout' }, { reason: 'escape', extra: 1 }, 'escape'],
  },
  'overlay.command': {
    valid: [{ type: 'clear' }],
    invalid: [undefined, null, {}, { type: 'show' }, { type: 'clear', display: 1 }, 'clear'],
  },
})

declare module './core' {
  interface IpcContracts {
    overlay: typeof contract
  }
}
